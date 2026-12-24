import { HEARTBEAT_INTERVAL_MS, WAKE_IDLE_MS, WAKE_WATCH_MS } from "../../_defs";
import { $logger } from "../../_libs/logger";
import { getHostAdapter, HOST_ADAPTERS } from "../hooks/adapters";
import { describeWake } from "../hooks/notices";
import type { HookEvent, HostAdapter } from "../hooks/types";
import { recordWakeFailure } from "../hooks/wake-failures";
import { isRunning } from "../hooks/watch";
import type { RoomStore, WakeWatch } from "../store/room-store";
import type {
    BoardChangeEvent,
    WakeWaitAgentPayload,
    WakeWaitAgentResponse,
    WakeWaitPayload,
    WakeWaitResponse,
} from "./contracts";
import type { EventBus } from "./event-bus";

const START_RETRY_LIMIT = 5;
const START_RETRY_DELAY_MS = 150;

/** Hosts whose sessions can be woken directly from the server (e.g. Codex). */
const DIRECT_WAKE_HOSTS = HOST_ADAPTERS.filter((adapter) => adapter.deliverWake != null);
/** Hosts that already have native idle-wake hooks (Claude Code, Codex). */
const NATIVE_WAKE_HOSTS = HOST_ADAPTERS.filter((adapter) => adapter.wake != null).map((adapter) => adapter.id);

interface PendingWaiter {
    readonly watch: WakeWatch;
    readonly wakeCarries?: HostAdapter["wakeCarries"];
    readonly clearOnStop: boolean;
    /** The caller waits again when the server restarts under it. */
    readonly resumes: boolean;
    quietEnough: boolean;
    settled: boolean;
    idleTimer: NodeJS.Timeout | null;
    expiryTimer: NodeJS.Timeout | null;
    keepAliveTimer: NodeJS.Timeout | null;
    finish: (response: WakeWaitAgentResponse) => void;
    cleanup: () => void;
    /** Ends the wait here without answering it. */
    abandon: () => void;
}

interface DirectWatcher {
    readonly watch: WakeWatch;
    readonly adapter: HostAdapter;
    readonly sessionId: string;
    quietEnough: boolean;
    delivering: boolean;
    settled: boolean;
    idleTimer: NodeJS.Timeout | null;
    expiryTimer: NodeJS.Timeout | null;
    keepAliveTimer: NodeJS.Timeout | null;
    cleanup: () => void;
}

export interface WakeHubOptions {
    idleMs?: number;
    watchMs?: number;
    keepAliveMs?: number;
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<boolean> {
    if(signal?.aborted == true) {
        return Promise.resolve(false);
    }
    return new Promise((resolve) => {
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve(true);
        }, ms);
        timer.unref();
        const onAbort = (): void => {
            clearTimeout(timer);
            resolve(false);
        };
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

/**
 * Single-server event-driven wake coordinator.
 * - Claude Code: holds an IPC `wake.wait` request open and pushes immediately on EventBus changes.
 * - Codex CLI: schedules timers in-server and invokes `adapter.deliverWake` directly without
 *   spawning any PowerShell launcher or detached watch process.
 */
export class WakeHub {
    private readonly defaultIdleMs: number;
    private readonly defaultWatchMs: number;
    private readonly defaultKeepAliveMs: number;
    private readonly waiters = new Map<string, PendingWaiter>();
    private readonly directWatchers = new Map<string, DirectWatcher>();
    private readonly unsubscribeBus: () => void;
    private closed = false;

    constructor(
        private readonly store: RoomStore,
        private readonly eventBus: EventBus,
        options: WakeHubOptions = {},
    ) {
        this.defaultIdleMs = options.idleMs ?? WAKE_IDLE_MS;
        this.defaultWatchMs = options.watchMs ?? WAKE_WATCH_MS;
        this.defaultKeepAliveMs = options.keepAliveMs ?? HEARTBEAT_INTERVAL_MS;
        this.unsubscribeBus = this.eventBus.subscribe((event) => {
            this.onBoardEvent(event);
        });
    }

    /**
     * Handles an IPC `wake.wait` request.
     * For Claude Code, resolves once a wake message is ready or the watch is cancelled/expired.
     * For direct-wake hosts (Codex), registers an in-server watch and returns `{ action: "stop" }`.
     */
    async waitForWake(payload: WakeWaitPayload, abortSignal?: AbortSignal): Promise<WakeWaitResponse> {
        if(this.closed == true || abortSignal?.aborted == true) {
            return { action: "stop" };
        }
        const adapter = getHostAdapter(payload.host);
        if(adapter.wake == null) {
            return { action: "stop" };
        }
        const event = adapter.normalize("watch", payload.raw);
        if(event == null) {
            return { action: "stop" };
        }
        // the client closed while the server restarted
        if((payload.waitedMs ?? 0) > 0 && payload.clientPid != null && isRunning(payload.clientPid) == false) {
            return { action: "stop" };
        }

        const idleMs = payload.idleMs ?? this.defaultIdleMs;
        const watchMs = payload.watchMs ?? this.defaultWatchMs;

        if(adapter.deliverWake != null) {
            this.scheduleDirectWake(adapter, event, idleMs, watchMs);
            return { action: "stop" };
        }

        let watch = this.store.startWakeWatch(event);
        for(let attempt = 1; watch == null && attempt < START_RETRY_LIMIT; attempt += 1) {
            const ok = await abortableSleep(START_RETRY_DELAY_MS, abortSignal);
            if(ok == false || this.isClosed() == true) {
                return { action: "stop" };
            }
            watch = this.store.startWakeWatch(event);
        }
        if(watch == null || this.isClosed() == true || Boolean(abortSignal?.aborted) == true) {
            return { action: "stop" };
        }

        const result = await this.registerWaiter({
            watch: watch,
            wakeCarries: adapter.wakeCarries,
            idleMs: idleMs,
            watchMs: watchMs,
            waitedMs: payload.waitedMs,
            clientPid: payload.clientPid,
            clearOnStop: false,
            abortSignal: abortSignal,
        });
        return result.action == "wake" ? { action: "wake", text: result.text } : { action: "stop" };
    }

    /**
     * Handles an IPC `wake.wait_agent` request for hosts without native idle-wake hooks
     * (Antigravity, Cursor). Clears `watch_seen_at` if ended by abort, disconnect, or stop.
     */
    async waitForAgentWake(
        payload: WakeWaitAgentPayload,
        abortSignal?: AbortSignal,
    ): Promise<WakeWaitAgentResponse> {
        if(this.closed == true || abortSignal?.aborted == true) {
            return { action: "stop", reason: "timeout" };
        }
        const target = {
            agentId: payload.agentId,
            host: payload.host,
            sessionId: payload.sessionId,
        };
        if(target.agentId == null && (target.host == null || target.sessionId == null)) {
            return { action: "stop", reason: "not_found" };
        }

        const started = this.store.startWakeWatchForAgent(target, NATIVE_WAKE_HOSTS);
        if(started.status == "native_wake") {
            return { action: "stop", reason: "native_wake", host: started.host };
        }
        if(started.status == "not_found") {
            return { action: "stop", reason: "not_found" };
        }

        const adapter = started.host != null ? HOST_ADAPTERS.find((item) => item.id == started.host) : undefined;
        const idleMs = payload.idleMs ?? this.defaultIdleMs;
        const watchMs = payload.watchMs ?? this.defaultWatchMs;

        return this.registerWaiter({
            watch: started.watch,
            wakeCarries: adapter?.wakeCarries,
            idleMs: idleMs,
            watchMs: watchMs,
            waitedMs: payload.waitedMs,
            clearOnStop: true,
            abortSignal: abortSignal,
        });
    }

    private registerWaiter(params: {
        watch: WakeWatch;
        wakeCarries?: HostAdapter["wakeCarries"];
        idleMs: number;
        watchMs: number;
        waitedMs?: number;
        clientPid?: number;
        clearOnStop: boolean;
        abortSignal?: AbortSignal;
    }): Promise<WakeWaitAgentResponse> {
        const { watch, wakeCarries, idleMs, watchMs, waitedMs, clientPid, clearOnStop, abortSignal } = params;

        // Replace any earlier waiter for this agent immediately
        this.cancelForAgent(watch.agentId);

        return new Promise<WakeWaitAgentResponse>((resolve) => {
            const watchParent = clientPid != null && isRunning(clientPid);
            const keepOnline = clientPid == null || watchParent;

            const entry: PendingWaiter = {
                watch: watch,
                wakeCarries: wakeCarries,
                clearOnStop: clearOnStop,
                resumes: waitedMs != null,
                quietEnough: idleMs <= 0,
                settled: false,
                idleTimer: null,
                expiryTimer: null,
                keepAliveTimer: null,
                finish: () => undefined,
                cleanup: () => undefined,
                abandon: () => undefined,
            };

            const settle = (): void => {
                entry.settled = true;
                if(entry.idleTimer != null) {
                    clearTimeout(entry.idleTimer);
                    entry.idleTimer = null;
                }
                if(entry.expiryTimer != null) {
                    clearTimeout(entry.expiryTimer);
                    entry.expiryTimer = null;
                }
                if(entry.keepAliveTimer != null) {
                    clearInterval(entry.keepAliveTimer);
                    entry.keepAliveTimer = null;
                }
                abortSignal?.removeEventListener("abort", onAbort);
                if(this.waiters.get(watch.agentId) == entry) {
                    this.waiters.delete(watch.agentId);
                }
            };
            const finish = (response: WakeWaitAgentResponse): void => {
                if(entry.settled == true) {
                    return;
                }
                settle();
                if(entry.clearOnStop == true && response.action == "stop") {
                    try {
                        this.store.clearWatch(watch);
                    }
                    catch(ex) {
                        $logger.warn(`clearWatch failed for ${watch.agentId}: ${String(ex)}`);
                    }
                }
                resolve(response);
            };
            entry.finish = finish;
            entry.cleanup = () => finish({ action: "stop", reason: "replaced_or_ended" });
            entry.abandon = settle;

            const onAbort = (): void => finish({ action: "stop", reason: "timeout" });
            abortSignal?.addEventListener("abort", onAbort, { once: true });

            this.waiters.set(watch.agentId, entry);

            if(idleMs > 0) {
                entry.idleTimer = setTimeout(() => {
                    entry.idleTimer = null;
                    entry.quietEnough = true;
                    this.evaluateWaiter(entry, finish);
                }, idleMs);
                entry.idleTimer.unref();
            }

            entry.expiryTimer = setTimeout(() => {
                finish({ action: "stop", reason: "timeout" });
            }, Math.max(0, watchMs - (waitedMs ?? 0)));
            entry.expiryTimer.unref();

            entry.keepAliveTimer = setInterval(() => {
                if(watchParent == true && clientPid != null && isRunning(clientPid) == false) {
                    finish({ action: "stop", reason: "replaced_or_ended" });
                    return;
                }
                try {
                    this.store.touchWatch(watch);
                    if(keepOnline == true) {
                        this.store.keepAlive(watch.agentId);
                    }
                }
                catch(ex) {
                    $logger.warn(`wake keepalive failed for ${watch.agentId}: ${String(ex)}`);
                }
                this.evaluateWaiter(entry, finish);
            }, this.defaultKeepAliveMs);
            entry.keepAliveTimer.unref();

            if(entry.quietEnough == true) {
                this.evaluateWaiter(entry, finish);
            }
        });
    }

    /**
     * Schedules an in-server direct wake watch for hosts like Codex (`adapter.deliverWake != null`).
     * No detached child process or PowerShell launcher is spawned.
     */
    scheduleDirectWake(
        adapter: HostAdapter,
        event: HookEvent,
        idleMs: number = this.defaultIdleMs,
        watchMs: number = this.defaultWatchMs,
    ): void {
        if(this.closed == true || adapter.deliverWake == null) {
            return;
        }
        const watch = this.store.startWakeWatch(event);
        if(watch == null) {
            return;
        }
        this.cancelDirectWatch(watch.agentId);

        const entry: DirectWatcher = {
            watch: watch,
            adapter: adapter,
            sessionId: event.sessionId,
            quietEnough: idleMs <= 0,
            delivering: false,
            settled: false,
            idleTimer: null,
            expiryTimer: null,
            keepAliveTimer: null,
            cleanup: () => undefined,
        };

        const finish = (): void => {
            if(entry.settled == true) {
                return;
            }
            entry.settled = true;
            if(entry.idleTimer != null) {
                clearTimeout(entry.idleTimer);
                entry.idleTimer = null;
            }
            if(entry.expiryTimer != null) {
                clearTimeout(entry.expiryTimer);
                entry.expiryTimer = null;
            }
            if(entry.keepAliveTimer != null) {
                clearInterval(entry.keepAliveTimer);
                entry.keepAliveTimer = null;
            }
            if(this.directWatchers.get(watch.agentId) == entry) {
                this.directWatchers.delete(watch.agentId);
            }
        };
        entry.cleanup = finish;

        this.directWatchers.set(watch.agentId, entry);

        if(idleMs > 0) {
            entry.idleTimer = setTimeout(() => {
                entry.idleTimer = null;
                entry.quietEnough = true;
                this.evaluateDirectWatcher(entry, finish);
            }, idleMs);
            entry.idleTimer.unref();
        }

        entry.expiryTimer = setTimeout(() => {
            finish();
        }, watchMs);
        entry.expiryTimer.unref();

        entry.keepAliveTimer = setInterval(() => {
            try {
                this.store.touchWatch(watch);
                this.store.keepAlive(watch.agentId);
            }
            catch(ex) {
                $logger.warn(`direct wake keepalive failed for ${watch.agentId}: ${String(ex)}`);
            }
            this.evaluateDirectWatcher(entry, finish);
        }, this.defaultKeepAliveMs);
        entry.keepAliveTimer.unref();

        if(entry.quietEnough == true) {
            this.evaluateDirectWatcher(entry, finish);
        }
    }

    cancelForAgent(agentId: string): void {
        const waiter = this.waiters.get(agentId);
        if(waiter != null) {
            waiter.cleanup();
        }
        this.cancelDirectWatch(agentId);
    }

    /** Re-evaluates all active waiters/watchers (e.g. after a hook changes agent state). */
    notifyStateChange(): void {
        this.onBoardEvent({ seq: 0, kind: "agents", at: new Date().toISOString() });
    }

    /**
     * Sweeps fallback wakes for direct-wake hosts (Codex) whose turn ended without a Stop hook.
     * Called on the server's heartbeat interval.
     */
    sweepFallbackWakes(): void {
        if(this.closed == true) {
            return;
        }
        const hosts = DIRECT_WAKE_HOSTS.map((adapter) => adapter.id);
        let candidates: string[] = [];
        try {
            candidates = this.store.fallbackWakeCandidates(hosts);
        }
        catch(ex) {
            $logger.error(ex, "fallback wake check failed");
            return;
        }
        for(const agentId of candidates) {
            try {
                const wake = this.store.fallbackWake(agentId, hosts);
                if(wake == null) {
                    continue;
                }
                const adapter = DIRECT_WAKE_HOSTS.find((item) => item.id == wake.host);
                const line = describeWake(wake.notices, wake.unread, adapter?.wakeCarries);
                adapter?.deliverWake?.(wake.sessionId, line.text).then(() => {
                    this.store.markDelivered(agentId, line.delivered);
                }, (ex) => {
                    $logger.error(ex, "fallback wake was not delivered");
                    recordWakeFailure("fallback", agentId, ex);
                    this.store.undoWake(agentId, wake.notices);
                }).catch((ex) => {
                    $logger.error(ex, "fallback wake record failed");
                });
            }
            catch(ex) {
                $logger.error(ex, "fallback wake check failed");
            }
        }
    }

    get activeWaiterCount(): number {
        return this.waiters.size;
    }

    hasActiveWaiter(agentId: string): boolean {
        return this.waiters.has(agentId);
    }

    get activeDirectWatcherCount(): number {
        return this.directWatchers.size;
    }

    /** Whether a restart now would leave a session without its wake: a caller that will not wait again, or a wake on its way. */
    get blocksRestart(): boolean {
        for(const waiter of this.waiters.values()) {
            if(waiter.resumes == false) {
                return true;
            }
        }
        for(const watcher of this.directWatchers.values()) {
            if(watcher.delivering == true) {
                return true;
            }
        }
        return false;
    }

    /** `restarting`: waits whose callers come back go unanswered, since an answer would end them. */
    close(restarting = false): void {
        if(this.closed == true) {
            return;
        }
        this.closed = true;
        this.unsubscribeBus();
        for(const waiter of [...this.waiters.values()]) {
            if(restarting == true && waiter.resumes == true) {
                waiter.abandon();
                continue;
            }
            waiter.cleanup();
        }
        this.waiters.clear();
        for(const watcher of [...this.directWatchers.values()]) {
            watcher.cleanup();
        }
        this.directWatchers.clear();
    }

    private isClosed(): boolean {
        return this.closed;
    }

    private cancelDirectWatch(agentId: string): void {
        const watcher = this.directWatchers.get(agentId);
        if(watcher != null) {
            watcher.cleanup();
        }
    }

    private onBoardEvent(event: BoardChangeEvent): void {
        if(this.closed == true) {
            return;
        }
        if(event.kind != "messages" && event.kind != "agents") {
            return;
        }
        for(const waiter of [...this.waiters.values()]) {
            this.evaluateWaiter(waiter, waiter.finish);
        }
        for(const watcher of [...this.directWatchers.values()]) {
            this.evaluateDirectWatcher(watcher, watcher.cleanup);
        }
    }

    private evaluateWaiter(entry: PendingWaiter, finish: (response: WakeWaitAgentResponse) => void): void {
        if(entry.settled == true) {
            return;
        }
        let check;
        try {
            check = this.store.checkWakeWatch(entry.watch, entry.quietEnough);
        }
        catch(ex) {
            $logger.warn(`checkWakeWatch failed for ${entry.watch.agentId}: ${String(ex)}`);
            return;
        }
        if(check.state == "stop") {
            finish({ action: "stop", reason: "replaced_or_ended" });
            return;
        }
        if(check.state == "wake") {
            const wake = describeWake(check.notices, check.unread, entry.wakeCarries);
            try {
                this.store.markDelivered(entry.watch.agentId, wake.delivered);
            }
            catch {
                // woken turn will read via read_messages
            }
            finish({ action: "wake", text: wake.text });
        }
    }

    private evaluateDirectWatcher(entry: DirectWatcher, finish: () => void): void {
        if(entry.settled == true || entry.delivering == true) {
            return;
        }
        let check;
        try {
            check = this.store.checkWakeWatch(entry.watch, entry.quietEnough);
        }
        catch(ex) {
            $logger.warn(`direct checkWakeWatch failed for ${entry.watch.agentId}: ${String(ex)}`);
            return;
        }
        if(check.state == "stop") {
            finish();
            return;
        }
        if(check.state == "wake") {
            entry.delivering = true;
            const wake = describeWake(check.notices, check.unread, entry.adapter.wakeCarries);
            const deliverWake = entry.adapter.deliverWake;
            if(deliverWake == null) {
                finish();
                return;
            }
            deliverWake(entry.sessionId, wake.text).then(() => {
                try {
                    this.store.markDelivered(entry.watch.agentId, wake.delivered);
                }
                catch {
                    // woken turn will read via read_messages
                }
                finish();
            }, (ex) => {
                recordWakeFailure("watch", entry.watch.agentId, ex);
                try {
                    this.store.undoWake(entry.watch.agentId, check.notices);
                }
                catch(undoError) {
                    $logger.error(undoError, "direct wake undo failed");
                }
                finish();
            });
        }
    }
}

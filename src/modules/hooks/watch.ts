import { HEARTBEAT_INTERVAL_MS, WAKE_IDLE_MS, WAKE_POLL_MS, WAKE_WATCH_MS } from "../../_defs";
import type { RoomStore, WakeCheck } from "../store/room-store";
import { describeWake } from "./notices";
import type { HookEvent } from "./types";
import { recordWakeFailure } from "./wake-failures";

const UNDO_TRIES = 5;

export interface WakeTimings {
    /** Quiet time after the turn ends before a wake is allowed. */
    idleMs: number;
    pollMs: number;
    /** The watch's whole life. */
    watchMs: number;
    /** How often the watch keeps the waiting session's card online; HEARTBEAT_INTERVAL_MS when absent. */
    keepAliveMs?: number;
    /**
     * How many times to look for the session's card, a poll (at most a second) apart; once when
     * absent. Claude Code runs a watch from a session's start beside the hook that makes the card.
     */
    startTries?: number;
}

export const WAKE_TIMINGS: WakeTimings = { idleMs: WAKE_IDLE_MS, pollMs: WAKE_POLL_MS, watchMs: WAKE_WATCH_MS, keepAliveMs: HEARTBEAT_INTERVAL_MS };

/** Whether process `pid` still runs; one that exists but may not be signalled counts as running. */
export function isRunning(pid: number): boolean {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch(ex) {
        return (ex as NodeJS.ErrnoException).code == "EPERM";
    }
}

/**
 * What vouches for the watched session. `keepOnline`: the watch keeps the card online while it
 * runs, since the MCP server that heartbeats it may have restarted without the model joining it
 * again. `parentPid`: the client that ran the hook; the watch ends once it is gone, since a client
 * killed without its session-end hook would otherwise leave the watch for the whole day.
 */
export interface WakeLiveness {
    keepOnline: boolean;
    parentPid?: number;
}

/**
 * How the wake reaches the session. `deliver` hands it over from outside (Codex); without it the
 * caller does, as Claude Code's asyncRewake does with the returned line. `carries`: the
 * host's `wakeCarries`.
 */
export interface WakeDelivery {
    carries?(body: string, whole: string): boolean;
    deliver?(text: string): Promise<void>;
}

/**
 * Idle wake: watches a session that just ended its turn, or (Claude Code) just started or got a
 * prompt. Resolves with the wake message once a message for it is waiting after the quiet time,
 * or with null when a newer watch or a prompt replaces this one, the session ends, the watch's
 * time runs out, or the wake could not be delivered. The messages the wake carries in full count
 * as delivered once it went out.
 */
export async function watchForWake(
    store: RoomStore,
    event: HookEvent,
    timings: WakeTimings = WAKE_TIMINGS,
    liveness: WakeLiveness = { keepOnline: true },
    delivery: WakeDelivery = {},
): Promise<string | null> {
    let watch = store.startWakeWatch(event);
    for(let tries = 1; watch == null && tries < (timings.startTries ?? 1); tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, Math.min(timings.pollMs, 1000)));
        watch = store.startWakeWatch(event);
    }
    if(watch == null) {
        return null;
    }
    const startedMs = Date.now();
    const keepAliveMs = timings.keepAliveMs ?? HEARTBEAT_INTERVAL_MS;
    let keptAliveMs = startedMs;
    const parentPid = liveness.parentPid;
    // a parent already gone was a launcher in between, not the client: the watch still wakes, but
    // without the client to vouch for the session it does not keep the card online
    const watchParent = parentPid != null && isRunning(parentPid);
    const keepOnline = liveness.keepOnline == true && (parentPid == null || watchParent);
    for(;;) {
        await new Promise((resolve) => setTimeout(resolve, timings.pollMs));
        const nowMs = Date.now();
        const elapsedMs = nowMs - startedMs;
        if(elapsedMs >= timings.watchMs) {
            return null;
        }
        if(watchParent == true && parentPid != null && isRunning(parentPid) == false) {
            return null;
        }
        let check: WakeCheck;
        try {
            if(nowMs - keptAliveMs >= keepAliveMs) {
                store.touchWatch(watch);
                if(keepOnline == true) {
                    store.keepAlive(watch.agentId);
                }
                keptAliveMs = nowMs;
            }
            check = store.checkWakeWatch(watch, elapsedMs >= timings.idleMs);
        }
        catch {
            // another writer held the database past the hook's short busy wait: look again next time
            continue;
        }
        if(check.state == "stop") {
            return null;
        }
        if(check.state == "wake") {
            const wake = describeWake(check.notices, check.unread, delivery.carries);
            try {
                await delivery.deliver?.(wake.text);
            }
            catch(ex) {
                recordWakeFailure("watch", watch.agentId, ex);
                // this watch ends here, so the MCP server's fallback wake is what tries again; a database
                // busy past this hook's short wait would otherwise leave the wake recorded for good
                for(let tries = 0; tries < UNDO_TRIES; tries += 1) {
                    try {
                        store.undoWake(watch.agentId, check.notices);
                        break;
                    }
                    catch {
                        await new Promise((resolve) => setTimeout(resolve, timings.pollMs));
                    }
                }
                return null;
            }
            try {
                store.markDelivered(watch.agentId, wake.delivered);
            }
            catch {
                // the database stayed busy: the woken turn reads them with read_messages instead
            }
            return wake.text;
        }
    }
}

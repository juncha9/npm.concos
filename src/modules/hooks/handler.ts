import { parseArgs } from "node:util";
import { NODE_FLAGS, SHARED_ROOM } from "../../_defs";
import { $logger } from "../../_libs/logger";
import { resolveDataDirectory } from "../../_libs/paths";
import type { HookEventResponse, WakeWaitResponse } from "../server/contracts";
import { IpcClient } from "../server/ipc-client";
import { resolveIpcEndpoint } from "../server/ipc-protocol";
import { ensureServerRunning, requestOnce } from "../server/lifecycle";
import { RoomError } from "../store/room-error";
import type { RoomStore } from "../store/room-store";
import { clientPidFromEnvironment, getHostAdapter, HOST_ADAPTERS } from "./adapters";
import { describeContinue, describeNotices, describeTasks, describeWorkDue } from "./notices";
import { HOOK_EVENTS } from "./types";
import type { HookEvent, HookEventKind, HookResult, HostAdapter } from "./types";

const HOOK_IPC_TIMEOUT_MS = 2000;

export function processHook(store: RoomStore, event: HookEvent, room = SHARED_ROOM): HookResult | undefined {
    const outcome = store.applyHookEvent(event, room);
    if(outcome == null) return;
    if(outcome.continueFor != null) {
        const continued = describeContinue(outcome.continueFor, outcome.unread ?? outcome.continueFor.length);
        return { continueReason: continued.text, delivered: { agentId: outcome.agentId, messageIds: continued.delivered } };
    }
    const notices = outcome.notices ?? [];
    const unread = outcome.unread ?? notices.length;
    const lines: string[] = [];
    if(outcome.joined != null) {
        const { joined } = outcome;
        const overview = store.getRoomOverview(room, 0);
        const others = overview.agents.filter((agent) => !agent.left && !agent.ended && agent.agent_id != joined.agent_id).length;
        lines.push(`concos shared waiting room; agent_id=${joined.agent_id}; handle=${joined.handle}`);
        lines.push(`Call join with resume_handle=${joined.handle}, your absolute working_directory and this session's name as display_name to keep this participant.`);
        lines.push(`Hooks record your working/waiting status and edited files; keep reporting summary and next step with check_in. ${others} other participant(s).`);
        const adapter = HOST_ADAPTERS.find((item) => item.id == event.host);
        if(adapter?.backgroundWaitWake != null) {
            const command = adapter.backgroundWaitWake.sessionIdEnv != null
                ? `concos wait-wake (or concos wait-wake --agent ${joined.agent_id})`
                : `concos wait-wake --agent ${joined.agent_id}`;
            lines.push(`To wake while idle, run \`${command}\` in the background (it prints the message and exits when one arrives; run it again after handling).`);
        }
    }
    if(unread > 0) {
        lines.push(`${describeNotices(notices, unread)} Read them with read_messages.`);
    }
    if(outcome.tasks != null) {
        lines.push(describeTasks(outcome.tasks));
    }
    if(outcome.workDue != null) {
        lines.push(describeWorkDue(outcome.workDue));
    }
    // a turn starts where a blocker may have cleared: agents left resolved ones on the card (2026-10-28 report)
    if(outcome.blocker != null) {
        lines.push(`concos: your card still reports blocker "${outcome.blocker}". If it is resolved, clear it with check_in blocker "".`);
    }
    if(lines.length > 0) {
        return { context: lines.join("\n"), needsBackgroundWakeAgentId: outcome.needsBackgroundWakeAgentId };
    }
    if(outcome.needsBackgroundWakeAgentId != null) {
        return { needsBackgroundWakeAgentId: outcome.needsBackgroundWakeAgentId };
    }
}

async function readPayload(): Promise<unknown> {
    return new Promise((resolve, reject) => {
        let buffer = "";
        let bytes = 0;
        const finish = (error?: Error) => {
            clearTimeout(timer);
            process.stdin.off("data", onData);
            process.stdin.off("end", onEnd);
            process.stdin.off("error", finish);
            process.stdin.pause();
            if(error != null) reject(error);
            else {
                try { resolve(JSON.parse(buffer)); }
                catch { reject(new RoomError("invalid hook JSON")); }
            }
        };
        const onData = (chunk: string) => {
            bytes += Buffer.byteLength(chunk);
            if(bytes > 1024 * 1024) finish(new RoomError("hook input exceeds 1 MiB"));
            else buffer += chunk;
        };
        const onEnd = () => finish();
        const timer = setTimeout(() => finish(new RoomError("hook input timed out")), 2000);
        process.stdin.setEncoding("utf8");
        process.stdin.on("data", onData);
        process.stdin.once("end", onEnd);
        process.stdin.once("error", finish);
    });
}

/**
 * The client process this hook runs under, when it is cheap to know: the id the client names in
 * its environment, or the parent of a hook started in exec form, with no shell between them.
 * Codex runs hooks through a shell and names no id, so its sessions get none.
 */
export function hookClientPid(adapter: HostAdapter): number | undefined {
    const named = clientPidFromEnvironment(adapter);
    if(named != null) {
        return named;
    }
    if(process.execArgv.includes(NODE_FLAGS[0])) {
        return process.ppid;
    }
    return undefined;
}

/**
 * The idle-wake hook over IPC:
 * - Claude Code: waits on `wake.wait` over IPC; exits 2 with stderr on wake, or 0 with `{}` on stop.
 * - Codex: registers an in-server direct watch via `wake.wait` and exits 0 immediately (no detached PowerShell/Node).
 */
async function runWatch(adapter: HostAdapter, rawPayload: unknown): Promise<void> {
    process.env.CONCOS_LOG_LEVEL ??= "none";
    if(adapter.wake == null) {
        process.stdout.write("{}\n");
        return;
    }
    const event = adapter.normalize("watch", rawPayload);
    if(event == null) {
        process.stdout.write("{}\n");
        return;
    }

    const dataDirectory = resolveDataDirectory();
    await ensureServerRunning({ dataDirectory: dataDirectory });
    const client = new IpcClient(resolveIpcEndpoint(dataDirectory));
    try {
        await client.connect(3000);
        let clientPid: number | undefined = undefined;
        if(adapter.deliverWake == null && process.execArgv.includes(NODE_FLAGS[0]) == true) {
            clientPid = process.ppid;
        }
        const response = await client.call<WakeWaitResponse>("wake.wait", {
            host: adapter.id,
            raw: rawPayload,
            clientPid: event.clientPid ?? clientPid,
        });
        if(response.action == "wake" && adapter.deliverWake == null) {
            process.exitCode = 2;
            process.stderr.write(`${response.text}\n`);
            return;
        }
    }
    catch {
        // server unavailable or closed during wait: exit quietly
    }
    finally {
        client.close();
    }
    process.stdout.write("{}\n");
}

/** Every failure emits neutral JSON and exits successfully, including argument and input errors. */
export async function runHook(args: string[]): Promise<void> {
    let adapter: HostAdapter | undefined;
    let kind: HookEventKind | undefined;
    let output: Record<string, unknown> = {};
    try {
        const { values, positionals } = parseArgs({
            args, allowPositionals: true,
            options: { host: { type: "string" }, room: { type: "string" }, "room-base64": { type: "string" } },
        });
        adapter = getHostAdapter(values.host);
        if(positionals.length != 1 || !(HOOK_EVENTS as readonly string[]).includes(positionals[0])) {
            throw new RoomError("invalid hook event");
        }
        kind = positionals[0] as HookEventKind;
        const rawPayload = await readPayload();
        if(kind == "watch") {
            await runWatch(adapter, rawPayload);
            return;
        }
        const event = adapter.normalize(kind, rawPayload);
        if(event != null) {
            const dataDirectory = resolveDataDirectory();
            await ensureServerRunning({ dataDirectory: dataDirectory, timeoutMs: HOOK_IPC_TIMEOUT_MS });
            const response = await requestOnce<HookEventResponse>("hook.event", {
                host: adapter.id,
                kind: kind,
                raw: rawPayload,
                clientPid: event.clientPid ?? hookClientPid(adapter),
            }, { dataDirectory: dataDirectory, timeoutMs: HOOK_IPC_TIMEOUT_MS });
            output = response.output;
        }
        else {
            output = adapter.output(kind);
        }
    }
    catch(ex) {
        $logger.error(ex, "hook skipped; host may continue");
        output = adapter != null && kind != null ? adapter.output(kind) : {};
    }
    process.stdout.write(`${JSON.stringify(output)}\n`);
}

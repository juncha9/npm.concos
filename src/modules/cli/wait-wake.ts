import { parseArgs } from "node:util";
import { WAKE_WATCH_MS } from "../../_defs";
import { resolveDataDirectory } from "../../_libs/paths";
import { HOST_ADAPTERS } from "../hooks/adapters";
import type { WakeWaitAgentPayload, WakeWaitAgentResponse } from "../server/contracts";
import { IpcClient, IpcDisconnectedError } from "../server/ipc-client";
import { resolveIpcEndpoint } from "../server/ipc-protocol";
import { ensureServerRunning } from "../server/lifecycle";
import { RoomError } from "../store/room-error";

const DEFAULT_WAIT_IDLE_SECONDS = 5;
const DEFAULT_WAIT_TIMEOUT_SECONDS = WAKE_WATCH_MS / 1000;

export interface WaitWakeOptions {
    environment?: NodeJS.ProcessEnv;
    dataDirectory?: string;
    stdout?: { write(chunk: string): unknown };
    stderr?: { write(chunk: string): unknown };
    signal?: AbortSignal;
}

function parseSecondsOption(raw: string | undefined, fallback: number, name: string, allowZero: boolean): number {
    if(raw == null) {
        return fallback;
    }
    const parsed = Number(raw);
    const valid = Number.isFinite(parsed) && (allowZero ? parsed >= 0 : parsed > 0);
    if(valid == false) {
        throw new RoomError(`--${name} must be a ${allowZero ? "non-negative" : "positive"} number of seconds`);
    }
    return parsed;
}

function resolveTarget(
    values: { agent?: string; host?: string; session?: string },
    environment: NodeJS.ProcessEnv,
): Pick<WakeWaitAgentPayload, "agentId" | "host" | "sessionId"> {
    const agentId = values.agent?.trim();
    const host = values.host?.trim();
    const sessionId = values.session?.trim();

    if(agentId && (host || sessionId)) {
        throw new RoomError("wait-wake: use either --agent or --host/--session, not both");
    }
    if(agentId) {
        return { agentId: agentId };
    }
    if(host || sessionId) {
        if(!host || !sessionId) {
            throw new RoomError("wait-wake: --host and --session must be used together");
        }
        return { host: host, sessionId: sessionId };
    }

    for(const adapter of HOST_ADAPTERS) {
        const envName = adapter.backgroundWaitWake?.sessionIdEnv;
        if(envName == null) {
            continue;
        }
        const detected = environment[envName]?.trim();
        if(detected) {
            return { host: adapter.id, sessionId: detected };
        }
    }

    throw new RoomError(
        "wait-wake: cannot identify target session. Pass --agent <id> or --host <host> --session <id>.",
    );
}

/**
 * Waits on the single concos server until a message wakes the target agent/session.
 * Intended for hosts without native idle-wake hooks (Antigravity, Cursor).
 */
export async function runWaitWake(args: string[], options: WaitWakeOptions = {}): Promise<void> {
    process.env.CONCOS_LOG_LEVEL ??= "none";
    const environment = options.environment ?? process.env;
    const stdout = options.stdout ?? process.stdout;
    const stderr = options.stderr ?? process.stderr;

    const { values } = parseArgs({
        args,
        options: {
            agent: { type: "string" },
            host: { type: "string" },
            session: { type: "string" },
            idle: { type: "string" },
            timeout: { type: "string" },
        },
    });

    const target = resolveTarget(values, environment);
    const idleSeconds = parseSecondsOption(values.idle, DEFAULT_WAIT_IDLE_SECONDS, "idle", true);
    const timeoutSeconds = parseSecondsOption(values.timeout, DEFAULT_WAIT_TIMEOUT_SECONDS, "timeout", false);

    const dataDirectory = options.dataDirectory ?? resolveDataDirectory();
    await ensureServerRunning({ dataDirectory: dataDirectory });

    const client = new IpcClient(resolveIpcEndpoint(dataDirectory));
    let interrupted = false;
    const isInterrupted = (): boolean => interrupted == true || options.signal?.aborted == true;

    const cancel = (): void => {
        interrupted = true;
        client.close();
    };

    const onSignal = (): void => cancel();
    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);
    options.signal?.addEventListener("abort", onSignal, { once: true });

    try {
        if(options.signal?.aborted == true) {
            return;
        }
        await client.connect(3000);
        if(isInterrupted() == true) {
            return;
        }

        const payload: WakeWaitAgentPayload = {
            ...target,
            idleMs: Math.round(idleSeconds * 1000),
            watchMs: Math.round(timeoutSeconds * 1000),
        };
        const response = await client.call<WakeWaitAgentResponse>("wake.wait_agent", payload);
        if(response.action == "wake") {
            stdout.write(`${response.text}\n`);
            return;
        }
        if(response.reason == "native_wake") {
            stderr.write(
                `concos: ${response.host ?? "this host"} already uses native idle wake; concos wait-wake is not needed.\n`,
            );
            return;
        }
        if(response.reason == "not_found") {
            throw new RoomError(
                "wait-wake: no active participant found for that agent/session. Call join first, or pass --agent <agent_id>.",
            );
        }
    }
    catch(ex) {
        if(isInterrupted() == true || ex instanceof IpcDisconnectedError) {
            return;
        }
        throw ex;
    }
    finally {
        process.off("SIGINT", onSignal);
        process.off("SIGTERM", onSignal);
        options.signal?.removeEventListener("abort", onSignal);
        client.close();
    }
}

import { HEARTBEAT_INTERVAL_MS, SHARED_FLAG } from "../../_defs";
import { $logger } from "../../_libs/logger";
import { resolveDataDirectory } from "../../_libs/paths";
import { compareVersions, CONCOS_VERSION } from "../../_libs/version";
import { clientPidFromEnvironment, HOST_ADAPTERS } from "../hooks/adapters";
import { IpcClient, IpcDisconnectedError } from "../server/ipc-client";
import { resolveIpcEndpoint } from "../server/ipc-protocol";
import { ensureServerRunning } from "../server/lifecycle";
import type { McpRequestResult } from "../server/mcp-router";
import { InstalledVersion, loadTakeover, readHandoff } from "./handoff";
import type { HandoffState, TakeoverInput } from "./handoff";
import { SERVER_INSTRUCTIONS } from "./room-tools";

const SHUTDOWN_DEADLINE_MS = 3000;
const RECONNECT_ATTEMPTS = 3;

/**
 * Thin stdio <-> IPC MCP bridge.
 * Owns zero SQLite connections: all room state, heartbeats, and tool execution run in the
 * single `concos-server` daemon. If the server restarts, the bridge keeps stdio open,
 * reconnects automatically, and resumes the session with its saved state.
 */
export async function runBridge(options: { takeover?: TakeoverInput; dataDirectory?: string } = {}): Promise<void> {
    let _logger = $logger.child({ context: "bridge", pid: process.pid });
    const dataDirectory = options.dataDirectory ?? resolveDataDirectory();
    _logger = _logger.child({ data_directory: dataDirectory });

    const takeover = options.takeover;
    const handoff = takeover?.state ?? readHandoff();

    let initializeParams: Record<string, unknown> | null = takeover?.initializeParams ?? null;
    let lastHandle: string | null = handoff?.lastHandle ?? null;
    let joinedAgentIds: string[] = [...(handoff?.joinedAgentIds ?? [])];
    let toldToRecord: string[] = [...(handoff?.toldToRecord ?? [])];
    let seenInstructions: string | null | undefined = handoff != null ? (handoff.clientInstructions ?? null) : undefined;
    const fromVersion: string | null = handoff?.fromVersion ?? null;

    let clientPid = handoff?.clientPid ?? process.ppid;
    for(const adapter of HOST_ADAPTERS) {
        const named = clientPidFromEnvironment(adapter);
        if(named != null) {
            clientPid = named;
            break;
        }
    }

    // read from the command line, which a newer bridge taking over in this process still sees
    const shared = process.argv.slice(2).includes(SHARED_FLAG);

    let ipcClient: IpcClient | null = null;
    let sessionId: string | null = null;
    let connectPromise: Promise<void> | null = null;

    const connectToServer = async (): Promise<void> => {
        if(ipcClient != null && ipcClient.isConnected() == true && sessionId != null) {
            return;
        }
        if(connectPromise != null) {
            return connectPromise;
        }
        connectPromise = (async () => {
            if(ipcClient != null) {
                ipcClient.close();
                ipcClient = null;
            }
            await ensureServerRunning({ dataDirectory: dataDirectory });
            const nextClient = new IpcClient(resolveIpcEndpoint(dataDirectory));
            await nextClient.connect(3000);
            const opened = await nextClient.call<{ sessionId: string; version: string; instructions?: string }>("mcp.open", {
                clientPid: clientPid,
                cwd: process.cwd(),
                initializeParams: initializeParams,
                resumeSessionId: sessionId ?? undefined,
                shared: shared,
                lastHandle: lastHandle,
                joinedAgentIds: joinedAgentIds,
                toldToRecord: toldToRecord,
                seenInstructions: seenInstructions,
                fromVersion: fromVersion,
            }, { timeoutMs: 5000 });
            ipcClient = nextClient;
            sessionId = opened.sessionId;
            // Once instructions have been synced on the first open, subsequent reconnects keep current instructions
            seenInstructions = opened.instructions ?? SERVER_INSTRUCTIONS;
        })();
        try {
            await connectPromise;
        }
        finally {
            connectPromise = null;
        }
    };

    // Connect before taking over stdin from an older bridge so a startup failure leaves the older bridge intact
    await connectToServer();

    let stdoutBroken = false;
    process.stdout.on("error", () => {
        stdoutBroken = true;
    });
    const writeLine = (line: string): void => {
        if(stdoutBroken == true) {
            return;
        }
        process.stdout.write(`${line}\n`);
    };

    const installed = new InstalledVersion(process.argv[1]);
    let takingOver = false;
    let retired = false;
    let shuttingDown = false;
    const skippedVersions = new Set<string>(handoff == null ? [] : [handoff.version]);

    let forward: ((line: string) => void) | null = null;
    let stdinBuffer = "";

    const onStdinEnd = (): void => shutdown("stdin ended");
    const onStdinClose = (): void => shutdown("stdin closed");
    const onInterrupt = (): void => shutdown("SIGINT");
    const onTerminate = (): void => shutdown("SIGTERM");

    const processLine = async (line: string): Promise<void> => {
        try {
            const parsed = JSON.parse(line) as Record<string, unknown>;
            if(parsed != null && typeof parsed == "object" && parsed.method == "initialize" && typeof parsed.params == "object" && parsed.params != null) {
                initializeParams = parsed.params as Record<string, unknown>;
            }
        }
        catch {
            // let server handle malformed JSON consistently
        }

        let lastError: unknown = null;
        for(let attempt = 0; attempt < RECONNECT_ATTEMPTS; attempt += 1) {
            if(shuttingDown == true || retired == true) {
                return;
            }
            try {
                await connectToServer();
                const result = await ipcClient!.call<McpRequestResult>("mcp.request", {
                    sessionId: sessionId!,
                    line: line,
                });
                lastHandle = result.state.lastHandle;
                joinedAgentIds = result.state.joinedAgentIds;
                toldToRecord = result.state.toldToRecord;
                for(const response of result.responses) {
                    writeLine(response);
                }
                return;
            }
            catch(ex) {
                lastError = ex;
                if(ex instanceof IpcDisconnectedError || ipcClient == null || ipcClient.isConnected() == false) {
                    if(ipcClient != null) {
                        ipcClient.close();
                        ipcClient = null;
                    }
                    _logger.warn("IPC disconnected during MCP request; reconnecting to concos server");
                    continue;
                }
                break;
            }
        }
        _logger.error(lastError, "MCP request over IPC failed");
    };

    let queue: Promise<void> = Promise.resolve();
    const enqueueLine = (line: string): void => {
        queue = queue.then(() => processLine(line)).catch((ex) => {
            _logger.error(ex, "queued MCP line failed");
        });
    };

    const onData = (chunk: string): void => {
        stdinBuffer += chunk;
        for(let end = stdinBuffer.indexOf("\n"); end >= 0; end = stdinBuffer.indexOf("\n")) {
            const line = stdinBuffer.slice(0, end).replace(/\r$/, "");
            stdinBuffer = stdinBuffer.slice(end + 1);
            if(line.trim() == "") {
                continue;
            }
            if(forward == null) {
                maybeTakeOver();
            }
            if(forward != null) {
                forward(line);
                continue;
            }
            enqueueLine(line);
        }
    };

    const maybeTakeOver = (): void => {
        if(takingOver == true || retired == true || shuttingDown == true) {
            return;
        }
        const version = installed.read();
        if(version == null || initializeParams == null || skippedVersions.has(version) == true || compareVersions(version, CONCOS_VERSION) <= 0) {
            return;
        }
        takingOver = true;
        const held: string[] = [];
        forward = (line) => held.push(line);
        let released = false;
        const state: HandoffState = {
            lastHandle: lastHandle,
            joinedAgentIds: [...joinedAgentIds],
            toldToRecord: [...toldToRecord],
            clientPid: clientPid,
            version: version,
            fromVersion: CONCOS_VERSION,
            clientInstructions: seenInstructions ?? undefined,
        };
        loadTakeover(process.argv[1], version).then((takeOver) => takeOver({
            protocol: 1,
            state: state,
            initializeParams: initializeParams!,
            release: () => {
                released = true;
                clearInterval(takeoverCheckTimer);
                process.stdin.off("data", onData);
                process.stdin.off("end", onStdinEnd);
                process.stdin.off("close", onStdinClose);
                process.off("SIGINT", onInterrupt);
                process.off("SIGTERM", onTerminate);
                const partial = stdinBuffer;
                stdinBuffer = "";
                return { held: held.splice(0), partial: partial };
            },
        })).then(() => {
            if(released == false) {
                throw new Error("it returned without taking the client");
            }
            retired = true;
            if(ipcClient != null) {
                ipcClient.close();
                ipcClient = null;
            }
        }).catch((ex: unknown) => {
            takingOver = false;
            skippedVersions.add(version);
            if(released == true) {
                _logger.error(ex, `concos ${version} failed after taking the client over; ending the bridge`);
                process.exit(1);
            }
            _logger.warn(`kept the client: concos ${version} could not take over: ${ex instanceof Error ? ex.message : String(ex)}`);
            forward = null;
            for(const line of held.splice(0)) {
                enqueueLine(line);
            }
        });
    };

    const fromOlder = takeover?.release() ?? { held: [], partial: "" };
    stdinBuffer = fromOlder.partial;

    const takeoverCheckTimer = setInterval(maybeTakeOver, HEARTBEAT_INTERVAL_MS);
    takeoverCheckTimer.unref();

    const shutdown = (reason: string): void => {
        if(shuttingDown == true || retired == true) {
            return;
        }
        shuttingDown = true;
        setTimeout(() => process.exit(0), SHUTDOWN_DEADLINE_MS).unref();
        _logger.info(`shutting down: ${reason}`);
        clearInterval(takeoverCheckTimer);
        process.stdin.off("data", onData);
        const activeClient = ipcClient;
        const activeSessionId = sessionId;
        ipcClient = null;
        if(activeClient != null && activeClient.isConnected() == true && activeSessionId != null) {
            activeClient.call("mcp.close", { sessionId: activeSessionId }, { timeoutMs: 1000 })
                .catch(() => undefined)
                .finally(() => {
                    activeClient.close();
                    process.exit(0);
                });
            return;
        }
        activeClient?.close();
        process.exit(0);
    };

    process.stdin.on("end", onStdinEnd);
    process.stdin.on("close", onStdinClose);
    process.on("SIGINT", onInterrupt);
    process.on("SIGTERM", onTerminate);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", onData);

    let origin = "";
    if(takeover != null) {
        origin = ` (took over from concos ${takeover.state.fromVersion ?? "an older version"} in this process)`;
    }
    else if(handoff != null) {
        origin = " (took over from an older bridge)";
    }
    _logger.info(`concos ${CONCOS_VERSION} bridge ready${origin}`);

    if(takeover != null) {
        for(const line of fromOlder.held) {
            enqueueLine(line);
        }
        writeLine(JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }));
    }
}

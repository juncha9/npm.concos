import { HEARTBEAT_INTERVAL_MS } from "../../_defs";
import { $logger } from "../../_libs/logger";
import { resolveDataDirectory } from "../../_libs/paths";
import { compareVersions, CONCOS_VERSION } from "../../_libs/version";
import { clientPidFromEnvironment, HOST_ADAPTERS } from "../hooks/adapters";
import { codexThreadOf } from "../hooks/adapters/codex";
import { describeWake } from "../hooks/notices";
import { recordWakeFailure } from "../hooks/wake-failures";
import { isRunning } from "../hooks/watch";
import { openDatabase } from "../store/database";
import { RoomStore } from "../store/room-store";
import { InstalledVersion, loadTakeover, readHandoff } from "./handoff";
import { InstructionsUpdate } from "./instructions-update";
import type { HandoffState, TakeoverInput } from "./handoff";
import { serveStdio } from "./stdio-server";
import { createRoomTools, SERVER_INSTRUCTIONS } from "./room-tools";
import type { ToolSession } from "./room-tools";
import type { StdioServer } from "./stdio-server";

const SHUTDOWN_DEADLINE_MS = 3000;
/** Hosts whose sessions can be woken from outside (Codex): any MCP server wakes them when no watch did. */
const WAKE_HOSTS = HOST_ADAPTERS.filter((adapter) => adapter.deliverWake != null);

/**
 * Serves the MCP tools over stdio until the client goes away.
 * The bridge opens the shared SQLite file directly; there is no shared server process.
 * `takeover`: an older bridge loaded this code into its own process to hand its client over.
 */
export async function runBridge(options: { takeover?: TakeoverInput } = {}): Promise<void> {
    let _logger = $logger.child({ context: "bridge", pid: process.pid });
    const dataDirectory = resolveDataDirectory();
    _logger = _logger.child({ data_directory: dataDirectory });
    const database = await openDatabase(dataDirectory);
    const store = new RoomStore(database);
    store.outsideWakeHosts = WAKE_HOSTS.map((adapter) => adapter.id);

    // an older bridge that loaded this code, or (before 0.1.19) started this process, carries its state
    const takeover = options.takeover;
    const handoff = takeover?.state ?? readHandoff();
    // A client reads the instructions once, at its initialize; after a hand-over that went to an
    // older bridge, and only bridges from 0.1.19 on say what they were. Changed or unknown ones go
    // with the next tool result, once (2026-10-29 user decision; the class is X:CONCOS02's).
    let seenInstructions: string | null = SERVER_INSTRUCTIONS;
    if(handoff != null) {
        seenInstructions = handoff.clientInstructions ?? null;
    }
    const instructionsUpdate = new InstructionsUpdate({
        current: SERVER_INSTRUCTIONS, version: CONCOS_VERSION, seen: seenInstructions, fromVersion: handoff?.fromVersion ?? null,
    });
    const joinedAgentIds = new Set<string>(handoff?.joinedAgentIds ?? []);
    /** Agents whose first answer through this bridge already carried `record_in_docs`. */
    const agentsToldToRecord = new Set<string>(handoff?.toldToRecord ?? []);
    const session: ToolSession = {
        lastHandle: handoff?.lastHandle ?? null, callThread: null, joinedAgentIds: joinedAgentIds, agentsToldToRecord: agentsToldToRecord,
        takeInstructionsUpdate: () => instructionsUpdate.take(), logger: _logger,
    };
    const { tools, runners } = createRoomTools(store, session);

    // the client this server runs under: the id it names in the environment, else the parent
    let clientPid = handoff?.clientPid ?? process.ppid;
    for(const adapter of HOST_ADAPTERS) {
        const named = clientPidFromEnvironment(adapter);
        if(named != null) {
            clientPid = named;
            break;
        }
    }

    // A newer concos installed under this running bridge takes its client over, so agents run the
    // installed version without their sessions restarting (2026-10-28 user request). From 0.1.19 it
    // is loaded into this process rather than started as another (2026-10-29 user decision).
    const installed = new InstalledVersion(process.argv[1]);
    let server: StdioServer | null = null;
    let takingOver = false;
    /** Newer code answers the client in this process now; this bridge does nothing more. */
    let retired = false;
    // the version this bridge was handed, and one that failed to take over: neither is tried again
    const skippedVersions = new Set<string>(handoff == null ? [] : [handoff.version]);
    let shuttingDown = false;
    // process listeners, named so a bridge handing over can take them off
    const onStdinEnd = (): void => shutdown("stdin ended");
    const onStdinClose = (): void => shutdown("stdin closed");
    const onInterrupt = (): void => shutdown("SIGINT");
    const onTerminate = (): void => shutdown("SIGTERM");
    /**
     * Flow:
     *  1) Hold the client's lines; load the installed version's takeover entry into this process
     *  2) The newer bridge gets ready, then asks this one to let go: stdin, timers, process
     *     listeners, the held lines and an unfinished line all pass to it at once
     *  3) Done: this bridge closes its database and retires. Failed before letting go: it answers
     *     the held lines itself and goes on. Failed after: neither can answer, so the process ends
     */
    const maybeTakeOver = (): void => {
        if(server == null || takingOver == true || retired == true || shuttingDown == true) {
            return;
        }
        const version = installed.read();
        const initializeParams = server.initializeParams();
        if(version == null || initializeParams == null || skippedVersions.has(version) == true || compareVersions(version, CONCOS_VERSION) <= 0) {
            return;
        }
        // (1) Hold and load
        takingOver = true;
        const current = server;
        const held: string[] = [];
        current.handOver((line) => held.push(line));
        let released = false;
        const state: HandoffState = {
            lastHandle: session.lastHandle, joinedAgentIds: [...joinedAgentIds], toldToRecord: [...agentsToldToRecord], clientPid, version,
            fromVersion: CONCOS_VERSION, clientInstructions: instructionsUpdate.seen(),
        };
        loadTakeover(process.argv[1], version).then((takeOver) => takeOver({
            protocol: 1,
            state: state,
            initializeParams: initializeParams,
            // (2) Let go
            release: () => {
                released = true;
                clearInterval(heartbeatTimer);
                process.stdin.off("end", onStdinEnd);
                process.stdin.off("close", onStdinClose);
                process.off("SIGINT", onInterrupt);
                process.off("SIGTERM", onTerminate);
                return { held: held.splice(0), partial: current.release() };
            },
        })).then(() => {
            // newer code that returned without taking the client would leave its lines held for good
            if(released == false) {
                throw new Error("it returned without taking the client");
            }
            // (3) Retire
            retired = true;
            try {
                database.close();
            }
            catch(ex) {
                _logger.error(ex, "closing the database after the takeover failed");
            }
        }).catch((ex: unknown) => {
            takingOver = false;
            skippedVersions.add(version);
            if(released == true) {
                _logger.error(ex, `concos ${version} failed after taking the client over; ending the bridge`);
                process.exit(1);
            }
            _logger.warn(`kept the client: concos ${version} could not take over: ${ex instanceof Error ? ex.message : String(ex)}`);
            current.takeBack();
            for(const line of held.splice(0)) {
                current.receive(line);
            }
        });
    };

    const beat = (): void => {
        maybeTakeOver();
        if(takingOver == true || retired == true) {
            return;
        }
        try {
            // the version shows on the board, so a session still on an older concos can be found
            store.heartbeat([...joinedAgentIds], CONCOS_VERSION);
            // its client's hook cards too, before their models join; a client gone keeps nothing online
            if(isRunning(clientPid) == true) {
                store.keepAliveForClient(clientPid, CONCOS_VERSION);
            }
            // every running bridge sweeps on its heartbeat, so residue is cleared while anyone is connected
            const removed = store.cleanUp();
            if(removed.messages + removed.agents + removed.checkpoints + removed.workspaces + removed.tasks > 0) {
                _logger.debug(`cleaned up ${JSON.stringify(removed)}`);
            }
        }
        catch(ex) {
            _logger.error(ex, "heartbeat or clean-up failed");
        }
        // a turn that fails ends without the Stop hook, so no watch wakes the session. Every MCP
        // server wakes any online session left so once a message has waited too long, and one no
        // hook bound as soon as a message comes, not only the ones joined through it: one server
        // of this version covers the machine (2026-10-27)
        const hosts = WAKE_HOSTS.map((adapter) => adapter.id);
        let candidates: string[] = [];
        try {
            candidates = store.fallbackWakeCandidates(hosts);
        }
        catch(ex) {
            _logger.error(ex, "fallback wake check failed");
        }
        for(const agentId of candidates) {
            try {
                const wake = store.fallbackWake(agentId, hosts);
                if(wake == null) {
                    continue;
                }
                const adapter = WAKE_HOSTS.find((item) => item.id == wake.host);
                const line = describeWake(wake.notices, wake.unread, adapter?.wakeCarries);
                adapter?.deliverWake?.(wake.sessionId, line.text).then(() => {
                    store.markDelivered(agentId, line.delivered);
                }, (ex) => {
                    _logger.error(ex, "fallback wake was not delivered");
                    recordWakeFailure("fallback", agentId, ex);
                    store.undoWake(agentId, wake.notices);
                }).catch((ex) => {
                    _logger.error(ex, "fallback wake record failed");
                });
            }
            catch(ex) {
                _logger.error(ex, "fallback wake check failed");
            }
        }
    };
    // from here on this bridge takes stdin, timers and process listeners; code taking over in this
    // process gets them from the older bridge only now, when nothing above can fail any more
    const fromOlder = takeover?.release() ?? { held: [], partial: "" };
    let heartbeatTimer = setInterval(beat, HEARTBEAT_INTERVAL_MS);
    heartbeatTimer.unref();
    // the board shows the version this bridge runs at once, not a minute after it took a client over;
    // nothing here may fail once an older bridge let go, so a busy database waits for the next beat
    if(handoff != null) {
        try {
            store.heartbeat([...joinedAgentIds], CONCOS_VERSION);
        }
        catch(ex) {
            _logger.error(ex, "first heartbeat after the takeover failed");
        }
    }

    const shutdown = (reason: string): void => {
        if(shuttingDown == true) {
            return;
        }
        shuttingDown = true;
        // exits even if closing hangs; the timer must not itself keep the process alive
        setTimeout(() => process.exit(0), SHUTDOWN_DEADLINE_MS).unref();
        _logger.info(`shutting down: ${reason}`);
        clearInterval(heartbeatTimer);
        try {
            store.disconnect([...joinedAgentIds]);
            database.close();
        }
        catch(ex) {
            _logger.error(ex, "shutdown cleanup failed");
        }
        process.exit(0);
    };
    // stdin ending is the one exit signal every client sends, by dying if not deliberately
    process.stdin.on("end", onStdinEnd);
    process.stdin.on("close", onStdinClose);
    process.on("SIGINT", onInterrupt);
    process.on("SIGTERM", onTerminate);

    server = serveStdio({
        name: "concos",
        version: CONCOS_VERSION,
        instructions: SERVER_INSTRUCTIONS,
        tools: tools,
        callTool: (name, values, meta) => {
            const run = runners.get(name);
            if(run == null) {
                throw new Error(`tool ${name} is listed without a runner`);
            }
            session.callThread = codexThreadOf(meta);
            return run(values);
        },
        logger: _logger,
        // a request is the moment a newer install matters; idle bridges check on their heartbeat
        beforeLine: maybeTakeOver,
        initialized: takeover?.initializeParams,
        partial: fromOlder.partial,
    });
    let origin = "";
    if(takeover != null) {
        origin = ` (took over from concos ${takeover.state.fromVersion ?? "an older version"} in this process)`;
    }
    else if(handoff != null) {
        origin = " (took over from an older bridge)";
    }
    _logger.info(`concos ${CONCOS_VERSION} bridge ready${origin}`);
    if(takeover != null) {
        // what the client sent while this code got ready, then: the tools may read differently now
        for(const line of fromOlder.held) {
            server.receive(line);
        }
        server.writeLine(JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }));
    }
}

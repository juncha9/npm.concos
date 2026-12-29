import path from "node:path";
import { HEARTBEAT_INTERVAL_MS, SHARED_HOME_NAME } from "../../_defs";
import { $logger } from "../../_libs/logger";
import { resolveDataDirectory } from "../../_libs/paths";
import { CONCOS_VERSION } from "../../_libs/version";
import { inspectWake } from "../cli/setup";
import { openUrlInBrowser } from "../cli/web-command";
import { createDocsTools, DOCS_INSTRUCTIONS } from "../docs/docs-tools";
import { WorkspaceDocsManager } from "../docs/workspace-docs";
import { getHostAdapter, HOST_ADAPTERS } from "../hooks/adapters";
import { processHook } from "../hooks/handler";
import type { HookEvent, HostAdapter } from "../hooks/types";
import { InstalledVersion } from "../mcp/handoff";
import type { ToolDefinition } from "../mcp/stdio-server";
import { SecretPromptHub } from "../secrets/prompt-hub";
import { createSecretsTools, SECRETS_INSTRUCTIONS } from "../secrets/secrets-tools";
import { openDatabase } from "../store/database";
import { ProposalStore } from "../proposals/proposal-store";
import { RoomStore } from "../store/room-store";
import { createWebUiServer } from "../web/http-server";
import { BoardService } from "./board-service";
import type {
    BoardActionName,
    ConcosSettings,
    HookEventPayload,
    HookEventResponse,
    IpcRequest,
    ServerInfo,
    WakeWaitAgentPayload,
    WakeWaitPayload,
    WebUiHandle,
    WebUiRuntime,
} from "./contracts";
import { EventBus } from "./event-bus";
import { IpcServer } from "./ipc-server";
import type { IpcConnectionContext } from "./ipc-server";
import { ensureServerRunning, removeServerPid, writeServerPid } from "./lifecycle";
import { eventKindForTool, McpRouter } from "./mcp-router";
import type { McpExtraModuleProvider, McpOpenInput, McpRequestInput, McpToolRunner } from "./mcp-router";
import { resolveIpcEndpoint } from "./ipc-protocol";
import { runsVersion, SelfReplacer } from "./self-replace";
import type { SelfReplacerOptions } from "./self-replace";
import { loadSettings } from "./settings";
import { WakeHub } from "./wake-hub";
import { leaveWebSessions, takeWebSessions } from "./web-session-handover";

const DIRECT_WAKE_HOSTS = HOST_ADAPTERS.filter((adapter) => adapter.deliverWake != null);

export const DEFAULT_WEB_UI_PORT = 41270;

const DEFAULT_WEB_UI_RUNTIME: WebUiRuntime = {
    async start(backend, settings, sessionHashes) {
        let server;
        if(settings.webUi.port === 0) {
            try {
                server = await createWebUiServer({
                    backend: backend,
                    port: DEFAULT_WEB_UI_PORT,
                    sessionHashes: sessionHashes,
                });
            }
            catch(ex) {
                if((ex as NodeJS.ErrnoException)?.code !== "EADDRINUSE") {
                    throw ex;
                }
                server = await createWebUiServer({
                    backend: backend,
                    port: 0,
                    sessionHashes: sessionHashes,
                });
            }
        }
        else {
            server = await createWebUiServer({
                backend: backend,
                port: settings.webUi.port,
                sessionHashes: sessionHashes,
            });
        }
        return {
            url: server.url,
            connectedClientCount: () => server.connectedClientCount(),
            issueTicket: () => server.issueTicket(),
            sessionHashes: () => server.sessionHashes(),
            stop: () => server.close(),
        };
    },
};

function wakeRegistered(adapter: HostAdapter): boolean {
    try {
        return inspectWake({ host: adapter.id });
    }
    catch {
        return false;
    }
}

function makeCodedError(code: string, message: string): Error & { code: string } {
    const error = new Error(message) as Error & { code: string };
    error.code = code;
    return error;
}

export interface ServerDaemonOptions {
    dataDirectory?: string;
    homeDirectory?: string;
    webUiRuntime?: WebUiRuntime;
    openWebUiBrowser?: (url: string) => boolean;
    openFallbackBrowser?: (url: string) => Promise<boolean>;
    wakeIdleMs?: number;
    wakeWatchMs?: number;
    wakeKeepAliveMs?: number;
    heartbeatMs?: number;
    onShutdown?: () => void;
    onRestart?: () => Promise<void>;
    /** Set for a server that gives way to a newer install by itself (`concos server run`). */
    selfReplace?: Pick<SelfReplacerOptions, "installed" | "verify"> & { checkMs?: number };
}

export interface ServerDaemon {
    readonly endpoint: string;
    readonly dataDirectory: string;
    readonly eventBus: EventBus;
    readonly wakeHub: WakeHub;
    readonly mcpRouter: McpRouter;
    readonly boardService: BoardService;
    readonly docsManager: WorkspaceDocsManager;
    readonly secretPromptHub: SecretPromptHub;
    getServerInfo(): ServerInfo;
    reloadSettings(): Promise<ServerInfo>;
    close(): Promise<void>;
}

/**
 * Starts the single concos server in the current process:
 * - Owns the single SQLite connection (`RoomStore`)
 * - Listens on Named Pipe (Windows) or Unix Domain Socket (POSIX); zero TCP ports by default
 * - Hosts `McpRouter`, `WakeHub`, `BoardService`, and an optional `WebUiRuntime` slot
 */
export async function startServerDaemon(options: ServerDaemonOptions = {}): Promise<ServerDaemon> {
    const dataDirectory = options.dataDirectory ?? resolveDataDirectory();
    const endpoint = resolveIpcEndpoint(dataDirectory);
    const startedAt = new Date().toISOString();
    const logger = $logger.child({ context: "server", pid: process.pid, data_directory: dataDirectory });

    const database = await openDatabase(dataDirectory);
    const store = new RoomStore(database);
    store.outsideWakeHosts = DIRECT_WAKE_HOSTS.map((adapter) => adapter.id);
    const proposals = new ProposalStore(database, store, dataDirectory);

    let settings: ConcosSettings = loadSettings(dataDirectory);
    let webUiHandle: WebUiHandle | null = null;
    let closed = false;
    let replacer: SelfReplacer | null = null;
    let handedSessions = takeWebSessions(dataDirectory);

    const getServerInfo = (): ServerInfo => ({
        version: CONCOS_VERSION,
        pid: process.pid,
        startedAt: startedAt,
        dataDirectory: dataDirectory,
        ipcEndpoint: endpoint,
        webUi: {
            enabled: settings.webUi.enabled && webUiHandle != null,
            url: webUiHandle?.url ?? null,
        },
        newerVersion: replacer?.newerVersion() ?? null,
    });

    const eventBus = new EventBus();
    const wakeHub = new WakeHub(store, eventBus, {
        idleMs: options.wakeIdleMs,
        watchMs: options.wakeWatchMs,
        keepAliveMs: options.wakeKeepAliveMs,
    });
    const docsManager = new WorkspaceDocsManager(dataDirectory);
    let boardServiceRef: BoardService | null = null;
    const secretPromptHub = new SecretPromptHub({
        eventBus: eventBus,
        isWebUiActive: () => settings.webUi.enabled == true && webUiHandle != null,
        hasConnectedWebClients: () => (webUiHandle?.connectedClientCount?.() ?? 0) > 0,
        openWebUi: async () => {
            if(webUiHandle == null) {
                return { opened: false };
            }
            const issued = webUiHandle.issueTicket();
            const opener = options.openWebUiBrowser ?? openUrlInBrowser;
            const opened = opener(issued.url);
            return { opened: opened, url: issued.url };
        },
        openFallbackBrowser: options.openFallbackBrowser,
        onSaved: (saved) => {
            if(saved.agentId == null || boardServiceRef == null) {
                return;
            }
            try {
                boardServiceRef.sendMessage({
                    to: [saved.agentId],
                    kind: "notice",
                    text: `Secret saved: ${saved.file} · ${saved.key} (written directly to file; value is never shown in chat).`,
                    topics: ["secret_saved"],
                });
            }
            catch(ex) {
                logger.warn(`wake-on-save notice failed for ${saved.agentId}: ${String(ex)}`);
            }
        },
    });

    const extraModules: McpExtraModuleProvider = {
        getTools: (context) => {
            const tools: ToolDefinition[] = [];
            const runners = new Map<string, McpToolRunner>();
            if(settings.modules.docs.enabled == true) {
                const docsBundle = createDocsTools({
                    manager: docsManager,
                    resolveWorkspace: () => context.resolveWorkspaceRoot(),
                    getSettings: () => settings,
                });
                tools.push(...docsBundle.tools);
                for(const [name, runner] of docsBundle.runners) {
                    runners.set(name, runner);
                }
            }
            if(settings.modules.secrets.enabled == true) {
                const secretsBundle = createSecretsTools({
                    promptHub: secretPromptHub,
                    resolveWorkspaceRoot: () => context.resolveWorkspaceRoot(),
                    resolveRequester: () => context.resolveRequester(),
                });
                for(const entry of secretsBundle.tools) {
                    tools.push(entry.definition);
                    runners.set(entry.definition.name, entry.runner);
                }
            }
            return { tools: tools, runners: runners };
        },
        getInstructions: () => {
            const list: string[] = [];
            if(settings.modules.docs.enabled == true) {
                list.push(DOCS_INSTRUCTIONS);
            }
            if(settings.modules.secrets.enabled == true) {
                list.push(SECRETS_INSTRUCTIONS);
            }
            return list;
        },
    };

    const mcpRouter = new McpRouter(store, eventBus, extraModules, {
        store: proposals,
        consoleOpen: () => webUiHandle != null,
    }, path.join(dataDirectory, SHARED_HOME_NAME));
    let closeDaemon: (restarting?: boolean) => Promise<void> = async () => undefined;
    let reloadSettingsFn: () => Promise<ServerInfo> = async () => getServerInfo();

    const restart = async (): Promise<void> => {
        if(options.onRestart != null) {
            await options.onRestart();
            return;
        }
        await closeDaemon(true);
        await ensureServerRunning({ dataDirectory: dataDirectory });
    };

    const boardService = new BoardService(store, eventBus, getServerInfo, {
        homeDirectory: options.homeDirectory,
        docsManager: docsManager,
        secretPromptHub: secretPromptHub,
        proposals: proposals,
        reloadSettings: () => reloadSettingsFn(),
        stopServer: () => closeDaemon(),
        restartServer: () => restart(),
    });
    boardServiceRef = boardService;

    const applyWebUiSettings = async (next: ConcosSettings): Promise<void> => {
        const runtime = options.webUiRuntime ?? DEFAULT_WEB_UI_RUNTIME;
        const shouldRun = next.webUi.enabled == true;
        if(shouldRun == false) {
            if(webUiHandle != null) {
                const old = webUiHandle;
                webUiHandle = null;
                await old.stop();
            }
            return;
        }
        const portChanged = settings.webUi.port != next.webUi.port;
        if(webUiHandle != null && portChanged == false) {
            return;
        }
        if(webUiHandle != null) {
            const old = webUiHandle;
            webUiHandle = null;
            await old.stop();
        }
        webUiHandle = await runtime.start(boardService, next, handedSessions);
        handedSessions = [];
    };

    const handleHookEvent = async (payload: HookEventPayload): Promise<HookEventResponse> => {
        const adapter = getHostAdapter(payload.host);
        const kind = payload.kind;
        const normalized = adapter.normalize(kind, payload.raw);
        if(normalized == null) {
            return { output: adapter.output(kind) };
        }

        const hookEvent: HookEvent = { ...normalized, client: adapter.label };
        const promptEvent = adapter.registrations.find((item) => item.kind == "prompt")?.event;
        if(kind == "prompt" && adapter.wake?.some((item) => item.event == promptEvent) == true) {
            hookEvent.keepsWatch = true;
        }
        if(kind == "session-start" && adapter.cardAtFirstPrompt == true) {
            hookEvent.defersCard = true;
        }
        if(payload.clientPid != null) {
            hookEvent.clientPid = payload.clientPid;
        }
        if(kind == "turn-end" && adapter.contextSize != null) {
            const size = adapter.contextSize(hookEvent);
            if(size != null) {
                hookEvent.context = size;
            }
        }

        const result = processHook(store, hookEvent);
        let output: Record<string, unknown>;
        let continueReason = result?.continueReason;
        if(result?.continueReason != null && adapter.continueTurn != null) {
            output = adapter.continueTurn(result.continueReason);
            if(result.delivered != null) {
                store.markDelivered(result.delivered.agentId, result.delivered.messageIds);
            }
        }
        else if(
            result?.needsBackgroundWakeAgentId != null
            && adapter.backgroundWaitWake != null
            && adapter.continueTurn != null
            && wakeHub.hasActiveWaiter(result.needsBackgroundWakeAgentId) == false
        ) {
            const agentId = result.needsBackgroundWakeAgentId;
            const command = adapter.backgroundWaitWake.sessionIdEnv != null
                ? "concos wait-wake"
                : `concos wait-wake --agent ${agentId}`;
            continueReason = `concos: no background wait-wake is running for this session. Start \`${command}\` in the background before ending your turn so arriving messages wake you automatically.`;
            output = adapter.continueTurn(continueReason);
        }
        else {
            output = adapter.output(kind, result?.context);
        }

        eventBus.emit("agents");
        if(result?.delivered != null) {
            eventBus.emit("messages");
        }

        // Direct-wake hosts (Codex) are watched inside the server without spawning any child process
        if(adapter.wake != null && adapter.deliverWake != null) {
            if(kind == "turn-end") {
                wakeHub.scheduleDirectWake(adapter, normalized);
            }
            else if(kind == "session-start" && wakeRegistered(adapter) == true) {
                wakeHub.scheduleDirectWake(adapter, normalized);
            }
        }

        return { output: output, continueReason: continueReason };
    };

    const handleRequest = async (request: IpcRequest, context: IpcConnectionContext): Promise<unknown> => {
        switch(request.type) {
            case "server.ping":
                return getServerInfo();
            case "server.shutdown": {
                const restarting = (request.payload as { restarting?: unknown } | undefined)?.restarting == true;
                setImmediate(() => {
                    void closeDaemon(restarting);
                });
                return { stopping: true };
            }
            case "server.reload_settings":
                return reloadSettings();
            case "mcp.open": {
                const input = (request.payload ?? {}) as McpOpenInput;
                const opened = mcpRouter.openSession(input);
                context.onClose(() => {
                    mcpRouter.closeSession(opened.sessionId);
                });
                return opened;
            }
            case "mcp.request": {
                const input = request.payload as McpRequestInput;
                return mcpRouter.handleRequest(input);
            }
            case "mcp.close": {
                const payload = request.payload as { sessionId?: string } | undefined;
                if(payload?.sessionId != null) {
                    mcpRouter.closeSession(payload.sessionId);
                }
                return { closed: true };
            }
            case "hook.event":
                return handleHookEvent(request.payload as HookEventPayload);
            case "wake.wait":
                return wakeHub.waitForWake(request.payload as WakeWaitPayload, context.abortSignal);
            case "wake.wait_agent":
                return wakeHub.waitForAgentWake(request.payload as WakeWaitAgentPayload, context.abortSignal);
            case "board.subscribe": {
                context.boardSubscribed = true;
                return { subscribed: true, seq: eventBus.currentSeq };
            }
            case "board.unsubscribe": {
                context.boardSubscribed = false;
                return { subscribed: false };
            }
            case "board.changed": {
                // `concos tool` writes the database itself, so an open console would not notice
                const kind = eventKindForTool((request.payload as { tool?: string } | undefined)?.tool ?? "");
                if(kind != null) {
                    eventBus.emit(kind);
                }
                return { announced: kind != null };
            }
            case "board.call": {
                const payload = (request.payload ?? {}) as { action: BoardActionName; params?: Record<string, unknown> };
                return boardService.handleCall(payload.action, payload.params ?? {});
            }
            case "web.issue_ticket": {
                if(webUiHandle == null) {
                    throw makeCodedError("WEB_UI_DISABLED", "Web UI is disabled in concos settings");
                }
                return webUiHandle.issueTicket();
            }
            default:
                throw makeCodedError("UNKNOWN_REQUEST", `Unknown IPC request type: ${String(request.type)}`);
        }
    };

    const ipcServer = new IpcServer(endpoint, handleRequest);
    const unsubscribeBroadcast = eventBus.subscribe((event) => {
        ipcServer.broadcastBoardEvent(event);
    });

    const reloadSettings = async (): Promise<ServerInfo> => {
        const next = loadSettings(dataDirectory);
        await applyWebUiSettings(next);
        settings = next;
        eventBus.emit("settings");
        return getServerInfo();
    };
    reloadSettingsFn = reloadSettings;

    try {
        await ipcServer.listen();
        await applyWebUiSettings(settings);
    }
    catch(ex) {
        unsubscribeBroadcast();
        wakeHub.close();
        docsManager.close();
        await secretPromptHub.close().catch(() => undefined);
        await ipcServer.close().catch(() => undefined);
        database.close();
        throw ex;
    }

    writeServerPid(dataDirectory, {
        pid: process.pid,
        version: CONCOS_VERSION,
        startedAt: startedAt,
        endpoint: endpoint,
    });

    const heartbeatTimer = setInterval(() => {
        mcpRouter.heartbeatAll();
        wakeHub.sweepFallbackWakes();
    }, options.heartbeatMs ?? HEARTBEAT_INTERVAL_MS);
    heartbeatTimer.unref();

    let replaceTimer: NodeJS.Timeout | null = null;
    if(options.selfReplace != null) {
        const active = new SelfReplacer({
            installed: options.selfReplace.installed,
            verify: options.selfReplace.verify,
            // every open wait is one of the unanswered requests
            isQuiet: () => closed == false
                && wakeHub.blocksRestart == false
                && ipcServer.unansweredCount <= wakeHub.activeWaiterCount
                && ipcServer.isSending == false
                && secretPromptHub.listPending().length == 0,
            replace: restart,
            onFound: () => eventBus.emit("settings"),
        });
        replacer = active;
        replaceTimer = setInterval(() => {
            void active.check();
        }, options.selfReplace.checkMs ?? HEARTBEAT_INTERVAL_MS);
        replaceTimer.unref();
    }

    closeDaemon = async (restarting = false): Promise<void> => {
        if(closed == true) {
            return;
        }
        closed = true;
        clearInterval(heartbeatTimer);
        if(replaceTimer != null) {
            clearInterval(replaceTimer);
        }
        unsubscribeBroadcast();
        wakeHub.close(restarting);
        docsManager.close();
        await secretPromptHub.close().catch((ex) => {
            logger.error(ex, "closing secret prompt hub failed");
        });
        if(webUiHandle != null) {
            const handle = webUiHandle;
            webUiHandle = null;
            if(restarting == true) {
                try {
                    leaveWebSessions(dataDirectory, handle.sessionHashes?.() ?? []);
                }
                catch(ex) {
                    logger.warn(`signed-in browsers were not handed over: ${String(ex)}`);
                }
            }
            await handle.stop().catch((ex) => {
                logger.error(ex, "stopping web UI failed");
            });
        }
        await ipcServer.close().catch((ex) => {
            logger.error(ex, "closing IPC server failed");
        });
        removeServerPid(dataDirectory, process.pid);
        try {
            database.close();
        }
        catch(ex) {
            logger.error(ex, "closing database failed");
        }
        options.onShutdown?.();
    };

    logger.info(`concos server ${CONCOS_VERSION} listening on ${endpoint}`);

    return {
        endpoint: endpoint,
        dataDirectory: dataDirectory,
        eventBus: eventBus,
        wakeHub: wakeHub,
        mcpRouter: mcpRouter,
        boardService: boardService,
        docsManager: docsManager,
        secretPromptHub: secretPromptHub,
        getServerInfo: getServerInfo,
        reloadSettings: reloadSettings,
        close: () => closeDaemon(),
    };
}

/**
 * Runs the concos server in the foreground until `server.shutdown`, SIGINT, or SIGTERM.
 */
export async function runServerForeground(options: ServerDaemonOptions = {}): Promise<void> {
    let resolveExit: (() => void) | null = null;
    const exited = new Promise<void>((resolve) => {
        resolveExit = resolve;
    });

    const cliPath = process.argv[1];
    const daemon = await startServerDaemon({
        selfReplace: {
            installed: new InstalledVersion(cliPath),
            verify: (version) => runsVersion(cliPath, version),
        },
        ...options,
        onShutdown: () => {
            options.onShutdown?.();
            resolveExit?.();
        },
    });

    const shutdown = (): void => {
        void daemon.close();
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);

    try {
        await exited;
    }
    finally {
        process.off("SIGINT", shutdown);
        process.off("SIGTERM", shutdown);
    }
}

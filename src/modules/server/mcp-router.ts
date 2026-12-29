import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SHARED_HOME_NAME } from "../../_defs";
import { $logger } from "../../_libs/logger";
import { resolveDataDirectory } from "../../_libs/paths";
import { CONCOS_VERSION } from "../../_libs/version";
import { codexThreadOf } from "../hooks/adapters/codex";
import { isRunning } from "../hooks/watch";
import { InstructionsUpdate } from "../mcp/instructions-update";
import { createRoomTools, SERVER_INSTRUCTIONS, SHARED_INSTRUCTIONS } from "../mcp/room-tools";
import type { ProposalToolContext, ToolSession } from "../mcp/room-tools";
import type { ToolDefinition, ToolResult } from "../mcp/stdio-server";
import { checkArguments } from "../mcp/tool-schema";
import type { RoomStore } from "../store/room-store";
import type { BoardChangeKind } from "./contracts";
import type { EventBus } from "./event-bus";

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05", "2024-10-07"];
const METHOD_NOT_FOUND = -32601;
const INTERNAL_ERROR = -32603;

/**
 * What a session was opened with, kept in its id: concos-shim hands back the id it was given but not
 * the server it had, so without this a new server cannot tell that the client holds an older tool
 * list and older instructions.
 */
function sessionMark(instructions: string): string {
    return `${CONCOS_VERSION}~${crypto.createHash("sha256").update(instructions).digest("hex").slice(0, 8)}`;
}

export interface McpSessionSnapshot {
    lastHandle: string | null;
    joinedAgentIds: string[];
    toldToRecord: string[];
}

export type McpToolRunner = (values: Record<string, unknown>) => ToolResult | Promise<ToolResult>;

export interface McpSessionContext {
    readonly sessionId: string;
    readonly cwd: string | null;
    readonly session: ToolSession;
    resolveWorkspaceRoot(): string | null;
    resolveRequester(): { agentId: string | null; agentName: string | null };
}

export interface McpExtraModuleProvider {
    getTools(context: McpSessionContext): { tools: ToolDefinition[]; runners: Map<string, McpToolRunner> };
    getInstructions(): string[];
}

export interface McpOpenInput {
    clientPid?: number;
    cwd?: string | null;
    initializeParams?: Record<string, unknown> | null;
    resumeSessionId?: string;
    /** One connection serves all conversations of an app (`concos mcp --shared`). */
    shared?: boolean;
    lastHandle?: string | null;
    joinedAgentIds?: string[];
    toldToRecord?: string[];
    seenInstructions?: string | null;
    fromVersion?: string | null;
}

export interface McpRequestInput {
    sessionId: string;
    line: string;
}

export interface McpRequestResult {
    responses: string[];
    state: McpSessionSnapshot;
}

interface McpSessionEntry {
    readonly sessionId: string;
    readonly clientPid: number | null;
    cwd: string | null;
    initializeParams: Record<string, unknown> | null;
    readonly session: ToolSession;
    readonly context: McpSessionContext;
    readonly roomTools: ToolDefinition[];
    readonly roomRunners: Map<string, McpToolRunner>;
    /** The client holds the tool list of an older server; it is told once, with its next answer. */
    toolsChanged: boolean;
}

/** What an open console loads again after a call of this tool. */
export function eventKindForTool(toolName: string): BoardChangeKind | null {
    if(toolName == "send_message" || toolName == "remove_messages" || toolName == "read_messages") {
        return "messages";
    }
    if(toolName == "task") {
        return "tasks";
    }
    if(toolName == "proposal") {
        return "proposals";
    }
    if(toolName == "join" || toolName == "check_in" || toolName == "leave") {
        return "agents";
    }
    return null;
}

function toolError(text: string): ToolResult {
    return { content: [{ type: "text", text: text }], isError: true };
}

/**
 * Hosts all MCP sessions inside the single concos server.
 * Thin stdio bridges forward JSON-RPC lines here over IPC.
 */
export class McpRouter {
    private readonly sessions = new Map<string, McpSessionEntry>();

    constructor(
        private readonly store: RoomStore,
        private readonly eventBus: EventBus,
        private readonly extraModules: McpExtraModuleProvider | null = null,
        private readonly proposals: ProposalToolContext | null = null,
        /** The project folder of conversations that have none, on a shared connection. */
        private readonly sharedHome: string = path.join(resolveDataDirectory(), SHARED_HOME_NAME),
    ) {}

    private buildInstructions(shared = false): string {
        if(shared == true) {
            return [SERVER_INSTRUCTIONS, SHARED_INSTRUCTIONS].join("\n\n");
        }
        const extra = this.extraModules?.getInstructions() ?? [];
        if(extra.length == 0) {
            return SERVER_INSTRUCTIONS;
        }
        return [SERVER_INSTRUCTIONS, ...extra].join("\n\n");
    }

    private resolveSessionTools(entry: McpSessionEntry): { tools: ToolDefinition[]; runners: Map<string, McpToolRunner> } {
        // docs and env tools find their project from the connection, which a shared one does not tell
        if(this.extraModules == null || entry.session.shared != null) {
            return { tools: entry.roomTools, runners: entry.roomRunners };
        }
        const extra = this.extraModules.getTools(entry.context);
        if(extra.tools.length == 0) {
            return { tools: entry.roomTools, runners: entry.roomRunners };
        }
        const tools = [...entry.roomTools, ...extra.tools];
        const runners = new Map<string, McpToolRunner>(entry.roomRunners);
        for(const [name, runner] of extra.runners) {
            runners.set(name, runner);
        }
        return { tools: tools, runners: runners };
    }

    /** The id in the answer is the one to use from then on: a session older than this server gets a new one. */
    openSession(input: McpOpenInput = {}): { sessionId: string; version: string; instructions: string } {
        const mark = sessionMark(this.buildInstructions());
        const resumed = input.resumeSessionId ?? "";
        if(resumed == "") {
            return this.openAs(`mcp_${crypto.randomBytes(8).toString("hex")}~${mark}`, input);
        }
        const [, base, heldVersion, heldInstructions] = /^(mcp_[0-9a-f]{16})(?:~([^~]+)~([0-9a-f]{8}))?$/.exec(resumed) ?? [];
        // a client that hands its instructions over (the Node bridge) announces the change itself
        if(base == null || this.sessions.has(resumed) == true || resumed == `${base}~${mark}`
            || input.seenInstructions !== undefined || input.initializeParams == null) {
            return this.openAs(resumed, input);
        }
        const opened = this.openAs(`${base}~${mark}`, {
            ...input,
            fromVersion: heldVersion ?? null,
            seenInstructions: mark.endsWith(`~${heldInstructions}`) == true ? undefined : null,
        });
        this.sessions.get(opened.sessionId)!.toolsChanged = true;
        return opened;
    }

    private openAs(sessionId: string, input: McpOpenInput): { sessionId: string; version: string; instructions: string } {
        const existing = this.sessions.get(sessionId);
        if(existing != null) {
            if(input.initializeParams != null) {
                existing.initializeParams = input.initializeParams;
            }
            if(input.cwd != null && input.cwd.trim() != "") {
                existing.cwd = input.cwd.trim();
            }
            return { sessionId: existing.sessionId, version: CONCOS_VERSION, instructions: this.buildInstructions(existing.session.shared != null) };
        }

        const logger = $logger.child({ context: "mcp-router", session_id: sessionId });
        const shared = input.shared == true;
        if(shared == true) {
            fs.mkdirSync(this.sharedHome, { recursive: true });
        }
        const instructions = this.buildInstructions(shared);
        const seenInstructions = input.seenInstructions !== undefined ? input.seenInstructions : instructions;
        const instructionsUpdate = new InstructionsUpdate({
            current: instructions,
            version: CONCOS_VERSION,
            seen: seenInstructions,
            fromVersion: input.fromVersion ?? null,
        });

        const joinedAgentIds = new Set<string>(input.joinedAgentIds ?? []);
        const agentsToldToRecord = new Set<string>(input.toldToRecord ?? []);
        const session: ToolSession = {
            shared: shared == true ? { homeDirectory: this.sharedHome } : undefined,
            lastHandle: shared == true ? null : input.lastHandle ?? null,
            callThread: null,
            joinedAgentIds: joinedAgentIds,
            agentsToldToRecord: agentsToldToRecord,
            takeInstructionsUpdate: () => instructionsUpdate.take(),
            logger: logger,
        };
        const { tools, runners } = createRoomTools(this.store, session, this.proposals);
        const normalizedCwd = typeof input.cwd == "string" && input.cwd.trim() != "" ? input.cwd.trim() : null;
        const entry: McpSessionEntry = {
            sessionId: sessionId,
            clientPid: shared == true ? null : input.clientPid ?? null,
            cwd: normalizedCwd,
            initializeParams: input.initializeParams ?? null,
            session: session,
            context: null as unknown as McpSessionContext,
            roomTools: tools,
            roomRunners: runners,
            toolsChanged: false,
        };
        const context: McpSessionContext = {
            sessionId: sessionId,
            get cwd() {
                return entry.cwd;
            },
            session: session,
            resolveWorkspaceRoot: () => {
                if(entry.cwd != null && entry.cwd != "") {
                    return entry.cwd;
                }
                for(const agentId of entry.session.joinedAgentIds) {
                    try {
                        const inspected = this.store.inspectAgent(agentId, {
                            agentId: agentId,
                            checkpointLimit: 0,
                            beforeCheckpointId: null,
                        });
                        const directory = inspected.card.working_directory ?? inspected.card.workspace?.path ?? null;
                        if(directory != null && directory != "") {
                            return directory;
                        }
                    }
                    catch {
                        // agent may have been removed; keep checking
                    }
                }
                return null;
            },
            resolveRequester: () => {
                const ids = [...entry.session.joinedAgentIds];
                const lastId = ids.length > 0 ? ids[ids.length - 1] : null;
                if(lastId == null) {
                    return { agentId: null, agentName: null };
                }
                try {
                    const inspected = this.store.inspectAgent(lastId, {
                        agentId: lastId,
                        checkpointLimit: 0,
                        beforeCheckpointId: null,
                    });
                    return {
                        agentId: lastId,
                        agentName: inspected.card.name ?? null,
                    };
                }
                catch {
                    return { agentId: lastId, agentName: null };
                }
            },
        };
        (entry as { context: McpSessionContext }).context = context;
        this.sessions.set(sessionId, entry);

        if(joinedAgentIds.size > 0 && shared == false) {
            try {
                this.store.heartbeat([...joinedAgentIds], CONCOS_VERSION);
            }
            catch(ex) {
                logger.warn(`heartbeat on session resume failed: ${String(ex)}`);
            }
        }

        return { sessionId: sessionId, version: CONCOS_VERSION, instructions: instructions };
    }

    async handleRequest(input: McpRequestInput): Promise<McpRequestResult> {
        let entry = this.sessions.get(input.sessionId);
        if(entry == null) {
            this.openAs(input.sessionId, {});
            entry = this.sessions.get(input.sessionId)!;
        }

        const responses: string[] = [];
        const pushResponse = (id: string | number, outcome: { result: unknown } | { error: { code: number; message: string } }): void => {
            responses.push(JSON.stringify({ jsonrpc: "2.0", id: id, ...outcome }));
        };

        let message: unknown;
        try {
            message = JSON.parse(input.line);
        }
        catch {
            $logger.warn("ignored a line that is not JSON");
            return { responses: responses, state: this.snapshotOf(entry) };
        }
        if(typeof message != "object" || message == null || Array.isArray(message) == true) {
            $logger.warn("ignored a message that is not a JSON-RPC object");
            return { responses: responses, state: this.snapshotOf(entry) };
        }
        const fields = message as Record<string, unknown>;
        if(fields.jsonrpc != "2.0") {
            $logger.warn("ignored a message without jsonrpc 2.0");
            return { responses: responses, state: this.snapshotOf(entry) };
        }
        if(typeof fields.method != "string" || (typeof fields.id != "string" && typeof fields.id != "number")) {
            return { responses: responses, state: this.snapshotOf(entry) };
        }

        let params: Record<string, unknown> = {};
        if(typeof fields.params == "object" && fields.params != null) {
            params = fields.params as Record<string, unknown>;
        }

        try {
            await this.answer(entry, fields.id, fields.method, params, pushResponse);
        }
        catch(ex) {
            entry.session.logger.error(ex, `request ${fields.method} failed`);
            pushResponse(fields.id, { error: { code: INTERNAL_ERROR, message: "Internal error" } });
        }
        if(entry.toolsChanged == true) {
            entry.toolsChanged = false;
            responses.push(JSON.stringify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }));
        }

        return { responses: responses, state: this.snapshotOf(entry) };
    }

    closeSession(sessionId: string): void {
        const entry = this.sessions.get(sessionId);
        if(entry == null) {
            return;
        }
        this.sessions.delete(sessionId);
        const stillJoinedElsewhere = new Set<string>();
        for(const other of this.sessions.values()) {
            for(const agentId of other.session.joinedAgentIds) {
                stillJoinedElsewhere.add(agentId);
            }
        }
        const joined = [...entry.session.joinedAgentIds].filter((agentId) => stillJoinedElsewhere.has(agentId) == false);
        if(joined.length > 0) {
            try {
                this.store.disconnect(joined);
                this.eventBus.emit("agents");
            }
            catch(ex) {
                entry.session.logger.error(ex, "disconnecting session agents failed");
            }
        }
    }

    heartbeatAll(): void {
        const allJoined = new Set<string>();
        const liveClientPids = new Set<number>();
        for(const entry of this.sessions.values()) {
            // an app stays open for days after a conversation is over: there only its own calls keep a card live
            if(entry.session.shared != null) {
                continue;
            }
            for(const agentId of entry.session.joinedAgentIds) {
                allJoined.add(agentId);
            }
            if(entry.clientPid != null && isRunning(entry.clientPid) == true) {
                liveClientPids.add(entry.clientPid);
            }
        }

        try {
            if(allJoined.size > 0) {
                this.store.heartbeat([...allJoined], CONCOS_VERSION);
            }
            for(const clientPid of liveClientPids) {
                this.store.keepAliveForClient(clientPid, CONCOS_VERSION);
            }
            const removed = this.store.cleanUp();
            if(removed.messages + removed.agents + removed.checkpoints + removed.workspaces > 0) {
                $logger.debug(`cleaned up ${JSON.stringify(removed)}`);
                if(removed.agents > 0) {
                    this.eventBus.emit("agents");
                }
                if(removed.messages > 0) {
                    this.eventBus.emit("messages");
                }
            }
        }
        catch(ex) {
            $logger.error(ex, "server heartbeat or clean-up failed");
        }
    }

    get sessionCount(): number {
        return this.sessions.size;
    }

    private async answer(
        entry: McpSessionEntry,
        id: string | number,
        method: string,
        params: Record<string, unknown>,
        send: (id: string | number, outcome: { result: unknown } | { error: { code: number; message: string } }) => void,
    ): Promise<void> {
        if(method == "initialize") {
            entry.initializeParams = params;
            // the client starts over: it gets the instructions here and asks for the tools itself
            if(entry.toolsChanged == true) {
                entry.toolsChanged = false;
                entry.session.takeInstructionsUpdate();
            }
            let protocolVersion = SUPPORTED_PROTOCOL_VERSIONS[0];
            if(typeof params.protocolVersion == "string" && SUPPORTED_PROTOCOL_VERSIONS.includes(params.protocolVersion) == true) {
                protocolVersion = params.protocolVersion;
            }
            send(id, {
                result: {
                    protocolVersion: protocolVersion,
                    capabilities: { tools: { listChanged: true } },
                    serverInfo: { name: "concos", version: CONCOS_VERSION },
                    instructions: this.buildInstructions(entry.session.shared != null),
                },
            });
            return;
        }
        if(method == "ping") {
            send(id, { result: {} });
            return;
        }
        const resolved = this.resolveSessionTools(entry);
        if(method == "tools/list") {
            const tools = resolved.tools.map((tool) => ({ ...tool, execution: { taskSupport: "forbidden" } }));
            send(id, { result: { tools: tools } });
            return;
        }
        if(method == "tools/call") {
            const tool = resolved.tools.find((candidate) => candidate.name == params.name);
            if(tool == null) {
                send(id, { result: toolError(`Tool ${String(params.name)} not found`) });
                return;
            }
            const check = checkArguments(tool.inputSchema, params.arguments, (name) => {
                const takers = resolved.tools
                    .filter((other) => other.name != tool.name && Object.hasOwn(other.inputSchema.properties, name))
                    .map((other) => other.name);
                if(takers.length == 0) {
                    return `${name} is not a ${tool.name} argument`;
                }
                return `${name} is not a ${tool.name} argument; ${takers.join(", ")} ${takers.length == 1 ? "takes" : "take"} it`;
            });
            if(check.ok == false) {
                let text = `Invalid arguments for tool ${tool.name}: ${check.problems.join("; ")}`;
                if(check.unknown.length > 0) {
                    text += `. ${tool.name} takes ${Object.keys(tool.inputSchema.properties).join(", ")}`;
                }
                send(id, { result: toolError(text) });
                return;
            }

            const runner = resolved.runners.get(tool.name);
            if(runner == null) {
                throw new Error(`tool ${tool.name} is listed without a runner`);
            }
            entry.session.callThread = codexThreadOf(params._meta);
            const result = await runner(check.values);
            send(id, { result: result });

            if(result.isError != true) {
                const kind = eventKindForTool(tool.name);
                if(kind != null) {
                    this.eventBus.emit(kind);
                }
            }
            return;
        }
        send(id, { error: { code: METHOD_NOT_FOUND, message: "Method not found" } });
    }

    private snapshotOf(entry: McpSessionEntry): McpSessionSnapshot {
        return {
            lastHandle: entry.session.lastHandle,
            joinedAgentIds: [...entry.session.joinedAgentIds],
            toldToRecord: [...entry.session.agentsToldToRecord],
        };
    }
}

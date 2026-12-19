import crypto from "node:crypto";
import { $logger } from "../../_libs/logger";
import { CONCOS_VERSION } from "../../_libs/version";
import { codexThreadOf } from "../hooks/adapters/codex";
import { isRunning } from "../hooks/watch";
import { InstructionsUpdate } from "../mcp/instructions-update";
import { createRoomTools, SERVER_INSTRUCTIONS } from "../mcp/room-tools";
import type { ToolSession } from "../mcp/room-tools";
import type { ToolDefinition, ToolResult } from "../mcp/stdio-server";
import { checkArguments } from "../mcp/tool-schema";
import type { RoomStore } from "../store/room-store";
import type { BoardChangeKind } from "./contracts";
import type { EventBus } from "./event-bus";

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05", "2024-10-07"];
const METHOD_NOT_FOUND = -32601;
const INTERNAL_ERROR = -32603;

export interface McpSessionSnapshot {
    lastHandle: string | null;
    joinedAgentIds: string[];
    toldToRecord: string[];
}

export interface McpOpenInput {
    clientPid?: number;
    initializeParams?: Record<string, unknown> | null;
    resumeSessionId?: string;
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
    initializeParams: Record<string, unknown> | null;
    readonly session: ToolSession;
    readonly tools: ToolDefinition[];
    readonly runners: Map<string, (values: Record<string, unknown>) => ToolResult>;
}

function eventKindForTool(toolName: string): BoardChangeKind | null {
    if(toolName == "send_message" || toolName == "remove_messages" || toolName == "read_messages") {
        return "messages";
    }
    if(toolName == "task") {
        return "tasks";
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
    ) {}

    openSession(input: McpOpenInput = {}): { sessionId: string; version: string } {
        const sessionId = input.resumeSessionId != null && input.resumeSessionId != ""
            ? input.resumeSessionId
            : `mcp_${crypto.randomBytes(8).toString("hex")}`;

        const existing = this.sessions.get(sessionId);
        if(existing != null) {
            if(input.initializeParams != null) {
                existing.initializeParams = input.initializeParams;
            }
            return { sessionId: existing.sessionId, version: CONCOS_VERSION };
        }

        const logger = $logger.child({ context: "mcp-router", session_id: sessionId });
        const seenInstructions = input.seenInstructions !== undefined ? input.seenInstructions : SERVER_INSTRUCTIONS;
        const instructionsUpdate = new InstructionsUpdate({
            current: SERVER_INSTRUCTIONS,
            version: CONCOS_VERSION,
            seen: seenInstructions,
            fromVersion: input.fromVersion ?? null,
        });

        const joinedAgentIds = new Set<string>(input.joinedAgentIds ?? []);
        const agentsToldToRecord = new Set<string>(input.toldToRecord ?? []);
        const session: ToolSession = {
            lastHandle: input.lastHandle ?? null,
            callThread: null,
            joinedAgentIds: joinedAgentIds,
            agentsToldToRecord: agentsToldToRecord,
            takeInstructionsUpdate: () => instructionsUpdate.take(),
            logger: logger,
        };
        const { tools, runners } = createRoomTools(this.store, session);
        const entry: McpSessionEntry = {
            sessionId: sessionId,
            clientPid: input.clientPid ?? null,
            initializeParams: input.initializeParams ?? null,
            session: session,
            tools: tools,
            runners: runners,
        };
        this.sessions.set(sessionId, entry);

        if(joinedAgentIds.size > 0) {
            try {
                this.store.heartbeat([...joinedAgentIds], CONCOS_VERSION);
            }
            catch(ex) {
                logger.warn(`heartbeat on session resume failed: ${String(ex)}`);
            }
        }

        return { sessionId: sessionId, version: CONCOS_VERSION };
    }

    handleRequest(input: McpRequestInput): McpRequestResult {
        let entry = this.sessions.get(input.sessionId);
        if(entry == null) {
            this.openSession({ resumeSessionId: input.sessionId });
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
            this.answer(entry, fields.id, fields.method, params, pushResponse);
        }
        catch(ex) {
            entry.session.logger.error(ex, `request ${fields.method} failed`);
            pushResponse(fields.id, { error: { code: INTERNAL_ERROR, message: "Internal error" } });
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
            if(removed.messages + removed.agents + removed.checkpoints + removed.workspaces + removed.tasks > 0) {
                $logger.debug(`cleaned up ${JSON.stringify(removed)}`);
                if(removed.agents > 0) {
                    this.eventBus.emit("agents");
                }
                if(removed.messages > 0) {
                    this.eventBus.emit("messages");
                }
                if(removed.tasks > 0) {
                    this.eventBus.emit("tasks");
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

    private answer(
        entry: McpSessionEntry,
        id: string | number,
        method: string,
        params: Record<string, unknown>,
        send: (id: string | number, outcome: { result: unknown } | { error: { code: number; message: string } }) => void,
    ): void {
        if(method == "initialize") {
            entry.initializeParams = params;
            let protocolVersion = SUPPORTED_PROTOCOL_VERSIONS[0];
            if(typeof params.protocolVersion == "string" && SUPPORTED_PROTOCOL_VERSIONS.includes(params.protocolVersion) == true) {
                protocolVersion = params.protocolVersion;
            }
            send(id, {
                result: {
                    protocolVersion: protocolVersion,
                    capabilities: { tools: { listChanged: true } },
                    serverInfo: { name: "concos", version: CONCOS_VERSION },
                    instructions: SERVER_INSTRUCTIONS,
                },
            });
            return;
        }
        if(method == "ping") {
            send(id, { result: {} });
            return;
        }
        if(method == "tools/list") {
            const tools = entry.tools.map((tool) => ({ ...tool, execution: { taskSupport: "forbidden" } }));
            send(id, { result: { tools: tools } });
            return;
        }
        if(method == "tools/call") {
            const tool = entry.tools.find((candidate) => candidate.name == params.name);
            if(tool == null) {
                send(id, { result: toolError(`Tool ${String(params.name)} not found`) });
                return;
            }
            const check = checkArguments(tool.inputSchema, params.arguments, (name) => {
                const takers = entry.tools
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

            const runner = entry.runners.get(tool.name);
            if(runner == null) {
                throw new Error(`tool ${tool.name} is listed without a runner`);
            }
            entry.session.callThread = codexThreadOf(params._meta);
            const result = runner(check.values);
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

import os from "node:os";
import { SHARED_ROOM } from "../../_defs";
import type { MessageKind, TaskStatus } from "../../_defs";
import { getMcpClient, HOOK_CLIENTS, MCP_CLIENTS } from "../cli/clients";
import { readRuntimeData } from "../cli/runtime-screen";
import { changedHunks, comparableText, hunkHeader, maskSecrets } from "../cli/settings-diff";
import {
    applySetup,
    hasWake,
    inspectHooks,
    inspectSettings,
    inspectSetup,
    inspectWake,
    planHooks,
    planRegistration,
    planUnregister,
    planUpdate,
    planWake,
    resolveHooksPath,
    resolveMcpPath,
} from "../cli/setup";
import type { SetupChange } from "../cli/setup";
import { resolveNativeShim } from "../cli/shim-resolver";
import { HOST_ADAPTERS } from "../hooks/adapters";
import { describeWake } from "../hooks/notices";
import { recordWakeFailure } from "../hooks/wake-failures";
import { RoomError } from "../store/room-error";
import type {
    BoardTask,
    MessageSearchResult,
    PendingMessage,
    RoomOverviewAgent,
    RoomOverviewMessage,
    RoomStore,
    TaskDetail,
    TaskSummary,
    WakeTarget,
} from "../store/room-store";
import type {
    BoardActionName,
    BoardChangeEvent,
    ClientApplyResult,
    ClientPreviewResult,
    ClientRegistrationStatus,
    ClientSetupAction,
    ConcosSettings,
    PreviewFileDiff,
    RuntimeInfoResponse,
    ServerInfo,
    WebBoardBackend,
    WebUiSettingsUpdateResult,
} from "./contracts";
import type { EventBus } from "./event-bus";
import { loadSettings, saveSettings } from "./settings";

const BOARD_MESSAGE_LIMIT = 40;
const AGENT_CHECKPOINT_LIMIT = 20;
const DIRECT_WAKE_HOSTS = HOST_ADAPTERS.filter((adapter) => adapter.deliverWake != null);
const MANUAL_WAKE = "concos: the person at the board asks you to check in. Read unread messages with read_messages if any.";
const CHECK_IN_REQUEST = "Please check in with concos: report your current status.";

function defaultPersonName(): string {
    try {
        const name = os.userInfo().username.trim();
        if(name != "") {
            return name;
        }
    }
    catch {
        // ignore
    }
    return "Person";
}

function isUnreadForPerson(message: RoomOverviewMessage): boolean {
    if(message.from_human == true) {
        return false;
    }
    if(message.waiting_on_participants != null && message.waiting_on_participants.length > 0) {
        return message.waiting_on_participants.some((participant) => participant.human == true);
    }
    return message.to_human == true && message.resolved == false;
}

export interface BoardServiceControls {
    homeDirectory?: string;
    reloadSettings?: () => Promise<ServerInfo>;
    restartServer?: () => Promise<void>;
    stopServer?: () => Promise<void>;
}

/**
 * Implements `WebBoardBackend` (shared by both the CLI board over IPC and the opt-in web UI).
 * Every mutating method emits the matching `BoardChangeEvent` on `EventBus`.
 */
export class BoardService implements WebBoardBackend {
    constructor(
        private readonly store: RoomStore,
        private readonly eventBus: EventBus,
        private readonly serverInfoProvider: () => ServerInfo,
        private readonly controls: BoardServiceControls = {},
    ) {}

    getServerInfo(): ServerInfo {
        return this.serverInfoProvider();
    }

    getOverview(messageLimit: number = BOARD_MESSAGE_LIMIT): {
        agents: RoomOverviewAgent[];
        messages: RoomOverviewMessage[];
        message_count: number;
        tasks: BoardTask[];
        activity: { events_per_minute: number[]; active_agent_count: number };
        unread_for_person: number;
    } {
        const overview = this.store.getRoomOverview(SHARED_ROOM, messageLimit);
        const tasks = this.store.boardTasks();
        const unreadForPerson = overview.messages.filter(isUnreadForPerson).length;
        return {
            agents: overview.agents,
            messages: overview.messages,
            message_count: overview.message_count,
            tasks: tasks,
            activity: overview.activity,
            unread_for_person: unreadForPerson,
        };
    }

    getAgentDetail(agentId: string): {
        agent: RoomOverviewAgent;
        pending: PendingMessage[];
        checkpoints: { id: number; body: string; created_at: string; workspace_path: string | null }[];
    } | null {
        const overview = this.store.getRoomOverview(SHARED_ROOM, 0);
        const agent = overview.agents.find((candidate) => candidate.agent_id == agentId);
        if(agent == null) {
            return null;
        }
        const pending = this.store.pendingFor(agentId);
        const inspected = this.store.inspectAgent(agentId, {
            agentId: agentId,
            checkpointLimit: AGENT_CHECKPOINT_LIMIT,
            beforeCheckpointId: null,
        });
        const checkpoints = inspected.checkpoints.map((item) => ({
            id: item.id,
            body: item.text,
            created_at: item.at,
            workspace_path: agent.workspace_path,
        }));
        return { agent: agent, pending: pending, checkpoints: checkpoints };
    }

    getMessageDetail(messageId: number): RoomOverviewMessage | null {
        return this.store.messageForBoard(messageId);
    }

    searchMessages(input: { query?: string; topic?: string; sender?: string; limit?: number }): MessageSearchResult {
        return this.store.searchMessages({
            text: input.query,
            topic: input.topic,
            sender: input.sender,
            limit: input.limit ?? 50,
        });
    }

    getTaskDetail(taskId: number, progressLimit?: number, beforeEntryId?: number | null): TaskDetail {
        return this.store.readTask(null, {
            taskId: taskId,
            progressLimit: progressLimit ?? null,
            beforeEntryId: beforeEntryId ?? null,
        });
    }

    editAgentName(agentId: string, displayName: string): { changed: boolean } {
        const changed = this.store.setNameFromBoard(agentId, displayName);
        if(changed == true) {
            this.eventBus.emit("agents");
        }
        return { changed: changed };
    }

    editAgentRole(agentId: string, role: string): { updated: true } {
        this.store.setRoleFromBoard(agentId, role);
        this.eventBus.emit("agents");
        return { updated: true };
    }

    sendMessage(input: {
        to: string[] | "all";
        text: string;
        kind?: MessageKind;
        topics?: string[];
        replyTo?: number | null;
        senderName?: string | null;
    }): { id: number } {
        const senderName = input.senderName ?? defaultPersonName();
        const senderId = this.store.ensureHumanParticipant(SHARED_ROOM, senderName);
        const recipients: string | string[] = input.to == "all" ? "all" : input.to;
        const result = this.store.sendMessage(senderId, {
            to: recipients,
            kind: input.kind ?? "note",
            text: input.text,
            replyTo: input.replyTo ?? null,
            requestId: null,
            topics: input.topics ?? [],
        });
        this.eventBus.emit("messages");
        return { id: result.message_id };
    }

    deleteMessage(messageId: number): { removed: number[] } {
        const result = this.store.removeMessages(null, [messageId]);
        if(result.removed.length > 0) {
            this.eventBus.emit("messages");
        }
        return result;
    }

    deleteReadMessages(): { removed: number } {
        const ids = this.store.readMessageIds();
        if(ids.length == 0) {
            return { removed: 0 };
        }
        const result = this.store.removeMessages(null, ids);
        if(result.removed.length > 0) {
            this.eventBus.emit("messages");
        }
        return { removed: result.removed.length };
    }

    askTidyNotices(senderName?: string | null): { sent: number } {
        const posters = this.store.livePosters();
        if(posters.length == 0) {
            return { sent: 0 };
        }
        const personId = this.store.ensureHumanParticipant(SHARED_ROOM, senderName ?? defaultPersonName());
        let sent = 0;
        for(const poster of posters) {
            const ids = poster.posts.map((post) => `#${post.id}`).join(", ");
            this.store.sendMessage(personId, {
                to: [poster.agent_id],
                kind: "note",
                text: `Please review your posted notice(s) (${ids}) and remove or update any that are no longer current.`,
                replyTo: null,
                requestId: null,
                topics: ["concos_tidy"],
            });
            sent += 1;
        }
        if(sent > 0) {
            this.eventBus.emit("messages");
        }
        return { sent: sent };
    }

    retireAgent(agentId: string): { moved_to: string | null } {
        const result = this.store.retireAgent(agentId);
        this.eventBus.emit("agents");
        return result;
    }

    retireFlagged(): { retired: number } {
        const overview = this.store.getRoomOverview(SHARED_ROOM, 0);
        const targets = overview.agents.filter((agent) =>
            agent.human == false
            && agent.left == false
            && agent.ended == false
            && agent.issues.some((issue) => issue.kind == "duplicate" || issue.kind == "stuck"),
        );
        let retired = 0;
        for(const agent of targets) {
            this.store.retireAgent(agent.agent_id);
            retired += 1;
        }
        if(retired > 0) {
            this.eventBus.emit("agents");
        }
        return { retired: retired };
    }

    deleteEndedAgent(agentId: string): { removed: number; kept: number } {
        const result = this.store.clearEndedAgents(Date.now(), [agentId]);
        if(result.removed > 0) {
            this.eventBus.emit("agents");
        }
        return result;
    }

    clearEndedAgents(): { removed: number; kept: number } {
        const result = this.store.clearEndedAgents();
        if(result.removed > 0) {
            this.eventBus.emit("agents");
        }
        return result;
    }

    updateTaskStatus(taskId: number, status: TaskStatus, waitingOn?: string | null, actorName?: string | null): TaskSummary {
        const actor = actorName ?? defaultPersonName();
        this.store.ensureHumanParticipant(SHARED_ROOM, actor);
        const result = this.store.updateTask(
            { name: actor },
            { taskId: taskId, status: status, waitingOn: waitingOn ?? null },
        );
        this.eventBus.emit("tasks");
        return result;
    }

    deleteTask(taskId: number): { deleted: number; title: string } {
        const result = this.store.deleteTask(null, taskId);
        this.eventBus.emit("tasks");
        return result;
    }

    createTask(input: { title: string; instruction: string; waitingOn?: string | null }, actorName?: string | null): TaskSummary {
        const actor = actorName ?? defaultPersonName();
        const personId = this.store.ensureHumanParticipant(SHARED_ROOM, actor);
        const created = this.store.openTask(personId, {
            title: input.title,
            instruction: input.instruction,
            waitingOn: input.waitingOn ?? null,
        });
        this.eventBus.emit("tasks");
        return created;
    }

    listClients(): ClientRegistrationStatus[] {
        return MCP_CLIENTS.map((client) => this.buildClientStatus(client.id));
    }

    previewClientSetup(host: string, action: ClientSetupAction): ClientPreviewResult {
        const changes = this.planClientAction(host, action);
        const files: PreviewFileDiff[] = changes.map((change) => {
            const beforeText = comparableText(change.path, change.before ?? "").text;
            const afterText = comparableText(change.path, change.after).text;
            const hunks = changedHunks(beforeText, afterText).map((hunk) => ({
                header: hunkHeader(hunk),
                lines: hunk.lines.map((line) => ({
                    kind: line.kind,
                    text: maskSecrets(line.text),
                })),
            }));
            const keys = [
                ...change.additions.map((item) => item.key),
                ...change.removals.map((item) => item.key),
            ];
            return { path: change.path, hunks: hunks, keys: keys };
        });
        const notes = [...new Set(changes.flatMap((change) => change.notes))];
        return {
            host: host,
            action: action,
            empty: changes.length == 0,
            files: files,
            notes: notes,
        };
    }

    applyClientSetup(host: string, action: ClientSetupAction): ClientApplyResult {
        const changes = this.planClientAction(host, action);
        if(changes.length > 0) {
            applySetup(changes);
            this.eventBus.emit("settings");
        }
        return {
            host: host,
            action: action,
            applied: changes.length,
            client: this.buildClientStatus(host),
        };
    }

    getRuntimeInfo(): RuntimeInfoResponse {
        const server = this.getServerInfo();
        const settings = loadSettings(server.dataDirectory);
        const shimPath = resolveNativeShim();
        const data = readRuntimeData(server.dataDirectory);
        return {
            server: server,
            settings: settings,
            nativeShim: { active: shimPath != null, path: shimPath },
            data: data,
        };
    }

    async updateWebUiSettings(input: { enabled?: boolean; port?: number }): Promise<WebUiSettingsUpdateResult> {
        const server = this.getServerInfo();
        const current = loadSettings(server.dataDirectory);
        const next: ConcosSettings = {
            ...current,
            webUi: {
                enabled: input.enabled !== undefined ? input.enabled : current.webUi.enabled,
                port: input.port !== undefined ? input.port : current.webUi.port,
            },
        };
        let saved: ConcosSettings;
        try {
            saved = saveSettings(server.dataDirectory, next);
        }
        catch(ex) {
            throw new RoomError(ex instanceof Error ? ex.message : String(ex));
        }

        const closing = saved.webUi.enabled == false
            || (current.webUi.enabled == true && current.webUi.port != saved.webUi.port);
        if(closing == true) {
            if(this.controls.reloadSettings != null) {
                setTimeout(() => {
                    void this.controls.reloadSettings?.();
                }, 20).unref();
            }
            return {
                settings: saved,
                closing: true,
                url: saved.webUi.enabled == false ? null : server.webUi.url,
            };
        }

        const updatedInfo = this.controls.reloadSettings != null
            ? await this.controls.reloadSettings()
            : this.getServerInfo();
        return {
            settings: saved,
            closing: false,
            url: updatedInfo.webUi.url,
        };
    }

    requestServerRestart(): { restarting: true } {
        if(this.controls.restartServer != null) {
            setTimeout(() => {
                void this.controls.restartServer?.();
            }, 20).unref();
        }
        return { restarting: true };
    }

    requestServerStop(): { stopping: true } {
        if(this.controls.stopServer != null) {
            setTimeout(() => {
                void this.controls.stopServer?.();
            }, 20).unref();
        }
        return { stopping: true };
    }

    private buildClientStatus(hostId: string): ClientRegistrationStatus {
        const client = getMcpClient(hostId);
        const target = { host: client.id, home: this.controls.homeDirectory };
        const problems = inspectSettings(target);
        const supportsHooks = (HOOK_CLIENTS as readonly string[]).includes(client.id);
        const supportsWake = supportsHooks == true && hasWake(client.id);
        let registered = false;
        let updateAvailable = false;
        let hooksState: "on" | "partial" | "off" | null = supportsHooks ? "off" : null;
        let wakeOn = false;

        if(problems.length == 0) {
            try {
                registered = inspectSetup(target).registered;
                if(registered == true) {
                    updateAvailable = planUpdate(target).length > 0;
                }
                if(supportsHooks == true) {
                    hooksState = inspectHooks(target).state;
                }
                if(supportsWake == true) {
                    wakeOn = inspectWake(target);
                }
            }
            catch(ex) {
                problems.push(ex instanceof Error ? ex.message : String(ex));
                if(supportsHooks == true) {
                    hooksState = null;
                }
            }
        }
        else if(supportsHooks == true) {
            hooksState = null;
        }

        let state: ClientRegistrationStatus["state"] = "not_registered";
        if(problems.length > 0) {
            state = "needs_attention";
        }
        else if(registered == true && updateAvailable == true) {
            state = "update_available";
        }
        else if(registered == true) {
            state = "registered";
        }

        return {
            id: client.id,
            label: client.label,
            state: state,
            registered: registered,
            updateAvailable: updateAvailable,
            supportsHooks: supportsHooks,
            hooksState: hooksState,
            supportsWake: supportsWake,
            wakeOn: wakeOn,
            problems: problems,
            mcpPath: resolveMcpPath(target),
            hooksPath: supportsHooks == true ? resolveHooksPath(target) : null,
        };
    }

    private planClientAction(host: string, action: ClientSetupAction): SetupChange[] {
        const client = getMcpClient(host);
        const target = { host: client.id, home: this.controls.homeDirectory };
        const supportsHooks = (HOOK_CLIENTS as readonly string[]).includes(client.id);
        switch(action) {
            case "register":
                return planRegistration(target, { wake: supportsHooks == true && hasWake(client.id) });
            case "update":
                return planUpdate(target);
            case "remove":
                return planUnregister(target);
            case "hooks_on":
                return planHooks(target, "on");
            case "hooks_off":
                return planHooks(target, "off");
            case "wake_on":
                return planWake(target, "on");
            case "wake_off":
                return planWake(target, "off");
        }
    }

    async wakeAll(senderName?: string | null): Promise<{ queued: number; noted: number; failed: number; notesFailed: number }> {
        const targets = this.store.wakeTargets();
        if(targets.length == 0) {
            return { queued: 0, noted: 0, failed: 0, notesFailed: 0 };
        }
        const hosts = DIRECT_WAKE_HOSTS.map((adapter) => adapter.id);
        const queueTargets = new Set<string>();
        let personId: string | undefined;
        let queued = 0;
        let noted = 0;
        let failed = 0;
        let notesFailed = 0;

        const results = await Promise.allSettled(targets.map(async (target) => {
            const directAdapter = target.host == null
                ? undefined
                : DIRECT_WAKE_HOSTS.find((adapter) => adapter.id == target.host);
            if(directAdapter != null && directAdapter.deliverWake != null && target.session_id != null) {
                queueTargets.add(target.agent_id);
                const wake = this.store.fallbackWake(target.agent_id, hosts, Date.now(), { force: true });
                try {
                    if(wake == null) {
                        await directAdapter.deliverWake(target.session_id, MANUAL_WAKE);
                        return "queue" as const;
                    }
                    const line = describeWake(wake.notices, wake.unread, directAdapter.wakeCarries);
                    await directAdapter.deliverWake(target.session_id, line.text);
                    this.store.markDelivered(target.agent_id, line.delivered);
                    return "queue" as const;
                }
                catch(ex) {
                    recordWakeFailure("board", target.agent_id, ex);
                    if(wake != null) {
                        this.store.undoWake(target.agent_id, wake.notices);
                    }
                    throw ex;
                }
            }
            personId ??= this.store.ensureHumanParticipant(SHARED_ROOM, senderName ?? defaultPersonName());
            this.store.sendMessage(personId, {
                to: [target.agent_id],
                kind: "note",
                text: CHECK_IN_REQUEST,
                replyTo: null,
                requestId: null,
                topics: [],
            });
            return "note" as const;
        }));

        results.forEach((result, index) => {
            if(result.status == "fulfilled") {
                if(result.value == "queue") {
                    queued += 1;
                }
                else {
                    noted += 1;
                }
            }
            else if(queueTargets.has(targets[index].agent_id) == true) {
                failed += 1;
            }
            else {
                notesFailed += 1;
            }
        });

        this.eventBus.emit("messages");
        this.eventBus.emit("agents");
        return { queued: queued, noted: noted, failed: failed, notesFailed: notesFailed };
    }

    subscribe(listener: (event: BoardChangeEvent) => void): () => void {
        return this.eventBus.subscribe(listener);
    }

    /**
     * Dispatches IPC `board.call` requests for CLI board UI and other local clients.
     */
    async handleCall(action: BoardActionName, params: Record<string, unknown> = {}): Promise<unknown> {
        switch(action) {
            case "getServerInfo":
                return this.getServerInfo();
            case "getOverview":
                return this.getOverview(typeof params.messageLimit == "number" ? params.messageLimit : BOARD_MESSAGE_LIMIT);
            case "getAgentDetail":
                return this.getAgentDetail(String(params.agentId));
            case "getMessageDetail":
                return this.getMessageDetail(Number(params.messageId));
            case "searchMessages":
                return this.searchMessages({
                    query: typeof params.query == "string" ? params.query : undefined,
                    topic: typeof params.topic == "string" ? params.topic : undefined,
                    sender: typeof params.sender == "string" ? params.sender : undefined,
                    limit: typeof params.limit == "number" ? params.limit : undefined,
                });
            case "getTaskDetail":
                return this.getTaskDetail(
                    Number(params.taskId),
                    typeof params.progressLimit == "number" ? params.progressLimit : undefined,
                    typeof params.beforeEntryId == "number" ? params.beforeEntryId : null,
                );
            case "editAgentName":
                return this.editAgentName(String(params.agentId), String(params.displayName));
            case "editAgentRole":
                return this.editAgentRole(String(params.agentId), String(params.role));
            case "sendMessage":
                return this.sendMessage({
                    to: params.to == "all" ? "all" : (params.to as string[]),
                    text: String(params.text),
                    kind: params.kind as MessageKind | undefined,
                    topics: Array.isArray(params.topics) ? (params.topics as string[]) : undefined,
                    replyTo: typeof params.replyTo == "number" ? params.replyTo : null,
                    senderName: typeof params.senderName == "string" ? params.senderName : null,
                });
            case "deleteMessage":
                return this.deleteMessage(Number(params.messageId));
            case "deleteReadMessages":
                return this.deleteReadMessages();
            case "askTidyNotices":
                return this.askTidyNotices(typeof params.senderName == "string" ? params.senderName : null);
            case "retireAgent":
                return this.retireAgent(String(params.agentId));
            case "retireFlagged":
                return this.retireFlagged();
            case "deleteEndedAgent":
                return this.deleteEndedAgent(String(params.agentId));
            case "clearEndedAgents":
                return this.clearEndedAgents();
            case "updateTaskStatus":
                return this.updateTaskStatus(
                    Number(params.taskId),
                    params.status as TaskStatus,
                    typeof params.waitingOn == "string" ? params.waitingOn : null,
                    typeof params.actorName == "string" ? params.actorName : null,
                );
            case "deleteTask":
                return this.deleteTask(Number(params.taskId));
            case "wakeAll":
                return this.wakeAll(typeof params.senderName == "string" ? params.senderName : null);
            case "livePosters":
                return this.store.livePosters();
            case "readMessageIds":
                return this.store.readMessageIds();
            case "wakeTargets":
                return this.store.wakeTargets() as WakeTarget[];
            case "heldEndedAgentIds":
                return [...this.store.heldEndedAgentIds()];
            case "inspectAgent": {
                const agentId = String(params.agentId);
                return this.store.inspectAgent(agentId, {
                    agentId: agentId,
                    checkpointLimit: typeof params.checkpointLimit == "number" ? params.checkpointLimit : AGENT_CHECKPOINT_LIMIT,
                    beforeCheckpointId: typeof params.beforeCheckpointId == "number" ? params.beforeCheckpointId : null,
                });
            }
            case "pendingFor":
                return this.store.pendingFor(String(params.agentId));
            case "clearEndedAgentsForIds": {
                const agentIds = Array.isArray(params.agentIds) ? (params.agentIds as string[]) : null;
                const result = this.store.clearEndedAgents(Date.now(), agentIds);
                if(result.removed > 0) {
                    this.eventBus.emit("agents");
                }
                return result;
            }
            case "acknowledgeForPerson": {
                this.store.acknowledgeForPerson(
                    typeof params.displayName == "string" ? params.displayName : defaultPersonName(),
                    Number(params.messageId),
                );
                this.eventBus.emit("messages");
                return { ok: true };
            }
            case "messageSender":
                return this.store.messageSender(Number(params.messageId));
            case "cleanUp": {
                const removed = this.store.cleanUp();
                if(removed.agents > 0) {
                    this.eventBus.emit("agents");
                }
                if(removed.messages > 0) {
                    this.eventBus.emit("messages");
                }
                if(removed.tasks > 0) {
                    this.eventBus.emit("tasks");
                }
                return removed;
            }
            default: {
                const error = new Error(`Unknown board action: ${String(action)}`) as Error & { code: string };
                error.code = "INVALID_ACTION";
                throw error;
            }
        }
    }
}

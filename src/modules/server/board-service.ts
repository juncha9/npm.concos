import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BOARD_DONE_TASK_LIMIT, MAX_MESSAGE_LENGTH, SHARED_ROOM } from "../../_defs";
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
import { installedShimPath, resolveNativeShim } from "../cli/shim-resolver";
import { checkFolder as checkDocsFolderOnDisk } from "../docs/folder-check";
import type { FolderCheck } from "../docs/folder-check";
import type { WorkspaceDocsManager } from "../docs/workspace-docs";
import { HOST_ADAPTERS } from "../hooks/adapters";
import { describeWake } from "../hooks/notices";
import { recordWakeFailure } from "../hooks/wake-failures";
import { describeDelivery } from "../proposals/proposal-store";
import type { AnswerDelivery, AnswerInput, ProposalDetail, ProposalStore, ProposalSummary } from "../proposals/proposal-store";
import { findAdapter } from "../secrets/format/registry";
import type { SecretPromptHub } from "../secrets/prompt-hub";
import { LocalEnvStore } from "../secrets/store";
import { RoomError } from "../store/room-error";
import type {
    BoardTask,
    DoneTaskPage,
    FinishedTask,
    MessageSearchResult,
    PendingMessage,
    RoomOverviewAgent,
    RoomOverviewMessage,
    RoomStore,
    TaskDetail,
    TaskSummary,
    WakeTarget,
} from "../store/room-store";
import {
    canonicalPathKey,
    checkEntryName,
    DEFAULT_DOCS_MAX_BYTES,
    inspectWorkspace,
    isForbiddenDocsFolder,
    MIN_DOCS_MAX_BYTES,
} from "../workspace/conventions";
import type { ResolvedDocsLibrary, WorkspaceInspection } from "../workspace/conventions";
import type {
    AgentCurrentTask,
    BoardActionName,
    BoardChangeEvent,
    ClientApplyResult,
    ClientPreviewResult,
    ClientRegistrationStatus,
    ClientSetupAction,
    ConcosSettings,
    DocsFolderConfig,
    PendingSecretView,
    PreviewFileDiff,
    RemoveDocsFolderInput,
    RuntimeInfoResponse,
    SecretFileListResponse,
    SecretSubmitResponse,
    ServerInfo,
    TaskDetailOptions,
    UpsertDocsFolderInput,
    WebBoardBackend,
    WebUiSettingsUpdateResult,
    WorkspaceListResponse,
    WorkspaceProfile,
} from "./contracts";
import type { EventBus } from "./event-bus";
import { pickFolder } from "./folder-picker";
import { loadSettings, saveSettings } from "./settings";

const BOARD_MESSAGE_LIMIT = 40;
const AGENT_CHECKPOINT_LIMIT = 20;
/** Entries of the current task's work record in an agent's detail; its task has the rest. */
const AGENT_WORK_LIMIT = 4;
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
    docsManager?: WorkspaceDocsManager;
    secretPromptHub?: SecretPromptHub;
    proposals?: ProposalStore;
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
        done_task_counts: { workspace_path: string | null; count: number }[];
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
            done_task_counts: this.store.doneTaskCounts(),
            activity: overview.activity,
            unread_for_person: unreadForPerson,
        };
    }

    getAgentDetail(agentId: string): {
        agent: RoomOverviewAgent;
        summary: string;
        current_task: AgentCurrentTask | null;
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
        let currentTask: AgentCurrentTask | null = null;
        const taskId = this.store.currentTaskId(agentId);
        if(taskId != null) {
            const task = this.store.readTask(null, { taskId: taskId, workLimit: AGENT_WORK_LIMIT });
            currentTask = { id: task.id, title: task.title, work_done: task.work_done, earlier_work_done: task.earlier_work_done };
        }
        return { agent: agent, summary: inspected.card.summary, current_task: currentTask, pending: pending, checkpoints: checkpoints };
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

    doneTasks(input: { project?: string | null; query?: string | null; beforeTaskId?: number | null }): DoneTaskPage {
        let workspacePaths: string[] | null = null;
        if(input.project != null) {
            workspacePaths = this.store.doneTaskCounts()
                .map((entry) => entry.workspace_path ?? "")
                .filter((workspacePath) => path.basename(workspacePath) == input.project);
        }
        return this.store.doneTasks({ workspacePaths: workspacePaths, query: input.query, beforeTaskId: input.beforeTaskId, limit: BOARD_DONE_TASK_LIMIT });
    }

    finishedTasks(since: string): { tasks: FinishedTask[] } {
        return { tasks: this.store.finishedTasks(since) };
    }

    getTaskDetail(taskId: number, options: TaskDetailOptions = {}): TaskDetail {
        return this.store.readTask(null, { taskId: taskId, ...options });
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

    messageAgent(agentId: string, text: string): { id: number; delivery: AnswerDelivery; to: string } {
        if(text.trim().length > MAX_MESSAGE_LENGTH) {
            throw new RoomError(`a message has at most ${MAX_MESSAGE_LENGTH} characters`);
        }
        const agent = this.store.getRoomOverview(SHARED_ROOM, 0).agents.find((candidate) => candidate.agent_id == agentId);
        if(agent == null) {
            throw new RoomError(`no agent ${agentId} in room ${SHARED_ROOM}`);
        }
        if(agent.human == true) {
            throw new RoomError("the console writes to agents, and this card is a person");
        }
        const personId = this.store.ensureHumanParticipant(SHARED_ROOM, defaultPersonName());
        const sent = this.store.sendMessage(personId, { to: agentId, kind: "note", text: text, replyTo: null, requestId: null });
        this.eventBus.emit("messages");
        return { id: sent.message_id, delivery: describeDelivery(sent), to: agent.name };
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

    retireFlagged(agentIds: string[] | null = null): { retired: number } {
        const overview = this.store.getRoomOverview(SHARED_ROOM, 0);
        const targets = overview.agents.filter((agent) =>
            agent.human == false
            && agent.left == false
            && agent.ended == false
            && (agentIds == null || agentIds.includes(agent.agent_id))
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

    clearEndedAgents(agentIds: string[] | null = null): { removed: number; kept: number } {
        const result = this.store.clearEndedAgents(Date.now(), agentIds);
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

    private get proposals(): ProposalStore {
        if(this.controls.proposals == null) {
            throw new RoomError("Proposals are not available on this server.");
        }
        return this.controls.proposals;
    }

    listProposals(): { proposals: ProposalSummary[]; decided_count: number } {
        return this.proposals.listForBoard();
    }

    getProposal(id: number): ProposalDetail {
        return this.proposals.read(id);
    }

    answerProposal(id: number, answers: AnswerInput[]): { delivery: AnswerDelivery; to: string; proposal: ProposalDetail } {
        const personId = this.store.ensureHumanParticipant(SHARED_ROOM, defaultPersonName());
        const result = this.proposals.answer(personId, id, answers);
        this.eventBus.emit("proposals");
        this.eventBus.emit("messages");
        return { ...result, proposal: this.proposals.read(id) };
    }

    askProposal(id: number, question: string): { delivery: AnswerDelivery; to: string; proposal: ProposalDetail } {
        const personId = this.store.ensureHumanParticipant(SHARED_ROOM, defaultPersonName());
        const result = this.proposals.ask(personId, id, question);
        this.eventBus.emit("proposals");
        this.eventBus.emit("messages");
        return { ...result, proposal: this.proposals.read(id) };
    }

    confirmProposal(id: number, versionId: number): ProposalDetail {
        this.proposals.confirmRead(id, versionId);
        this.eventBus.emit("proposals");
        return this.proposals.read(id);
    }

    deleteProposal(id: number): { deleted: number; title: string } {
        const result = this.proposals.delete(null, id);
        this.eventBus.emit("proposals");
        return result;
    }

    proposalFile(versionId: number, filePath: string): { type: string; sha256: string; isPage: boolean; read: () => Buffer | null } | null {
        return this.proposals.pageFile(versionId, filePath);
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
        const stagedShim = installedShimPath(server.dataDirectory);
        let shimPath: string | null = null;
        if(fs.existsSync(stagedShim) == true) {
            shimPath = stagedShim;
        }
        else {
            shimPath = resolveNativeShim();
        }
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

    async updateModuleSettings(input: { docs?: boolean; secrets?: boolean }): Promise<{ settings: ConcosSettings }> {
        const server = this.getServerInfo();
        const current = loadSettings(server.dataDirectory);
        const next: ConcosSettings = {
            ...current,
            modules: {
                docs: { enabled: input.docs !== undefined ? input.docs : current.modules.docs.enabled },
                secrets: { enabled: input.secrets !== undefined ? input.secrets : current.modules.secrets.enabled },
            },
        };
        let saved: ConcosSettings;
        try {
            saved = saveSettings(server.dataDirectory, next);
        }
        catch(ex) {
            throw new RoomError(ex instanceof Error ? ex.message : String(ex));
        }
        if(this.controls.reloadSettings != null) {
            await this.controls.reloadSettings();
        }
        else {
            this.eventBus.emit("settings");
        }
        return { settings: saved };
    }

    listPendingSecrets(): PendingSecretView[] {
        return this.controls.secretPromptHub?.listPending() ?? [];
    }

    async submitSecret(id: string, value: string): Promise<SecretSubmitResponse> {
        if(this.controls.secretPromptHub == null) {
            throw new RoomError("Secrets prompt hub is not available on this server.");
        }
        if(typeof id != "string" || id.trim() == "") {
            throw new RoomError("Secret request id is required.");
        }
        if(typeof value != "string" || value == "") {
            throw new RoomError("Secret value must not be empty.");
        }
        let result;
        try {
            result = await this.controls.secretPromptHub.submit(id.trim(), value);
        }
        catch(ex) {
            throw new RoomError(ex instanceof Error ? ex.message : "Failed to save secret.");
        }
        return {
            saved: true,
            id: result.id,
            file: result.file,
            key: result.key,
            wokeAgentId: result.agentId,
        };
    }

    async dismissSecret(id: string): Promise<{ dismissed: boolean; id: string }> {
        if(this.controls.secretPromptHub == null) {
            throw new RoomError("Secrets prompt hub is not available on this server.");
        }
        if(typeof id != "string" || id.trim() == "") {
            throw new RoomError("Secret request id is required.");
        }
        const dismissed = await this.controls.secretPromptHub.dismiss(id.trim());
        return { dismissed: dismissed, id: id.trim() };
    }

    /** Folders the room's agents started in, plus folders configured in settings. */
    private knownWorkspacePaths(settings: ConcosSettings): string[] {
        const overview = this.store.getRoomOverview(SHARED_ROOM, 0);

        const seenKeys = new Set<string>();
        const workspacePaths: string[] = [];
        const addWorkspacePath = (candidate: string | null | undefined): void => {
            if(candidate == null || candidate.trim() == "") {
                return;
            }
            const resolved = path.resolve(candidate.trim());
            const key = canonicalPathKey(resolved);
            if(seenKeys.has(key) == true) {
                return;
            }
            seenKeys.add(key);
            workspacePaths.push(resolved);
        };

        for(const agent of overview.agents) {
            addWorkspacePath(agent.workspace_path);
        }
        for(const profile of settings.workspaces) {
            addWorkspacePath(profile.workspacePath);
        }
        return workspacePaths;
    }

    async listSecretFiles(workspacePath: string): Promise<SecretFileListResponse> {
        const settings = loadSettings(this.getServerInfo().dataDirectory);
        // only folders already in the list: the browser must not be able to scan any folder on disk
        const requestedKey = canonicalPathKey(workspacePath);
        const root = this.knownWorkspacePaths(settings).find((known) => canonicalPathKey(known) == requestedKey);
        if(root == null) {
            throw new RoomError("Unknown workspace.");
        }

        const files: SecretFileListResponse["files"] = [];
        let otherConfigCount = 0;
        for(const file of await new LocalEnvStore(root).listFiles()) {
            const format = findAdapter(file)?.id;
            if(format == "json" || format == "yaml") {
                otherConfigCount += 1;
            }
            else if(format == "dotenv") {
                files.push({ path: file, kind: "env" });
            }
            else if(format == "credstore") {
                files.push({ path: file, kind: "credentials" });
            }
            else if(format == "opaque") {
                files.push({ path: file, kind: "key" });
            }
            else {
                files.push({ path: file, kind: "config" });
            }
        }
        return { workspacePath: root, files: files, otherConfigCount: otherConfigCount };
    }

    listWorkspaces(): WorkspaceListResponse {
        const settings = loadSettings(this.getServerInfo().dataDirectory);
        const workspacePaths = this.knownWorkspacePaths(settings);
        const workspaces: WorkspaceInspection[] = workspacePaths.map((workspacePath) => inspectWorkspace(workspacePath, settings));
        const sharedDocs: ResolvedDocsLibrary[] = settings.sharedDocs.map((entry) => {
            const resolvedRoot = path.resolve(entry.root);
            const exclude = entry.exclude ?? [];
            const maxBytes = entry.maxBytes ?? DEFAULT_DOCS_MAX_BYTES;
            let available = false;
            let fileCount: number | undefined;
            if(isForbiddenDocsFolder(resolvedRoot) == false) {
                try {
                    available = fs.statSync(resolvedRoot).isDirectory();
                }
                catch {
                    available = false;
                }
            }
            if(available == true) {
                const checked = this.checkDocsFolder(resolvedRoot, exclude);
                if(checked.ok == true) {
                    fileCount = checked.files;
                }
            }
            return {
                name: entry.name,
                root: resolvedRoot,
                source: "shared",
                exclude: exclude,
                maxBytes: maxBytes,
                available: available,
                fileCount: fileCount,
            };
        });

        return { workspaces: workspaces, sharedDocs: sharedDocs };
    }

    async upsertWorkspaceDocs(input: UpsertDocsFolderInput): Promise<{ settings: ConcosSettings; inspection?: WorkspaceInspection }> {
        const server = this.getServerInfo();
        const current = loadSettings(server.dataDirectory);
        const name = input.name.trim();
        const nameError = checkEntryName(name);
        if(nameError != null) {
            throw new RoomError(nameError);
        }
        if(typeof input.root != "string" || input.root.trim() == "") {
            throw new RoomError("Docs folder root path is required.");
        }
        const basePath = input.scope == "workspace" && input.workspacePath != null && input.workspacePath.trim() != ""
            ? path.resolve(input.workspacePath.trim())
            : process.cwd();
        const resolvedRoot = path.isAbsolute(input.root.trim())
            ? path.resolve(input.root.trim())
            : path.resolve(basePath, input.root.trim());

        if(isForbiddenDocsFolder(resolvedRoot) == true) {
            throw new RoomError(`Docs folder path is not allowed for security reasons: ${resolvedRoot}`);
        }
        const exclude = (input.exclude ?? []).map((item) => item.trim()).filter((item) => item != "");
        const maxBytes = input.maxBytes !== undefined ? input.maxBytes : undefined;
        if(maxBytes !== undefined && (Number.isInteger(maxBytes) == false || maxBytes < MIN_DOCS_MAX_BYTES)) {
            throw new RoomError(`maxBytes must be an integer of at least ${MIN_DOCS_MAX_BYTES}.`);
        }

        const entry: DocsFolderConfig = { name: name, root: resolvedRoot };
        if(exclude.length > 0) {
            entry.exclude = exclude;
        }
        if(maxBytes !== undefined) {
            entry.maxBytes = maxBytes;
        }

        const next: ConcosSettings = {
            ...current,
            workspaces: current.workspaces.map((profile) => ({
                ...profile,
                docs: profile.docs != null ? [...profile.docs] : undefined,
                docsExclude: profile.docsExclude != null ? [...profile.docsExclude] : undefined,
            })),
            sharedDocs: [...current.sharedDocs],
        };

        let targetWorkspace: string | null = null;
        if(input.scope == "shared") {
            const existingIndex = next.sharedDocs.findIndex((item) => item.name == name);
            if(existingIndex >= 0) {
                next.sharedDocs[existingIndex] = entry;
            }
            else {
                next.sharedDocs.push(entry);
            }
        }
        else {
            if(input.workspacePath == null || input.workspacePath.trim() == "") {
                throw new RoomError("workspacePath is required when scope is workspace.");
            }
            targetWorkspace = path.resolve(input.workspacePath.trim());
            const targetKey = canonicalPathKey(targetWorkspace);
            let profile = next.workspaces.find((item) => canonicalPathKey(item.workspacePath) == targetKey);
            if(profile == null) {
                profile = { workspacePath: targetWorkspace, docs: [] };
                next.workspaces.push(profile);
            }
            const docs = [...(profile.docs ?? [])];
            const existingIndex = docs.findIndex((item) => item.name == name);
            if(existingIndex >= 0) {
                docs[existingIndex] = entry;
            }
            else {
                docs.push(entry);
            }
            profile.docs = docs;
        }

        const saved = saveSettings(server.dataDirectory, next);
        if(this.controls.reloadSettings != null) {
            await this.controls.reloadSettings();
        }
        this.eventBus.emit("workspaces");
        return {
            settings: saved,
            inspection: targetWorkspace != null ? inspectWorkspace(targetWorkspace, saved) : undefined,
        };
    }

    async removeWorkspaceDocs(input: RemoveDocsFolderInput): Promise<{ settings: ConcosSettings }> {
        const server = this.getServerInfo();
        const current = loadSettings(server.dataDirectory);
        const name = input.name.trim();
        if(name == "") {
            throw new RoomError("Docs library name is required.");
        }

        const next: ConcosSettings = {
            ...current,
            workspaces: current.workspaces.map((profile) => ({
                ...profile,
                docs: profile.docs != null ? [...profile.docs] : undefined,
                docsExclude: profile.docsExclude != null ? [...profile.docsExclude] : undefined,
            })),
            sharedDocs: [...current.sharedDocs],
        };

        if(input.scope == "shared") {
            next.sharedDocs = next.sharedDocs.filter((item) => item.name != name);
        }
        else {
            if(input.workspacePath == null || input.workspacePath.trim() == "") {
                throw new RoomError("workspacePath is required when scope is workspace.");
            }
            const targetKey = canonicalPathKey(path.resolve(input.workspacePath.trim()));
            const profile = next.workspaces.find((item) => canonicalPathKey(item.workspacePath) == targetKey);
            if(profile != null && profile.docs != null) {
                profile.docs = profile.docs.filter((item) => item.name != name);
            }
        }

        const saved = saveSettings(server.dataDirectory, next);
        if(this.controls.reloadSettings != null) {
            await this.controls.reloadSettings();
        }
        this.eventBus.emit("workspaces");
        return { settings: saved };
    }

    checkDocsFolder(root: string, exclude: string[] = []): FolderCheck {
        const resolved = path.resolve(root.trim());
        if(this.controls.docsManager != null) {
            return this.controls.docsManager.checkFolder(resolved, exclude);
        }
        return checkDocsFolderOnDisk(resolved, exclude);
    }

    async pickFolder(startPath: string | null, signal: AbortSignal): Promise<{ path: string | null }> {
        return { path: await pickFolder(startPath, signal) };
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
                return this.getTaskDetail(Number(params.taskId), {
                    progressLimit: typeof params.progressLimit == "number" ? params.progressLimit : null,
                    beforeEntryId: typeof params.beforeEntryId == "number" ? params.beforeEntryId : null,
                    workLimit: typeof params.workLimit == "number" ? params.workLimit : null,
                });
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
                return removed;
            }
            case "listPendingSecrets":
                return this.listPendingSecrets();
            case "submitSecret":
                return this.submitSecret(String(params.id ?? ""), String(params.value ?? ""));
            case "dismissSecret":
                return this.dismissSecret(String(params.id ?? ""));
            case "updateModuleSettings":
                return this.updateModuleSettings({
                    docs: typeof params.docs == "boolean" ? params.docs : undefined,
                    secrets: typeof params.secrets == "boolean" ? params.secrets : undefined,
                });
            case "listWorkspaces":
                return this.listWorkspaces();
            case "upsertWorkspaceDocs":
                return this.upsertWorkspaceDocs({
                    scope: params.scope == "shared" ? "shared" : "workspace",
                    workspacePath: typeof params.workspacePath == "string" ? params.workspacePath : undefined,
                    name: String(params.name ?? ""),
                    root: String(params.root ?? ""),
                    exclude: Array.isArray(params.exclude) ? (params.exclude as string[]) : undefined,
                    maxBytes: typeof params.maxBytes == "number" ? params.maxBytes : undefined,
                });
            case "removeWorkspaceDocs":
                return this.removeWorkspaceDocs({
                    scope: params.scope == "shared" ? "shared" : "workspace",
                    workspacePath: typeof params.workspacePath == "string" ? params.workspacePath : undefined,
                    name: String(params.name ?? ""),
                });
            case "checkDocsFolder":
                return this.checkDocsFolder(
                    String(params.root ?? ""),
                    Array.isArray(params.exclude) ? (params.exclude as string[]) : undefined,
                );
            default: {
                const error = new Error(`Unknown board action: ${String(action)}`) as Error & { code: string };
                error.code = "INVALID_ACTION";
                throw error;
            }
        }
    }
}

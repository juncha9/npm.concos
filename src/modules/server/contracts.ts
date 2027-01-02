import type { MessageKind, TaskStatus } from "../../_defs";
import type { RuntimeData } from "../cli/runtime-screen";
import type { FolderCheck } from "../docs/folder-check";
import type { HookEventKind } from "../hooks/types";
import type { AnswerDelivery, AnswerInput, ProposalDetail, ProposalSummary } from "../proposals/proposal-store";
import type {
    BoardTask,
    DoneTaskPage,
    FinishedTask,
    MessageSearchResult,
    PendingMessage,
    RoomOverviewAgent,
    RoomOverviewMessage,
    TaskDetail,
    TaskEntry,
    TaskSummary,
} from "../store/room-store";
import type { ResolvedDocsLibrary, WorkspaceInspection } from "../workspace/conventions";

export interface DocsFolderConfig {
    name: string;
    root: string;
    exclude?: string[];
    maxBytes?: number;
}

export interface WorkspaceProfile {
    /** Canonical workspace root path. */
    workspacePath: string;
    /** Whether ../<name>.docs and ./*.docs auto-detection is enabled (default true). */
    autoDetectDocs?: boolean;
    /** Extra docs folders attached to this workspace. */
    docs?: DocsFolderConfig[];
    /** Extra exclude patterns applied to auto-detected docs in this workspace. */
    docsExclude?: string[];
}

export interface ConcosSettings {
    webUi: {
        /** Default false: no TCP port is opened. */
        enabled: boolean;
        /** Default 0: ephemeral loopback port. 1024..65535 pins a port. */
        port: number;
    };
    modules: {
        /** Built-in markdown docs module (librian). Default true. */
        docs: { enabled: boolean };
        /** Built-in env/secrets module (env-tweezers). Default true. */
        secrets: { enabled: boolean };
    };
    /** Per-workspace overrides and extra docs folders. */
    workspaces: WorkspaceProfile[];
    /** Shared docs folders available across all workspaces. */
    sharedDocs: DocsFolderConfig[];
}

export const DEFAULT_SETTINGS: ConcosSettings = {
    webUi: { enabled: false, port: 0 },
    modules: {
        docs: { enabled: true },
        secrets: { enabled: true },
    },
    workspaces: [],
    sharedDocs: [],
};

export interface PendingSecretView {
    id: string;
    workspacePath: string;
    projectName: string;
    agentId: string | null;
    agentName: string | null;
    file: string;
    key: string;
    multiline: boolean;
    createdAt: string;
    failed: boolean;
    error: string | null;
}

export interface ServerInfo {
    version: string;
    pid: number;
    startedAt: string;
    dataDirectory: string;
    ipcEndpoint: string;
    webUi: { enabled: boolean; url: string | null };
    /** A newer concos installed under the running server, which it is about to give way to. Absent from servers before 1.8.0. */
    newerVersion?: string | null;
}

export interface ServerPidRecord {
    pid: number;
    version: string;
    startedAt: string;
    endpoint: string;
}

export type BoardChangeKind = "agents" | "messages" | "tasks" | "settings" | "secrets" | "workspaces" | "proposals";

export interface BoardChangeEvent {
    seq: number;
    kind: BoardChangeKind;
    at: string;
}

export type ClientSetupAction =
    | "register"
    | "update"
    | "remove"
    | "hooks_on"
    | "hooks_off"
    | "wake_on"
    | "wake_off";

export interface ClientRegistrationStatus {
    id: string;
    label: string;
    state: "not_registered" | "registered" | "update_available" | "needs_attention";
    registered: boolean;
    updateAvailable: boolean;
    supportsHooks: boolean;
    hooksState: "on" | "partial" | "off" | null;
    supportsWake: boolean;
    wakeOn: boolean;
    problems: string[];
    mcpPath: string;
    hooksPath: string | null;
}

export interface PreviewFileDiff {
    path: string;
    hunks: { header: string; lines: { kind: "add" | "remove"; text: string }[] }[];
    keys: string[];
}

export interface ClientPreviewResult {
    host: string;
    action: ClientSetupAction;
    empty: boolean;
    files: PreviewFileDiff[];
    notes: string[];
}

export interface ClientApplyResult {
    host: string;
    action: ClientSetupAction;
    applied: number;
    client: ClientRegistrationStatus;
}

export interface RuntimeInfoResponse {
    server: ServerInfo;
    settings: ConcosSettings;
    nativeShim: { active: boolean; path: string | null };
    data: RuntimeData;
}

export interface WebUiSettingsUpdateResult {
    settings: ConcosSettings;
    closing?: boolean;
    url?: string | null;
}

export interface SecretSubmitResponse {
    saved: true;
    id: string;
    file: string;
    key: string;
    wokeAgentId: string | null;
}

export interface WorkspaceListResponse {
    workspaces: WorkspaceInspection[];
    sharedDocs: ResolvedDocsLibrary[];
}

export type SecretFileKind = "env" | "credentials" | "key" | "config";

/** Where a workspace keeps the files the secrets module handles. Paths only, never keys or values. */
export interface SecretFileListResponse {
    workspacePath: string;
    files: { path: string; kind: SecretFileKind }[];
    /** JSON and YAML files the secrets module also opens; most are ordinary config, so only their number is given. */
    otherConfigCount: number;
}

export interface UpsertDocsFolderInput {
    scope: "workspace" | "shared";
    workspacePath?: string;
    name: string;
    root: string;
    exclude?: string[];
    maxBytes?: number;
}

export interface RemoveDocsFolderInput {
    scope: "workspace" | "shared";
    workspacePath?: string;
    name: string;
}

/** Which of a task's newest progress and work to return; each pages on its own ids. */
export interface TaskDetailOptions {
    progressLimit?: number | null;
    beforeEntryId?: number | null;
    workLimit?: number | null;
    beforeWorkId?: number | null;
}

export interface WebBoardBackend {
    getServerInfo(): ServerInfo;
    getOverview(messageLimit?: number): {
        agents: RoomOverviewAgent[];
        messages: RoomOverviewMessage[];
        message_count: number;
        /** Every task not done, and the newest done ones; `doneTasks` pages to the rest. */
        tasks: BoardTask[];
        done_task_counts: { workspace_path: string | null; count: number }[];
        activity: { events_per_minute: number[]; active_agent_count: number };
        unread_for_person: number;
    };
    getAgentDetail(agentId: string): {
        agent: RoomOverviewAgent;
        summary: string;
        current_task: AgentCurrentTask | null;
        pending: PendingMessage[];
        checkpoints: { id: number; body: string; created_at: string; workspace_path: string | null }[];
    } | null;
    getMessageDetail(messageId: number): RoomOverviewMessage | null;
    searchMessages(input: { query?: string; topic?: string; sender?: string; limit?: number }): MessageSearchResult;
    /** `project`: the folder name the console groups by, which more than one folder can have; empty for tasks of no project. */
    doneTasks(input: { project?: string | null; query?: string | null; beforeTaskId?: number | null }): DoneTaskPage;
    /** `since`: an ISO time in UTC, as the store writes them. */
    finishedTasks(since: string): { tasks: FinishedTask[] };
    getTaskDetail(taskId: number, options?: TaskDetailOptions): TaskDetail;
    editAgentName(agentId: string, displayName: string): { changed: boolean };
    editAgentRole(agentId: string, role: string): { updated: true };
    sendMessage(input: { to: string[] | "all"; text: string; kind?: MessageKind; topics?: string[]; replyTo?: number | null }): { id: number };
    /** A note from the person to one agent; "all" and lists of agents are not taken here. */
    messageAgent(agentId: string, text: string): { id: number; delivery: AnswerDelivery; to: string };
    deleteMessage(messageId: number): { removed: number[] };
    deleteReadMessages(): { removed: number };
    askTidyNotices(): { sent: number };
    retireAgent(agentId: string): { moved_to: string | null };
    /** With ids, only the flagged cards among them. */
    retireFlagged(agentIds?: string[] | null): { retired: number };
    deleteEndedAgent(agentId: string): { removed: number; kept: number };
    /** With ids, only the ended cards among them. */
    clearEndedAgents(agentIds?: string[] | null): { removed: number; kept: number };
    updateTaskStatus(taskId: number, status: TaskStatus, waitingOn?: string | null): TaskSummary;
    deleteTask(taskId: number): { deleted: number; title: string };
    createTask(input: { title: string; instruction: string; waitingOn?: string | null }): TaskSummary;
    /** Every proposal with something open, and the newest decided ones, newest change first. */
    listProposals(): { proposals: ProposalSummary[]; decided_count: number };
    getProposal(id: number): ProposalDetail;
    /** Answers decisions of the newest version, one or several, and sends them to the session that posted it. */
    answerProposal(id: number, answers: AnswerInput[]): { delivery: AnswerDelivery; to: string; proposal: ProposalDetail };
    /** Sends the session that posted the page the user's question about it. */
    askProposal(id: number, question: string): { delivery: AnswerDelivery; to: string; proposal: ProposalDetail };
    /** The user has read this version of an explanation, or the answers beside a mockup; refused when a newer version came. */
    confirmProposal(id: number, versionId: number): ProposalDetail;
    deleteProposal(id: number): { deleted: number; title: string };
    proposalFile(versionId: number, filePath: string): { type: string; sha256: string; isPage: boolean; read: () => Buffer | null } | null;
    wakeAll(): Promise<{ queued: number; noted: number; failed: number }> | { queued: number; noted: number; failed: number };
    listClients(): ClientRegistrationStatus[];
    previewClientSetup(host: string, action: ClientSetupAction): ClientPreviewResult;
    applyClientSetup(host: string, action: ClientSetupAction): ClientApplyResult;
    getRuntimeInfo(): RuntimeInfoResponse;
    updateWebUiSettings(input: { enabled?: boolean; port?: number }): Promise<WebUiSettingsUpdateResult> | WebUiSettingsUpdateResult;
    updateModuleSettings(input: { docs?: boolean; secrets?: boolean }): Promise<{ settings: ConcosSettings }> | { settings: ConcosSettings };
    listPendingSecrets(): PendingSecretView[];
    submitSecret(id: string, value: string): Promise<SecretSubmitResponse> | SecretSubmitResponse;
    dismissSecret(id: string): Promise<{ dismissed: boolean; id: string }> | { dismissed: boolean; id: string };
    listWorkspaces(): WorkspaceListResponse;
    listSecretFiles(workspacePath: string): Promise<SecretFileListResponse>;
    upsertWorkspaceDocs(input: UpsertDocsFolderInput): Promise<{ settings: ConcosSettings; inspection?: WorkspaceInspection }> | { settings: ConcosSettings; inspection?: WorkspaceInspection };
    removeWorkspaceDocs(input: RemoveDocsFolderInput): Promise<{ settings: ConcosSettings }> | { settings: ConcosSettings };
    checkDocsFolder(root: string, exclude?: string[]): FolderCheck;
    /** Opens the system's folder window on this computer; `path` is null when it was closed without a choice. */
    pickFolder(startPath: string | null, signal: AbortSignal): Promise<{ path: string | null }>;
    requestServerRestart(): { restarting: true };
    requestServerStop(): { stopping: true };
    subscribe(listener: (event: BoardChangeEvent) => void): () => void;
}

/** The task an agent is on, with the newest entries of its work record, oldest of those first. */
export interface AgentCurrentTask {
    id: number;
    title: string;
    work_done: TaskEntry[];
    /** Entries older than `work_done`; undefined when there are none. */
    earlier_work_done?: number;
}

export type BoardActionName =
    | "getServerInfo"
    | "getOverview"
    | "getAgentDetail"
    | "getMessageDetail"
    | "searchMessages"
    | "getTaskDetail"
    | "editAgentName"
    | "editAgentRole"
    | "sendMessage"
    | "deleteMessage"
    | "deleteReadMessages"
    | "askTidyNotices"
    | "retireAgent"
    | "retireFlagged"
    | "deleteEndedAgent"
    | "clearEndedAgents"
    | "updateTaskStatus"
    | "deleteTask"
    | "wakeAll"
    | "livePosters"
    | "readMessageIds"
    | "wakeTargets"
    | "heldEndedAgentIds"
    | "inspectAgent"
    | "pendingFor"
    | "clearEndedAgentsForIds"
    | "acknowledgeForPerson"
    | "messageSender"
    | "cleanUp"
    | "listPendingSecrets"
    | "submitSecret"
    | "dismissSecret"
    | "updateModuleSettings"
    | "listWorkspaces"
    | "upsertWorkspaceDocs"
    | "removeWorkspaceDocs"
    | "checkDocsFolder";

export type IpcRequestType =
    | "server.ping"
    | "server.shutdown"
    | "server.reload_settings"
    | "mcp.open"
    | "mcp.request"
    | "mcp.close"
    | "hook.event"
    | "wake.wait"
    | "wake.wait_agent"
    | "board.subscribe"
    | "board.unsubscribe"
    | "board.changed"
    | "board.call"
    | "web.issue_ticket";

export interface IpcRequest {
    id: string;
    type: IpcRequestType;
    payload?: unknown;
}

export interface IpcResponse {
    id: string;
    ok: boolean;
    result?: unknown;
    error?: { code: string; message: string };
}

export interface IpcPush {
    type: "push";
    channel: "board" | "mcp";
    event: unknown;
}

export type IpcFrame = IpcRequest | IpcResponse | IpcPush;

export interface HookEventPayload {
    host: string;
    kind: HookEventKind;
    raw: unknown;
    clientPid?: number;
}

export interface HookEventResponse {
    output: Record<string, unknown>;
    continueReason?: string;
}

export interface WakeWaitPayload {
    host: string;
    raw: unknown;
    clientPid?: number;
    idleMs?: number;
    watchMs?: number;
    /** Time this wait already spent on servers before. Sent only by callers that wait again after a restart. */
    waitedMs?: number;
}

export type WakeWaitResponse =
    | { action: "wake"; text: string }
    | { action: "stop" };

export interface WakeWaitAgentPayload {
    agentId?: string;
    host?: string;
    sessionId?: string;
    idleMs?: number;
    watchMs?: number;
    /** As in `WakeWaitPayload`. */
    waitedMs?: number;
}

export type WakeWaitAgentResponse =
    | { action: "wake"; text: string }
    | { action: "stop"; reason?: "replaced_or_ended" | "not_found" | "native_wake" | "timeout"; host?: string };

export interface WebUiHandle {
    url: string;
    connectedClientCount?(): number;
    issueTicket(): { ticket: string; url: string; expiresAt: string };
    /** Hashes of the signed-in browsers' session ids, for the server that comes after a restart. */
    sessionHashes?(): string[];
    stop(): Promise<void>;
}

/** Optional plug-in slot for 1C to attach the opt-in web UI HTTP/WS server inside daemon.ts. */
export interface WebUiRuntime {
    start(backend: WebBoardBackend, settings: ConcosSettings, sessionHashes?: string[]): Promise<WebUiHandle>;
}

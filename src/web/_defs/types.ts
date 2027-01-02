export type TabKey = "agents" | "tasks" | "proposals" | "messages";

/** A page of the settings window; after "project:" stands the workspacePath. */
export type SettingsPart = "clients" | "modules" | "server" | "shared-docs" | `project:${string}`;
export type AgentsViewMode = "list" | "graph" | "game";
export type ThemePreference = "light" | "dark" | "system";
export type InspectorMode = "agent" | "task" | "message" | "file";
export type WsStatus = "connecting" | "connected" | "disconnected";
export type TaskStatus = "open" | "waiting" | "done";

export interface FileSelection {
    path: string;
    project: string;
    editors: AgentSummary[];
}

export interface AgentContextInfo {
    tokens: number;
    window?: number;
}

export interface AgentIssue {
    kind: string;
    version?: string;
    count?: number;
    since?: string;
}

export interface AgentSummary {
    agent_id: string;
    name: string;
    client: string;
    role?: string;
    task?: string;
    next_step?: string;
    status: string;
    blocker?: string;
    blocker_since?: string;
    workspace_path?: string;
    working_directory?: string;
    current_directory?: string;
    updated_at?: string;
    /** Its session is gone, or its card was taken down (`left`): `markEnded` makes the two one. */
    ended?: boolean;
    left?: boolean;
    human?: boolean;
    pending_count?: number;
    editing?: string[];
    issues?: AgentIssue[];
    context?: AgentContextInfo;
}

export interface PendingAgentMessage {
    id: number;
    from_name: string;
    kind: string;
    preview: string;
    created_at: string;
}

export interface AgentCheckpoint {
    id: number;
    body: string;
    created_at: string;
}

export interface AgentDetail {
    agent: AgentSummary;
    /** Undefined from a server older than this screen, like `current_task`. */
    summary?: string;
    current_task?: {
        id: number;
        title: string;
        work_done: TaskEntry[];
        earlier_work_done?: number;
    } | null;
    pending: PendingAgentMessage[];
    checkpoints: AgentCheckpoint[];
}

export interface TaskSummary {
    id: number;
    title: string;
    status: TaskStatus;
    waiting_on?: string | null;
    workspace_path?: string;
    on?: string[];
    /** Those of `on` at work right now. */
    working?: string[];
    /** How many entries its work record has; undefined from a server older than the game view. */
    work_count?: number;
    updated_at?: string;
}

/** A done task, as the office of the game view shows it. */
export interface FinishedTask {
    id: number;
    title: string;
    workspace_path: string | null;
    closed_at: string;
}

export interface TaskEntry {
    id: number;
    by: string;
    at: string;
    text: string;
}

export interface TaskDetail extends TaskSummary {
    instructions?: TaskEntry[];
    progress?: TaskEntry[];
    /** How many are older than the ones in `progress`. */
    earlier_progress?: number;
    references?: string[];
    /** Undefined from a server older than the work record. */
    work_done?: TaskEntry[];
    earlier_work_done?: number;
}

export interface DoneTaskPage {
    tasks: TaskSummary[];
    has_more: boolean;
}

export interface MessageSummary {
    id: number;
    from_id?: string;
    from_name: string;
    /** Sent by a person, like one `to_human` is for. */
    from_human?: boolean;
    to_human?: boolean;
    to_ids?: string[];
    to_agent_id?: string | null;
    to_name?: string | null;
    recipients?: Array<{ name: string; client?: string }>;
    /** Names of those who have not read it yet; one who has been away for long is left out. */
    waiting_on?: string[];
    resolved?: boolean;
    reply_to?: number | null;
    kind: string;
    posted?: boolean;
    text: string;
    topics?: string[];
    at: string;
}

export interface OverviewData {
    agents: AgentSummary[];
    /** Every task not done, and the newest done ones. */
    tasks: TaskSummary[];
    /** Undefined from a server that keeps done tasks for a week only. */
    done_task_counts?: Array<{ workspace_path: string | null; count: number }>;
    messages: MessageSummary[];
    message_count?: number;
    unread_for_person: number;
    activity?: {
        events_per_minute?: number[];
    };
}

export interface ServerInfo {
    version: string;
    pid?: number;
    ipcEndpoint?: string;
    newerVersion?: string | null;
}

export interface PendingSecretItem {
    id: string;
    key: string;
    file: string;
    projectName: string;
    agentName?: string;
    multiline?: boolean;
    createdAt: string;
    failed?: boolean;
    error?: string;
}

export interface ClientStatusItem {
    id: string;
    label: string;
    state: string;
    registered: boolean;
    updateAvailable: boolean;
    supportsHooks: boolean;
    hooksState?: string;
    supportsWake: boolean;
    wakeOn?: boolean;
    mcpPath: string;
    hooksPath?: string;
    problems?: string[];
}

export interface DiffPreviewData {
    empty?: boolean;
    notes?: string[];
    files?: Array<{
        path: string;
        hunks?: Array<{
            header: string;
            lines?: Array<{ kind: "add" | "remove"; text: string }>;
        }>;
    }>;
}

export interface DocsLibraryView {
    name: string;
    source: string;
    root: string;
    available: boolean;
    fileCount?: number;
}

export interface WorkspaceView {
    projectName: string;
    workspacePath: string;
    hasConcosJson?: boolean;
    concosJsonError?: string | null;
    secrets?: {
        hasCredsDir?: boolean;
        hasEnvFile?: boolean;
        gitignoreWarnings?: string[];
    };
    docs?: DocsLibraryView[];
}

export type SecretFileKind = "env" | "credentials" | "key" | "config";

export interface SecretFilesResponse {
    workspacePath: string;
    files: Array<{ path: string; kind: SecretFileKind }>;
    otherConfigCount: number;
}

export interface WorkspacesResponse {
    workspaces: WorkspaceView[];
    sharedDocs: DocsLibraryView[];
}

export interface DocsFolderCheckResult {
    ok?: boolean;
    message?: string;
    files?: number;
    truncated?: boolean;
    totalBytes?: number;
    largest?: Array<{ path: string; bytes: number }>;
}

export interface RuntimeInfo {
    settings?: {
        webUi?: { enabled: boolean; port: number };
        modules?: {
            docs?: { enabled: boolean };
            secrets?: { enabled: boolean };
        };
    };
    server?: ServerInfo;
    nativeShim?: { active: boolean; path?: string | null };
    data?: {
        database?: { bytes: number; schema?: number };
        newestBackup?: string | null;
        failedWakes?: number;
        sessions?: Array<{ version: string; count: number }>;
    };
}

/** A mockup asks for decisions; an explanation is there to read. */
export type ProposalKind = "mockup" | "explanation";
/** The first three of a mockup, the last three of an explanation. */
export type ProposalState = "pending" | "revising" | "decided" | "unread" | "asked" | "read";

/** A page put to the user (ProposalSummary on the server). */
export interface ProposalSummary {
    id: number;
    kind: ProposalKind;
    title: string;
    state: ProposalState;
    /** The newest version's number. */
    version: number;
    pending: number;
    /** Decisions with a choice, and those with an opinion only. */
    decided: number;
    opinions: number;
    chosen: string[];
    /** Questions about the page, and those without an answer yet. */
    questions: number;
    unanswered: number;
    /** Answers the user has not seen yet. */
    new_answers: number;
    agent_id: string;
    by: string;
    task: number | null;
    workspace_path: string | null;
    created_at: string;
    updated_at: string;
}

export interface ProposalDecision {
    id: number;
    title: string;
    reason: string;
    choices: string[];
    /** Place in `choices`. */
    recommended: number | null;
    /** id of the element in the page this is about; empty without one. */
    anchor: string;
    answer: { choice: number | null; comment: string; at: string } | null;
    /** What the user said about it in an earlier version. */
    earlier: { version: number; choice: string | null; comment: string } | null;
}

export interface ProposalVersion {
    id: number;
    number: number;
    /** Where this browser opens the page, with its key. */
    url: string;
    created_at: string;
    decisions: ProposalDecision[];
}

export interface ProposalQuestion {
    number: number;
    /** The number of the version it was asked on. */
    version: number;
    body: string;
    asked_at: string;
    answer: { text: string; by: string; at: string } | null;
}

export interface ProposalDetail extends Omit<ProposalSummary, "questions"> {
    /** Newest first. */
    versions: ProposalVersion[];
    /** Oldest first. */
    questions: ProposalQuestion[];
}

export interface ProposalList {
    proposals: ProposalSummary[];
    /** Every decided or read one; the list carries only the newest of them. */
    decided_count: number;
}

export type AnswerDelivery = "sent" | "next_turn" | "session_closed" | "no_session";

/** An answer not sent yet. The choice is kept in words: a new version may order them differently. */
export interface ProposalDraft {
    choice: string | null;
    comment: string;
}

export interface WaitingModalState {
    taskId: number;
    title: string;
    currentReason: string;
}

export interface PreviewModalState {
    host: string;
    label: string;
    action: string;
    data: DiffPreviewData;
}

export interface ConfirmModalState {
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void>;
}

export type TabKey = "agents" | "tasks" | "messages" | "settings";
export type ThemePreference = "light" | "dark" | "system";
export type InspectorMode = "agent" | "task" | "message";
export type WsStatus = "connecting" | "connected" | "disconnected";
export type TaskStatus = "open" | "waiting" | "done";

export interface AgentContextInfo {
    tokens: number;
    window?: number;
}

export interface AgentIssue {
    kind: string;
    detail?: string;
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
    ended?: boolean;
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
    updated_at?: string;
}

export interface TaskEntry {
    by: string;
    at: string;
    text: string;
}

export interface TaskDetail extends TaskSummary {
    instructions?: TaskEntry[];
    progress?: TaskEntry[];
}

export interface MessageSummary {
    id: number;
    from_id?: string;
    from_name: string;
    to_ids?: string[];
    to_name?: string;
    kind: string;
    posted?: boolean;
    text: string;
    topics?: string[];
    at: string;
}

export interface OverviewData {
    agents: AgentSummary[];
    tasks: TaskSummary[];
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
    secrets?: {
        hasCredsDir?: boolean;
        hasEnvFile?: boolean;
        gitignoreWarnings?: string[];
    };
    docs?: DocsLibraryView[];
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

import type { MessageKind, TaskStatus } from "../../_defs";
import type {
    BoardTask,
    MessageSearchResult,
    PendingMessage,
    RoomOverviewAgent,
    RoomOverviewMessage,
    TaskDetail,
    TaskSummary,
} from "../store/room-store";

export interface ServerInfo {
    version: string;
    pid: number;
    startedAt: string;
    dataDirectory: string;
    ipcEndpoint: string;
    webUi: { enabled: boolean; url: string | null };
}

export type BoardChangeKind = "agents" | "messages" | "tasks" | "settings";

export interface BoardChangeEvent {
    seq: number;
    kind: BoardChangeKind;
    at: string;
}

export interface WebBoardBackend {
    getServerInfo(): ServerInfo;
    getOverview(messageLimit?: number): {
        agents: RoomOverviewAgent[];
        messages: RoomOverviewMessage[];
        message_count: number;
        tasks: BoardTask[];
        activity: { events_per_minute: number[]; active_agent_count: number };
        unread_for_person: number;
    };
    getAgentDetail(agentId: string): {
        agent: RoomOverviewAgent;
        pending: PendingMessage[];
        checkpoints: { id: number; body: string; created_at: string; workspace_path: string | null }[];
    } | null;
    getMessageDetail(messageId: number): RoomOverviewMessage | null;
    searchMessages(input: { query?: string; topic?: string; sender?: string; limit?: number }): MessageSearchResult;
    getTaskDetail(taskId: number, progressLimit?: number, beforeEntryId?: number | null): TaskDetail;
    editAgentName(agentId: string, displayName: string): { changed: boolean };
    editAgentRole(agentId: string, role: string): { updated: true };
    sendMessage(input: { to: string[] | "all"; text: string; kind?: MessageKind; topics?: string[]; replyTo?: number | null }): { id: number };
    deleteMessage(messageId: number): { removed: number[] };
    deleteReadMessages(): { removed: number };
    askTidyNotices(): { sent: number };
    retireAgent(agentId: string): { moved_to: string | null };
    retireFlagged(): { retired: number };
    deleteEndedAgent(agentId: string): { removed: number; kept: number };
    clearEndedAgents(): { removed: number; kept: number };
    updateTaskStatus(taskId: number, status: TaskStatus, waitingOn?: string | null): TaskSummary;
    deleteTask(taskId: number): { deleted: number; title: string };
    wakeAll(): Promise<{ queued: number; noted: number; failed: number }> | { queued: number; noted: number; failed: number };
    subscribe(listener: (event: BoardChangeEvent) => void): () => void;
}

export interface IssuedTicket {
    ticket: string;
    url: string;
    expiresAt: string;
}

export interface WebUiServerOptions {
    backend: WebBoardBackend;
    port?: number;
    staticDirectory?: string;
    ticketTtlMs?: number;
    maxTickets?: number;
    now?: () => number;
}

export interface WebUiServer {
    readonly host: string;
    readonly port: number;
    readonly url: string;
    issueTicket(): IssuedTicket;
    close(): Promise<void>;
}

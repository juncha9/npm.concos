import type { MessageKind, TaskStatus } from "../../_defs";
import { resolveDataDirectory } from "../../_libs/paths";
import type { AgentCurrentTask, BoardActionName, BoardChangeEvent, IpcPush, ServerInfo } from "../server/contracts";
import { IpcClient, IpcDisconnectedError, IpcRemoteError } from "../server/ipc-client";
import { resolveIpcEndpoint } from "../server/ipc-protocol";
import { ensureServerRunning } from "../server/lifecycle";
import { RoomError } from "../store/room-error";
import type {
    BoardTask,
    InspectResult,
    MessageSearchInput,
    MessageSearchResult,
    PendingMessage,
    RoomOverviewAgent,
    RoomOverviewMessage,
    TaskDetail,
    TaskSummary,
    WakeTarget,
} from "../store/room-store";

export interface BoardOverviewSnapshot {
    agents: RoomOverviewAgent[];
    messages: RoomOverviewMessage[];
    message_count: number;
    tasks: BoardTask[];
    activity: { events_per_minute: number[]; active_agent_count: number };
    unread_for_person: number;
}

export interface BoardAgentDetailSnapshot {
    agent: RoomOverviewAgent;
    summary: string;
    current_task: AgentCurrentTask | null;
    pending: PendingMessage[];
    checkpoints: { id: number; body: string; created_at: string; workspace_path: string | null }[];
}

export interface BoardPoster {
    agent_id: string;
    name: string;
    client: string;
    posts: { id: number; text: string }[];
}

/**
 * Thin IPC client used by the CLI board (`room-board.ts`).
 * Subscribes to server-pushed `BoardChangeEvent`s instead of opening SQLite or polling every 1s.
 */
export class IpcBoardClient {
    private client: IpcClient | null = null;
    private readonly listeners = new Set<(event: BoardChangeEvent) => void>();
    private closed = false;

    constructor(readonly dataDirectory: string = resolveDataDirectory()) {}

    async connect(): Promise<void> {
        if(this.closed == true) {
            return;
        }
        if(this.client != null && this.client.isConnected() == true) {
            return;
        }
        await ensureServerRunning({ dataDirectory: this.dataDirectory });
        const client = new IpcClient(resolveIpcEndpoint(this.dataDirectory));
        await client.connect(3000);
        client.onPush((push: IpcPush) => {
            if(push.channel != "board") {
                return;
            }
            const event = push.event as BoardChangeEvent;
            for(const listener of [...this.listeners]) {
                try {
                    listener(event);
                }
                catch {
                    // ignore listener error
                }
            }
        });
        await client.call("board.subscribe", undefined, { timeoutMs: 3000 });
        this.client = client;
    }

    onBoardEvent(listener: (event: BoardChangeEvent) => void): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    close(): void {
        if(this.closed == true) {
            return;
        }
        this.closed = true;
        this.listeners.clear();
        const active = this.client;
        this.client = null;
        if(active != null) {
            active.close();
        }
    }

    async call<T>(action: BoardActionName, params: Record<string, unknown> = {}): Promise<T> {
        for(let attempt = 0; attempt < 2; attempt += 1) {
            try {
                if(this.client == null || this.client.isConnected() == false) {
                    await this.connect();
                }
                return await this.client!.call<T>("board.call", { action: action, params: params }, { timeoutMs: 5000 });
            }
            catch(ex) {
                if(ex instanceof IpcRemoteError && ex.code == "ROOM_ERROR") {
                    throw new RoomError(ex.message);
                }
                if(ex instanceof IpcDisconnectedError && attempt == 0 && this.closed == false) {
                    this.client?.close();
                    this.client = null;
                    continue;
                }
                throw ex;
            }
        }
        throw new Error(`board.call ${action} failed`);
    }

    getServerInfo(): Promise<ServerInfo> {
        return this.call("getServerInfo");
    }

    getOverview(messageLimit?: number): Promise<BoardOverviewSnapshot> {
        return this.call("getOverview", messageLimit == null ? {} : { messageLimit });
    }

    getAgentDetail(agentId: string): Promise<BoardAgentDetailSnapshot | null> {
        return this.call("getAgentDetail", { agentId });
    }

    getMessageDetail(messageId: number): Promise<RoomOverviewMessage | null> {
        return this.call("getMessageDetail", { messageId });
    }

    searchMessages(input: MessageSearchInput): Promise<MessageSearchResult> {
        return this.call("searchMessages", {
            query: input.text,
            topic: input.topic,
            sender: input.sender,
            limit: input.limit,
        });
    }

    getTaskDetail(taskId: number, progressLimit?: number, workLimit?: number): Promise<TaskDetail> {
        return this.call("getTaskDetail", { taskId, progressLimit, workLimit });
    }

    editAgentName(agentId: string, displayName: string): Promise<{ changed: boolean }> {
        return this.call("editAgentName", { agentId, displayName });
    }

    editAgentRole(agentId: string, role: string): Promise<{ updated: true }> {
        return this.call("editAgentRole", { agentId, role });
    }

    sendMessage(input: {
        to: string[] | "all";
        text: string;
        kind?: MessageKind;
        topics?: string[];
        replyTo?: number | null;
        senderName?: string | null;
    }): Promise<{ id: number }> {
        return this.call("sendMessage", input);
    }

    deleteMessage(messageId: number): Promise<{ removed: number[] }> {
        return this.call("deleteMessage", { messageId });
    }

    deleteReadMessages(): Promise<{ removed: number }> {
        return this.call("deleteReadMessages");
    }

    retireAgent(agentId: string): Promise<{ moved_to: string | null }> {
        return this.call("retireAgent", { agentId });
    }

    deleteEndedAgent(agentId: string): Promise<{ removed: number; kept: number }> {
        return this.call("deleteEndedAgent", { agentId });
    }

    clearEndedAgents(): Promise<{ removed: number; kept: number }> {
        return this.call("clearEndedAgents");
    }

    updateTaskStatus(taskId: number, status: TaskStatus, waitingOn?: string | null, actorName?: string | null): Promise<TaskSummary> {
        return this.call("updateTaskStatus", { taskId, status, waitingOn, actorName });
    }

    deleteTask(taskId: number): Promise<{ deleted: number; title: string }> {
        return this.call("deleteTask", { taskId });
    }

    wakeAll(senderName?: string | null): Promise<{ queued: number; noted: number; failed: number; notesFailed?: number }> {
        return this.call("wakeAll", senderName == null ? {} : { senderName });
    }

    livePosters(): Promise<BoardPoster[]> {
        return this.call("livePosters");
    }

    readMessageIds(): Promise<number[]> {
        return this.call("readMessageIds");
    }

    wakeTargets(): Promise<WakeTarget[]> {
        return this.call("wakeTargets");
    }

    async heldEndedAgentIds(): Promise<Set<string>> {
        const ids = await this.call<string[]>("heldEndedAgentIds");
        return new Set(ids);
    }

    inspectAgent(agentId: string, checkpointLimit: number): Promise<InspectResult> {
        return this.call("inspectAgent", { agentId, checkpointLimit });
    }

    pendingFor(agentId: string): Promise<PendingMessage[]> {
        return this.call("pendingFor", { agentId });
    }

    clearEndedAgentsForIds(agentIds: string[]): Promise<{ removed: number; kept: number }> {
        return this.call("clearEndedAgentsForIds", { agentIds });
    }

    acknowledgeForPerson(displayName: string, messageId: number): Promise<{ ok: true }> {
        return this.call("acknowledgeForPerson", { displayName, messageId });
    }

    messageSender(messageId: number): Promise<{ agent_id: string; human: boolean; left: boolean } | null> {
        return this.call("messageSender", { messageId });
    }

    cleanUp(): Promise<unknown> {
        return this.call("cleanUp");
    }
}

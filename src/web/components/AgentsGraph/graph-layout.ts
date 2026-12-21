import type { Edge, Node } from "@xyflow/react";
import type { AgentSummary, FileSelection, MessageSummary, TaskSummary } from "../../_defs/types.js";

function projectName(workspacePath?: string | null): string {
    if(!workspacePath) return "기타";
    const normalized = workspacePath.replace(/\\/g, "/").replace(/\/+$/, "");
    const parts = normalized.split("/");
    return parts[parts.length - 1] || workspacePath;
}

export type SavedPositions = Record<string, { x: number; y: number }>;

export interface FileNodeData {
    [key: string]: unknown;
    path: string;
    basename: string;
    project: string;
    editors: AgentSummary[];
    overlap: boolean;
    dimmed: boolean;
    selected: boolean;
    onSelectFile: (file: FileSelection) => void;
}

export interface AgentNodeData {
    [key: string]: unknown;
    agent: AgentSummary;
    hasUnreadQuestion: boolean;
    animatePulse: boolean;
    dimmed: boolean;
    selected: boolean;
    onSelectAgent: (agentId: string) => void;
}

export interface TaskNodeData {
    [key: string]: unknown;
    task: TaskSummary;
    dimmed: boolean;
    selected: boolean;
    onSelectTask: (taskId: number) => void;
}

export interface ProjectLaneNodeData {
    [key: string]: unknown;
    project: string;
    agentCount: number;
    blockedCount: number;
    width: number;
    height: number;
    dimmed: boolean;
}

export interface MessageEdgeData {
    [key: string]: unknown;
    message: MessageSummary;
    hot: boolean;
    arcIndex: number;
    dimmed: boolean;
    selected: boolean;
    onSelectMessage: (messageId: number) => void;
}

export interface GraphFileEntry {
    id: string;
    path: string;
    project: string;
    editors: AgentSummary[];
    overlap: boolean;
}

export interface GraphMessageLink {
    id: string;
    message: MessageSummary;
    fromAgentId: string;
    toAgentId: string;
    hot: boolean;
    arcIndex: number;
}

export const GRAPH_DIMS = {
    file: { w: 204, h: 38 },
    agent: { w: 232, h: 68 },
    task: { w: 232, h: 54 },
    colX: { file: 32, agent: 292, task: 648 },
    rowGap: 78,
} as const;

const POS_STORAGE_PREFIX = "concos-graph-pos:";

export function loadSavedPositions(scope: string): SavedPositions {
    try {
        const storage = (globalThis as { localStorage?: Storage }).localStorage;
        const raw = storage?.getItem(`${POS_STORAGE_PREFIX}${scope}`);
        if(!raw) return {};
        const parsed = JSON.parse(raw) as unknown;
        if(parsed == null || typeof parsed !== "object") return {};
        const out: SavedPositions = {};
        for(const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            if(v != null && typeof v === "object") {
                const x = (v as { x?: unknown }).x;
                const y = (v as { y?: unknown }).y;
                if(typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y)) {
                    out[k] = { x, y };
                }
            }
        }
        return out;
    }
    catch {
        return {};
    }
}

export function savePositions(scope: string, positions: SavedPositions): void {
    try {
        const storage = (globalThis as { localStorage?: Storage }).localStorage;
        storage?.setItem(`${POS_STORAGE_PREFIX}${scope}`, JSON.stringify(positions));
    }
    catch {
        // ignore quota/private-mode storage failure
    }
}

export function clearSavedPositions(scope: string): void {
    try {
        const storage = (globalThis as { localStorage?: Storage }).localStorage;
        storage?.removeItem(`${POS_STORAGE_PREFIX}${scope}`);
    }
    catch {
        // ignore
    }
}

export function fileBasename(filePath: string): string {
    const normalized = filePath.replace(/\\/g, "/");
    const parts = normalized.split("/");
    return parts[parts.length - 1] || filePath;
}

export function fileNodeId(project: string, filePath: string): string {
    return `f:${project}:${filePath}`;
}

export function agentNodeId(agentId: string): string {
    return `a:${agentId}`;
}

export function taskNodeId(taskId: number): string {
    return `t:${taskId}`;
}

export function laneNodeId(project: string): string {
    return `lane:${project}`;
}

export function messageEdgeId(messageId: number, toAgentId: string): string {
    return `em:${messageId}:${toAgentId}`;
}

/** Shared cubic Bezier geometry for agent-to-agent right-side message arcs (used by both edge & live pulse). */
export function computeMessageArc(
    sourcePos: { x: number; y: number },
    targetPos: { x: number; y: number },
    arcIndex: number,
): { x0: number; y0: number; x1: number; y1: number; x2: number; y2: number; x3: number; y3: number; midX: number; midY: number } {
    const x0 = sourcePos.x + GRAPH_DIMS.agent.w;
    const y0 = sourcePos.y + GRAPH_DIMS.agent.h / 2 - 12;
    const x3 = targetPos.x + GRAPH_DIMS.agent.w + 2;
    const y3 = targetPos.y + GRAPH_DIMS.agent.h / 2 - 2;
    const bx = Math.max(x0, x3) + 46 + (arcIndex % 6) * 18;
    const mid = evalCubic(x0, y0, bx, y0, bx, y3, x3, y3, 0.5);
    return { x0, y0, x1: bx, y1: y0, x2: bx, y2: y3, x3, y3, midX: mid.x, midY: mid.y };
}

export function evalCubic(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number,
    t: number,
): { x: number; y: number } {
    const u = 1 - t;
    return {
        x: u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
        y: u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
    };
}

function resolveTaskAgents(task: TaskSummary, projectAgents: AgentSummary[], allAgents: AgentSummary[]): AgentSummary[] {
    const out: AgentSummary[] = [];
    const seen = new Set<string>();
    for(const token of task.on ?? []) {
        const match = projectAgents.find((a) => a.name === token || a.agent_id === token)
            ?? allAgents.find((a) => a.name === token || a.agent_id === token);
        if(match != null && seen.has(match.agent_id) == false) {
            seen.add(match.agent_id);
            out.push(match);
        }
    }
    return out;
}

export interface BuildGraphInput {
    agents: AgentSummary[];
    tasks: TaskSummary[];
    messages: MessageSummary[];
    savedPositions: SavedPositions;
    problemsOnly: boolean;
    hoveredNodeId: string | null;
    animatePulse: boolean;
    selectedKey: string | null;
    onSelectAgent: (agentId: string) => void;
    onSelectTask: (taskId: number) => void;
    onSelectMessage: (messageId: number) => void;
    onSelectFile: (file: FileSelection) => void;
}

export interface BuiltGraph {
    nodes: Node[];
    edges: Edge[];
    idealPositions: SavedPositions;
    messageLinks: GraphMessageLink[];
    problemIds: Set<string>;
}

/** Builds deterministic 3-column nodes, derived edges, project lanes and problem highlights from live overview data. */
export function buildAgentsGraph(input: BuildGraphInput): BuiltGraph {
    const {
        agents,
        tasks,
        messages,
        savedPositions,
        problemsOnly,
        hoveredNodeId,
        animatePulse,
        selectedKey,
        onSelectAgent,
        onSelectTask,
        onSelectMessage,
        onSelectFile,
    } = input;

    // Active (non-done) tasks stay focused on current room work
    const activeTasks = tasks.filter((t) => t.status !== "done");
    const agentMap = new Map(agents.map((a) => [a.agent_id, a]));

    // Group by project in deterministic order
    const projectSet = new Set<string>();
    for(const a of agents) projectSet.add(projectName(a.workspace_path));
    for(const t of activeTasks) projectSet.add(projectName(t.workspace_path));
    const projects = [...projectSet].sort((a, b) => a.localeCompare(b, "ko", { numeric: true }));

    // Collect editing files per project
    const files: GraphFileEntry[] = [];
    const fileMap = new Map<string, GraphFileEntry>();
    for(const agent of agents) {
        const proj = projectName(agent.workspace_path);
        for(const fp of agent.editing ?? []) {
            const id = fileNodeId(proj, fp);
            let entry = fileMap.get(id);
            if(entry == null) {
                entry = { id, path: fp, project: proj, editors: [], overlap: false };
                fileMap.set(id, entry);
                files.push(entry);
            }
            if(entry.editors.some((e) => e.agent_id === agent.agent_id) == false) {
                entry.editors.push(agent);
            }
        }
    }
    for(const f of files) {
        f.overlap = f.editors.length > 1;
    }

    // Build message links between visible agents (newest first, capped to keep canvas legible)
    const agentByName = new Map(agents.map((a) => [a.name, a]));
    const resolveAgentId = (id?: string | null, name?: string | null): string | null => {
        if(id && agentMap.has(id)) return id;
        if(name) {
            const match = agentByName.get(name);
            if(match) return match.agent_id;
        }
        return null;
    };

    const messageLinks: GraphMessageLink[] = [];
    const unreadQuestionRecipients = new Set<string>();
    const seenPairs = new Set<string>();
    const orderedMessages = [...messages].sort((a, b) => b.id - a.id);
    for(const msg of orderedMessages) {
        if(msg.posted) continue;
        const fromId = resolveAgentId(msg.from_id, msg.from_name);
        if(fromId == null) continue;

        const recipientIds = new Set<string>();
        for(const tid of msg.to_ids ?? []) {
            if(tid !== fromId && agentMap.has(tid)) recipientIds.add(tid);
        }
        const directTo = resolveAgentId(msg.to_agent_id, msg.to_name);
        if(directTo != null && directTo !== fromId) recipientIds.add(directTo);
        for(const rec of msg.recipients ?? []) {
            const rid = resolveAgentId(null, rec.name);
            if(rid != null && rid !== fromId) recipientIds.add(rid);
        }

        for(const toId of recipientIds) {
            const pairKey = `${fromId}->${toId}:${msg.kind}`;
            if(seenPairs.has(pairKey)) continue;
            seenPairs.add(pairKey);
            const targetAgent = agentMap.get(toId);
            const waitingNames = msg.waiting_on ?? [];
            const isWaitingOnTarget = targetAgent != null && (
                waitingNames.includes(targetAgent.name)
                || (msg.resolved === false && (targetAgent.pending_count ?? 0) > 0)
            );
            const hot = msg.kind === "question" && isWaitingOnTarget;
            if(hot) {
                unreadQuestionRecipients.add(toId);
            }
            messageLinks.push({
                id: messageEdgeId(msg.id, toId),
                message: msg,
                fromAgentId: fromId,
                toAgentId: toId,
                hot,
                arcIndex: messageLinks.length,
            });
            if(messageLinks.length >= 14) break;
        }
        if(messageLinks.length >= 14) break;
    }

    // Compute problem set for "문제만 강조"
    const problemIds = new Set<string>();
    for(const agent of agents) {
        if(agent.blocker || (agent.issues?.length ?? 0) > 0) {
            problemIds.add(agentNodeId(agent.agent_id));
        }
    }
    for(const file of files) {
        if(file.overlap) {
            problemIds.add(file.id);
            for(const ed of file.editors) problemIds.add(agentNodeId(ed.agent_id));
        }
    }
    for(const link of messageLinks) {
        if(link.hot) {
            problemIds.add(link.id);
            problemIds.add(agentNodeId(link.fromAgentId));
            problemIds.add(agentNodeId(link.toAgentId));
        }
    }
    for(const task of activeTasks) {
        const proj = projectName(task.workspace_path);
        const projAgents = agents.filter((a) => projectName(a.workspace_path) === proj);
        const assigned = resolveTaskAgents(task, projAgents, agents);
        const touchesBlocked = assigned.some((a) => Boolean(a.blocker));
        if(task.status === "waiting" || touchesBlocked) {
            problemIds.add(taskNodeId(task.id));
            for(const a of assigned) problemIds.add(agentNodeId(a.agent_id));
        }
    }

    // Deterministic ideal 3-column positions per project
    const idealPositions: SavedPositions = {};
    const projectNodeKeys = new Map<string, string[]>();
    let cursorY = 44;

    for(const proj of projects) {
        const projAgents = agents.filter((a) => projectName(a.workspace_path) === proj);
        const projFiles = files.filter((f) => f.project === proj);
        const projTasks = activeTasks.filter((t) => projectName(t.workspace_path) === proj);
        const keys: string[] = [];
        projectNodeKeys.set(proj, keys);

        const top = cursorY + 46;
        const rowOf = new Map<string, number>();
        projAgents.forEach((a, i) => {
            const id = agentNodeId(a.agent_id);
            rowOf.set(a.agent_id, i);
            idealPositions[id] = { x: GRAPH_DIMS.colX.agent, y: top + i * GRAPH_DIMS.rowGap };
            keys.push(id);
        });

        const placeColumn = <T,>(
            items: T[],
            desiredRow: (item: T) => number,
            getId: (item: T) => string,
            colX: number,
            yOffset: number,
        ): number => {
            const used = new Set<number>();
            let maxRow = -1;
            for(const item of items) {
                let row = desiredRow(item);
                while(used.has(row)) row += 1;
                used.add(row);
                maxRow = Math.max(maxRow, row);
                const id = getId(item);
                idealPositions[id] = { x: colX, y: top + row * GRAPH_DIMS.rowGap + yOffset };
                keys.push(id);
            }
            return maxRow + 1;
        };

        const fileRows = placeColumn(
            projFiles,
            (f) => rowOf.get(f.editors[0]?.agent_id ?? "") ?? 0,
            (f) => f.id,
            GRAPH_DIMS.colX.file,
            15,
        );

        const assignedTasks = projTasks.filter((t) => resolveTaskAgents(t, projAgents, agents).length > 0);
        const unassignedTasks = projTasks.filter((t) => resolveTaskAgents(t, projAgents, agents).length === 0);
        const taskRows = placeColumn(
            [...assignedTasks, ...unassignedTasks],
            (t) => {
                const owners = resolveTaskAgents(t, projAgents, agents);
                return owners.length > 0 ? (rowOf.get(owners[0].agent_id) ?? 0) : projAgents.length;
            },
            (t) => taskNodeId(t.id),
            GRAPH_DIMS.colX.task,
            7,
        );

        const rowCount = Math.max(projAgents.length, fileRows, taskRows, 1);
        cursorY = top + rowCount * GRAPH_DIMS.rowGap + 36;
    }

    const posOf = (id: string) => savedPositions[id] ?? idealPositions[id] ?? { x: 0, y: 0 };

    // Build hover neighbor set so hovering a node spotlights its connected edges & neighbors
    const edges: Edge[] = [];
    const connectedByNode = new Map<string, Set<string>>();
    const registerConnection = (a: string, b: string) => {
        const sa = connectedByNode.get(a) ?? new Set<string>();
        sa.add(b);
        connectedByNode.set(a, sa);
        const sb = connectedByNode.get(b) ?? new Set<string>();
        sb.add(a);
        connectedByNode.set(b, sb);
    };

    for(const f of files) {
        for(const ed of f.editors) {
            registerConnection(f.id, agentNodeId(ed.agent_id));
        }
    }
    for(const t of activeTasks) {
        const proj = projectName(t.workspace_path);
        const projAgents = agents.filter((a) => projectName(a.workspace_path) === proj);
        for(const a of resolveTaskAgents(t, projAgents, agents)) {
            registerConnection(agentNodeId(a.agent_id), taskNodeId(t.id));
        }
    }
    for(const link of messageLinks) {
        registerConnection(agentNodeId(link.fromAgentId), agentNodeId(link.toAgentId));
    }

    const isNodeDimmed = (id: string): boolean => {
        if(problemsOnly && problemIds.has(id) == false) return true;
        if(hoveredNodeId != null && hoveredNodeId !== id) {
            return (connectedByNode.get(hoveredNodeId)?.has(id) ?? false) == false;
        }
        return false;
    };

    const isEdgeDimmed = (sourceId: string, targetId: string, edgeKey?: string): boolean => {
        if(problemsOnly) {
            if(edgeKey != null && problemIds.has(edgeKey)) {
                // explicit problem edge
            }
            else if(problemIds.has(sourceId) == false || problemIds.has(targetId) == false) {
                return true;
            }
        }
        if(hoveredNodeId != null) {
            return hoveredNodeId !== sourceId && hoveredNodeId !== targetId;
        }
        return false;
    };

    // Derived edges: File -> Agent
    for(const file of files) {
        for(const editor of file.editors) {
            const targetId = agentNodeId(editor.agent_id);
            const dimmed = isEdgeDimmed(file.id, targetId);
            edges.push({
                id: `ef:${file.id}:${editor.agent_id}`,
                source: file.id,
                target: targetId,
                sourceHandle: "file-out",
                targetHandle: "agent-left",
                type: "smoothstep",
                selectable: false,
                deletable: false,
                focusable: false,
                className: [
                    "concos-edge-file",
                    file.overlap ? "concos-edge-overlap" : "",
                    dimmed ? "concos-edge-dim" : "",
                ].filter(Boolean).join(" "),
            });
        }
    }

    // Derived edges: Agent -> Task
    for(const task of activeTasks) {
        const proj = projectName(task.workspace_path);
        const projAgents = agents.filter((a) => projectName(a.workspace_path) === proj);
        const assigned = resolveTaskAgents(task, projAgents, agents);
        const targetId = taskNodeId(task.id);
        for(const agent of assigned) {
            const sourceId = agentNodeId(agent.agent_id);
            const isWorking = (task.working ?? []).includes(agent.name) || (task.working ?? []).includes(agent.agent_id);
            const dimmed = isEdgeDimmed(sourceId, targetId);
            edges.push({
                id: `et:${agent.agent_id}:${task.id}`,
                source: sourceId,
                target: targetId,
                sourceHandle: "agent-task",
                targetHandle: "task-in",
                type: "smoothstep",
                label: isWorking ? "작업 중" : "배정",
                selectable: false,
                deletable: false,
                focusable: false,
                className: [
                    "concos-edge-task",
                    isWorking ? "concos-edge-working" : "",
                    dimmed ? "concos-edge-dim" : "",
                ].filter(Boolean).join(" "),
            });
        }
    }

    // Derived edges: Agent -> Agent messages (custom right-side arc)
    for(const link of messageLinks) {
        const sourceId = agentNodeId(link.fromAgentId);
        const targetId = agentNodeId(link.toAgentId);
        const dimmed = isEdgeDimmed(sourceId, targetId, link.id);
        const data: MessageEdgeData = {
            message: link.message,
            hot: link.hot,
            arcIndex: link.arcIndex,
            dimmed,
            selected: selectedKey === `m:${link.message.id}`,
            onSelectMessage,
        };
        edges.push({
            id: link.id,
            source: sourceId,
            target: targetId,
            sourceHandle: "agent-msg-out",
            targetHandle: "agent-msg-in",
            type: "messageArc",
            selectable: true,
            deletable: false,
            data,
        });
    }

    // Project lane enclosure nodes behind entity nodes
    const nodes: Node[] = [];
    for(const proj of projects) {
        const keys = projectNodeKeys.get(proj) ?? [];
        if(keys.length === 0) continue;
        let x0 = Infinity;
        let y0 = Infinity;
        let x1 = -Infinity;
        let y1 = -Infinity;
        for(const id of keys) {
            const p = posOf(id);
            const dim = id.startsWith("f:") ? GRAPH_DIMS.file : id.startsWith("a:") ? GRAPH_DIMS.agent : GRAPH_DIMS.task;
            x0 = Math.min(x0, p.x);
            y0 = Math.min(y0, p.y);
            x1 = Math.max(x1, p.x + dim.w);
            y1 = Math.max(y1, p.y + dim.h);
        }
        const padX = 22;
        const padTop = 42;
        const padBottom = 20;
        const projAgents = agents.filter((a) => projectName(a.workspace_path) === proj);
        const laneDimmed = problemsOnly && keys.every((k) => problemIds.has(k) == false);
        const laneData: ProjectLaneNodeData = {
            project: proj,
            agentCount: projAgents.length,
            blockedCount: projAgents.filter((a) => Boolean(a.blocker)).length,
            width: Math.max(280, x1 - x0 + padX * 2),
            height: Math.max(110, y1 - y0 + padTop + padBottom),
            dimmed: laneDimmed,
        };
        nodes.push({
            id: laneNodeId(proj),
            type: "projectLane",
            position: { x: x0 - padX, y: y0 - padTop },
            initialWidth: laneData.width,
            initialHeight: laneData.height,
            data: laneData,
            draggable: false,
            selectable: false,
            focusable: false,
            deletable: false,
            zIndex: -10,
        });
    }

    // File nodes
    for(const file of files) {
        const data: FileNodeData = {
            path: file.path,
            basename: fileBasename(file.path),
            project: file.project,
            editors: file.editors,
            overlap: file.overlap,
            dimmed: isNodeDimmed(file.id),
            selected: selectedKey === `f:${file.path}`,
            onSelectFile,
        };
        nodes.push({
            id: file.id,
            type: "fileNode",
            position: posOf(file.id),
            initialWidth: GRAPH_DIMS.file.w,
            initialHeight: GRAPH_DIMS.file.h,
            data,
            deletable: false,
        });
    }

    // Agent nodes
    for(const agent of agents) {
        const id = agentNodeId(agent.agent_id);
        const data: AgentNodeData = {
            agent,
            hasUnreadQuestion: unreadQuestionRecipients.has(agent.agent_id),
            animatePulse,
            dimmed: isNodeDimmed(id),
            selected: selectedKey === `a:${agent.agent_id}`,
            onSelectAgent,
        };
        nodes.push({
            id,
            type: "agentNode",
            position: posOf(id),
            initialWidth: GRAPH_DIMS.agent.w,
            initialHeight: GRAPH_DIMS.agent.h,
            data,
            deletable: false,
        });
    }

    // Task nodes
    for(const task of activeTasks) {
        const id = taskNodeId(task.id);
        const data: TaskNodeData = {
            task,
            dimmed: isNodeDimmed(id),
            selected: selectedKey === `t:${task.id}`,
            onSelectTask,
        };
        nodes.push({
            id,
            type: "taskNode",
            position: posOf(id),
            initialWidth: GRAPH_DIMS.task.w,
            initialHeight: GRAPH_DIMS.task.h,
            data,
            deletable: false,
        });
    }

    return { nodes, edges, idealPositions, messageLinks, problemIds };
}

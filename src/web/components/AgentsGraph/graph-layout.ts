import type { Edge, Node } from "@xyflow/react";
import { overlapArea, type Rect } from "./graph-routes.js";
import type { AgentSummary, FileSelection, MessageSummary, TaskSummary } from "../../_defs/types.js";

function projectName(workspacePath?: string | null): string {
    if(!workspacePath) {
        return "기타";
    }
    const normalized = workspacePath.replace(/\\/g, "/").replace(/\/+$/, "");
    const parts = normalized.split("/");
    return parts[parts.length - 1] || workspacePath;
}

export type SavedPositions = Record<string, { x: number; y: number }>;
export type TaskToneIndex = 0 | 1 | 2 | 3;

export interface TaskTagInfo {
    id: number;
    title: string;
    status: TaskSummary["status"];
    waitingOn?: string | null;
    assigneeCount: number;
    tone: TaskToneIndex;
    isWorking: boolean;
}

export interface AgentNodeData {
    [key: string]: unknown;
    agent: AgentSummary;
    /** Solo tasks (1 assignee) or secondary tasks outside this agent's primary group frame. */
    taskTags: TaskTagInfo[];
    /** A file another agent edits at the same time. */
    sharedFile: FileSelection | null;
    hasUnreadQuestion: boolean;
    animatePulse: boolean;
    dimmed: boolean;
    selected: boolean;
    onSelectAgent: (agentId: string) => void;
    onSelectTask: (taskId: number) => void;
    onSelectFile: (file: FileSelection) => void;
}

export interface TaskFrameNodeData {
    [key: string]: unknown;
    task: TaskSummary;
    tone: TaskToneIndex;
    assigneeCount: number;
    workingCount: number;
    hasBlocked: boolean;
    width: number;
    height: number;
    dimmed: boolean;
    selected: boolean;
    onSelectTask: (taskId: number) => void;
}

export interface ProjectLaneNodeData {
    [key: string]: unknown;
    project: string;
    agentCount: number;
    workingCount: number;
    blockedCount: number;
    overlapCount: number;
    /** Solo (1 assignee) and unassigned (0 assignees) tasks displayed as interactive chips in the project header. */
    headerTasks: TaskTagInfo[];
    headerCols: number;
    /** Width of the chip grid. A lane widened by dragged cards keeps it, so the rows stay as laid out. */
    headerWidth: number;
    selectedTaskId: number | null;
    /** Left end and height of the line above the agents outside the frames. */
    standbyDivider: { x: number; y: number } | null;
    standbyLabel: string;
    width: number;
    height: number;
    dimmed: boolean;
    onSelectTask: (taskId: number) => void;
}

export interface MessageEdgeData {
    [key: string]: unknown;
    message: MessageSummary;
    hot: boolean;
    /** The two wrote to each other: one line with an arrow at both ends. */
    both: boolean;
    dimmed: boolean;
    /** This message, or the agent at one of its ends, is the one picked. */
    selected: boolean;
    onSelectMessage: (messageId: number) => void;
}

export interface GraphMessageLink {
    id: string;
    message: MessageSummary;
    fromAgentId: string;
    toAgentId: string;
    hot: boolean;
}

export const GRAPH_DIMS = {
    agent: { w: 248, h: 128 },
    gapX: 22,
    agentRowGap: 34,
    framePadX: 16,
    framePadTop: 64,
    framePadBottom: 16,
    frameGapY: 18,
    frameGapX: 24,
    sectionGapY: 40,
    lanePadX: 20,
    lanePadTop: 56,
    /** With one row of task chips; each further row adds chipRow. */
    lanePadTopWithChips: 90,
    /** Chip height plus the gap to the next row, as in the stylesheet. */
    chipRow: 30,
    chipMinW: 220,
    chipGapX: 8,
    /** Cards side by side in a lane when no canvas size is given, and the choices when one is. */
    laneCols: { frames: 3, cards: 3 },
    frameColChoices: [3, 4, 5, 6, 7],
    cardColChoices: [2, 3, 4, 5, 6, 7],
    lanePadBottom: 22,
    projectGapX: 28,
    projectGapY: 28,
    targetAspectRatio: 1.24,
} as const;

export const FIT_PADDING_PX = 24;
/** Below this the cards cannot be read, so a crowded room opens at its top instead of whole. */
export const READABLE_ZOOM = 0.6;

const POS_STORAGE_PREFIX = "concos-graph-pos-v4:";

export function loadSavedPositions(scope: string): SavedPositions {
    try {
        const storage = (globalThis as { localStorage?: Storage }).localStorage;
        const raw = storage?.getItem(`${POS_STORAGE_PREFIX}${scope}`);
        if(!raw) {
            return {};
        }
        const parsed = JSON.parse(raw) as unknown;
        if(parsed == null || typeof parsed !== "object") {
            return {};
        }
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

export function agentNodeId(agentId: string): string {
    return `a:${agentId}`;
}

export function taskFrameId(taskId: number): string {
    return `tf:${taskId}`;
}

export function laneNodeId(project: string): string {
    return `lane:${project}`;
}

export function messageEdgeId(messageId: number, toAgentId: string): string {
    return `em:${messageId}:${toAgentId}`;
}

// by name, not by status: a card keeps its place while its agent works, as in the list
function compareAgents(a: AgentSummary, b: AgentSummary): number {
    return a.name.localeCompare(b.name, "ko", { numeric: true });
}

function cardRect(pos: { x: number; y: number }): Rect {
    return { x: pos.x, y: pos.y, w: GRAPH_DIMS.agent.w, h: GRAPH_DIMS.agent.h };
}

/** Most cards side by side: in a row of task frames, and among the agents outside them. */
export interface LaneColumns {
    frames: number;
    cards: number;
}

interface LayoutLimits {
    /** Task frames as laid out; a frame grows with the members dragged out of it. */
    frames: { memberIds: string[]; rect: Rect }[];
    /** What no card or frame may cover, such as the divider's label. */
    obstacles: Rect[];
    /** Highest and leftmost place of a card: below the task chips and inside the lane. */
    min: SavedPositions;
}

function frameRect(frame: LayoutLimits["frames"][number], positions: SavedPositions): Rect {
    let { x, y } = frame.rect;
    let right = x + frame.rect.w;
    let bottom = y + frame.rect.h;
    for(const id of frame.memberIds) {
        const pos = positions[id];
        x = Math.min(x, pos.x - GRAPH_DIMS.framePadX);
        y = Math.min(y, pos.y - GRAPH_DIMS.framePadTop);
        right = Math.max(right, pos.x + GRAPH_DIMS.agent.w + GRAPH_DIMS.framePadX);
        bottom = Math.max(bottom, pos.y + GRAPH_DIMS.agent.h + GRAPH_DIMS.framePadBottom);
    }
    return { x, y, w: right - x, h: bottom - y };
}

/**
 * Where each card of a project goes: where it was dragged, unless it would cover something there,
 * itself or through the task frame it stretches. Such a card returns to its own place. Places given
 * by the layout never overlap, so this ends.
 */
export function resolvePositions(
    ideal: SavedPositions,
    saved: SavedPositions,
    limits: LayoutLimits = { frames: [], obstacles: [], min: {} },
): SavedPositions {
    const result: SavedPositions = {};
    const moved = new Set<string>();
    for(const [id, pos] of Object.entries(ideal)) {
        result[id] = pos;
        const dragged = saved[id];
        if(dragged != null) {
            const min = limits.min[id];
            result[id] = min == null ? dragged : { x: Math.max(min.x, dragged.x), y: Math.max(min.y, dragged.y) };
            moved.add(id);
        }
    }
    const covering = (): string | undefined => {
        const lastMoved = [...moved].reverse();
        const rects = Object.entries(result).map(([id, pos]) => ({ id, rect: cardRect(pos) }));
        const card = lastMoved.find((id) => {
            const rect = cardRect(result[id]);
            return rects.some((other) => other.id !== id && overlapArea(rect, other.rect) > 0)
                || limits.obstacles.some((obstacle) => overlapArea(rect, obstacle) > 0);
        });
        if(card != null) {
            return card;
        }
        const frames = limits.frames.map((frame) => ({ memberIds: frame.memberIds, rect: frameRect(frame, result) }));
        for(const frame of frames) {
            const strangers = rects.filter((other) => frame.memberIds.includes(other.id) === false && overlapArea(frame.rect, other.rect) > 0);
            const touching = frames.filter((other) => other !== frame && overlapArea(frame.rect, other.rect) > 0);
            const blocked = limits.obstacles.some((obstacle) => overlapArea(frame.rect, obstacle) > 0);
            if(strangers.length === 0 && touching.length === 0 && blocked === false) {
                continue;
            }
            const involved = new Set([...frame.memberIds, ...strangers.map((other) => other.id), ...touching.flatMap((other) => other.memberIds)]);
            const culprit = lastMoved.find((id) => involved.has(id));
            if(culprit != null) {
                return culprit;
            }
        }
        return undefined;
    };
    for(let id = covering(); id != null; id = covering()) {
        result[id] = ideal[id];
        moved.delete(id);
    }
    return result;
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

function squadColumnsFor(count: number, maxCols: number): number {
    if(count <= 1) return 1;
    if(count === 2) return 2;
    if(count === 3) return 3;
    if(count === 4) return 2;
    return count > 6 ? Math.min(4, maxCols) : 3;
}

interface PlacedFrame {
    task: TaskSummary;
    tone: TaskToneIndex;
    memberIds: string[];
    localX: number;
    localY: number;
    width: number;
    height: number;
}

interface ProjectBlockLayout {
    project: string;
    width: number;
    height: number;
    /** From the lane's corner, with the dragged cards where they were dropped. */
    localPositions: SavedPositions;
    /** Without the room dragged cards add. */
    headerWidth: number;
    nodeKeys: string[];
    frames: PlacedFrame[];
    headerTasks: TaskTagInfo[];
    headerCols: number;
    standbyDivider: { x: number; y: number } | null;
    standbyLabel: string;
    headerPadTop: number;
}

export interface BuildGraphInput {
    agents: AgentSummary[];
    tasks: TaskSummary[];
    messages: MessageSummary[];
    /** From below the task chips of the card's lane, so a card stays in it when chips or other lanes grow. */
    savedPositions: SavedPositions;
    problemsOnly: boolean;
    /** The room to fill. `cols` are the columns in use, kept unless others read clearly larger. */
    canvas?: { width: number; height: number; cols: LaneColumns | null };
    /** Fades what the selected item is not connected to. */
    spotlight: boolean;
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
    /** The corner each card's saved position counts from. */
    origins: SavedPositions;
    messageLinks: GraphMessageLink[];
    problemIds: Set<string>;
    problemCount: number;
    /** Columns the lanes were laid out in, and the size of the whole. */
    cols: LaneColumns;
    bounds: { width: number; height: number };
}

/**
 * Builds the Option 1+3 Hybrid layout:
 *  - Multi-agent tasks (2+ agents) render as labeled Task Group Frames wrapping their members (zero Task->Agent wires).
 *  - Solo (1 agent) and unassigned (0 agents) tasks render as interactive color-coded chips in the project header,
 *    with matching `#id` tags on their agent cards.
 *  - The only edges are Agent<->Agent messages: unanswered questions always, the rest once a card or message is picked. A file two agents edit at once is a mark on their cards.
 */
export function buildAgentsGraph(input: BuildGraphInput): BuiltGraph {
    const {
        agents,
        tasks,
        messages,
        savedPositions,
        canvas,
        problemsOnly,
        spotlight,
        animatePulse,
        selectedKey,
        onSelectAgent,
        onSelectTask,
        onSelectMessage,
        onSelectFile,
    } = input;

    const activeTasks = tasks.filter((t) => t.status !== "done");
    const agentMap = new Map(agents.map((a) => [a.agent_id, a]));

    // Group projects: larger projects first for balanced 2D shelf packing
    const projectSet = new Set<string>();
    for(const a of agents) projectSet.add(projectName(a.workspace_path));
    for(const t of activeTasks) projectSet.add(projectName(t.workspace_path));

    const projects = [...projectSet].sort((a, b) => {
        const aAgents = agents.filter((x) => projectName(x.workspace_path) === a);
        const bAgents = agents.filter((x) => projectName(x.workspace_path) === b);
        if(bAgents.length !== aAgents.length) {
            return bAgents.length - aAgents.length;
        }
        return a.localeCompare(b, "ko", { numeric: true });
    });

    // Files that two or more agents edit at once; what one agent edits alone is on its panel only
    const editedFiles = new Map<string, FileSelection>();
    for(const agent of agents) {
        const project = projectName(agent.workspace_path);
        for(const path of new Set(agent.editing ?? [])) {
            const key = `${project}\0${path}`;
            const file = editedFiles.get(key) ?? { path, project, editors: [] };
            file.editors.push(agent);
            editedFiles.set(key, file);
        }
    }
    const sharedFiles = [...editedFiles.values()].filter((file) => file.editors.length > 1);

    // Build message links between visible agents
    const agentByName = new Map(agents.map((a) => [a.name, a]));
    const resolveAgentId = (id?: string | null, name?: string | null): string | null => {
        if(id && agentMap.has(id)) {
            return id;
        }
        if(name) {
            const match = agentByName.get(name);
            if(match) {
                return match.agent_id;
            }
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
            });
        }
    }

    // Resolve task -> assigned agents and deterministic tone index per project
    const taskAssignedMap = new Map<number, AgentSummary[]>();
    const taskToneMap = new Map<number, TaskToneIndex>();
    for(const proj of projects) {
        const projAgents = agents.filter((a) => projectName(a.workspace_path) === proj);
        const projTasks = activeTasks
            .filter((t) => projectName(t.workspace_path) === proj)
            .sort((a, b) => a.id - b.id);
        projTasks.forEach((task, idx) => {
            taskAssignedMap.set(task.id, resolveTaskAgents(task, projAgents, agents));
            const tone: TaskToneIndex = task.status === "waiting" ? 3 : ((idx % 4) as TaskToneIndex);
            taskToneMap.set(task.id, tone);
        });
    }

    // Classify multi-agent tasks (2+ primary members -> group frame) vs light tasks (0-1 members -> header chips + tags)
    const primaryMultiFrameByAgent = new Map<string, TaskSummary>();
    const multiTasksByProject = new Map<string, Array<{ task: TaskSummary; members: AgentSummary[] }>>();
    const lightTasksByProject = new Map<string, TaskSummary[]>();

    for(const proj of projects) {
        const projAgents = agents.filter((a) => projectName(a.workspace_path) === proj).sort(compareAgents);
        const projTasks = activeTasks.filter((t) => projectName(t.workspace_path) === proj);

        // Candidate multi-agent tasks sorted by member count desc, then task id
        const sortedTasks = [...projTasks].sort((a, b) => {
            const diff = (taskAssignedMap.get(b.id)?.length ?? 0) - (taskAssignedMap.get(a.id)?.length ?? 0);
            return diff !== 0 ? diff : a.id - b.id;
        });

        const claimedForFrame = new Set<string>();
        const multiFrames: Array<{ task: TaskSummary; members: AgentSummary[] }> = [];
        const lightTasks: TaskSummary[] = [];

        for(const task of sortedTasks) {
            const assigned = (taskAssignedMap.get(task.id) ?? []).filter((a) => projectName(a.workspace_path) === proj);
            const available = assigned.filter((a) => claimedForFrame.has(a.agent_id) == false);
            if(available.length >= 2) {
                const orderedMembers = [...available].sort(compareAgents);
                for(const m of orderedMembers) {
                    claimedForFrame.add(m.agent_id);
                    primaryMultiFrameByAgent.set(m.agent_id, task);
                }
                multiFrames.push({ task, members: orderedMembers });
            }
            else {
                lightTasks.push(task);
            }
        }

        // Larger squads first, then id: a frame keeps its place when a member gets blocked
        multiFrames.sort((a, b) => {
            if(b.members.length !== a.members.length) return b.members.length - a.members.length;
            return a.task.id - b.task.id;
        });

        multiTasksByProject.set(proj, multiFrames);
        lightTasksByProject.set(proj, lightTasks.sort((a, b) => a.id - b.id));
    }

    // Compute problem set for "문제만 강조"
    const problemIds = new Set<string>();
    let directProblemCount = 0;
    for(const agent of agents) {
        if(agent.blocker || (agent.issues?.length ?? 0) > 0) {
            problemIds.add(agentNodeId(agent.agent_id));
            directProblemCount += 1;
        }
    }
    for(const file of sharedFiles) {
        directProblemCount += 1;
        for(const editor of file.editors) problemIds.add(agentNodeId(editor.agent_id));
    }
    for(const link of messageLinks) {
        if(link.hot) {
            problemIds.add(link.id);
            directProblemCount += 1;
            problemIds.add(agentNodeId(link.fromAgentId));
            problemIds.add(agentNodeId(link.toAgentId));
        }
    }
    for(const task of activeTasks) {
        const assigned = taskAssignedMap.get(task.id) ?? [];
        // a waiting task is not a problem in itself: it waits for a decision or an approval
        if(assigned.some((a) => Boolean(a.blocker))) {
            problemIds.add(taskFrameId(task.id));
        }
    }

    const aspect = canvas == null ? GRAPH_DIMS.targetAspectRatio : canvas.width / Math.max(1, canvas.height);

    const arrange = (maxCols: LaneColumns, saved: SavedPositions) => {
        // Build local layout per project block
        const projectBlocks: ProjectBlockLayout[] = [];
        for(const proj of projects) {
            const projAgents = agents.filter((a) => projectName(a.workspace_path) === proj).sort(compareAgents);
            const multiFrames = multiTasksByProject.get(proj) ?? [];
            const lightTasks = lightTasksByProject.get(proj) ?? [];
            if(projAgents.length === 0 && multiFrames.length === 0 && lightTasks.length === 0) {
                continue;
            }

            const headerTasks: TaskTagInfo[] = lightTasks.map((task) => {
                const assigned = taskAssignedMap.get(task.id) ?? [];
                const working = assigned.some((a) => (task.working ?? []).includes(a.name) || (task.working ?? []).includes(a.agent_id));
                return {
                    id: task.id,
                    title: task.title,
                    status: task.status,
                    waitingOn: task.waiting_on,
                    assigneeCount: assigned.length,
                    tone: taskToneMap.get(task.id) ?? 0,
                    isWorking: working,
                };
            });

            // further chip rows push everything below down, once the lane's width and so the row count is known
            let headerPadTop: number = headerTasks.length > 0 ? GRAPH_DIMS.lanePadTopWithChips : GRAPH_DIMS.lanePadTop;
            const localPos: SavedPositions = {};
            const nodeKeys: string[] = [];
            const placedFrames: PlacedFrame[] = [];

            let curY: number = headerPadTop;
            let maxContentX = 0;
            /** The last row of frames, whose right side is free. */
            const lastRow = { x: 0, y: 0, h: 0, cardCols: 0 };

            // (1) Multi-agent Task Group Frames (2+ members)
            if(multiFrames.length > 0) {
                const frameRowW = maxCols.frames * GRAPH_DIMS.agent.w + (maxCols.frames - 1) * GRAPH_DIMS.gapX + GRAPH_DIMS.framePadX * 2;
                let rowX: number = GRAPH_DIMS.lanePadX;
                let rowH = 0;
                let rowCardCols = 0;
                for(let idx = 0; idx < multiFrames.length; idx++) {
                    const { task, members } = multiFrames[idx];
                    const cols = squadColumnsFor(members.length, maxCols.frames);
                    const rows = Math.ceil(members.length / cols);
                    const gridW = cols * GRAPH_DIMS.agent.w + (cols - 1) * GRAPH_DIMS.gapX;
                    const gridH = rows * GRAPH_DIMS.agent.h + (rows - 1) * GRAPH_DIMS.agentRowGap;
                    const frameW = gridW + GRAPH_DIMS.framePadX * 2;
                    const frameH = GRAPH_DIMS.framePadTop + gridH + GRAPH_DIMS.framePadBottom;
                    if(rowX > GRAPH_DIMS.lanePadX && rowX + frameW > GRAPH_DIMS.lanePadX + frameRowW) {
                        rowX = GRAPH_DIMS.lanePadX;
                        curY += rowH + GRAPH_DIMS.frameGapY;
                        rowH = 0;
                        rowCardCols = 0;
                    }
                    rowCardCols += cols;
                    const frameX = rowX;
                    const frameY = curY;

                    const memberIds: string[] = [];
                    members.forEach((member, mIdx) => {
                        const col = mIdx % cols;
                        const row = Math.floor(mIdx / cols);
                        const aid = agentNodeId(member.agent_id);
                        localPos[aid] = {
                            x: frameX + GRAPH_DIMS.framePadX + col * (GRAPH_DIMS.agent.w + GRAPH_DIMS.gapX),
                            y: frameY + GRAPH_DIMS.framePadTop + row * (GRAPH_DIMS.agent.h + GRAPH_DIMS.agentRowGap),
                        };
                        nodeKeys.push(aid);
                        memberIds.push(aid);
                    });

                    placedFrames.push({
                        task,
                        tone: taskToneMap.get(task.id) ?? 0,
                        memberIds,
                        localX: frameX,
                        localY: frameY,
                        width: frameW,
                        height: frameH,
                    });

                    maxContentX = Math.max(maxContentX, frameX + frameW);
                    rowX += frameW + GRAPH_DIMS.frameGapX;
                    rowH = Math.max(rowH, frameH);
                }
                Object.assign(lastRow, { x: rowX, y: curY, h: rowH, cardCols: rowCardCols });
                curY += rowH;
            }

            // (2) Remaining agents (solo-tasked or unassigned)
            const remainingAgents = projAgents.filter((a) => primaryMultiFrameByAgent.has(a.agent_id) == false);
            let standbyDivider: { x: number; y: number } | null = null;
            let standbyLabel = "";

            if(remainingAgents.length > 0) {
                const besideCols = multiFrames.length > 0 ? Math.max(0, maxCols.cards - lastRow.cardCols) : 0;
                let besideCount = 0;
                if(multiFrames.length > 0) {
                    const hasSolo = remainingAgents.some((a) =>
                        lightTasks.some((t) => (taskAssignedMap.get(t.id) ?? []).some((x) => x.agent_id === a.agent_id)),
                    );
                    standbyLabel = hasSolo
                        ? `개별 · 미배정 에이전트 · ${remainingAgents.length}`
                        : `작업 미배정 · ${remainingAgents.length}`;
                    if(besideCols > 0) {
                        // in line with the cards of the frames
                        const rowStep = GRAPH_DIMS.agent.h + GRAPH_DIMS.agentRowGap;
                        const besideRows = Math.floor((lastRow.h - GRAPH_DIMS.framePadTop - GRAPH_DIMS.framePadBottom + GRAPH_DIMS.agentRowGap) / rowStep);
                        besideCount = Math.min(remainingAgents.length, besideCols * besideRows);
                        standbyDivider = { x: lastRow.x, y: lastRow.y + 32 };
                        remainingAgents.slice(0, besideCount).forEach((agent, idx) => {
                            const aid = agentNodeId(agent.agent_id);
                            const ax = lastRow.x + (idx % besideCols) * (GRAPH_DIMS.agent.w + GRAPH_DIMS.gapX);
                            localPos[aid] = { x: ax, y: lastRow.y + GRAPH_DIMS.framePadTop + Math.floor(idx / besideCols) * rowStep };
                            nodeKeys.push(aid);
                            maxContentX = Math.max(maxContentX, ax + GRAPH_DIMS.agent.w);
                        });
                        curY += besideCount < remainingAgents.length ? GRAPH_DIMS.agentRowGap : 0;
                    }
                    else {
                        standbyDivider = { x: GRAPH_DIMS.lanePadX, y: curY + 18 };
                        curY += GRAPH_DIMS.sectionGapY + 10;
                    }
                }
                else if(headerTasks.length > 0) {
                    // Open corridor below project header chips so non-adjacent overhead message arcs clear cleanly
                    curY += 28;
                }

                const restCols = multiFrames.length > 0
                    ? maxCols.cards
                    : remainingAgents.length <= 3
                        ? remainingAgents.length
                        : Math.min(maxCols.cards, Math.ceil(remainingAgents.length / 2));
                const rest = remainingAgents.slice(besideCount);
                // under a row with cards beside its frames, spread to that row's right end
                const step = besideCount > 0 && restCols > 1
                    ? (maxContentX - GRAPH_DIMS.lanePadX - GRAPH_DIMS.agent.w) / (restCols - 1)
                    : GRAPH_DIMS.agent.w + GRAPH_DIMS.gapX;
                rest.forEach((agent, idx) => {
                    const aid = agentNodeId(agent.agent_id);
                    const ax = Math.round(GRAPH_DIMS.lanePadX + (idx % restCols) * step);
                    const ay = curY + Math.floor(idx / restCols) * (GRAPH_DIMS.agent.h + GRAPH_DIMS.agentRowGap);
                    localPos[aid] = { x: ax, y: ay };
                    nodeKeys.push(aid);
                    maxContentX = Math.max(maxContentX, ax + GRAPH_DIMS.agent.w);
                });
                const rows = Math.ceil(rest.length / restCols);
                curY += rows * GRAPH_DIMS.agent.h + Math.max(0, rows - 1) * GRAPH_DIMS.agentRowGap;
            }

            // three columns, or as many as the cards below are wide
            const chipStep = GRAPH_DIMS.chipMinW + GRAPH_DIMS.chipGapX;
            const chipCols = Math.min(headerTasks.length, Math.max(3, Math.floor((maxContentX - GRAPH_DIMS.lanePadX + GRAPH_DIMS.chipGapX) / chipStep)));
            const chipsW = chipCols * GRAPH_DIMS.chipMinW + Math.max(0, chipCols - 1) * GRAPH_DIMS.chipGapX;
            const blockW = Math.max(320, GRAPH_DIMS.lanePadX * 2 + chipsW, maxContentX + GRAPH_DIMS.lanePadX);

            const extraRows = Math.max(0, Math.ceil(headerTasks.length / Math.max(1, chipCols)) - 1);
            if(extraRows > 0) {
                const shift = extraRows * GRAPH_DIMS.chipRow;
                headerPadTop += shift;
                curY += shift;
                for(const pos of Object.values(localPos)) {
                    pos.y += shift;
                }
                for(const frame of placedFrames) {
                    frame.localY += shift;
                }
                if(standbyDivider != null) {
                    standbyDivider.y += shift;
                }
            }
            const framed = new Set(placedFrames.flatMap((frame) => frame.memberIds));
            const min: SavedPositions = {};
            const savedLocal: SavedPositions = {};
            for(const id of nodeKeys) {
                min[id] = { x: GRAPH_DIMS.lanePadX, y: headerPadTop };
                if(framed.has(id)) {
                    min[id] = { x: GRAPH_DIMS.lanePadX + GRAPH_DIMS.framePadX, y: headerPadTop + GRAPH_DIMS.framePadTop };
                }
                if(saved[id] != null) {
                    savedLocal[id] = { x: saved[id].x, y: saved[id].y + headerPadTop };
                }
            }
            const frameLimits = placedFrames.map((frame) => ({
                memberIds: frame.memberIds,
                rect: { x: frame.localX, y: frame.localY, w: frame.width, h: frame.height },
            }));
            const obstacles = standbyDivider == null ? [] : [{ x: standbyDivider.x, y: standbyDivider.y - 10, w: blockW - standbyDivider.x, h: 20 }];
            const shownPos = resolvePositions(localPos, savedLocal, { frames: frameLimits, obstacles, min });

            // the lane covers its dragged cards, so the next lanes are placed clear of them
            let laneRight = blockW;
            let laneBottom = Math.max(146, curY + GRAPH_DIMS.lanePadBottom);
            for(const pos of Object.values(shownPos)) {
                const rect = cardRect(pos);
                laneRight = Math.max(laneRight, rect.x + rect.w + GRAPH_DIMS.lanePadX);
                laneBottom = Math.max(laneBottom, rect.y + rect.h + GRAPH_DIMS.lanePadBottom);
            }
            placedFrames.forEach((frame, index) => {
                const rect = frameRect(frameLimits[index], shownPos);
                frame.localX = rect.x;
                frame.localY = rect.y;
                frame.width = rect.w;
                frame.height = rect.h;
                laneRight = Math.max(laneRight, rect.x + rect.w + GRAPH_DIMS.lanePadX);
                laneBottom = Math.max(laneBottom, rect.y + rect.h + GRAPH_DIMS.lanePadBottom);
            });

            projectBlocks.push({
                project: proj,
                width: laneRight,
                height: laneBottom,
                localPositions: shownPos,
                headerWidth: blockW - GRAPH_DIMS.lanePadX * 2,
                nodeKeys,
                frames: placedFrames,
                headerTasks,
                headerCols: chipCols,
                standbyDivider,
                standbyLabel,
                headerPadTop,
            });
        }

        // Aspect-ratio-aware 2D Shelf Packing across projects
        const positions: SavedPositions = {};
        const origins: SavedPositions = {};
        const projectOffset = new Map<string, { x: number; y: number }>();

        let shelfX = 28;
        let shelfY = 28;
        let shelfRowH = 0;
        let totalW = 0;

        for(const block of projectBlocks) {
            if(shelfX > 28) {
                const sameRowW = Math.max(totalW, shelfX - 28 + block.width);
                const sameRowH = (shelfY - 28) + Math.max(shelfRowH, block.height);
                const sameRatioDist = Math.abs(sameRowW / Math.max(sameRowH, 1) - aspect);

                const nextRowW = Math.max(totalW, block.width);
                const nextRowH = (shelfY - 28) + shelfRowH + GRAPH_DIMS.projectGapY + block.height;
                const nextRatioDist = Math.abs(nextRowW / Math.max(nextRowH, 1) - aspect);

                const severeHeightMismatch = block.height * 2.2 < shelfRowH || shelfRowH * 2.2 < block.height;
                if(severeHeightMismatch || nextRatioDist < sameRatioDist || (canvas == null && sameRowW > 1520)) {
                    shelfX = 28;
                    shelfY += shelfRowH + GRAPH_DIMS.projectGapY;
                    shelfRowH = 0;
                }
            }

            projectOffset.set(block.project, { x: shelfX, y: shelfY });
            for(const [id, pt] of Object.entries(block.localPositions)) {
                positions[id] = { x: shelfX + pt.x, y: shelfY + pt.y };
                origins[id] = { x: shelfX, y: shelfY + block.headerPadTop };
            }

            totalW = Math.max(totalW, shelfX - 28 + block.width);
            shelfX += block.width + GRAPH_DIMS.projectGapX;
            shelfRowH = Math.max(shelfRowH, block.height);
        }

        const bounds = { width: 0, height: 0 };
        for(const block of projectBlocks) {
            const offset = projectOffset.get(block.project)!;
            bounds.width = Math.max(bounds.width, offset.x + block.width);
            bounds.height = Math.max(bounds.height, offset.y + block.height);
        }
        return { projectBlocks, projectOffset, positions, origins, bounds };
    };

    // chosen without the dragged cards, so moving a card does not rearrange the others
    let cols: LaneColumns = GRAPH_DIMS.laneCols;
    if(canvas != null) {
        const scaleOf = (choice: LaneColumns) => {
            const { bounds } = arrange(choice, {});
            const scale = Math.min(canvas.width / Math.max(1, bounds.width), canvas.height / Math.max(1, bounds.height));
            // the layout starts 28 from the corner
            const isCutSideways = (canvas.width - FIT_PADDING_PX * 2) / Math.max(1, bounds.width - 28) < READABLE_ZOOM;
            // shown no smaller than readable, a room is better scrolled down than sideways
            return isCutSideways ? scale / 10 : scale;
        };
        cols = canvas.cols ?? GRAPH_DIMS.laneCols;
        let best = scaleOf(cols) * (canvas.cols == null ? 1.03 : 1.15);
        const frameChoices = primaryMultiFrameByAgent.size > 0 ? GRAPH_DIMS.frameColChoices : [cols.frames];
        for(const frames of frameChoices) {
            for(const cards of GRAPH_DIMS.cardColChoices) {
                const scale = scaleOf({ frames, cards });
                if(scale > best) {
                    cols = { frames, cards };
                    best = scale;
                }
            }
        }
    }
    const { projectBlocks, projectOffset, positions, origins, bounds } = arrange(cols, savedPositions);
    const posOf = (id: string) => positions[id] ?? { x: 0, y: 0 };

    const selectedTaskId = selectedKey != null && selectedKey.startsWith("t:")
        ? Number(selectedKey.slice(2))
        : null;

    // Cards and lines connected to the selected item; null while nothing is singled out
    const lit = spotlight && selectedKey != null ? { nodes: new Set<string>(), edges: new Set<string>() } : null;
    if(lit != null) {
        const members = new Set((selectedTaskId == null ? [] : taskAssignedMap.get(selectedTaskId) ?? []).map((a) => agentNodeId(a.agent_id)));
        members.forEach((id) => lit.nodes.add(id));
        for(const file of sharedFiles) {
            if(selectedKey === `f:${file.path}`) {
                file.editors.forEach((editor) => lit.nodes.add(agentNodeId(editor.agent_id)));
            }
        }
        for(const link of messageLinks) {
            const from = agentNodeId(link.fromAgentId);
            const to = agentNodeId(link.toAgentId);
            if(selectedKey === from || selectedKey === to || selectedKey === `m:${link.message.id}` || (members.has(from) && members.has(to))) {
                lit.nodes.add(from).add(to);
                lit.edges.add(link.id);
            }
        }
        if(selectedKey?.startsWith("a:")) {
            lit.nodes.add(selectedKey);
        }
    }

    const isNodeDimmed = (id: string): boolean =>
        (problemsOnly && problemIds.has(id) == false) || (lit != null && lit.nodes.has(id) == false);

    const isEdgeDimmed = (sourceId: string, targetId: string, edgeId: string): boolean => {
        const isProblem = problemIds.has(edgeId) || (problemIds.has(sourceId) && problemIds.has(targetId));
        return (problemsOnly && isProblem == false) || (lit != null && lit.edges.has(edgeId) == false);
    };

    // lines run behind the cards and the frames' titles; those of the selected item come above them, a selected card included
    const edgeZIndex = (edgeId: string): number => lit?.edges.has(edgeId) ? 2000 : -15;

    // Lines on the canvas: questions waiting for an answer, and what belongs to the selected item
    const edges: Edge[] = [];
    const drawn = new Map<string, Edge>();
    for(const link of messageLinks) {
        const selected = selectedKey === `m:${link.message.id}`;
        if(link.hot == false && selected == false && lit?.edges.has(link.id) != true) {
            continue;
        }
        const sourceId = agentNodeId(link.fromAgentId);
        const targetId = agentNodeId(link.toAgentId);
        const dimmed = isEdgeDimmed(sourceId, targetId, link.id);
        // messages between the same two agents share a line; the newest, or the selected one, opens from it
        const pair = `${[sourceId, targetId].sort().join(" ")} ${link.hot}`;
        const line = drawn.get(pair);
        if(line != null) {
            const shared = line.data as MessageEdgeData;
            shared.both ||= line.source === targetId;
            if(selected) {
                shared.message = link.message;
                shared.selected = true;
            }
            continue;
        }
        const data: MessageEdgeData = {
            message: link.message,
            hot: link.hot,
            both: false,
            dimmed,
            selected: selected || lit?.edges.has(link.id) == true,
            onSelectMessage,
        };
        const edge: Edge = {
            id: link.id,
            zIndex: edgeZIndex(link.id),
            source: sourceId,
            target: targetId,
            sourceHandle: "agent-msg-out",
            targetHandle: "agent-msg-in",
            type: "messageLine",
            selectable: true,
            deletable: false,
            data,
        };
        edges.push(edge);
        drawn.set(pair, edge);
    }

    // Build nodes: Project Zones (-20) -> Task Group Frames (-10) -> Agent nodes (0)
    const nodes: Node[] = [];

    for(const block of projectBlocks) {
        const offset = projectOffset.get(block.project) ?? { x: 28, y: 28 };

        const projAgents = agents.filter((a) => projectName(a.workspace_path) === block.project);
        const projOverlaps = sharedFiles.filter((file) => file.project === block.project).length;
        const laneDimmed = problemsOnly && block.nodeKeys.every((k) => problemIds.has(k) == false);

        const laneData: ProjectLaneNodeData = {
            project: block.project,
            agentCount: projAgents.length,
            workingCount: projAgents.filter((a) => a.status === "working" && !a.blocker && !a.ended).length,
            blockedCount: projAgents.filter((a) => Boolean(a.blocker)).length,
            overlapCount: projOverlaps,
            headerTasks: block.headerTasks,
            headerCols: block.headerCols,
            headerWidth: block.headerWidth,
            selectedTaskId,
            standbyDivider: block.standbyDivider,
            standbyLabel: block.standbyLabel,
            width: block.width,
            height: block.height,
            dimmed: laneDimmed,
            onSelectTask,
        };

        nodes.push({
            id: laneNodeId(block.project),
            type: "projectLane",
            position: offset,
            initialWidth: laneData.width,
            initialHeight: laneData.height,
            data: laneData,
            draggable: false,
            selectable: false,
            focusable: false,
            deletable: false,
            zIndex: -20,
        });

        // Multi-agent Task Group Frames inside this project
        for(const frame of block.frames) {
            const assigned = taskAssignedMap.get(frame.task.id) ?? [];
            const workingCount = assigned.filter((a) =>
                (frame.task.working ?? []).includes(a.name) || (frame.task.working ?? []).includes(a.agent_id),
            ).length;
            const frameDimmed = (problemsOnly && problemIds.has(taskFrameId(frame.task.id)) == false && frame.memberIds.every((m) => problemIds.has(m) == false))
                || (lit != null && (selectedTaskId != null ? selectedTaskId !== frame.task.id : frame.memberIds.every((m) => lit.nodes.has(m) == false)));

            const frameData: TaskFrameNodeData = {
                task: frame.task,
                tone: frame.tone,
                assigneeCount: assigned.length,
                workingCount,
                hasBlocked: assigned.some((a) => Boolean(a.blocker)),
                width: frame.width,
                height: frame.height,
                dimmed: frameDimmed,
                selected: selectedTaskId === frame.task.id,
                onSelectTask,
            };

            nodes.push({
                id: taskFrameId(frame.task.id),
                type: "taskFrame",
                position: { x: offset.x + frame.localX, y: offset.y + frame.localY },
                initialWidth: frameData.width,
                initialHeight: frameData.height,
                data: frameData,
                draggable: false,
                selectable: false,
                focusable: false,
                deletable: false,
                zIndex: -10,
            });
        }
    }

    // Agent nodes
    for(const agent of agents) {
        const id = agentNodeId(agent.agent_id);
        const primaryFrameTask = primaryMultiFrameByAgent.get(agent.agent_id);
        const taskTags: TaskTagInfo[] = activeTasks
            .filter((t) => {
                if(primaryFrameTask != null && t.id === primaryFrameTask.id) {
                    return false;
                }
                return (taskAssignedMap.get(t.id) ?? []).some((a) => a.agent_id === agent.agent_id);
            })
            .map((t) => ({
                id: t.id,
                title: t.title,
                status: t.status,
                waitingOn: t.waiting_on,
                assigneeCount: (taskAssignedMap.get(t.id) ?? []).length,
                tone: taskToneMap.get(t.id) ?? 0,
                isWorking: (t.working ?? []).includes(agent.name) || (t.working ?? []).includes(agent.agent_id),
            }));

        const data: AgentNodeData = {
            agent,
            taskTags,
            sharedFile: sharedFiles.find((file) => file.editors.includes(agent)) ?? null,
            hasUnreadQuestion: unreadQuestionRecipients.has(agent.agent_id),
            animatePulse,
            dimmed: isNodeDimmed(id),
            selected: selectedKey === `a:${agent.agent_id}`,
            onSelectAgent,
            onSelectTask,
            onSelectFile,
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

    return {
        nodes,
        edges,
        origins,
        messageLinks,
        problemIds,
        problemCount: directProblemCount,
        cols,
        bounds,
    };
}

import type { Edge, Node } from "@xyflow/react";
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

export interface FileNodeData {
    [key: string]: unknown;
    path: string;
    basename: string;
    dirname: string;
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
    /** Solo tasks (1 assignee) or secondary tasks outside this agent's primary group frame. */
    taskTags: TaskTagInfo[];
    editingCount: number;
    hasOverlap: boolean;
    hasUnreadQuestion: boolean;
    animatePulse: boolean;
    dimmed: boolean;
    selected: boolean;
    onSelectAgent: (agentId: string) => void;
    onSelectTask: (taskId: number) => void;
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
    standbyDividerY: number | null;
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
    arcIndex: number;
    /** Where on the arc its label sits, 0 to 1: off the cards where the arc allows it. */
    labelT: number;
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

export interface CubicArcGeometry {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    x3: number;
    y3: number;
    midX: number;
    midY: number;
}

export const GRAPH_DIMS = {
    agent: { w: 248, h: 112 },
    file: { w: 212, h: 48 },
    gapX: 22,
    agentRowGap: 34,
    framePadX: 16,
    framePadTop: 64,
    framePadBottom: 16,
    frameGapY: 18,
    frameGapX: 24,
    agentToFileGap: 50,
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
    laneCols: 3,
    laneColChoices: [3, 4, 5, 6, 7],
    lanePadBottom: 22,
    projectGapX: 28,
    projectGapY: 28,
    targetAspectRatio: 1.24,
} as const;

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

export function fileBasename(filePath: string): string {
    const normalized = filePath.replace(/\\/g, "/");
    const parts = normalized.split("/");
    return parts[parts.length - 1] || filePath;
}

export function fileDirname(filePath: string): string {
    const normalized = filePath.replace(/\\/g, "/");
    const idx = normalized.lastIndexOf("/");
    if(idx <= 0) {
        return "";
    }
    const dir = normalized.slice(0, idx);
    const parts = dir.split("/").filter(Boolean);
    if(parts.length <= 2) {
        return parts.join("/");
    }
    return `…/${parts.slice(-2).join("/")}`;
}

export function fileNodeId(project: string, filePath: string): string {
    return `f:${project}:${filePath}`;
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

export function fileEdgeId(fileId: string, agentId: string): string {
    return `ef:${fileId}:${agentId}`;
}

export function messageEdgeId(messageId: number, toAgentId: string): string {
    return `em:${messageId}:${toAgentId}`;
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

/**
 * Shared cubic Bezier geometry for agent-to-agent message arcs (used by both edge & live pulse).
 * Arches cleanly through the reserved open corridor above cards so badges never clip.
 */
export function computeMessageArc(
    sourcePos: { x: number; y: number },
    targetPos: { x: number; y: number },
    arcIndex: number,
): CubicArcGeometry {
    const w = GRAPH_DIMS.agent.w;
    const h = GRAPH_DIMS.agent.h;
    const dx = targetPos.x - sourcePos.x;
    const dy = targetPos.y - sourcePos.y;
    const stagger = (arcIndex % 4) * 14;

    // Case 1: Same horizontal row — overhead arch cleanly above cards and below any frame header
    if(Math.abs(dy) < 44) {
        const goingRight = dx >= 0;
        const gap = Math.abs(dx) - w;
        const isAdjacent = gap <= 88;
        const x0 = goingRight ? sourcePos.x + w * (isAdjacent ? 0.82 : 0.78) : sourcePos.x + w * (isAdjacent ? 0.18 : 0.22);
        const x3 = goingRight ? targetPos.x + w * (isAdjacent ? 0.18 : 0.22) : targetPos.x + w * (isAdjacent ? 0.82 : 0.78);
        const y0 = sourcePos.y;
        const y3 = targetPos.y;
        // the arc rises to 3/4 of the lift: at most 24, inside the free strip between a frame's title and its cards
        const lift = isAdjacent ? (20 + (arcIndex % 2) * 10) : (24 + (arcIndex % 3) * 4);
        const cy = Math.min(y0, y3) - lift;
        const x1 = x0 + (x3 - x0) * 0.24;
        const x2 = x0 + (x3 - x0) * 0.76;
        const mid = evalCubic(x0, y0, x1, cy, x2, cy, x3, y3, 0.5);
        return { x0, y0, x1, y1: cy, x2, y2: cy, x3, y3, midX: mid.x, midY: mid.y };
    }

    // Case 2: Vertically stacked rows — smooth side-bowed arc
    if(Math.abs(dx) < w * 0.65) {
        const x0 = sourcePos.x + w;
        const y0 = sourcePos.y + h * 0.36;
        const x3 = targetPos.x + w;
        const y3 = targetPos.y + h * 0.64;
        const bx = Math.max(x0, x3) + 42 + stagger;
        const mid = evalCubic(x0, y0, bx, y0, bx, y3, x3, y3, 0.5);
        return { x0, y0, x1: bx, y1: y0, x2: bx, y2: y3, x3, y3, midX: mid.x, midY: mid.y };
    }

    // Case 3: Diagonal / cross-group / cross-project — smooth S-curve
    const goingRight = dx > 0;
    const x0 = goingRight ? sourcePos.x + w : sourcePos.x;
    const y0 = sourcePos.y + h * 0.5;
    const x3 = goingRight ? targetPos.x : targetPos.x + w;
    const y3 = targetPos.y + h * 0.5;
    const midXRaw = (x0 + x3) / 2;
    const curve = Math.max(44, Math.min(120, Math.abs(x3 - x0) * 0.42)) + stagger * 0.5;
    const x1 = goingRight ? Math.min(midXRaw + 20, x0 + curve) : Math.max(midXRaw - 20, x0 - curve);
    const x2 = goingRight ? Math.max(midXRaw - 20, x3 - curve) : Math.min(midXRaw + 20, x3 + curve);
    const mid = evalCubic(x0, y0, x1, y0, x2, y3, x3, y3, 0.5);
    return { x0, y0, x1, y1: y0, x2, y2: y3, x3, y3, midX: mid.x, midY: mid.y };
}

// by name, not by status: a card keeps its place while its agent works, as in the list
function compareAgents(a: AgentSummary, b: AgentSummary): number {
    return a.name.localeCompare(b.name, "ko", { numeric: true });
}

interface Rect {
    x: number;
    y: number;
    w: number;
    h: number;
}

function overlapArea(a: Rect, b: Rect): number {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
}

function nodeRect(id: string, pos: { x: number; y: number }): Rect {
    const dim = id.startsWith("f:") ? GRAPH_DIMS.file : GRAPH_DIMS.agent;
    return { x: pos.x, y: pos.y, w: dim.w, h: dim.h };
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
        const rects = Object.entries(result).map(([id, pos]) => ({ id, rect: nodeRect(id, pos) }));
        const card = lastMoved.find((id) => {
            const rect = nodeRect(id, result[id]);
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

const LABEL_SIZE = { w: 92, h: 28 };
/** Middle first, then outward to both ends. */
const LABEL_STEPS = [0.5, ...Array.from({ length: 10 }, (_, index) => (index + 1) * 0.035).flatMap((away) => [0.5 - away, 0.5 + away])];
/** A label over another label is unreadable; one over a card's edge is not. */
const LABEL_ON_LABEL_COST = 8;

function labelRect(arc: CubicArcGeometry, t: number): Rect {
    const point = evalCubic(arc.x0, arc.y0, arc.x1, arc.y1, arc.x2, arc.y2, arc.x3, arc.y3, t);
    return { x: point.x - LABEL_SIZE.w / 2, y: point.y - LABEL_SIZE.h / 2, ...LABEL_SIZE };
}

/** The point nearest the middle of an arc where its label covers no card or other label, or covers the least. */
export function labelPointOnArc(arc: CubicArcGeometry, cards: Rect[], labels: Rect[] = []): number {
    let best: number = LABEL_STEPS[0];
    let bestCovered = Infinity;
    for(const t of LABEL_STEPS) {
        const label = labelRect(arc, t);
        const covered = cards.reduce((sum, card) => sum + overlapArea(label, card), 0)
            + LABEL_ON_LABEL_COST * labels.reduce((sum, other) => sum + overlapArea(label, other), 0);
        if(covered < bestCovered) {
            best = t;
            bestCovered = covered;
        }
    }
    return best;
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
    standbyDividerY: number | null;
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
    /** The room to fill. `cols` is the column count in use, kept unless another reads clearly larger. */
    canvas?: { width: number; height: number; cols: number | null };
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
    cols: number;
    bounds: { width: number; height: number };
}

/**
 * Builds the Option 1+3 Hybrid layout:
 *  - Multi-agent tasks (2+ agents) render as labeled Task Group Frames wrapping their members (zero Task->Agent wires).
 *  - Solo (1 agent) and unassigned (0 agents) tasks render as interactive color-coded chips in the project header,
 *    with matching `#id` tags on their agent cards.
 *  - Only meaningful live edges remain: Agent<->Agent message arcs and Agent->File editing/overlap lines.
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

    // Collect editing files per project
    const files: GraphFileEntry[] = [];
    const fileMap = new Map<string, GraphFileEntry>();
    const agentOverlapSet = new Set<string>();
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
        if(f.overlap) {
            for(const ed of f.editors) {
                agentOverlapSet.add(ed.agent_id);
            }
        }
    }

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
                arcIndex: messageLinks.length,
            });
            if(messageLinks.length >= 14) break;
        }
        if(messageLinks.length >= 14) break;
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
    for(const file of files) {
        if(file.overlap) {
            problemIds.add(file.id);
            directProblemCount += 1;
            for(const ed of file.editors) problemIds.add(agentNodeId(ed.agent_id));
        }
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

    /** Lays every project out with up to `maxCols` cards side by side. */
    const arrange = (maxCols: number, saved: SavedPositions) => {
        // Build local layout per project block
        const projectBlocks: ProjectBlockLayout[] = [];
        for(const proj of projects) {
            const projAgents = agents.filter((a) => projectName(a.workspace_path) === proj).sort(compareAgents);
            const projFiles = files.filter((f) => f.project === proj);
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

            // (1) Multi-agent Task Group Frames (2+ members)
            if(multiFrames.length > 0) {
                const frameRowW = maxCols * GRAPH_DIMS.agent.w + (maxCols - 1) * GRAPH_DIMS.gapX + GRAPH_DIMS.framePadX * 2;
                let rowX: number = GRAPH_DIMS.lanePadX;
                let rowH = 0;
                for(let idx = 0; idx < multiFrames.length; idx++) {
                    const { task, members } = multiFrames[idx];
                    const cols = squadColumnsFor(members.length, maxCols);
                    const rows = Math.ceil(members.length / cols);
                    const gridW = cols * GRAPH_DIMS.agent.w + (cols - 1) * GRAPH_DIMS.gapX;
                    const gridH = rows * GRAPH_DIMS.agent.h + (rows - 1) * GRAPH_DIMS.agentRowGap;
                    const frameW = gridW + GRAPH_DIMS.framePadX * 2;
                    const frameH = GRAPH_DIMS.framePadTop + gridH + GRAPH_DIMS.framePadBottom;
                    if(rowX > GRAPH_DIMS.lanePadX && rowX + frameW > GRAPH_DIMS.lanePadX + frameRowW) {
                        rowX = GRAPH_DIMS.lanePadX;
                        curY += rowH + GRAPH_DIMS.frameGapY;
                        rowH = 0;
                    }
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
                curY += rowH;
            }

            // (2) Remaining agents (solo-tasked or unassigned)
            const remainingAgents = projAgents.filter((a) => primaryMultiFrameByAgent.has(a.agent_id) == false);
            let standbyDividerY: number | null = null;
            let standbyLabel = "";

            if(remainingAgents.length > 0) {
                if(multiFrames.length > 0) {
                    standbyDividerY = curY + 18;
                    const hasSolo = remainingAgents.some((a) =>
                        lightTasks.some((t) => (taskAssignedMap.get(t.id) ?? []).some((x) => x.agent_id === a.agent_id)),
                    );
                    standbyLabel = hasSolo
                        ? `개별 · 미배정 에이전트 · ${remainingAgents.length}`
                        : `작업 미배정 · ${remainingAgents.length}`;
                    curY += GRAPH_DIMS.sectionGapY + 10;
                }
                else if(headerTasks.length > 0) {
                    // Open corridor below project header chips so non-adjacent overhead message arcs clear cleanly
                    curY += 28;
                }

                const restCols = multiFrames.length > 0
                    ? Math.max(2, Math.min(maxCols, Math.floor((Math.max(maxContentX - GRAPH_DIMS.lanePadX, 540) + GRAPH_DIMS.gapX) / (GRAPH_DIMS.agent.w + GRAPH_DIMS.gapX))))
                    : remainingAgents.length <= 3
                        ? remainingAgents.length
                        : Math.min(maxCols, Math.ceil(remainingAgents.length / 2));
                const cols = Math.min(remainingAgents.length, restCols);

                remainingAgents.forEach((agent, idx) => {
                    const col = idx % cols;
                    const row = Math.floor(idx / cols);
                    const aid = agentNodeId(agent.agent_id);
                    const ax = GRAPH_DIMS.lanePadX + col * (GRAPH_DIMS.agent.w + GRAPH_DIMS.gapX);
                    const ay = curY + row * (GRAPH_DIMS.agent.h + GRAPH_DIMS.agentRowGap);
                    localPos[aid] = { x: ax, y: ay };
                    nodeKeys.push(aid);
                    maxContentX = Math.max(maxContentX, ax + GRAPH_DIMS.agent.w);
                });
                const rows = Math.ceil(remainingAgents.length / cols);
                curY += rows * GRAPH_DIMS.agent.h + (rows - 1) * GRAPH_DIMS.agentRowGap;
            }

            // (3) File Row — ONLY rendered when this project has editing files (0px wasted otherwise)
            if(projFiles.length > 0) {
                const fileY = curY + GRAPH_DIMS.agentToFileGap;
                const withDesiredX = projFiles.map((file) => {
                    const xs = file.editors
                        .map((ed) => localPos[agentNodeId(ed.agent_id)]?.x)
                        .filter((x): x is number => x != null)
                        .map((x) => x + GRAPH_DIMS.agent.w / 2);
                    const center = xs.length > 0 ? xs.reduce((s, v) => s + v, 0) / xs.length : GRAPH_DIMS.lanePadX + GRAPH_DIMS.file.w / 2;
                    return { file, desiredX: Math.round(center - GRAPH_DIMS.file.w / 2) };
                });
                withDesiredX.sort((a, b) => a.desiredX - b.desiredX);

                let prevRight = GRAPH_DIMS.lanePadX - 18;
                for(const entry of withDesiredX) {
                    const x = Math.max(GRAPH_DIMS.lanePadX, entry.desiredX, prevRight + 18);
                    localPos[entry.file.id] = { x, y: fileY };
                    nodeKeys.push(entry.file.id);
                    prevRight = x + GRAPH_DIMS.file.w;
                    maxContentX = Math.max(maxContentX, prevRight);
                }
                curY = fileY + GRAPH_DIMS.file.h;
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
                if(standbyDividerY != null) {
                    standbyDividerY += shift;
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
            const obstacles = standbyDividerY == null ? [] : [{ x: 0, y: standbyDividerY - 10, w: blockW, h: 20 }];
            const shownPos = resolvePositions(localPos, savedLocal, { frames: frameLimits, obstacles, min });

            // the lane covers its dragged cards, so the next lanes are placed clear of them
            let laneRight = blockW;
            let laneBottom = Math.max(146, curY + GRAPH_DIMS.lanePadBottom);
            for(const [id, pos] of Object.entries(shownPos)) {
                const rect = nodeRect(id, pos);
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
                standbyDividerY,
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
    let cols: number = GRAPH_DIMS.laneCols;
    if(canvas != null) {
        const scaleOf = (choice: number) => {
            const { bounds } = arrange(choice, {});
            return Math.min(canvas.width / Math.max(1, bounds.width), canvas.height / Math.max(1, bounds.height));
        };
        cols = canvas.cols ?? GRAPH_DIMS.laneCols;
        let best = scaleOf(cols) * (canvas.cols == null ? 1.03 : 1.15);
        for(const choice of GRAPH_DIMS.laneColChoices) {
            const scale = scaleOf(choice);
            if(scale > best) {
                cols = choice;
                best = scale;
            }
        }
    }
    const { projectBlocks, projectOffset, positions, origins, bounds } = arrange(cols, savedPositions);
    const posOf = (id: string) => positions[id] ?? { x: 0, y: 0 };
    const cardRects = Object.entries(positions).map(([id, pos]) => nodeRect(id, pos));

    const selectedTaskId = selectedKey != null && selectedKey.startsWith("t:")
        ? Number(selectedKey.slice(2))
        : null;

    // Cards and lines connected to the selected item; null while nothing is singled out
    const lit = spotlight && selectedKey != null ? { nodes: new Set<string>(), edges: new Set<string>() } : null;
    if(lit != null) {
        const members = new Set((selectedTaskId == null ? [] : taskAssignedMap.get(selectedTaskId) ?? []).map((a) => agentNodeId(a.agent_id)));
        members.forEach((id) => lit.nodes.add(id));
        for(const file of files) {
            for(const editor of file.editors) {
                const agentKey = agentNodeId(editor.agent_id);
                if(selectedKey === agentKey || selectedKey === `f:${file.path}` || members.has(agentKey)) {
                    lit.nodes.add(agentKey).add(file.id);
                    lit.edges.add(fileEdgeId(file.id, editor.agent_id));
                }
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

    // Derived edges: ONLY Agent->File and Agent<->Agent messages (ZERO Task->Agent wires!)
    const edges: Edge[] = [];

    for(const file of files) {
        for(const editor of file.editors) {
            const sourceId = agentNodeId(editor.agent_id);
            const id = fileEdgeId(file.id, editor.agent_id);
            const dimmed = isEdgeDimmed(sourceId, file.id, id);
            edges.push({
                id,
                zIndex: edgeZIndex(id),
                source: sourceId,
                target: file.id,
                sourceHandle: "agent-file-out",
                targetHandle: "file-in",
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

    const labelRects: Rect[] = [];
    for(const link of messageLinks) {
        const sourceId = agentNodeId(link.fromAgentId);
        const targetId = agentNodeId(link.toAgentId);
        const dimmed = isEdgeDimmed(sourceId, targetId, link.id);
        let labelT = 0.5;
        if(link.hot) {
            const arc = computeMessageArc(posOf(sourceId), posOf(targetId), link.arcIndex);
            labelT = labelPointOnArc(arc, cardRects, labelRects);
            labelRects.push(labelRect(arc, labelT));
        }
        const data: MessageEdgeData = {
            message: link.message,
            hot: link.hot,
            arcIndex: link.arcIndex,
            labelT,
            dimmed,
            selected: selectedKey === `m:${link.message.id}`,
            onSelectMessage,
        };
        edges.push({
            id: link.id,
            zIndex: edgeZIndex(link.id),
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

    // Build nodes: Project Zones (-20) -> Task Group Frames (-10) -> Agent & File nodes (0)
    const nodes: Node[] = [];

    for(const block of projectBlocks) {
        const offset = projectOffset.get(block.project) ?? { x: 28, y: 28 };

        const projAgents = agents.filter((a) => projectName(a.workspace_path) === block.project);
        const projOverlaps = files.filter((f) => f.project === block.project && f.overlap).length;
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
            standbyDividerY: block.standbyDividerY,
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
            editingCount: agent.editing?.length ?? 0,
            hasOverlap: agentOverlapSet.has(agent.agent_id),
            hasUnreadQuestion: unreadQuestionRecipients.has(agent.agent_id),
            animatePulse,
            dimmed: isNodeDimmed(id),
            selected: selectedKey === `a:${agent.agent_id}`,
            onSelectAgent,
            onSelectTask,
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

    // File nodes
    for(const file of files) {
        const data: FileNodeData = {
            path: file.path,
            basename: fileBasename(file.path),
            dirname: fileDirname(file.path),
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

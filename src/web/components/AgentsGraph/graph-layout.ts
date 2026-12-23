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
    onHoverTask: (taskId: number | null) => void;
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
    focused: boolean;
    onSelectTask: (taskId: number) => void;
    onHoverTask: (taskId: number | null) => void;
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
    focusedTaskId: number | null;
    selectedTaskId: number | null;
    standbyDividerY: number | null;
    standbyLabel: string;
    width: number;
    height: number;
    dimmed: boolean;
    onSelectTask: (taskId: number) => void;
    onHoverTask: (taskId: number | null) => void;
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
    lanePadTopWithChips: 90,
    lanePadBottom: 22,
    projectGapX: 28,
    projectGapY: 28,
    targetAspectRatio: 1.24,
} as const;

const POS_STORAGE_PREFIX = "concos-graph-pos-v3:";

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
        const lift = isAdjacent ? (20 + (arcIndex % 2) * 10) : (32 + stagger);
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

function agentSortRank(agent: AgentSummary): number {
    if(agent.blocker) return 0;
    if(agent.status === "working") return 1;
    if((agent.pending_count ?? 0) > 0) return 2;
    if(agent.status === "waiting") return 3;
    if(agent.status === "finished") return 4;
    if(agent.ended) return 6;
    return 5;
}

function compareAgents(a: AgentSummary, b: AgentSummary): number {
    const rankDiff = agentSortRank(a) - agentSortRank(b);
    if(rankDiff !== 0) {
        return rankDiff;
    }
    return a.name.localeCompare(b.name, "ko", { numeric: true });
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

function squadColumnsFor(count: number): number {
    if(count <= 1) return 1;
    if(count === 2) return 2;
    if(count === 3) return 3;
    if(count === 4) return 2;
    return 3;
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
    localPositions: SavedPositions;
    nodeKeys: string[];
    frames: PlacedFrame[];
    headerTasks: TaskTagInfo[];
    standbyDividerY: number | null;
    standbyLabel: string;
    headerPadTop: number;
}

export interface BuildGraphInput {
    agents: AgentSummary[];
    tasks: TaskSummary[];
    messages: MessageSummary[];
    savedPositions: SavedPositions;
    problemsOnly: boolean;
    hoveredNodeId: string | null;
    focusedTaskId: number | null;
    hoveredTaskId: number | null;
    animatePulse: boolean;
    selectedKey: string | null;
    onSelectAgent: (agentId: string) => void;
    onSelectTask: (taskId: number) => void;
    onHoverTask: (taskId: number | null) => void;
    onSelectMessage: (messageId: number) => void;
    onSelectFile: (file: FileSelection) => void;
}

export interface BuiltGraph {
    nodes: Node[];
    edges: Edge[];
    idealPositions: SavedPositions;
    messageLinks: GraphMessageLink[];
    problemIds: Set<string>;
    problemCount: number;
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
        problemsOnly,
        hoveredNodeId,
        focusedTaskId,
        hoveredTaskId,
        animatePulse,
        selectedKey,
        onSelectAgent,
        onSelectTask,
        onHoverTask,
        onSelectMessage,
        onSelectFile,
    } = input;

    const activeTasks = tasks.filter((t) => t.status !== "done");
    const agentMap = new Map(agents.map((a) => [a.agent_id, a]));
    const activeTaskHighlight = hoveredTaskId ?? focusedTaskId;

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

        // Order frames: blocked first, then larger squads, then id
        multiFrames.sort((a, b) => {
            const aBlocked = a.members.some((m) => Boolean(m.blocker)) ? 0 : 1;
            const bBlocked = b.members.some((m) => Boolean(m.blocker)) ? 0 : 1;
            if(aBlocked !== bBlocked) return aBlocked - bBlocked;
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
        const touchesBlocked = assigned.some((a) => Boolean(a.blocker));
        if(task.status === "waiting" || touchesBlocked) {
            problemIds.add(taskFrameId(task.id));
            if(task.status === "waiting") {
                directProblemCount += 1;
            }
            for(const a of assigned) problemIds.add(agentNodeId(a.agent_id));
        }
    }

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

        const headerPadTop = headerTasks.length > 0 ? GRAPH_DIMS.lanePadTopWithChips : GRAPH_DIMS.lanePadTop;
        const localPos: SavedPositions = {};
        const nodeKeys: string[] = [];
        const placedFrames: PlacedFrame[] = [];

        let curY: number = headerPadTop;
        let maxContentX = 0;

        // (1) Multi-agent Task Group Frames (2+ members)
        if(multiFrames.length > 0) {
            for(let idx = 0; idx < multiFrames.length; idx++) {
                const { task, members } = multiFrames[idx];
                const cols = squadColumnsFor(members.length);
                const rows = Math.ceil(members.length / cols);
                const gridW = cols * GRAPH_DIMS.agent.w + (cols - 1) * GRAPH_DIMS.gapX;
                const gridH = rows * GRAPH_DIMS.agent.h + (rows - 1) * GRAPH_DIMS.agentRowGap;
                const frameW = gridW + GRAPH_DIMS.framePadX * 2;
                const frameH = GRAPH_DIMS.framePadTop + gridH + GRAPH_DIMS.framePadBottom;
                const frameX = GRAPH_DIMS.lanePadX;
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
                curY = frameY + frameH + (idx < multiFrames.length - 1 ? GRAPH_DIMS.frameGapY : 0);
            }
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

            const maxCols = multiFrames.length > 0
                ? Math.max(2, Math.min(3, Math.floor((Math.max(maxContentX - GRAPH_DIMS.lanePadX, 540) + GRAPH_DIMS.gapX) / (GRAPH_DIMS.agent.w + GRAPH_DIMS.gapX))))
                : remainingAgents.length <= 3
                    ? remainingAgents.length
                    : Math.min(3, Math.ceil(remainingAgents.length / 2));
            const cols = Math.min(remainingAgents.length, maxCols);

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

        // Ensure project zone is wide enough for header chips if there are solo/unassigned tasks
        const minHeaderW = headerTasks.length > 0 ? Math.min(820, 260 + headerTasks.length * 145) : 300;
        const blockW = Math.max(minHeaderW, maxContentX + GRAPH_DIMS.lanePadX);
        const blockH = Math.max(146, curY + GRAPH_DIMS.lanePadBottom);

        projectBlocks.push({
            project: proj,
            width: blockW,
            height: blockH,
            localPositions: localPos,
            nodeKeys,
            frames: placedFrames,
            headerTasks,
            standbyDividerY,
            standbyLabel,
            headerPadTop,
        });
    }

    // Aspect-ratio-aware 2D Shelf Packing across projects
    const idealPositions: SavedPositions = {};
    const projectOffset = new Map<string, { x: number; y: number }>();

    let shelfX = 28;
    let shelfY = 28;
    let shelfRowH = 0;
    let totalW = 0;

    for(const block of projectBlocks) {
        if(shelfX > 28) {
            const sameRowW = Math.max(totalW, shelfX - 28 + block.width);
            const sameRowH = (shelfY - 28) + Math.max(shelfRowH, block.height);
            const sameRatioDist = Math.abs(sameRowW / Math.max(sameRowH, 1) - GRAPH_DIMS.targetAspectRatio);

            const nextRowW = Math.max(totalW, block.width);
            const nextRowH = (shelfY - 28) + shelfRowH + GRAPH_DIMS.projectGapY + block.height;
            const nextRatioDist = Math.abs(nextRowW / Math.max(nextRowH, 1) - GRAPH_DIMS.targetAspectRatio);

            const severeHeightMismatch = block.height * 2.2 < shelfRowH || shelfRowH * 2.2 < block.height;
            if(severeHeightMismatch || nextRatioDist < sameRatioDist || sameRowW > 1520) {
                shelfX = 28;
                shelfY += shelfRowH + GRAPH_DIMS.projectGapY;
                shelfRowH = 0;
            }
        }

        projectOffset.set(block.project, { x: shelfX, y: shelfY });
        for(const [id, pt] of Object.entries(block.localPositions)) {
            idealPositions[id] = { x: shelfX + pt.x, y: shelfY + pt.y };
        }

        totalW = Math.max(totalW, shelfX - 28 + block.width);
        shelfX += block.width + GRAPH_DIMS.projectGapX;
        shelfRowH = Math.max(shelfRowH, block.height);
    }

    const posOf = (id: string) => savedPositions[id] ?? idealPositions[id] ?? { x: 0, y: 0 };

    // Build hover neighbor set for live spotlight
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
    for(const link of messageLinks) {
        registerConnection(agentNodeId(link.fromAgentId), agentNodeId(link.toAgentId));
    }

    const activeTaskMemberIds = new Set<string>();
    if(activeTaskHighlight != null) {
        for(const a of taskAssignedMap.get(activeTaskHighlight) ?? []) {
            activeTaskMemberIds.add(agentNodeId(a.agent_id));
        }
    }

    const isNodeDimmed = (id: string): boolean => {
        if(problemsOnly && problemIds.has(id) == false) {
            return true;
        }
        if(activeTaskHighlight != null) {
            if(id.startsWith("a:")) {
                return activeTaskMemberIds.has(id) == false;
            }
            if(id.startsWith("f:")) {
                const file = fileMap.get(id);
                return (file?.editors.some((ed) => activeTaskMemberIds.has(agentNodeId(ed.agent_id))) ?? false) == false;
            }
        }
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
        if(activeTaskHighlight != null) {
            if(edgeKey != null) {
                // message edge: keep lit when both endpoints belong to highlighted task
                return activeTaskMemberIds.has(sourceId) == false || activeTaskMemberIds.has(targetId) == false;
            }
            // file edge: keep lit when editor belongs to highlighted task
            return activeTaskMemberIds.has(sourceId) == false;
        }
        if(hoveredNodeId != null) {
            return hoveredNodeId !== sourceId && hoveredNodeId !== targetId;
        }
        return false;
    };

    // Derived edges: ONLY Agent->File and Agent<->Agent messages (ZERO Task->Agent wires!)
    const edges: Edge[] = [];

    for(const file of files) {
        for(const editor of file.editors) {
            const sourceId = agentNodeId(editor.agent_id);
            const dimmed = isEdgeDimmed(sourceId, file.id);
            edges.push({
                id: `ef:${file.id}:${editor.agent_id}`,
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

    const selectedTaskId = selectedKey != null && selectedKey.startsWith("t:")
        ? Number(selectedKey.slice(2))
        : null;

    // Build nodes: Project Zones (-20) -> Task Group Frames (-10) -> Agent & File nodes (0)
    const nodes: Node[] = [];

    for(const block of projectBlocks) {
        const offset = projectOffset.get(block.project) ?? { x: 28, y: 28 };
        let minX = offset.x;
        let minY = offset.y;
        let maxX = offset.x + block.width;
        let maxY = offset.y + block.height;

        for(const id of block.nodeKeys) {
            const p = posOf(id);
            const dim = id.startsWith("f:") ? GRAPH_DIMS.file : GRAPH_DIMS.agent;
            minX = Math.min(minX, p.x - GRAPH_DIMS.lanePadX);
            minY = Math.min(minY, p.y - block.headerPadTop);
            maxX = Math.max(maxX, p.x + dim.w + GRAPH_DIMS.lanePadX);
            maxY = Math.max(maxY, p.y + dim.h + GRAPH_DIMS.lanePadBottom);
        }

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
            focusedTaskId: activeTaskHighlight,
            selectedTaskId,
            standbyDividerY: block.standbyDividerY != null ? block.standbyDividerY + (offset.y - minY) : null,
            standbyLabel: block.standbyLabel,
            width: Math.max(300, maxX - minX),
            height: Math.max(146, maxY - minY),
            dimmed: laneDimmed,
            onSelectTask,
            onHoverTask,
        };

        nodes.push({
            id: laneNodeId(block.project),
            type: "projectLane",
            position: { x: minX, y: minY },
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
            let fMinX = offset.x + frame.localX;
            let fMinY = offset.y + frame.localY;
            let fMaxX = fMinX + frame.width;
            let fMaxY = fMinY + frame.height;
            for(const mid of frame.memberIds) {
                const p = posOf(mid);
                fMinX = Math.min(fMinX, p.x - GRAPH_DIMS.framePadX);
                fMinY = Math.min(fMinY, p.y - GRAPH_DIMS.framePadTop);
                fMaxX = Math.max(fMaxX, p.x + GRAPH_DIMS.agent.w + GRAPH_DIMS.framePadX);
                fMaxY = Math.max(fMaxY, p.y + GRAPH_DIMS.agent.h + GRAPH_DIMS.framePadBottom);
            }

            const assigned = taskAssignedMap.get(frame.task.id) ?? [];
            const workingCount = assigned.filter((a) =>
                (frame.task.working ?? []).includes(a.name) || (frame.task.working ?? []).includes(a.agent_id),
            ).length;
            const frameDimmed = (problemsOnly && problemIds.has(taskFrameId(frame.task.id)) == false && frame.memberIds.every((m) => problemIds.has(m) == false))
                || (activeTaskHighlight != null && activeTaskHighlight !== frame.task.id);

            const frameData: TaskFrameNodeData = {
                task: frame.task,
                tone: frame.tone,
                assigneeCount: assigned.length,
                workingCount,
                hasBlocked: assigned.some((a) => Boolean(a.blocker)),
                width: Math.max(280, fMaxX - fMinX),
                height: Math.max(170, fMaxY - fMinY),
                dimmed: frameDimmed,
                selected: selectedTaskId === frame.task.id,
                focused: focusedTaskId === frame.task.id,
                onSelectTask,
                onHoverTask,
            };

            nodes.push({
                id: taskFrameId(frame.task.id),
                type: "taskFrame",
                position: { x: fMinX, y: fMinY },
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
            onHoverTask,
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
        idealPositions,
        messageLinks,
        problemIds,
        problemCount: directProblemCount,
    };
}

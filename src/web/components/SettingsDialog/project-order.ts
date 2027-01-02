import type { AgentSummary, TaskSummary, WorkspaceView } from "../../_defs/types";
import { formatAgo } from "../../_libs/format";

export type ProjectSort = "recent" | "name";

/** How long a project counts as recently used after its last agent: as long as concos keeps an agent's card. */
const RECENT_MS = 7 * 24 * 60 * 60 * 1000;

const NAME_ORDER = new Intl.Collator("ko", { numeric: true, sensitivity: "base" });

/** What is going on in one project. */
export interface ProjectUsage {
    liveAgents: number;
    /** When its newest agent card last changed, in ms; null without a card from the last 7 days. */
    lastAgentAt: number | null;
    openTasks: number;
}

/** The workspacePaths from the top. By name everything is in `rest`. */
export interface ProjectOrder {
    recent: string[];
    rest: string[];
}

/** Why a project is among the recent ones: `text` at the end of its row, `sentence` read aloud. */
export interface UsageReason {
    text: string;
    sentence: string;
}

/** One key for the spellings of a folder: D:\a\b and d:/a/b/ are the same on Windows. */
export function pathKey(workspacePath: string): string {
    const normalized = workspacePath.replace(/\\/g, "/").replace(/\/+$/, "");
    if(/^([a-z]:|\/\/)/i.test(normalized) === true) {
        return normalized.toLowerCase();
    }
    return normalized;
}

/** By pathKey; a project nothing is known of has no entry. */
export function collectUsage(agents: AgentSummary[], tasks: TaskSummary[], now: number): Map<string, ProjectUsage> {
    const usages = new Map<string, ProjectUsage>();
    const usageOf = (workspacePath: string): ProjectUsage => {
        const key = pathKey(workspacePath);
        const usage = usages.get(key) ?? { liveAgents: 0, lastAgentAt: null, openTasks: 0 };
        usages.set(key, usage);
        return usage;
    };

    for(const agent of agents) {
        if(agent.workspace_path == null || agent.human === true) {
            continue;
        }
        const usage = usageOf(agent.workspace_path);
        if(agent.ended !== true) {
            usage.liveAgents += 1;
        }
        const seenAt = Date.parse(agent.updated_at ?? "");
        if(Number.isFinite(seenAt) === true && now - seenAt <= RECENT_MS) {
            usage.lastAgentAt = Math.max(usage.lastAgentAt ?? seenAt, seenAt);
        }
    }
    for(const task of tasks) {
        if(task.workspace_path != null && task.status !== "done") {
            usageOf(task.workspace_path).openTasks += 1;
        }
    }
    return usages;
}

export function reasonOf(usage: ProjectUsage | undefined): UsageReason | null {
    if(usage == null) {
        return null;
    }
    if(usage.liveAgents > 0) {
        return { text: `${usage.liveAgents}명`, sentence: `지금 에이전트 ${usage.liveAgents}명이 있습니다` };
    }
    if(usage.lastAgentAt != null) {
        const ago = formatAgo(new Date(usage.lastAgentAt).toISOString());
        const when = ago === "방금" ? ago : `${ago}에`;
        return { text: ago, sentence: `마지막 에이전트가 ${when} 있었습니다` };
    }
    if(usage.openTasks > 0) {
        return { text: `작업 ${usage.openTasks}`, sentence: `끝나지 않은 작업이 ${usage.openTasks}개 있습니다` };
    }
    return null;
}

/** The name of the folder a project is in. */
export function parentFolder(workspacePath: string): string {
    const parts = workspacePath.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
    return parts[parts.length - 2] ?? "";
}

function compareNames(left: WorkspaceView, right: WorkspaceView): number {
    return NAME_ORDER.compare(left.projectName, right.projectName)
        || NAME_ORDER.compare(parentFolder(left.workspacePath), parentFolder(right.workspacePath))
        || NAME_ORDER.compare(left.workspacePath, right.workspacePath);
}

export function orderProjects(workspaces: WorkspaceView[], usages: Map<string, ProjectUsage>, sort: ProjectSort): ProjectOrder {
    const byName = [...workspaces].sort(compareNames);
    if(sort === "name") {
        return { recent: [], rest: byName.map((workspace) => workspace.workspacePath) };
    }
    const usageOf = (workspace: WorkspaceView) => usages.get(pathKey(workspace.workspacePath));
    const recent = byName.filter((workspace) => reasonOf(usageOf(workspace)) != null);
    // equal ones keep the order of their names
    recent.sort((left, right) => {
        const leftUsage = usageOf(left);
        const rightUsage = usageOf(right);
        return (rightUsage?.liveAgents ?? 0) - (leftUsage?.liveAgents ?? 0)
            || (rightUsage?.lastAgentAt ?? 0) - (leftUsage?.lastAgentAt ?? 0);
    });
    const rest = byName.filter((workspace) => reasonOf(usageOf(workspace)) == null);
    return {
        recent: recent.map((workspace) => workspace.workspacePath),
        rest: rest.map((workspace) => workspace.workspacePath),
    };
}

/** The projects of today in an order made earlier: the gone ones left out, the new ones at the end. */
export function keepOrder(order: ProjectOrder, workspaces: WorkspaceView[]): { recent: WorkspaceView[]; rest: WorkspaceView[] } {
    const byPath = new Map(workspaces.map((workspace) => [workspace.workspacePath, workspace]));
    const take = (paths: string[]): WorkspaceView[] => paths.flatMap((workspacePath) => {
        const workspace = byPath.get(workspacePath);
        byPath.delete(workspacePath);
        return workspace == null ? [] : [workspace];
    });
    const recent = take(order.recent);
    const rest = take(order.rest);
    return { recent, rest: [...rest, ...byPath.values()] };
}

/** The names more than one project has: those rows also show the parent folder. */
export function sharedNames(workspaces: WorkspaceView[]): Set<string> {
    const seen = new Set<string>();
    const shared = new Set<string>();
    for(const { projectName } of workspaces) {
        if(seen.has(projectName) === true) {
            shared.add(projectName);
        }
        seen.add(projectName);
    }
    return shared;
}

export function findProjects(workspaces: WorkspaceView[], search: string): WorkspaceView[] {
    const query = search.trim().toLowerCase();
    return workspaces.filter(({ projectName, workspacePath }) =>
        projectName.toLowerCase().includes(query) === true || workspacePath.toLowerCase().includes(query) === true);
}

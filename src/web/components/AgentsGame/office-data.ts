import type { AgentSummary, FinishedTask, TaskSummary } from "../../_defs/types.js";

export type OfficeState = "working" | "waiting" | "blocked";

/** The room of those at work on something without a task number. */
export const UNNUMBERED_ROOM = 0;

export interface OfficeAgent {
    id: string;
    name: string;
    role: string;
    state: OfficeState;
    /** Task number, UNNUMBERED_ROOM, or null in the lounge. */
    room: number | null;
    blocker: string;
    nextStep: string;
}

export interface OfficeRoom {
    id: number;
    title: string;
    project: string;
    /** Work records of the task, as notes on the wall. */
    notes: number;
    crew: number;
}

/** A card on the board: a task nobody is on. */
export interface BoardCard {
    id: number;
    title: string;
    project: string;
    waitingOn: string;
}

export interface Report {
    /** A task closed again after it was reopened is a new report. */
    key: string;
    id: number;
    title: string;
    project: string;
    closedAt: string;
    unread: boolean;
}

export interface ReportDay {
    label: string;
    /** Newest first. */
    reports: Report[];
}

/** Which reports the user has read: all closed before `since`, and those in `keys`. */
export interface ReadReports {
    since: string;
    keys: string[];
}

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
export const SHELF_DAYS = 7;

function projectOf(workspacePath?: string | null): string {
    return (workspacePath ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "기타";
}

function stateOf(agent: AgentSummary): OfficeState {
    if(agent.blocker) {
        return "blocked";
    }
    return agent.status === "working" ? "working" : "waiting";
}

/** Who sits where: a room for every task someone is on, a card on the board for every other one. */
export function placeAgents(agents: AgentSummary[], tasks: TaskSummary[]): { agents: OfficeAgent[]; rooms: OfficeRoom[]; board: BoardCard[] } {
    const open = tasks.filter((task) => task.status !== "done");
    const placed = agents.filter((agent) => agent.ended !== true && agent.human !== true).map((agent): OfficeAgent => {
        const on = open.filter((task) => (task.on ?? []).includes(agent.name));
        // another project can have an agent of the same name; the card begins with its own task's number
        const task = on.find((one) => (agent.task ?? "").startsWith(`#${one.id} `)) ?? on.find((one) => one.workspace_path === agent.workspace_path);
        const state = stateOf(agent);
        return {
            id: agent.agent_id,
            name: agent.name,
            role: agent.role ?? "",
            state: state,
            room: task?.id ?? (state === "working" ? UNNUMBERED_ROOM : null),
            blocker: agent.blocker ?? "",
            nextStep: agent.next_step ?? "",
        };
    });
    const crewOf = (room: number) => placed.filter((agent) => agent.room === room).length;
    const rooms = open
        .map((task): OfficeRoom => ({ id: task.id, title: task.title, project: projectOf(task.workspace_path), notes: task.work_count ?? 0, crew: crewOf(task.id) }))
        .filter((room) => room.crew > 0);
    if(crewOf(UNNUMBERED_ROOM) > 0) {
        rooms.push({ id: UNNUMBERED_ROOM, title: "번호 없는 일", project: "", notes: 0, crew: crewOf(UNNUMBERED_ROOM) });
    }
    const board = open
        .filter((task) => (task.on ?? []).length === 0)
        .map((task) => ({ id: task.id, title: task.title, project: projectOf(task.workspace_path), waitingOn: task.waiting_on ?? "" }));
    return { agents: placed, rooms, board };
}

/** Names without the project before them ("shop:D 개발01" is "개발01"), except where two would be the same. */
export function shortNames(names: string[]): Map<string, string> {
    const shortOf = (name: string) => name.match(/^\S*:\S*\s+(.+)$/)?.[1] ?? name;
    const short = names.map(shortOf);
    return new Map(names.map((name, i) => [name, short.indexOf(short[i]) === short.lastIndexOf(short[i]) ? short[i] : name]));
}

function startOfDay(now: Date, daysAgo: number): Date {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo);
}

/** From when finished tasks are needed: the first day on the shelf, or the oldest report that can be unread. */
export function reportsSince(read: ReadReports, now: Date): string {
    const firstDay = startOfDay(now, SHELF_DAYS - 1).toISOString();
    return read.since < firstDay ? read.since : firstDay;
}

/** The days on the shelf, today last. */
export function shelfDays(finished: FinishedTask[], read: ReadReports, now: Date): { days: ReportDay[]; unread: Report[] } {
    const readKeys = new Set(read.keys);
    const reports = finished.map((task): Report => {
        const key = `${task.id}@${task.closed_at}`;
        return {
            key,
            id: task.id,
            title: task.title,
            project: projectOf(task.workspace_path),
            closedAt: task.closed_at,
            unread: task.closed_at >= read.since && readKeys.has(key) === false,
        };
    });
    const days: ReportDay[] = [];
    for(let daysAgo = SHELF_DAYS - 1; daysAgo >= 0; daysAgo--) {
        const from = startOfDay(now, daysAgo);
        const to = startOfDay(now, daysAgo - 1);
        days.push({
            label: daysAgo === 0 ? "오늘" : WEEKDAYS[from.getDay()],
            reports: reports.filter((report) => {
                const closed = Date.parse(report.closedAt);
                return closed >= from.getTime() && closed < to.getTime();
            }),
        });
    }
    return { days, unread: reports.filter((report) => report.unread) };
}

/** Marks reports read; with none left unread the mark moves forward, and the list of keys stays short. */
export function markRead(read: ReadReports, reports: Report[], unread: Report[], now: Date): ReadReports {
    const keys = new Set(reports.map((report) => report.key));
    if(unread.every((report) => keys.has(report.key))) {
        return { since: now.toISOString(), keys: [] };
    }
    return { since: read.since, keys: [...read.keys.filter((key) => keys.has(key) === false), ...keys] };
}

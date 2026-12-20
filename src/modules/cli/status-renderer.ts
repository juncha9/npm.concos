import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { CONTEXT_WARN_TOKENS } from "../../_defs";
import type { AgentIssue, InspectResult, PendingMessage, PendingWakeExclusion, RoomOverviewAgent, RoomOverviewMessage, TaskDetail } from "../store/room-store";
import { displayWidth } from "./prompter";

export interface StatusRenderOptions {
    language?: "ko" | "en";
    columns?: number;
    color?: boolean;
    unicode?: boolean;
    nowMs?: number;
}

export type State = "blocked" | "working" | "waiting" | "idle" | "finished" | "offline" | "left" | "human";
const STATE_ORDER: State[] = ["blocked", "working", "waiting", "idle", "finished", "offline", "left", "human"];
const STATE_COLORS: Record<State, number> = { blocked: 31, working: 32, waiting: 33, idle: 2, finished: 2, offline: 2, left: 2, human: 36 };
const STATE_LABELS: Record<"ko" | "en", Record<State, string>> = {
    en: { blocked: "BLOCKED", working: "WORKING", waiting: "WAITING", idle: "IDLE", finished: "FINISHED", offline: "OFFLINE", left: "LEFT", human: "HUMAN" },
    ko: { blocked: "막힘", working: "작업 중", waiting: "대기", idle: "유휴", finished: "완료", offline: "연결 끊김", left: "퇴장", human: "사람" },
};

export function stateLabel(state: State, english: boolean): string {
    if(english == true) {
        return STATE_LABELS.en[state];
    }
    return STATE_LABELS.ko[state];
}

/** Whole thousands, rounded down so a context below the warning threshold never reads as 200K. */
function contextTokenCount(tokens: number): string {
    return tokens < 1000 ? String(tokens) : `${Math.floor(tokens / 1000)}K`;
}

/** Keep stored text from changing the terminal layout or its colors. */
export function plain(text: string): string {
    return stripVTControlCharacters(text).replace(/\r\n?/g, "\n").replace(/\t/g, "    ").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
}

export function participantName(name: string, client: string, human = false): string {
    const label = plain(name).replace(/\s+/g, " ").trim();
    const kind = plain(client).replace(/\s+/g, " ").trim();
    return human || kind == "" ? label : `${label} (${kind})`;
}

export function messageRecipientNames(message: RoomOverviewMessage, english: boolean): string {
    if(message.recipients.length > 0) {
        return message.recipients.map((recipient) => participantName(recipient.name, recipient.client, recipient.human)).join(", ");
    }
    return plain(message.to_name ?? (english ? "All agents" : "전체 에이전트"));
}

/** Word wrapping, with character boundaries for long paths and unspaced CJK text. */
export function wrap(text: string, width: number): string[] {
    const lines: string[] = [];
    for(const paragraph of plain(text).split("\n")) {
        let line = "";
        for(const word of paragraph.trim().split(/\s+/)) {
            if(word == "") continue;
            if(line != "" && displayWidth(`${line} ${word}`) <= width) {
                line += ` ${word}`;
                continue;
            }
            if(line != "") { lines.push(line); line = ""; }
            for(const character of word) {
                if(displayWidth(line + character) > width && line != "") {
                    lines.push(line);
                    line = "";
                }
                line += character;
            }
        }
        lines.push(line);
    }
    return lines;
}

/** Message paragraphs keep their indentation and spacing; only visual line breaks are added. */
export function wrapMessageText(text: string, width: number): string[] {
    const lines: string[] = [];
    for(const paragraph of plain(text).split("\n")) {
        let line = "";
        for(const character of paragraph) {
            if(line != "" && displayWidth(line + character) > width) {
                const space = line.lastIndexOf(" ");
                if(space > 0 && line.slice(0, space).trim() != "") {
                    lines.push(line.slice(0, space));
                    line = line.slice(space + 1);
                }
                else {
                    lines.push(line);
                    line = "";
                }
            }
            line += character;
        }
        lines.push(line);
    }
    return lines;
}

/** Keep paragraph indentation and align wrapped bullets or numbered items under their text. */
export function wrapMessageBody(text: string, width: number): string[] {
    const lines: string[] = [];
    for(const paragraph of plain(text).split("\n")) {
        if(paragraph.trim() == "") { lines.push(""); continue; }
        const prefix = paragraph.match(/^ *(?:[-+*•]|\d+[.)]) +/)?.[0] ?? paragraph.match(/^ +/)?.[0] ?? "";
        const prefixWidth = displayWidth(prefix);
        if(prefixWidth == 0 || prefixWidth > width - 2) {
            lines.push(...wrapMessageText(paragraph, width));
            continue;
        }
        const content = wrapMessageText(paragraph.slice(prefix.length), width - prefixWidth);
        content.forEach((line, index) => lines.push((index == 0 ? prefix : " ".repeat(prefixWidth)) + line));
    }
    return lines;
}

export function previewText(text: string, width: number, limit: number, unicode = true): string[] {
    const all = wrapMessageBody(text, width).filter((line) => line.trim() != "");
    const lines = all.slice(0, limit);
    if(all.length > limit && lines.length > 0) {
        const ellipsis = unicode ? "…" : ".".repeat(Math.min(3, width));
        const characters = [...lines[lines.length - 1].trimEnd()];
        while(displayWidth(characters.join("") + ellipsis) > width) characters.pop();
        lines[lines.length - 1] = characters.join("").trimEnd() + ellipsis;
    }
    return lines;
}

export function stateOf(agent: RoomOverviewAgent): State {
    if(agent.human) return "human";
    if(agent.left) return "left";
    if(!agent.online) return "offline";
    if(agent.status == "finished") return "finished";
    if(agent.blocker.trim() != "") return "blocked";
    return agent.status;
}

export function age(isoText: string, nowMs: number, english: boolean): string {
    const elapsed = nowMs - Date.parse(isoText);
    if(!Number.isFinite(elapsed)) return english ? "unknown" : "알 수 없음";
    const minutes = Math.max(0, Math.floor(elapsed / 60000));
    if(minutes < 1) return english ? "just now" : "방금";
    if(minutes < 60) return english ? `${minutes}m ago` : `${minutes}분 전`;
    const hours = Math.floor(minutes / 60);
    if(hours < 24) return english ? `${hours}h ago` : `${hours}시간 전`;
    return english ? `${Math.floor(hours / 24)}d ago` : `${Math.floor(hours / 24)}일 전`;
}

/** How long the current blocker has been present, independent of later status updates. */
export function blockerAge(agent: Pick<RoomOverviewAgent, "blocker" | "blocker_since">, nowMs: number, english: boolean): string {
    if(agent.blocker.trim() == "" || agent.blocker_since == null) return "";
    const elapsed = nowMs - Date.parse(agent.blocker_since);
    if(Number.isFinite(elapsed) == false) return "";
    const minutes = Math.max(0, Math.floor(elapsed / 60000));
    if(minutes < 1) return english ? "now" : "방금";
    if(minutes < 60) return english ? `${minutes}m` : `${minutes}분`;
    const hours = Math.floor(minutes / 60);
    if(hours < 24) return english ? `${hours}h` : `${hours}시간`;
    return english ? `${Math.floor(hours / 24)}d` : `${Math.floor(hours / 24)}일`;
}

/** Where an agent works now, as a path from its project's root when inside it; empty at the root itself. */
export function workFolder(agent: RoomOverviewAgent): string {
    // the folder it reported, else the one its session started in
    const folder = agent.current_directory ?? agent.working_directory;
    if(folder == null) {
        return "";
    }
    if(agent.workspace_path != null) {
        const relative = path.relative(agent.workspace_path, folder);
        // the project root goes without saying: the card sits under it
        if(relative == "") {
            return "";
        }
        if(relative.startsWith("..") == false && path.isAbsolute(relative) == false) {
            return relative.replaceAll(path.sep, "/");
        }
    }
    return folder;
}

/** Remove leading folders first; shorten the last folder's name only when it alone does not fit. */
export function shortenPath(text: string, width: number, unicode: boolean): string {
    const clean = plain(text).replace(/\s+/g, " ").trim();
    if(displayWidth(clean) <= width) {
        return clean;
    }
    const ellipsis = unicode ? "…" : ".".repeat(Math.min(3, width));
    const folders = clean.split(/[\\/]+/).filter((folder) => folder != "");
    while(folders.length > 1) {
        folders.shift();
        const candidate = `${ellipsis}/${folders.join("/")}`;
        if(displayWidth(candidate) <= width) {
            return candidate;
        }
    }
    const name = folders[0] ?? clean;
    if(displayWidth(name) <= width) {
        return name;
    }
    let shown = "";
    for(const character of name) {
        if(displayWidth(shown + character + ellipsis) > width) {
            break;
        }
        shown += character;
    }
    return shown + ellipsis;
}

/** The latest edited folder, or the reported location when no edits are on record. */
export function agentLocation(agent: RoomOverviewAgent, width: number, unicode: boolean, english: boolean): { paths: string[]; reported: boolean } {
    const reported = agent.recent_folders.length == 0;
    if(agent.human || width < 4) {
        return { paths: [], reported };
    }
    if(reported) {
        const folder = workFolder(agent);
        const suffix = english ? " (reported)" : " (보고됨)";
        if(folder == "" || width < displayWidth(suffix) + 4) {
            return { paths: [], reported };
        }
        return { paths: [shortenPath(folder, width - displayWidth(suffix), unicode) + suffix], reported };
    }
    let folder = agent.recent_folders[0].path;
    if(folder == ".") {
        folder = english ? "(root)" : "(루트)";
    }
    return { paths: [shortenPath(folder, width, unicode)], reported };
}

/** Each recent edit folder with its own age; callers supply the section heading. */
export function recentFolderLines(agent: RoomOverviewAgent, options: StatusRenderOptions = {}): { text: string; tone: "plain" | "dim" }[] {
    const english = options.language == "en";
    const nowMs = options.nowMs ?? Date.now();
    const width = detailWidth(options);
    return agent.recent_folders.slice(0, 3).map((folder, index) => {
        const elapsed = age(folder.at, nowMs, english);
        let name = folder.path;
        if(name == ".") {
            name = english ? "(root)" : "(루트)";
        }
        const text = `${shortenPath(name, Math.max(1, width - displayWidth(elapsed) - 2), options.unicode ?? true)}  ${elapsed}`;
        const tone = index == 0 && agent.editing.length > 0 ? "plain" : "dim";
        return { text, tone };
    });
}

/** Why a card looks wrong, and what to do about it, in one line. */
export function issueText(issue: AgentIssue, nowMs: number, english: boolean): string {
    if(issue.kind == "old_concos") {
        return english ? `runs concos ${issue.version} · restart the session` : `concos ${issue.version}로 실행 중 · 세션을 다시 시작하세요`;
    }
    if(issue.kind == "duplicate") {
        return english ? "a newer card has this name · take this one down" : "같은 이름의 새 카드가 있음 · 이 카드를 내리세요";
    }
    if(issue.kind == "unread_unwoken") {
        const duration = age(issue.since, nowMs, english).replace(english ? / ago$/ : / 전$/, "");
        return english ? `${issue.count} unread for ${duration} without a wake · type in the session`
            : `미확인 ${issue.count}개가 ${duration}째 깨우지 못함 · 세션에 입력하세요`;
    }
    return english ? `says working, but last acted ${age(issue.since, nowMs, true)}` : `작업 중이지만 마지막 활동은 ${age(issue.since, nowMs, false)}`;
}

export function renderRoomStatus(overview: {
    agents: RoomOverviewAgent[];
    messages: RoomOverviewMessage[];
}, options: StatusRenderOptions = {}): string {
    const english = options.language == "en";
    const nowMs = options.nowMs ?? Date.now();
    // Leave the last terminal column free, so a report cannot wrap into a prompt.
    const columns = Number.isFinite(options.columns) ? options.columns! : 100;
    const width = Math.max(19, Math.min(120, Math.floor(columns)) - 1);
    const unicode = options.unicode ?? true;
    const paint = (text: string, code: number): string => options.color ? `\u001b[${code}m${text}\u001b[0m` : text;
    const dim = (text: string): string => paint(text, 2);
    let labels = STATE_LABELS.ko;
    if(english == true) {
        labels = STATE_LABELS.en;
    }
    const lines: string[] = [];
    const add = (text: string, prefix = "", style = (value: string) => value): void => {
        for(const line of wrap(text, width - displayWidth(prefix))) lines.push(prefix + style(line));
    };
    const field = (label: string, text: string, warning = false): void => {
        if(text.trim() == "") return;
        const prefix = `    ${label}${" ".repeat(Math.max(1, 9 - displayWidth(label)))}`;
        const content = wrap(text, width - displayWidth(prefix));
        content.forEach((line, index) => {
            const indent = index == 0 ? (warning ? paint(prefix, 31) : dim(prefix)) : " ".repeat(displayWidth(prefix));
            lines.push(indent + (warning ? paint(line, 31) : line));
        });
    };

    // left and ended sessions stay in the JSON output; the report lists who is around now
    const present = overview.agents.filter((agent) => agent.left == false && agent.ended == false);
    const hiddenCount = overview.agents.length - present.length;
    const groups = new Map<string, { path: string | null; people: boolean; agents: RoomOverviewAgent[] }>();
    for(const agent of present) {
        const key = agent.human ? "people" : agent.workspace_path ?? "";
        const group = groups.get(key) ?? { path: agent.human ? null : agent.workspace_path, people: agent.human, agents: [] };
        group.agents.push(agent);
        groups.set(key, group);
    }
    const agents = present.filter((agent) => !agent.human);
    const projects = [...groups.values()].filter((group) => !group.people && group.path != null).length;
    const counts = STATE_ORDER.filter((state) => state != "human").flatMap((state) => {
        const count = agents.filter((agent) => stateOf(agent) == state).length;
        return count == 0 ? [] : [english ? `${count} ${state}` : `${labels[state]} ${count}`];
    });
    const people = present.length - agents.length;
    add(english ? "Shared waiting room" : "공통 대합실", "", (text) => paint(text, 1));
    const summary = english
        ? [`${agents.length} agent${agents.length == 1 ? "" : "s"}`, `${projects} project${projects == 1 ? "" : "s"}`, ...counts]
        : [`에이전트 ${agents.length}명`, `프로젝트 ${projects}개`, ...counts];
    if(people > 0) summary.push(english ? `${people} ${people == 1 ? "person" : "people"}` : `사람 ${people}명`);
    if(hiddenCount > 0) summary.push(english ? `${hiddenCount} ended session${hiddenCount == 1 ? "" : "s"} hidden` : `종료된 세션 ${hiddenCount}개 숨김`);
    add(summary.join(" · "), "", dim);

    const priority = (agent: RoomOverviewAgent): number => STATE_ORDER.indexOf(stateOf(agent));
    const sortedGroups = [...groups.values()].sort((a, b) => Number(a.people) - Number(b.people)
        || Math.min(...a.agents.map(priority)) - Math.min(...b.agents.map(priority))
        || (a.path ?? "").localeCompare(b.path ?? ""));
    for(const group of sortedGroups) {
        lines.push("");
        const name = group.people ? (english ? "People" : "사람")
            : group.path?.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || (english ? "No workspace" : "위치 없음");
        const count = english ? `${group.agents.length} ${group.people ? "participant(s)" : group.agents.length == 1 ? "agent" : "agents"}` : `${group.agents.length}명`;
        add(`${name} · ${count}`, "", (text) => paint(text, 36));
        if(group.path != null) add(group.path, "", dim);
        lines.push(dim((unicode ? "─" : "-").repeat(width)));

        const sortedAgents = [...group.agents].sort((a, b) => priority(a) - priority(b) || a.name.localeCompare(b.name));
        sortedAgents.forEach((agent, index) => {
            if(index > 0) lines.push("");
            const state = stateOf(agent);
            const blockedFor = blockerAge(agent, nowMs, english);
            const badge = `[${labels[state]}${state == "blocked" && blockedFor != "" ? ` · ${blockedFor}` : ""}]`;
            const prefix = `  ${badge} `;
            let unread = "";
            if(agent.pending_count > 0) {
                unread = english ? ` (${agent.pending_count} unread)` : ` (미확인 ${agent.pending_count})`;
            }
            const names = wrap(participantName(agent.name, agent.client, agent.human), width - displayWidth(prefix) - displayWidth(unread));
            names.forEach((nameLine, lineIndex) => {
                const indent = lineIndex == 0 ? `  ${paint(badge, STATE_COLORS[state])} ` : " ".repeat(displayWidth(prefix));
                let line = indent + paint(nameLine, 1);
                if(lineIndex == names.length - 1 && unread != "") {
                    line += paint(unread, 33);
                }
                lines.push(line);
            });
            const connection = agent.human ? "" : agent.left ? (english ? "left" : "퇴장")
                : agent.online ? (english ? "online" : "연결됨") : (english ? "offline" : "연결 끊김");
            add([connection, `${english ? "updated" : "갱신"} ${age(agent.updated_at, nowMs, english)}`, agent.agent_id].filter(Boolean).join(" · "), "    ", dim);
            if(agent.stale && !agent.left && !agent.human) {
                add(english ? "Stale report" : "오래된 상태 보고", "    ", (text) => paint(text, 33));
            }
            for(const issue of agent.issues) {
                add(`${english ? "Check" : "확인"}  ${issueText(issue, nowMs, english)}`, "    ", (text) => paint(text, 33));
            }
            field(english ? "Role" : "역할", agent.role);
            field(english ? "Folder" : "폴더", workFolder(agent));
            field(english ? "Task" : "작업", agent.task);
            field(english ? "Next" : "다음", agent.next_step);
            field(english ? "Blocker" : "막힘", [blockedFor, agent.blocker].filter((text) => text != "").join(" · "), true);
            field(english ? "Editing" : "편집 중", agent.editing.join(", "));
        });
    }

    if(overview.messages.length > 0) {
        lines.push("");
        add(english ? "Recent messages" : "최근 메시지", "", (text) => paint(text, 1));
        lines.push(dim((unicode ? "─" : "-").repeat(width)));
        for(const message of overview.messages) {
            const recipient = messageRecipientNames(message, english);
            const sender = participantName(message.from_name, message.from_client, message.from_human);
            let heading = `#${message.id} ${sender} ${unicode ? "→" : "->"} ${recipient} [${message.kind}] · ${age(message.at, nowMs, english)}`;
            if(message.edited_at != null) heading += english ? ` · edited ${age(message.edited_at, nowMs, english)}` : ` · ${age(message.edited_at, nowMs, english)} 수정`;
            if(message.reply_to != null) heading += english ? ` · reply to #${message.reply_to}` : ` · #${message.reply_to}에 답신`;
            add(heading, "  ", dim);
            const [firstLine, ...rest] = plain(message.text).split("\n");
            add(firstLine + (rest.length > 0 ? (unicode ? " …" : " ...") : ""), "    ");
        }
    }
    return lines.join("\n").trimEnd();
}

function detailWidth(options: StatusRenderOptions): number {
    const columns = Number.isFinite(options.columns) ? options.columns! : 100;
    return Math.max(19, Math.min(120, Math.floor(columns)) - 1);
}

/**
 * One agent's full card and recent checkpoints, for the waiting room board's detail view.
 * The board list shows one line per agent; this is where the long fields are read.
 */
function agentDetailSections(agent: RoomOverviewAgent, detail: InspectResult, options: StatusRenderOptions & { pendingMessages?: PendingMessage[]; locationPaint?: (text: string) => string }): { header: string; body: string } {
    const english = options.language == "en";
    const nowMs = options.nowMs ?? Date.now();
    const width = detailWidth(options);
    const unicode = options.unicode ?? true;
    const paint = (text: string, code: number): string => {
        if(options.color == true) {
            return `\u001b[${code}m${text}\u001b[0m`;
        }
        return text;
    };
    let lines: string[] = [];
    const add = (text: string, prefix: string, code: number | null): void => {
        for(const line of wrap(text, width - displayWidth(prefix))) {
            if(code == null) {
                lines.push(prefix + line);
            }
            else {
                lines.push(prefix + paint(line, code));
            }
        }
    };
    const field = (label: string, text: string, code: number | null = null): void => {
        if(text.trim() == "") {
            return;
        }
        const prefix = `${label}${" ".repeat(Math.max(1, 12 - displayWidth(label)))}`;
        wrap(text, width - displayWidth(prefix)).forEach((line, index) => {
            let indent = " ".repeat(displayWidth(prefix));
            if(index == 0) {
                indent = paint(prefix, code ?? 2);
            }
            if(code == null) {
                lines.push(indent + line);
            }
            else {
                lines.push(indent + paint(line, code));
            }
        });
    };

    const state = stateOf(agent);
    const card = detail.card;
    // same shape as the board row the card was opened from: state word, then name
    const blockedFor = blockerAge(agent, nowMs, english);
    const stateText = `${stateLabel(state, english).toLowerCase()}${state == "blocked" && blockedFor != "" ? ` · ${blockedFor}` : ""}  `;
    let unread = "";
    if(agent.pending_count > 0) {
        unread = english ? ` (${agent.pending_count} unread)` : ` (미확인 ${agent.pending_count})`;
    }
    // Wrapped like every other field so the card can fit in the detail viewport.
    const nameLines = wrap(participantName(card.name, card.client, card.human), Math.max(10, width - displayWidth(stateText) - displayWidth(unread)));
    nameLines.forEach((nameLine, lineIndex) => {
        let line = `${" ".repeat(displayWidth(stateText))}${paint(nameLine, 1)}`;
        if(lineIndex == 0) {
            line = `${paint(stateText.trimEnd(), STATE_COLORS[state])}  ${paint(nameLine, 1)}`;
        }
        if(lineIndex == nameLines.length - 1 && unread != "") {
            line += paint(unread, 33);
        }
        if(lineIndex == nameLines.length - 1) {
            const used = displayWidth(stateText + nameLine + unread) + 2;
            const location = agentLocation(agent, Math.max(0, width - used), unicode, english);
            if(location.paths.length > 0) {
                const dimmed = location.reported || agent.editing.length == 0;
                const parts = location.paths.map((folder, index) => {
                    if(index == 0 && !location.reported && options.locationPaint != null) {
                        return options.locationPaint(folder);
                    }
                    return dimmed ? paint(folder, 2) : folder;
                });
                line += "  " + parts.join(paint(" · ", 2));
            }
        }
        lines.push(line);
    });
    let connection = english ? "online" : "연결됨";
    if(card.left == true) {
        connection = english ? "left" : "퇴장";
    }
    else if(card.online == false) {
        connection = english ? "offline" : "연결 끊김";
    }
    const version = agent.concos_version == null ? [] : [`concos ${agent.concos_version}`];
    add([card.client, connection, `${english ? "updated" : "갱신"} ${age(card.updated_at, nowMs, english)}`, ...version, card.agent_id].join(" · "), "", 2);
    if(card.workspace != null) {
        add(card.workspace.path, "", 2);
    }
    const header = lines.join("\n");
    lines = [];
    for(const issue of agent.issues) {
        field(english ? "Check" : "확인", issueText(issue, nowMs, english), 33);
    }
    if(!agent.human && agent.context != null) {
        const context = agent.context;
        const tokens = contextTokenCount(context.tokens);
        let size = english ? `${tokens} token${context.tokens == 1 ? "" : "s"}` : `${tokens} 토큰`;
        if(context.window != null) {
            const window = contextTokenCount(context.window);
            size = english ? `${tokens} of ${window} tokens` : `${window} 중 ${tokens} 토큰`;
        }
        field(english ? "Context" : "문맥", `${size} · ${age(context.at, nowMs, english)}`, context.tokens >= CONTEXT_WARN_TOKENS ? 33 : null);
    }
    field(english ? "Task" : "작업", card.task);
    field(english ? "Next" : "다음", card.next_step);
    field(english ? "Blocker" : "막힘", [blockedFor, card.blocker].filter((text) => text != "").join(" · "), 31);
    field(english ? "Editing" : "편집 중", card.editing.join(", "));
    field(english ? "Summary" : "요약", card.summary);
    field(english ? "References" : "참고", card.references.join(", "));

    if(options.pendingMessages != null) {
        lines.push("");
        add(english ? "Waiting messages" : "미확인 메시지", "", 1);
        if(options.pendingMessages.length == 0) add(english ? "None" : "없음", "  ", 2);
        for(const message of options.pendingMessages) {
            for(const line of pendingMessageLines(message, width - 2, options)) {
                const code = line.tone == "bold" ? 1 : line.tone == "warning" ? 33 : 2;
                lines.push("  " + paint(line.text, code));
            }
        }
    }

    if(detail.checkpoints.length > 0) {
        lines.push("");
        add(english ? "Checkpoints" : "체크포인트", "", 1);
        for(const checkpoint of detail.checkpoints) {
            add(age(checkpoint.at, nowMs, english), "  ", 2);
            add(checkpoint.text, "    ", null);
        }
    }
    return { header, body: lines.join("\n") };
}

export function renderAgentDetailHeader(agent: RoomOverviewAgent, detail: InspectResult, options: StatusRenderOptions & { locationPaint?: (text: string) => string } = {}): string {
    return agentDetailSections(agent, detail, options).header;
}

export function renderAgentDetailBody(agent: RoomOverviewAgent, detail: InspectResult, options: StatusRenderOptions = {}): string {
    return agentDetailSections(agent, detail, options).body;
}

/** Full-text card for callers that do not place the header and body in separate viewports. */
export function renderAgentDetail(agent: RoomOverviewAgent, detail: InspectResult, options: StatusRenderOptions & { pendingMessages?: PendingMessage[]; locationPaint?: (text: string) => string } = {}): string {
    const sections = agentDetailSections(agent, detail, options);
    let rule = ((options.unicode ?? true) ? "─" : "-").repeat(detailWidth(options));
    if(options.color) {
        rule = `\u001b[2m${rule}\u001b[0m`;
    }
    return [sections.header, rule, sections.body].filter((text) => text != "").join("\n");
}

/** The same waiting-message diagnostics in a full card or a selectable board row. */
export function pendingMessageLines(message: PendingMessage, width: number, options: StatusRenderOptions = {}): { text: string; tone: "bold" | "warning" | "dim" }[] {
    const english = options.language == "en";
    const nowMs = options.nowMs ?? Date.now();
    const contentWidth = Math.max(1, width - 2);
    const header = `#${message.id} ${message.kind.toUpperCase()} · ${participantName(message.from_name, message.from_client, message.from_human)} · ${age(message.created_at, nowMs, english)}`;
    const delivery = message.delivered_at == null
        ? (english ? "Full text not delivered" : "전문 전달 전")
        : (english ? `Full text delivered ${age(message.delivered_at, nowMs, true)}` : `전문 전달 ${age(message.delivered_at, nowMs, false)}`);
    const wake = `${pendingWakeText(message, english)} · ${delivery}`;
    const tone: "warning" | "dim" = message.wake_target && !message.notified ? "warning" : "dim";
    return [
        ...wrap(header, Math.max(1, width)).map((text) => ({ text, tone: "bold" as const })),
        ...wrap(wake, contentWidth).map((text) => ({ text: "  " + text, tone })),
        ...previewText(message.preview, contentWidth, 1, options.unicode ?? true).map((text) => ({ text: "  " + text, tone: "dim" as const })),
    ];
}

function pendingWakeText(message: PendingMessage, english: boolean): string {
    if(message.wake_target) {
        if(english) return message.notified ? "Wake target · already notified" : "Wake target · not yet notified";
        return message.notified ? "깨우기 대상 · 이미 알림" : "깨우기 대상 · 아직 알리지 않음";
    }
    const reasons: Record<PendingWakeExclusion, [string, string]> = {
        reply_to_other_reply: ["Reply to another answer", "다른 답에 온 답"],
        reply_to_other_question: ["Reply to someone else's question", "다른 이의 질문에 온 답"],
        reply_to_your_note: ["Reply to this agent's note", "이 에이전트의 note에 온 답"],
        reply_to_other_note: ["Reply to someone else's note", "다른 이의 note에 온 답"],
        reply_to_your_notice: ["Reply to this agent's notice", "이 에이전트의 notice에 온 답"],
        reply_to_other_notice: ["Reply to someone else's notice", "다른 이의 notice에 온 답"],
        reply_target_missing: ["Reply target no longer available", "답 대상 원문 없음"],
        sent_without_wake: ["Sent to wait for the next turn", "다음 턴까지 기다리게 보냄"],
        agent_wakes_for_questions: ["This agent wakes only for questions", "이 에이전트는 질문에만 깨어남"],
    };
    const reason = message.wake_reason == null ? (english ? "Not a wake target" : "깨우기 대상 아님") : reasons[message.wake_reason][english ? 0 : 1];
    return `${reason} · ${english ? "does not wake" : "깨우지 않음"}`;
}

/** One message in full, for the board's message view; the room report shows only first lines. */
/** A task whole for the board: its state, everything asked of it, and its newest work and progress. */
export function renderTaskDetail(task: TaskDetail, options: StatusRenderOptions = {}): string {
    const english = options.language == "en";
    const nowMs = options.nowMs ?? Date.now();
    const width = detailWidth(options);
    const unicode = options.unicode ?? true;
    const paint = (text: string, code: number): string => options.color ? `\u001b[${code}m${text}\u001b[0m` : text;
    const lines = wrap(`#${task.id} ${task.title}`, width).map((line) => paint(line, 1));
    const field = (label: string, value: string, code = 0): void => {
        const prefix = `${label}  `;
        wrap(value, Math.max(1, width - displayWidth(prefix))).forEach((line, index) => {
            const indent = index == 0 ? paint(prefix, 2) : " ".repeat(displayWidth(prefix));
            lines.push(indent + (code == 0 ? line : paint(line, code)));
        });
    };
    const running = task.status == "open" && task.working != null;
    let statusColor = 0;
    if(task.status == "waiting") statusColor = 33;
    else if(running) statusColor = 32;
    field(english ? "Status" : "상태", taskStateLabel(task, english), statusColor);
    if(task.waiting_on != null) field(english ? "Waiting on" : "기다림", task.waiting_on, 33);
    // who is in a turn on it now, then who has it on the card but is not
    const resting = (task.on ?? []).filter((name) => task.working?.includes(name) != true);
    if(task.on == null) field(english ? "On it" : "하는 세션", english ? "nobody" : "없음");
    if(task.working != null) field(english ? "Working now" : "실행 중", task.working.join(", "), 32);
    if(resting.length > 0) field(english ? "On it, not working" : "맡았지만 쉬는 중", resting.join(", "));
    const earlier = (task.worked ?? []).filter((name) => task.on?.includes(name) != true);
    if(earlier.length > 0) field(english ? "Worked on it before" : "전에 한 세션", earlier.join(", "));
    field(english ? "Opened" : "열림", `${age(task.created_at, nowMs, english)}${task.opened_by == null ? "" : ` · ${task.opened_by}`}`);
    field(english ? "Updated" : "갱신", `${age(task.updated_at, nowMs, english)}${task.updated_by == null ? "" : ` · ${task.updated_by}`}`);
    for(const reference of task.references ?? []) field(english ? "Reference" : "참조", reference);
    const section = (title: string, entries: TaskDetail["instructions"]): void => {
        if(entries.length == 0) return;
        lines.push("", paint(title, 2), paint((unicode ? "─" : "-").repeat(width), 2));
        for(const entry of entries) {
            lines.push(paint(`${entry.by} · ${age(entry.at, nowMs, english)}`, 2));
            lines.push(...wrapMessageBody(entry.text, width - 2).map((line) => line == "" ? "" : `  ${line}`));
        }
    };
    section(english ? "Asked" : "지시", task.instructions);
    let workTitle = english ? "Work done" : "한 일";
    if(task.earlier_work_done != null) {
        workTitle += english ? ` (newest ${task.work_done.length}, ${task.earlier_work_done} earlier)` : ` (최근 ${task.work_done.length}개, 이전 ${task.earlier_work_done}개)`;
    }
    section(workTitle, task.work_done);
    let progressTitle = english ? "Progress" : "진행";
    if(task.earlier_progress != null) {
        progressTitle += english ? ` (newest ${task.progress.length}, ${task.earlier_progress} earlier)` : ` (최근 ${task.progress.length}개, 이전 ${task.earlier_progress}개)`;
    }
    section(progressTitle, task.progress);
    return lines.join("\n");
}

export function taskStatusLabel(status: TaskDetail["status"], english: boolean): string {
    if(status == "waiting") return english ? "waiting" : "대기";
    if(status == "done") return english ? "done" : "끝";
    return english ? "open" : "진행";
}

/** The state a task row shows: an open task with a session in a turn on it is running. */
export function taskStateLabel(task: Pick<TaskDetail, "status" | "working">, english: boolean): string {
    if(task.status == "open" && task.working != null) return english ? "running" : "실행 중";
    return taskStatusLabel(task.status, english);
}

export function renderMessageDetail(message: RoomOverviewMessage, options: StatusRenderOptions = {}): string {
    const english = options.language == "en";
    const nowMs = options.nowMs ?? Date.now();
    const width = detailWidth(options);
    const unicode = options.unicode ?? true;
    const paint = (text: string, code: number): string => options.color ? `\u001b[${code}m${text}\u001b[0m` : text;
    const lines = wrap(`#${message.id} [${message.kind.toUpperCase()}]`, width).map((line) => paint(line, 1));
    const field = (label: string, value: string, code = 0): void => {
        const prefix = `${label}  `;
        wrap(value, Math.max(1, width - displayWidth(prefix))).forEach((line, index) => {
            const indent = index == 0 ? paint(prefix, 2) : " ".repeat(displayWidth(prefix));
            lines.push(indent + (code == 0 ? line : paint(line, code)));
        });
    };
    field(english ? "From" : "발신", participantName(message.from_name, message.from_client, message.from_human));
    let recipients = messageRecipientNames(message, english);
    if(message.posted == true) {
        recipients = english ? "All agents, posted for reference" : "전체 에이전트, 참고용 게시";
    }
    field(english ? "To" : "수신", recipients);
    field(english ? "Sent" : "발송", age(message.at, nowMs, english));
    if(message.edited_at != null) field(english ? "Edited" : "수정", age(message.edited_at, nowMs, english));
    if(message.reply_to != null) field(english ? "Reply to" : "원문", `#${message.reply_to}`);
    if(message.waiting_on.length > 0) {
        field(english ? "Awaiting" : "확인 대기", message.waiting_on_participants.map((participant) => participantName(participant.name, participant.client, participant.human)).join(", "), 33);
    }
    lines.push("", paint((unicode ? "─" : "-").repeat(width), 2), "");
    lines.push(...wrapMessageBody(message.text, width - 2).map((line) => line == "" ? "" : `  ${line}`));
    return lines.join("\n");
}

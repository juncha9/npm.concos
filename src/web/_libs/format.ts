import type { AgentContextInfo, AgentIssue } from "../_defs/types";

export function projectName(workspacePath?: string | null): string {
    if(!workspacePath) {
        return "기타";
    }
    const normalized = workspacePath.replace(/\\/g, "/").replace(/\/+$/, "");
    const parts = normalized.split("/");
    return parts[parts.length - 1] || workspacePath;
}

export function formatAgo(iso?: string | null): string {
    if(!iso) {
        return "-";
    }
    const timestamp = Date.parse(iso);
    if(Number.isFinite(timestamp) == false) {
        return "-";
    }
    const diffSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    if(diffSeconds < 10) {
        return "방금";
    }
    if(diffSeconds < 60) {
        return `${diffSeconds}초 전`;
    }
    const minutes = Math.floor(diffSeconds / 60);
    if(minutes < 60) {
        return `${minutes}분 전`;
    }
    const hours = Math.floor(minutes / 60);
    if(hours < 24) {
        return `${hours}시간 전`;
    }
    return `${Math.floor(hours / 24)}일 전`;
}

/** What an issue means and what to do about it. */
export function describeIssue(issue: AgentIssue): string {
    if(issue.kind === "old_concos") {
        return `이전 버전(concos ${issue.version})으로 실행 중입니다. 세션을 다시 시작해 주세요.`;
    }
    if(issue.kind === "duplicate") {
        return "같은 이름의 새 카드가 있습니다. 이 카드는 내려도 됩니다.";
    }
    if(issue.kind === "unread_unwoken") {
        return `메시지 ${issue.count}개를 ${formatAgo(issue.since)}부터 전달하지 못했습니다. 그 세션에 직접 입력해 주세요.`;
    }
    if(issue.kind === "stuck") {
        return `작업 중으로 표시되지만 마지막 활동은 ${formatAgo(issue.since)}입니다.`;
    }
    return issue.kind;
}

/** The server writes setup notes in English for the terminal; one this screen does not know is shown as it came. */
export function describeSetupNote(note: string): string {
    if(note.startsWith("Codex runs new or changed hooks only after")) {
        return "Codex는 새로 추가되거나 바뀐 Hooks를 신뢰한 뒤에만 실행합니다. Codex에서 /hooks를 열어 확인해 주세요.";
    }
    if(note.startsWith("Hooks listed after the removed ones move up")) {
        return "제거한 Hooks 뒤에 있던 항목의 순서가 당겨집니다. Codex가 /hooks에서 다시 신뢰할지 묻습니다.";
    }
    if(note.startsWith("Claude Code runs them in folders you have trusted")) {
        return "Hooks는 Claude Code에서 신뢰한 폴더에서만 실행됩니다.";
    }
    if(note.startsWith("OpenCode loads plugins from this directory")) {
        return "OpenCode는 시작할 때 플러그인을 읽습니다. 실행 중인 세션은 다시 시작해 주세요.";
    }
    if(note.startsWith("Claude Desktop reads this when it starts")) {
        return "Claude Desktop은 시작할 때 이 설정을 읽습니다. 창만 닫지 말고 완전히 종료한 뒤 다시 열어 주세요.";
    }
    const wake = /^A waiting (.+?) session wakes by itself .*after (\d+) seconds .*up to (\d+) hours/.exec(note);
    if(wake == null) {
        return note;
    }
    let text = `대기 중인 ${wake[1]} 세션은 자신에게 질문, 답변, 메모, 공지가 오면 스스로 깨어납니다. `
        + `${wake[2]}초 동안 입력이 없으면 기다리기 시작하고, 턴이 끝난 뒤 최대 ${wake[3]}시간 동안 기다립니다.`;
    if(note.includes("one opened but never given a prompt is not")) {
        text += " 열어 두기만 하고 한 번도 입력하지 않은 세션은 깨어나지 않습니다.";
    }
    return text;
}

/** Local date and time to the minute: for a record read in order, where "3일 전" on every row says little. */
export function formatDateTime(iso: string): string {
    const date = new Date(iso);
    const two = (value: number) => String(value).padStart(2, "0");
    return `${two(date.getMonth() + 1)}.${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** A key file holds one value, the whole file; its key is a fixed word that says nothing to a person. */
export function secretValueName(item: { key: string; multiline?: boolean }): string {
    return item.multiline ? "파일 내용" : item.key;
}

export function formatBytes(bytes?: number | null): string {
    if(typeof bytes !== "number" || Number.isFinite(bytes) == false) {
        return "-";
    }
    if(bytes < 1024 * 1024) {
        return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatTokens(context?: AgentContextInfo | null): string {
    if(!context) {
        return "-";
    }
    if(context.window) {
        return `${shortTokens(context.tokens)} / ${shortTokens(context.window)}`;
    }
    return shortTokens(context.tokens);
}

/** 861k, 1M, 1.2M */
function shortTokens(tokens: number): string {
    const thousands = Math.round(tokens / 1000);
    if(thousands < 1000) {
        return `${thousands}k`;
    }
    return `${Number((thousands / 1000).toFixed(1))}M`;
}

export function contextPercent(context?: AgentContextInfo | null): number {
    if(!context || !context.window || context.window <= 0) {
        return 0;
    }
    return Math.min(100, Math.max(0, Math.round((context.tokens / context.window) * 100)));
}

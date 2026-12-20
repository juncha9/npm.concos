import type { AgentContextInfo } from "@/_defs/types";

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

/** Local date and time to the minute: for a record read in order, where "3일 전" on every row says little. */
export function formatDateTime(iso: string): string {
    const date = new Date(iso);
    const two = (value: number) => String(value).padStart(2, "0");
    return `${two(date.getMonth() + 1)}.${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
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
    const k = Math.round(context.tokens / 1000);
    if(context.window) {
        const w = Math.round(context.window / 1000);
        return `${k}k / ${w}k`;
    }
    return `${k}k`;
}

export function contextPercent(context?: AgentContextInfo | null): number {
    if(!context || !context.window || context.window <= 0) {
        return 0;
    }
    return Math.min(100, Math.max(0, Math.round((context.tokens / context.window) * 100)));
}

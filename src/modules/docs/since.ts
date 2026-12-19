import { parseIsoTime } from "./helpers";
import { errorResult, truncateChars, type ToolResult } from "./format";

const SINCE_ECHO_MAX_CHARS = 40;

export type SinceArgument =
    | { ok: true; sinceMs: number | null }  // null: since 를 주지 않았다
    | { ok: false; result: ToolResult };

/** `since` 인자(ISO 8601 글, 시간대가 없으면 지역 시각)를 ms 로 읽는다. 틀리면 형식 예시가 든 오류 결과를 준다. */
export function readSince(value: unknown): SinceArgument {
    if(value == null) {
        return { ok: true, sinceMs: null };
    }
    if(typeof value == "string") {
        const sinceMs = parseIsoTime(value);
        if(sinceMs != null) {
            return { ok: true, sinceMs: sinceMs };
        }
    }
    const echo = JSON.stringify(truncateChars(String(value), SINCE_ECHO_MAX_CHARS));
    return {
        ok: false,
        result: errorResult(`since ${echo} is not an ISO 8601 time. Use 2026-11-08T09:00:00+09:00, 2026-11-08T09:00:00Z, 2026-11-08T09:00 (local time) or 2026-11-08 (local midnight).`),
    };
}

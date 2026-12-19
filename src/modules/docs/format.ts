import type { ToolResult as CallToolResult } from "../mcp/stdio-server";
import { TITLE_MAX_CHARS } from "./limits";
import type { DocsDocument } from "./parse";

export type ToolResult = CallToolResult;

export function textResult(text: string): ToolResult {
    return { content: [{ type: "text", text: text }] };
}

export function errorResult(message: string): ToolResult {
    return { content: [{ type: "text", text: message }], isError: true };
}

export function byteLength(text: string): number {
    return Buffer.byteLength(text, "utf8");
}

/** 크기 표시(§3): K = 1000. `812B` · `12.3K`(10만 미만) · `174K` · `1.23M`. */
export function formatSize(bytes: number): string {
    if(bytes < 1000) {
        return bytes + "B";
    }
    if(bytes < 99950) {
        return (bytes / 1000).toFixed(1) + "K";
    }
    if(bytes < 999500) {
        return Math.round(bytes / 1000) + "K";
    }
    return (bytes / 1000000).toFixed(2) + "M";
}

export function pluralize(count: number, noun: string): string {
    if(count == 1) {
        return count + " " + noun;
    }
    return count + " " + noun + "s";
}

/** 글자 수가 maxChars 를 넘으면 maxChars 글자(끝 `…` 포함)로 자른다. */
export function truncateChars(text: string, maxChars: number): string {
    const characters = Array.from(text);
    if(characters.length <= maxChars) {
        return text;
    }
    return characters.slice(0, maxChars - 1).join("") + "…";
}

/** `maxBytes` 바이트 안에서 글자 경계로 앞부분만 가져온다. */
function takeBytes(text: string, maxBytes: number): string {
    let result = "";
    let used = 0;
    for(const character of text) {
        const characterBytes = byteLength(character);
        if(used + characterBytes > maxBytes) {
            break;
        }
        result += character;
        used += characterBytes;
    }
    return result;
}

/** 개요 · 목록에 보이는 제목 한 줄: `## 3. 보안 기준`. 제목 글은 80자에서 자른다. */
export function headingLabel(document: DocsDocument, headingIndex: number): string {
    const heading = document.headings[headingIndex];
    return "#".repeat(heading.level) + " " + truncateChars(heading.title, TITLE_MAX_CHARS);
}

/** 조상 제목 줄: `## 4. 갱신 › ### 4.2 refresh token 회전`. 문서 제목은 조상에서 뺀다(자기 자신이면 보인다). */
export function headingChain(document: DocsDocument, headingIndex: number): string {
    const labels = [headingLabel(document, headingIndex)];
    let ancestor = document.headings[headingIndex].parent;
    while(ancestor != null) {
        if(ancestor != document.titleIndex) {
            labels.unshift(headingLabel(document, ancestor));
        }
        ancestor = document.headings[ancestor].parent;
    }
    return labels.join(" › ");
}

/** read · outline 의 머리 줄: `경로:시작-끝 · 크기 · 조상 제목 › 그 제목`. headingIndex 가 null 이면 제목 줄은 없다. */
export function rangeHeader(document: DocsDocument, start: number, end: number, headingIndex: number | null): string {
    let header = document.path + ":" + start + "-" + end + " · " + formatSize(document.bytesOf(start, end));
    if(headingIndex != null) {
        header += " · " + headingChain(document, headingIndex);
    }
    return header;
}

export interface Page {
    text: string;       // 이 쪽의 본문
    lastLine: number;   // 이 쪽에 든 마지막 줄
}

/**
 * 줄 start~end 에서 본문이 budgetBytes 바이트 안에 드는 한 쪽을 만든다(§6).
 * 줄이 남으면 쪽의 뒤쪽 절반에 있는 마지막 빈 줄에서 끊고, 없으면 줄 경계에서 끊는다.
 * 시작 줄 하나가 혼자 예산을 넘으면 글자 경계에서 자르고 `[line N cut: XB]` 를 붙인다(나머지는 이어 받지 않는다).
 */
export function cutPage(document: DocsDocument, start: number, end: number, budgetBytes: number): Page {
    const joinLines = (lastLine: number): string => document.lines.slice(start - 1, lastLine).join("\n");

    if(document.bytesOf(start, end) - 1 <= budgetBytes) {
        return { text: joinLines(end), lastLine: end };
    }

    // 예산 안에 드는 가장 큰 마지막 줄 (start - 1 이면 첫 줄도 안 든다)
    let fitting = start - 1;
    let overflowing = end;
    while(overflowing - fitting > 1) {
        const middle = (fitting + overflowing) >> 1;
        if(document.bytesOf(start, middle) - 1 <= budgetBytes) {
            fitting = middle;
        }
        else {
            overflowing = middle;
        }
    }

    if(fitting < start) {
        const line = document.lines[start - 1];
        const marker = "[line " + start + " cut: " + byteLength(line) + "B]";
        const allowed = budgetBytes - byteLength(marker) - 1;
        if(allowed <= 0) {
            return { text: marker, lastLine: start };
        }
        return { text: takeBytes(line, allowed) + " " + marker, lastLine: start };
    }

    let lastLine = fitting;
    const halfway = start + Math.floor((fitting - start) / 2);
    for(let line = fitting; line > halfway; line--) {
        if(document.lines[line - 1].trim() == "") {
            lastLine = line;
            break;
        }
    }
    return { text: joinLines(lastLine), lastLine: lastLine };
}

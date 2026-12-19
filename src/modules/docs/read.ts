import type { Library } from "./library";
import { blockAt, type DocsDocument } from "./parse";
import { ReferenceResolveError, resolveReference, type Target } from "./reference";
import { buildOutlineRows, renderOutline } from "./outline";
import { renderTableRow } from "./table-row";
import { byteLength, cutPage, errorResult, formatSize, headingLabel, rangeHeader, textResult, type ToolResult } from "./format";

/** 머리 줄의 크기 글자 수가 쪽마다 조금 달라지는 몫 */
const HEADER_SLACK_BYTES = 16;

function bytesOfLines(lines: string[]): number {
    return lines.reduce((sum, line) => sum + byteLength(line) + 1, 0);
}

function joinLines(document: DocsDocument, start: number, end: number): string {
    return document.lines.slice(start - 1, end).join("\n");
}

/** 줄 start~end 를 머리 줄과 함께 한 응답으로 담을 수 있는지(trailer 줄 포함). */
function fitsInOneResponse(document: DocsDocument, start: number, end: number, headingIndex: number | null, trailer: string[], maxBytes: number): boolean {
    const header = rangeHeader(document, start, end, headingIndex);
    const total = byteLength(header) + 1 + (document.bytesOf(start, end) - 1) + bytesOfLines(trailer);
    return total <= maxBytes;
}

/**
 * 줄 start~end 를 읽는다. 한 응답에 들면 통째로, 아니면 앞에서부터 한 쪽만 주고 `Continue: 경로:다음줄-end` 를 붙인다.
 * 머리 줄은 실제로 보여 주는 줄 범위를 적는다.
 */
function renderRange(document: DocsDocument, start: number, end: number, headingIndex: number | null, trailer: string[], maxBytes: number): string {
    const header = rangeHeader(document, start, end, headingIndex);
    if(fitsInOneResponse(document, start, end, headingIndex, trailer, maxBytes) == true) {
        return [header, joinLines(document, start, end), ...trailer].join("\n");
    }

    const continuePlaceholder = "Continue: " + document.path + ":" + end + "-" + end;
    const reserve = byteLength(header) + 1 + byteLength(continuePlaceholder) + 1 + bytesOfLines(trailer) + HEADER_SLACK_BYTES;
    const page = cutPage(document, start, end, maxBytes - reserve);
    const lines = [rangeHeader(document, start, page.lastLine, headingIndex), page.text];
    if(page.lastLine < end) {
        lines.push("Continue: " + document.path + ":" + (page.lastLine + 1) + "-" + end);
    }
    lines.push(...trailer);
    return lines.join("\n");
}

/** 하위 제목이 있고 통째로는 상한을 넘는 절: 그 절 자신의 글과 하위 개요를 준다. */
function renderSectionWithChildren(document: DocsDocument, headingIndex: number, trailer: string[], maxBytes: number): string {
    const heading = document.headings[headingIndex];
    const ownStart = heading.line;
    const ownEnd = heading.blockEnd;
    const header = rangeHeader(document, ownStart, ownEnd, headingIndex);
    const note = "Section is " + formatSize(document.bytesOf(heading.line, heading.end)) + "; read a subsection by ref.";
    const continuePlaceholder = "Continue: " + document.path + ":" + ownEnd + "-" + ownEnd;

    const fixed = byteLength(header) + 1 + byteLength(continuePlaceholder) + 1 + byteLength(note) + 1 + bytesOfLines(trailer) + HEADER_SLACK_BYTES;
    const available = maxBytes - fixed;
    const ownBytes = document.bytesOf(ownStart, ownEnd) - 1;

    // 자기 글이 작으면 개요가 더 많이 쓰고, 크면 개요는 절반까지만 쓴다
    const rowsBudget = Math.max(Math.floor(available / 2), available - ownBytes - 1);
    const rows = buildOutlineRows(document, headingIndex, rowsBudget);
    const ownBudget = available - bytesOfLines(rows) - 1;
    const page = cutPage(document, ownStart, ownEnd, ownBudget);

    const lines = [rangeHeader(document, ownStart, page.lastLine, headingIndex), page.text, ...rows];
    if(page.lastLine < ownEnd) {
        lines.push("Continue: " + document.path + ":" + (page.lastLine + 1) + "-" + ownEnd);
    }
    lines.push(note, ...trailer);
    return lines.join("\n");
}

function renderFile(document: DocsDocument, maxBytes: number): string {
    if(document.lines.length == 0) {
        return document.path + " · 0B · empty file";
    }
    const lastLine = document.lines.length;
    if(fitsInOneResponse(document, 1, lastLine, null, [], maxBytes) == true) {
        return renderRange(document, 1, lastLine, null, [], maxBytes);
    }

    let titleCount = 0;
    if(document.titleIndex != null) {
        titleCount = 1;
    }
    if(document.headings.length == titleCount) {
        return renderRange(document, 1, lastLine, null, [], maxBytes);
    }

    const limitLabel = Number((maxBytes / 1000).toFixed(1)) + "K";
    const message = "File is " + formatSize(document.totalBytes) + ", over the " + limitLabel + " read limit. Outline follows; read one section by ref.";
    return message + "\n" + renderOutline(document, null, maxBytes - byteLength(message) - 1);
}

function renderSection(target: Extract<Target, { kind: "section" }>, maxBytes: number): string {
    const document = target.document;
    const heading = document.headings[target.heading];

    const trailer: string[] = [];
    if(target.others.length > 0) {
        const labels = target.others.map((index) => "line " + document.headings[index].line + " " + headingLabel(document, index));
        trailer.push("Other matches: " + labels.join(", "));
    }
    if(target.note != null) {
        trailer.push(target.note);
    }

    if(fitsInOneResponse(document, heading.line, heading.end, target.heading, trailer, maxBytes) == true) {
        return renderRange(document, heading.line, heading.end, target.heading, trailer, maxBytes);
    }
    const hasChildren = target.heading + 1 < document.headings.length && document.headings[target.heading + 1].line <= heading.end;
    if(hasChildren == false) {
        return renderRange(document, heading.line, heading.end, target.heading, trailer, maxBytes);
    }
    return renderSectionWithChildren(document, target.heading, trailer, maxBytes);
}

function renderTarget(target: Target, maxBytes: number): string {
    if(target.kind == "file") {
        return renderFile(target.document, maxBytes);
    }
    if(target.kind == "section") {
        return renderSection(target, maxBytes);
    }
    if(target.kind == "range") {
        const block = blockAt(target.document, target.start);
        return renderRange(target.document, target.start, target.end, block.headingIndex, [], maxBytes);
    }
    if(target.kind == "row") {
        return renderTableRow(target, maxBytes);
    }
    const block = blockAt(target.document, target.line);
    return renderRange(target.document, block.start, block.end, block.headingIndex, [], maxBytes);
}

/** read 한 번에 읽는 refs 의 최대 수 */
export const READ_REFS_MAX = 10;
/** refs 의 부분 사이(빈 줄 하나) */
const PART_SEPARATOR = "\n\n";

export function runRead(library: Library, args: Record<string, unknown>, maxBytes: number): ToolResult {
    const ref = args.ref;
    const refs = args.refs;
    if(ref != null && refs != null) {
        return errorResult("Give ref or refs, not both.");
    }
    if(Array.isArray(refs) == true) {
        return readParts(library, refs as unknown[], maxBytes);
    }
    if(typeof ref != "string" || ref.trim() == "") {
        return errorResult("ref is required: path, path#heading or path:start-end. Call list to see the files.");
    }

    try {
        const target = resolveReference(library, ref);
        return textResult(renderTarget(target, maxBytes));
    }
    catch(error) {
        if(error instanceof ReferenceResolveError) {
            return errorResult(error.message);
        }
        throw error;
    }
}

/**
 * refs 를 차례로 읽어 빈 줄 하나를 사이에 두고 한 응답으로 준다. 같은 ref 는 한 번만 읽는다.
 * 부분마다 예산은 남은 바이트 ÷ 남은 부분 수이고, 덜 쓴 몫은 뒤 부분으로 넘어간다. 넘치는 부분은 read 한 번과 같이 한 쪽과 Continue 를 준다.
 * 못 풀린 부분은 그 자리에 `<ref>: <오류>` 한 줄이고, 모두 못 풀렸을 때만 isError 다.
 */
function readParts(library: Library, refs: unknown[], maxBytes: number): ToolResult {
    const unique = [...new Set(refs.map((ref) => String(ref)))];
    const parts: string[] = [];
    let failures = 0;
    let remaining = maxBytes - byteLength(PART_SEPARATOR) * (unique.length - 1);
    for(let index = 0; index < unique.length; index++) {
        const ref = unique[index];
        const budget = Math.floor(remaining / (unique.length - index));
        let part: string;
        try {
            if(ref.trim() == "") {
                throw new ReferenceResolveError("ref is empty");
            }
            part = renderTarget(resolveReference(library, ref), budget);
        }
        catch(error) {
            if((error instanceof ReferenceResolveError) == false) {
                throw error;
            }
            failures += 1;
            part = ref + ": " + (error as Error).message;
        }
        remaining -= byteLength(part);
        parts.push(part);
    }
    const text = parts.join(PART_SEPARATOR);
    if(failures == unique.length) {
        return errorResult(text);
    }
    return textResult(text);
}

import { INTRO_MIN_BYTES, TITLE_MAX_CHARS } from "./limits";
import type { Library } from "./library";
import type { DocsDocument } from "./parse";
import { ReferenceResolveError, resolveReference } from "./reference";
import { byteLength, errorResult, formatSize, headingLabel, pluralize, rangeHeader, textResult, truncateChars, type ToolResult } from "./format";

/** 파일 개요가 보이는 가장 깊은 제목 단계(문서 제목 `#` 뺀 `#` · `##` · `###`)와 줄여 갈 때의 바닥 */
const FILE_OUTLINE_MAX_LEVEL = 3;
const FILE_OUTLINE_MIN_LEVEL = 2;
/** 절 개요는 그 제목 아래 두 단계까지, 줄이면 한 단계까지 */
const SECTION_OUTLINE_DEPTH = 2;

/** 제목 rootIndex(null 이면 파일 전체) 아래 개요 행. 각 행은 줄바꿈 하나를 앞세워 budgetBytes 안에 들도록 깊은 단계부터 뺀다. */
export function buildOutlineRows(document: DocsDocument, rootIndex: number | null, budgetBytes: number): string[] {
    const headings = document.headings;
    let firstIndex = 0;
    let lastIndex = headings.length - 1;
    let maxLevel = FILE_OUTLINE_MAX_LEVEL;
    let minLevel = FILE_OUTLINE_MIN_LEVEL;
    if(rootIndex != null) {
        const root = headings[rootIndex];
        firstIndex = rootIndex + 1;
        lastIndex = rootIndex;
        while(lastIndex + 1 < headings.length && headings[lastIndex + 1].line <= root.end) {
            lastIndex++;
        }
        maxLevel = root.level + SECTION_OUTLINE_DEPTH;
        minLevel = root.level + 1;
    }

    let introRow: string | null = null;
    if(rootIndex == null) {
        let firstContentIndex = 0;
        if(document.titleIndex != null) {
            firstContentIndex = document.titleIndex + 1;
        }
        let introEnd = document.lines.length;
        if(firstContentIndex < headings.length) {
            introEnd = headings[firstContentIndex].line - 1;
        }
        const hasContentHeadings = firstContentIndex < headings.length;
        if(introEnd >= 1) {
            const introBytes = document.bytesOf(1, introEnd);
            if(introBytes >= INTRO_MIN_BYTES || hasContentHeadings == false) {
                introRow = "1-" + introEnd + " " + formatSize(introBytes) + " (intro)";
            }
        }
    }

    const buildRows = (maxShownLevel: number): string[] => {
        const rows: string[] = [];
        if(introRow != null) {
            rows.push(introRow);
        }
        for(let index = firstIndex; index <= lastIndex; index++) {
            const heading = headings[index];
            if(index == document.titleIndex || heading.level > maxShownLevel) {
                continue;
            }
            let hiddenCount = 0;
            for(let inner = index + 1; inner <= lastIndex && headings[inner].line <= heading.end; inner++) {
                if(headings[inner].level > maxShownLevel) {
                    hiddenCount++;
                }
            }
            let row = heading.line + "-" + heading.end + " " + formatSize(document.bytesOf(heading.line, heading.end)) + " " + headingLabel(document, index);
            if(hiddenCount > 0) {
                row += " (+" + hiddenCount + ")";
            }
            rows.push(row);
        }
        return rows;
    };
    const rowsBytes = (rows: string[]): number => rows.reduce((sum, row) => sum + byteLength(row) + 1, 0);

    let rows: string[] = [];
    for(let shownLevel = maxLevel; shownLevel >= minLevel; shownLevel--) {
        rows = buildRows(shownLevel);
        if(rowsBytes(rows) <= budgetBytes) {
            return rows;
        }
    }

    // 가장 얕은 단계로도 넘으면 넘는 데서 자르고 한 절씩 보라고 알린다
    const note = "… call outline(\"" + document.path + "#heading\") for one section.";
    const available = budgetBytes - byteLength(note) - 1;
    const kept: string[] = [];
    let used = 0;
    for(const row of rows) {
        const rowBytes = byteLength(row) + 1;
        if(used + rowBytes > available) {
            break;
        }
        kept.push(row);
        used += rowBytes;
    }
    kept.push(note);
    return kept;
}

/** 개요 응답 text: 머리 줄과 행들. rootIndex 가 null 이면 파일 전체의 개요다. */
export function renderOutline(document: DocsDocument, rootIndex: number | null, maxBytes: number): string {
    let header: string;
    if(rootIndex == null) {
        header = document.path + " · " + formatSize(document.totalBytes) + " · " + pluralize(document.lines.length, "line");
        if(document.title != null) {
            header += " · " + truncateChars(document.title, TITLE_MAX_CHARS);
        }
    }
    else {
        const root = document.headings[rootIndex];
        header = rangeHeader(document, root.line, root.end, rootIndex);
    }

    const rows = buildOutlineRows(document, rootIndex, maxBytes - byteLength(header));
    if(rows.length == 0) {
        rows.push("(no sub-headings)");
    }
    return [header, ...rows].join("\n");
}

export function runOutline(library: Library, args: Record<string, unknown>, maxBytes: number): ToolResult {
    const ref = args.ref;
    if(typeof ref != "string" || ref.trim() == "") {
        return errorResult("ref is required: a file path, or path#heading. Call list to see the files.");
    }

    try {
        const target = resolveReference(library, ref);
        if(target.kind == "file") {
            return textResult(renderOutline(target.document, null, maxBytes));
        }
        if(target.kind == "section") {
            if(target.note != null) {
                const outline = renderOutline(target.document, target.heading, maxBytes - byteLength(target.note) - 1);
                return textResult(outline + "\n" + target.note);
            }
            return textResult(renderOutline(target.document, target.heading, maxBytes));
        }
        if(target.kind == "row") {
            return errorResult("outline does not take ?row=; call read with the same ref to get that table row.");
        }
        return errorResult("outline takes a path or path#heading, not a line reference. Use read for line ranges.");
    }
    catch(error) {
        if(error instanceof ReferenceResolveError) {
            return errorResult(error.message);
        }
        throw error;
    }
}

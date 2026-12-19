import { blockAt, stripInlineMarkdown, type DocsDocument } from "./parse";
import { ReferenceResolveError, type Target } from "./reference";
import { byteLength, headingChain } from "./format";

const ROW_KEY_LIST_LIMIT = 20;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const DELIMITER_CELL = /^\s*:?-+:?\s*$/;
const MORE_ROWS = "More rows match; narrow with a heading.";

interface Table {
    /** 머리 행 줄 번호(1부터) */
    headerLine: number;
    /** 본문 행 줄 번호들 */
    bodyLines: number[];
}

/** 표 한 행을 칸으로 나눈다. 앞뒤 `|` 는 떼고, `\|` 는 칸 구분으로 보지 않는다. */
function splitCells(line: string): string[] {
    let text = line.trim();
    if(text.startsWith("|") == true) {
        text = text.slice(1);
    }
    if(text.endsWith("|") == true && text.endsWith("\\|") == false) {
        text = text.slice(0, -1);
    }
    return text.split(/(?<!\\)\|/);
}

function isDelimiterRow(line: string): boolean {
    if(line.includes("-") == false) {
        return false;
    }
    const cells = splitCells(line);
    return cells.length > 0 && cells.every((cell) => DELIMITER_CELL.test(cell) == true);
}

/** 첫 칸의 키: 꾸밈(`**` · 백틱 · 링크)과 앞뒤 공백을 벗기고 소문자로. */
function normalizeKey(text: string): string {
    return stripInlineMarkdown(text.replace(/\\\|/g, "|")).trim().toLowerCase();
}

/** start~end 줄 안의 마크다운 표들. 코드 울타리 안은 보지 않는다. */
function findTables(document: DocsDocument, start: number, end: number): Table[] {
    const tables: Table[] = [];
    let fence: string | null = null;
    let line = start;
    while(line <= end) {
        const text = document.lines[line - 1];
        const fenceMatch = FENCE.exec(text);
        if(fence != null) {
            if(fenceMatch != null && fenceMatch[1][0] == fence[0] && fenceMatch[1].length >= fence.length) {
                fence = null;
            }
            line += 1;
            continue;
        }
        if(fenceMatch != null) {
            fence = fenceMatch[1];
            line += 1;
            continue;
        }
        if(text.includes("|") == true && line + 1 <= end && isDelimiterRow(document.lines[line]) == true) {
            const table: Table = { headerLine: line, bodyLines: [] };
            let body = line + 2;
            while(body <= end && document.lines[body - 1].trim() != "" && document.lines[body - 1].includes("|") == true) {
                table.bodyLines.push(body);
                body += 1;
            }
            tables.push(table);
            line = body;
            continue;
        }
        line += 1;
    }
    return tables;
}

/** 바이트 상한 안에서 글자 경계로 앞부분만 */
function takeBytes(text: string, maxBytes: number): string {
    let result = "";
    let used = 0;
    for(const character of text) {
        const size = byteLength(character);
        if(used + size > maxBytes) {
            break;
        }
        result += character;
        used += size;
    }
    return result;
}

/**
 * `?row=키` 참조: 범위(절 또는 파일) 안의 표에서 첫 칸이 키와 같은 행을 그 표의 머리 행 · 구분 행과 함께 준다.
 * 여러 표에서 맞으면 표마다 같은 모양으로 이어 주고, maxBytes 를 넘으면 `More rows match; …` 로 끝낸다.
 * @throws ReferenceResolveError 범위에 표가 없거나 맞는 행이 없을 때(그 범위의 첫 칸 키를 20개까지 알린다)
 */
export function renderTableRow(target: Extract<Target, { kind: "row" }>, maxBytes: number): string {
    const document = target.document;
    let start = 1;
    let end = document.lines.length;
    let scope = document.path;
    if(target.heading != null) {
        const heading = document.headings[target.heading];
        start = heading.line;
        end = heading.end;
        scope = document.path + "#" + heading.anchor;
    }

    const tables = findTables(document, start, end);
    if(tables.length == 0) {
        throw new ReferenceResolveError("No table in " + scope + ". Read it without ?row= or point at the section that holds the table.");
    }

    const wanted = normalizeKey(target.key);
    const groups: string[] = [];
    for(const table of tables) {
        const matched = table.bodyLines.filter((line) => normalizeKey(splitCells(document.lines[line - 1])[0] ?? "") == wanted);
        if(matched.length == 0) {
            continue;
        }
        const headingIndex = blockAt(document, matched[0]).headingIndex;
        let header = document.path + ":" + matched[0];
        if(headingIndex != null) {
            header += " · " + headingChain(document, headingIndex);
        }
        header += " · row " + target.key;
        const lines = [header, document.lines[table.headerLine - 1], document.lines[table.headerLine], ...matched.map((line) => document.lines[line - 1])];
        groups.push(lines.join("\n"));
    }

    if(groups.length == 0) {
        const keys: string[] = [];
        for(const table of tables) {
            for(const line of table.bodyLines) {
                const key = stripInlineMarkdown(splitCells(document.lines[line - 1])[0] ?? "").trim();
                if(key != "" && keys.includes(key) == false) {
                    keys.push(key);
                }
            }
        }
        let list = keys.slice(0, ROW_KEY_LIST_LIMIT).join(", ");
        if(keys.length > ROW_KEY_LIST_LIMIT) {
            list += ", …";
        }
        throw new ReferenceResolveError("No row \"" + target.key + "\" in the tables of " + scope + ". Rows: " + list);
    }

    const trailer: string[] = [];
    if(target.note != null) {
        trailer.push(target.note);
    }
    const trailerBytes = trailer.reduce((sum, line) => sum + byteLength(line) + 1, 0);
    const moreBytes = byteLength(MORE_ROWS) + 1;

    const shown: string[] = [];
    let used = trailerBytes;
    for(let index = 0; index < groups.length; index++) {
        const isLast = index == groups.length - 1;
        const reserve = isLast == true ? 0 : moreBytes;
        // 표 사이의 빈 줄 몫(첫 표는 없음)
        const groupBytes = byteLength(groups[index]) + (shown.length > 0 ? 2 : 1);
        if(used + groupBytes + reserve > maxBytes) {
            if(shown.length == 0) {
                shown.push(takeBytes(groups[index], maxBytes - used - moreBytes - 1));
            }
            shown.push(MORE_ROWS);
            return [...shownJoined(shown), ...trailer].join("\n");
        }
        shown.push(groups[index]);
        used += groupBytes;
    }
    return [...shownJoined(shown), ...trailer].join("\n");
}

/** 표 묶음 사이에 빈 줄을 하나 둔다(`More rows …` 줄 앞에는 두지 않는다). */
function shownJoined(shown: string[]): string[] {
    const lines: string[] = [];
    for(let index = 0; index < shown.length; index++) {
        if(index > 0 && shown[index] != MORE_ROWS) {
            lines.push("");
        }
        lines.push(shown[index]);
    }
    return lines;
}

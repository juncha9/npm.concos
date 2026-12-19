import { countPhysicalLines, formatValue, parseEnv, renderEntry } from "./parser";
import type { CommentLine, EntryLine, EnvDocument, EnvLine } from "./parser";

/**
 * Edits on a parsed document. A key that appears more than once is resolved like dotenv does:
 * the last occurrence is the effective one. set and comment act on it; rename and unset act on
 * every occurrence so no stale duplicate becomes effective.
 */

export { getValueStatus } from "../value-status";

export const KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

export interface EntryView {
    key: string;
    // 1-based physical line number where the entry starts
    line: number;
    entry: EntryLine;
    // comment block directly above the entry (no blank line between), top to bottom
    comment: string[];
    // index of the entry in document.lines
    index: number;
}

/** Every entry with its line number and comment block, in file order. */
export function listEntries(document: EnvDocument): EntryView[] {
    const views: EntryView[] = [];
    let lineNumber = 1;
    for(let index = 0; index < document.lines.length; index += 1) {
        const line = document.lines[index];
        if(line.kind == "entry") {
            views.push({
                key: line.key,
                line: lineNumber,
                entry: line,
                comment: collectCommentBlock(document.lines, index).map((commentLine) => commentLine.text),
                index,
            });
        }
        lineNumber += countPhysicalLines(line);
    }
    return views;
}

/** 1-based line numbers of lines that could not be parsed. */
export function listInvalidLines(document: EnvDocument): number[] {
    const numbers: number[] = [];
    let lineNumber = 1;
    for(const line of document.lines) {
        if(line.kind == "invalid") {
            numbers.push(lineNumber);
        }
        lineNumber += countPhysicalLines(line);
    }
    return numbers;
}

function collectCommentBlock(lines: EnvLine[], entryIndex: number): CommentLine[] {
    const block: CommentLine[] = [];
    let index = entryIndex - 1;
    while(index >= 0 && lines[index].kind == "comment") {
        block.unshift(lines[index] as CommentLine);
        index -= 1;
    }
    return block;
}

function entryIndexes(document: EnvDocument, key: string): number[] {
    const indexes: number[] = [];
    document.lines.forEach((line, index) => {
        if(line.kind == "entry" && line.key == key) {
            indexes.push(index);
        }
    });
    return indexes;
}

/** The effective (last) entry for a key, or null. */
export function findEntry(document: EnvDocument, key: string): EntryLine | null {
    const indexes = entryIndexes(document, key);
    if(indexes.length == 0) {
        return null;
    }
    return document.lines[indexes[indexes.length - 1]] as EntryLine;
}

function reparseSingle(raw: string): EnvLine {
    const parsed = parseEnv(raw);
    return parsed.lines[0];
}

function renderComment(lines: string[], eol: string): CommentLine[] {
    return lines.map((text) => {
        let raw = "#";
        if(text != "") {
            raw = `# ${text}`;
        }
        return { kind: "comment", raw: raw + eol, text } as CommentLine;
    });
}

/** Splits a comment argument into lines; "" means no comment. Leading "#" marks are dropped. */
export function splitCommentText(comment: string): string[] {
    if(comment == "") {
        return [];
    }
    return comment.split(/\r?\n/).map((text) => text.replace(/^#\s?/, ""));
}

function ensureTerminated(document: EnvDocument): void {
    const last = document.lines[document.lines.length - 1];
    if(last == null || last.raw.endsWith("\n") == true) {
        return;
    }
    if(last.kind == "entry") {
        document.lines[document.lines.length - 1] = { ...last, raw: last.raw + document.eol, terminator: document.eol };
        return;
    }
    document.lines[document.lines.length - 1] = { ...last, raw: last.raw + document.eol };
}

/** Replaces the value of the effective entry. Returns false when the key does not exist. */
export function updateValue(document: EnvDocument, key: string, value: string): boolean {
    const indexes = entryIndexes(document, key);
    if(indexes.length == 0) {
        return false;
    }
    const index = indexes[indexes.length - 1];
    const entry = document.lines[index] as EntryLine;
    document.lines[index] = reparseSingle(renderEntry(entry, value));
    return true;
}

export interface InsertResult {
    // false when `after` was given but not found, so the entry went to the end
    afterFound: boolean;
}

/** Adds a new entry after `after` (its last occurrence) or at the end, with an optional comment block. */
export function insertEntry(
    document: EnvDocument,
    args: { key: string; value: string; after?: string; comment?: string[] }
): InsertResult {
    const raw = `${args.key}=${formatValue(args.value, "none")}${document.eol}`;
    const newLines: EnvLine[] = [
        ...renderComment(args.comment ?? [], document.eol),
        reparseSingle(raw),
    ];

    let afterFound = true;
    let position = document.lines.length;
    if(args.after != null) {
        const indexes = entryIndexes(document, args.after);
        if(indexes.length == 0) {
            afterFound = false;
        }
        else {
            position = indexes[indexes.length - 1] + 1;
        }
    }

    if(position == document.lines.length) {
        ensureTerminated(document);
    }
    else {
        const previous = document.lines[position - 1];
        if(previous.raw.endsWith("\n") == false) {
            ensureTerminated(document);
        }
    }

    // a key with a comment block reads as its own section: blank line before it, and after it when inserted mid-file
    const hasComment = args.comment != null && args.comment.length > 0;
    if(hasComment == true) {
        const blank: EnvLine = { kind: "blank", raw: document.eol };
        const next = document.lines[position];
        if(next != null && next.kind != "blank") {
            newLines.push(blank);
        }
        const previous = document.lines[position - 1];
        if(previous != null && previous.kind != "blank") {
            newLines.unshift(blank);
        }
    }
    document.lines.splice(position, 0, ...newLines);
    return { afterFound };
}

/** Removes every entry for the key together with its comment block. Returns the count removed. */
export function removeEntry(document: EnvDocument, key: string): number {
    const indexes = entryIndexes(document, key);
    for(let position = indexes.length - 1; position >= 0; position -= 1) {
        const index = indexes[position];
        const commentCount = collectCommentBlock(document.lines, index).length;
        document.lines.splice(index - commentCount, commentCount + 1);
    }
    return indexes.length;
}

/** Renames every entry for the key, keeping value, quoting and position. Returns the count renamed. */
export function renameEntry(document: EnvDocument, from: string, to: string): number {
    const indexes = entryIndexes(document, from);
    for(const index of indexes) {
        const entry = document.lines[index] as EntryLine;
        const raw = entry.raw.replace(entry.indent + entry.exportPrefix + entry.key, entry.indent + entry.exportPrefix + to);
        document.lines[index] = { ...entry, raw, key: to };
    }
    return indexes.length;
}

/** Replaces the comment block above the effective entry. Returns false when the key does not exist. */
export function replaceComment(document: EnvDocument, key: string, comment: string[]): boolean {
    const indexes = entryIndexes(document, key);
    if(indexes.length == 0) {
        return false;
    }
    const index = indexes[indexes.length - 1];
    const oldCount = collectCommentBlock(document.lines, index).length;
    document.lines.splice(index - oldCount, oldCount, ...renderComment(comment, document.eol));
    return true;
}

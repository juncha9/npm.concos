import { UnsupportedOperationError } from "../adapter";
import type { EntryView, FormatAdapter, FormatDocument, InsertOptions } from "../adapter";
import { joinText, splitText } from "../lines";
import { getValueStatus } from "../value-status";

/**
 * Credential store markdown (`.creds/*.md`, `.credentials/*.md`): headings and `- 항목: 값` lines
 * (infra-credentials skill, "Values Only" and "Lists, Not Tables").
 *
 * A key is the heading path below the file title and the item label, joined with "/":
 * `## web-01` › `` ### `app` `` › `` - 비밀번호: `…` `` is `web-01/app/비밀번호`.
 * The `#` title is not part of the path; backticks around a heading are dropped; fenced code is
 * ignored. A repeated key is marked duplicate and its last occurrence is the effective one.
 * Markdown has no comments, so comment edits are unsupported.
 */

const SEPARATOR = "/";

interface HeadingLine {
    kind: "heading";
    raw: string;
    level: number;
    text: string;
}

interface ItemLine {
    kind: "item";
    raw: string;
    // heading texts above the item, outermost first
    path: string[];
    label: string;
    // "- 비밀번호: " part, exactly as written
    head: string;
    value: string;
    // backtick run around the value as written ("" when bare)
    fence: string;
    terminator: string;
}

interface OtherLine {
    kind: "other";
    raw: string;
}

type StoreLine = HeadingLine | ItemLine | OtherLine;

const HEADING_PATTERN = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const ITEM_PATTERN = /^(\s*[-*+]\s+)([^:`]+?)(\s*:\s*)(.*?)\s*$/;
const FENCE_PATTERN = /^\s*(```|~~~)/;

function stripBackticks(text: string): string {
    const match = /^(`+)\s?(.*?)\s?\1$/.exec(text);
    if(match == null) {
        return text;
    }
    return match[2];
}

function decodeValue(text: string): { value: string; fence: string } {
    const match = /^(`+)(.*)\1$/.exec(text);
    if(match == null) {
        return { value: text, fence: "" };
    }
    let value = match[2];
    // CommonMark drops one padding space on each side when both are present
    if(value.length >= 2 && value.startsWith(" ") == true && value.endsWith(" ") == true && value.trim() != "") {
        value = value.slice(1, -1);
    }
    return { value, fence: match[1] };
}

function encodeValue(value: string, keepBare: boolean): string {
    if(keepBare == true && value.includes("`") == false && value == value.trim()) {
        return value;
    }
    let longestRun = 0;
    for(const run of value.match(/`+/g) ?? []) {
        longestRun = Math.max(longestRun, run.length);
    }
    const fence = "`".repeat(longestRun + 1);
    if(value.startsWith("`") == true || value.endsWith("`") == true || (value.startsWith(" ") == true && value.endsWith(" ") == true)) {
        return `${fence} ${value} ${fence}`;
    }
    return `${fence}${value}${fence}`;
}

class CredstoreDocument implements FormatDocument {
    private readonly bom: boolean;
    private readonly eol: string;
    private lines: StoreLine[];

    constructor(text: string) {
        const split = splitText(text);
        this.bom = split.bom;
        this.eol = split.eol;
        this.lines = this.parse(split.lines.map((line) => line.content + line.terminator));
    }

    private parse(raws: string[]): StoreLine[] {
        const lines: StoreLine[] = [];
        const stack: HeadingLine[] = [];
        let inFence = false;
        for(const raw of raws) {
            const content = raw.replace(/\r?\n$/, "");
            const terminator = raw.slice(content.length);
            if(FENCE_PATTERN.test(content) == true) {
                inFence = inFence == false;
                lines.push({ kind: "other", raw });
                continue;
            }
            if(inFence == true) {
                lines.push({ kind: "other", raw });
                continue;
            }

            const heading = HEADING_PATTERN.exec(content);
            if(heading != null) {
                const line: HeadingLine = { kind: "heading", raw, level: heading[1].length, text: stripBackticks(heading[2]) };
                while(stack.length > 0 && stack[stack.length - 1].level >= line.level) {
                    stack.pop();
                }
                // the file title (#) names the file; it is not part of any key
                if(line.level > 1) {
                    stack.push(line);
                }
                lines.push(line);
                continue;
            }

            const item = ITEM_PATTERN.exec(content);
            if(item != null) {
                const decoded = decodeValue(item[4]);
                lines.push({
                    kind: "item",
                    raw,
                    path: stack.map((entry) => entry.text),
                    label: item[2],
                    head: item[1] + item[2] + item[3],
                    value: decoded.value,
                    fence: decoded.fence,
                    terminator,
                });
                continue;
            }
            lines.push({ kind: "other", raw });
        }
        return lines;
    }

    private keyOf(item: ItemLine): string {
        return [...item.path, item.label].join(SEPARATOR);
    }

    private itemIndexes(key: string): number[] {
        const indexes: number[] = [];
        this.lines.forEach((line, index) => {
            if(line.kind == "item" && this.keyOf(line) == key) {
                indexes.push(index);
            }
        });
        return indexes;
    }

    /** Re-reads every line so heading paths stay right after an edit. */
    private reparseAll(): void {
        this.lines = this.parse(this.lines.map((line) => line.raw));
    }

    list(): EntryView[] {
        const counts = new Map<string, number>();
        for(const line of this.lines) {
            if(line.kind == "item") {
                const key = this.keyOf(line);
                counts.set(key, (counts.get(key) ?? 0) + 1);
            }
        }
        const views: EntryView[] = [];
        this.lines.forEach((line, index) => {
            if(line.kind != "item") {
                return;
            }
            const key = this.keyOf(line);
            const view: EntryView = { key, line: index + 1, status: getValueStatus(line.value), comment: "" };
            if((counts.get(key) ?? 0) > 1) {
                view.duplicate = true;
            }
            views.push(view);
        });
        return views;
    }

    get(key: string): string | null {
        const indexes = this.itemIndexes(key);
        if(indexes.length == 0) {
            return null;
        }
        return (this.lines[indexes[indexes.length - 1]] as ItemLine).value;
    }

    set(key: string, value: string): boolean {
        const indexes = this.itemIndexes(key);
        if(indexes.length == 0) {
            return false;
        }
        if(/[\r\n]/.test(value) == true) {
            throw new UnsupportedOperationError("credential store values cannot span lines");
        }
        const index = indexes[indexes.length - 1];
        const item = this.lines[index] as ItemLine;
        const raw = item.head + encodeValue(value, item.fence == "") + item.terminator;
        this.lines[index] = { ...item, raw, value, fence: decodeValue(encodeValue(value, item.fence == "")).fence };
        return true;
    }

    insert(key: string, value: string, options: InsertOptions): { line: number; warning?: string } {
        if(options.comment != null && options.comment.length > 0) {
            throw new UnsupportedOperationError("credential store files have no comments; omit comment");
        }
        if(/[\r\n]/.test(value) == true) {
            throw new UnsupportedOperationError("credential store values cannot span lines");
        }
        const segments = key.split(SEPARATOR);
        const label = segments[segments.length - 1];
        const path = segments.slice(0, -1);
        const itemRaw = `- ${label}: ${encodeValue(value, false)}${this.eol}`;
        let warning: string | undefined = undefined;

        // (1) The deepest existing heading on the key's path; -1 is the part above the first heading
        let depth = 0;
        let sectionIndex = -1;
        for(let index = 0; index < this.lines.length && depth < path.length; index += 1) {
            const line = this.lines[index];
            if(line.kind != "heading" || line.level < 2) {
                continue;
            }
            const linePath = this.headingPath(index);
            if(linePath.length == depth + 1 && linePath.every((text, position) => text == path[position]) == true) {
                depth += 1;
                sectionIndex = index;
            }
        }

        const newRaws: string[] = [];
        let position: number;
        if(depth == path.length) {
            // (2a) The heading exists: after `after` under it, else after its last item, else right below it
            const directEnd = this.nextHeading(sectionIndex, Number.MAX_SAFE_INTEGER);
            const items: number[] = [];
            for(let index = sectionIndex + 1; index < directEnd; index += 1) {
                if(this.lines[index].kind == "item") {
                    items.push(index);
                }
            }
            position = -1;
            if(options.after != null) {
                const afterIndexes = this.itemIndexes(options.after).filter((index) => items.includes(index));
                if(afterIndexes.length > 0) {
                    position = afterIndexes[afterIndexes.length - 1] + 1;
                }
                else {
                    warning = `after key not found under the same heading: ${options.after}; added at the end of the heading`;
                }
            }
            if(position == -1 && items.length > 0) {
                position = items[items.length - 1] + 1;
            }
            if(position == -1) {
                position = this.trimTrailingBlank(sectionIndex + 1, directEnd);
                if(this.lines[position - 1]?.kind == "heading") {
                    newRaws.push(this.eol);
                }
            }
            newRaws.push(itemRaw);
        }
        else {
            // (2b) Create the missing headings at the end of the deepest existing heading's block
            let blockEnd = this.lines.length;
            if(sectionIndex != -1) {
                blockEnd = this.nextHeading(sectionIndex, (this.lines[sectionIndex] as HeadingLine).level);
            }
            position = this.trimTrailingBlank(sectionIndex + 1, blockEnd);
            for(let index = depth; index < path.length; index += 1) {
                if(position > 0 && (newRaws.length > 0 || this.isBlank(position - 1) == false)) {
                    newRaws.push(this.eol);
                }
                newRaws.push(`${"#".repeat(index + 2)} ${path[index]}${this.eol}`);
            }
            newRaws.push(this.eol, itemRaw);
        }
        if(this.lines[position]?.kind == "heading") {
            newRaws.push(this.eol);
        }

        this.terminateBefore(position);
        this.lines.splice(position, 0, ...newRaws.map((raw) => ({ kind: "other", raw }) as OtherLine));
        this.reparseAll();
        const indexes = this.itemIndexes(key);
        const result: { line: number; warning?: string } = { line: indexes[indexes.length - 1] + 1 };
        if(warning != null) {
            result.warning = warning;
        }
        return result;
    }

    /** Index of the first heading after `index` with a level of at most `level` (titles excluded), or the end. */
    private nextHeading(index: number, level: number): number {
        for(let position = index + 1; position < this.lines.length; position += 1) {
            const line = this.lines[position];
            if(line.kind == "heading" && line.level > 1 && line.level <= level) {
                return position;
            }
        }
        return this.lines.length;
    }

    private headingPath(index: number): string[] {
        const path: string[] = [];
        let level = (this.lines[index] as HeadingLine).level + 1;
        for(let position = index; position >= 0; position -= 1) {
            const line = this.lines[position];
            if(line.kind == "heading" && line.level < level && line.level > 1) {
                path.unshift(line.text);
                level = line.level;
            }
        }
        return path;
    }

    private isBlank(index: number): boolean {
        const line = this.lines[index];
        return line != null && line.raw.trim() == "";
    }

    private trimTrailingBlank(start: number, end: number): number {
        let position = end;
        while(position > start && this.isBlank(position - 1) == true) {
            position -= 1;
        }
        return position;
    }

    /** Gives the line before `position` a terminator when it is the file's last line without one. */
    private terminateBefore(position: number): void {
        const previous = this.lines[position - 1];
        if(previous == null || previous.raw.endsWith("\n") == true) {
            return;
        }
        this.lines[position - 1] = { ...previous, raw: previous.raw + this.eol } as StoreLine;
    }

    remove(key: string): number {
        const indexes = this.itemIndexes(key);
        for(let position = indexes.length - 1; position >= 0; position -= 1) {
            this.lines.splice(indexes[position], 1);
        }
        return indexes.length;
    }

    rename(from: string, to: string): number {
        const fromSegments = from.split(SEPARATOR);
        const toSegments = to.split(SEPARATOR);
        const samePath = fromSegments.length == toSegments.length && fromSegments.slice(0, -1).join(SEPARATOR) == toSegments.slice(0, -1).join(SEPARATOR);
        const indexes = this.itemIndexes(from);
        if(indexes.length > 0 && samePath == false) {
            throw new UnsupportedOperationError("rename can only change the item label under the same heading");
        }
        const label = toSegments[toSegments.length - 1];
        for(const index of indexes) {
            const item = this.lines[index] as ItemLine;
            const head = item.head.replace(item.label, label);
            this.lines[index] = { ...item, raw: head + item.raw.slice(item.head.length), head, label };
        }
        return indexes.length;
    }

    setComment(key: string, comment: string[]): boolean {
        if(comment.length > 0) {
            throw new UnsupportedOperationError("credential store files have no comments");
        }
        return this.itemIndexes(key).length > 0;
    }

    serialize(): string {
        return joinText(this.bom, this.lines.map((line) => line.raw));
    }
}

export const credstoreAdapter: FormatAdapter = {
    id: "credstore",
    matches: (relativePath) => {
        const parts = relativePath.split("/");
        const name = parts[parts.length - 1].toLowerCase();
        const folders = parts.slice(0, -1);
        return name.endsWith(".md") == true && (folders.includes(".creds") == true || folders.includes(".credentials") == true);
    },
    isValidKey: (key) => {
        if(key == "" || /[\r\n]/.test(key) == true) {
            return false;
        }
        const segments = key.split(SEPARATOR);
        if(segments.some((segment) => segment.trim() == "" || segment != segment.trim()) == true) {
            return false;
        }
        // the label ends at the first ":" and cannot hold a backtick
        return /[:`]/.test(segments[segments.length - 1]) == false;
    },
    parse: (text) => new CredstoreDocument(text),
};

import { UnsupportedOperationError } from "../adapter";
import type { EntryView, FormatAdapter, FormatDocument, InsertOptions } from "../adapter";
import { countLines, joinText, splitText } from "../lines";
import type { PhysicalLine } from "../lines";
import { getValueStatus } from "../value-status";

/**
 * INI-like files, in three dialects:
 * - ini (*.ini): `[section]`, `key = value`, comments `;` or `#`
 * - npmrc (.npmrc): ini, keys may hold ":" and "/" (`//registry.npmjs.org/:_authToken=...`)
 * - properties (*.properties): no sections, `key=value`, `key: value` or `key value`, comments `#` or `!`,
 *   backslash escapes and line continuation
 *
 * A key is `section.name`, or `name` outside any section. The last occurrence of a duplicated key is
 * the effective one; set and comment act on it, remove and rename on every occurrence.
 */

type Dialect = "ini" | "npmrc" | "properties";

interface BlankLine {
    kind: "blank";
    raw: string;
}

interface CommentLine {
    kind: "comment";
    raw: string;
    text: string;
}

interface SectionLine {
    kind: "section";
    raw: string;
    name: string;
}

interface InvalidLine {
    kind: "invalid";
    raw: string;
}

interface EntryLine {
    kind: "entry";
    // every physical line of the entry, terminators included
    raw: string;
    section: string | null;
    name: string;
    indent: string;
    // text between the name and the value, e.g. " = " or ": "
    separator: string;
    // decoded value
    value: string;
    // quote around an ini/npmrc value as written: "", "\"" or "'"
    quote: string;
    // terminator of the last physical line
    terminator: string;
}

type IniLine = BlankLine | CommentLine | SectionLine | InvalidLine | EntryLine;

function fullKey(section: string | null, name: string): string {
    if(section == null) {
        return name;
    }
    return `${section}.${name}`;
}

function decodeProperties(text: string): string {
    let result = "";
    for(let index = 0; index < text.length; index += 1) {
        const character = text[index];
        if(character != "\\" || index + 1 >= text.length) {
            result += character;
            continue;
        }
        const next = text[index + 1];
        index += 1;
        if(next == "t") {
            result += "\t";
        }
        else if(next == "n") {
            result += "\n";
        }
        else if(next == "r") {
            result += "\r";
        }
        else if(next == "f") {
            result += "\f";
        }
        else if(next == "u" && /^[0-9A-Fa-f]{4}$/.test(text.slice(index + 1, index + 5)) == true) {
            result += String.fromCharCode(parseInt(text.slice(index + 1, index + 5), 16));
            index += 4;
        }
        else {
            result += next;
        }
    }
    return result;
}

function encodeProperties(value: string): string {
    let result = value
        .replace(/\\/g, "\\\\")
        .replace(/\n/g, "\\n")
        .replace(/\r/g, "\\r")
        .replace(/\t/g, "\\t")
        .replace(/\f/g, "\\f");
    if(result.startsWith(" ") == true) {
        result = `\\${result}`;
    }
    return result;
}

function endsWithContinuation(content: string): boolean {
    const match = /(\\+)$/.exec(content);
    return match != null && match[1].length % 2 == 1;
}

/** Splits a properties logical line into name, separator and raw value; null when there is no name. */
function splitPropertiesEntry(content: string): { indent: string; name: string; separator: string; rest: string } | null {
    const indent = (/^\s*/.exec(content) ?? [""])[0];
    let index = indent.length;
    let name = "";
    while(index < content.length) {
        const character = content[index];
        if(character == "\\" && index + 1 < content.length) {
            name += content.slice(index, index + 2);
            index += 2;
            continue;
        }
        if(character == "=" || character == ":" || /\s/.test(character) == true) {
            break;
        }
        name += character;
        index += 1;
    }
    if(name == "") {
        return null;
    }
    const separatorMatch = /^\s*[=:]?\s*/.exec(content.slice(index));
    const separator = separatorMatch?.[0] ?? "";
    return { indent, name, separator, rest: content.slice(index + separator.length) };
}

function parseLines(physicalLines: PhysicalLine[], dialect: Dialect): IniLine[] {
    const lines: IniLine[] = [];
    let section: string | null = null;
    let index = 0;
    while(index < physicalLines.length) {
        const physical = physicalLines[index];
        const raw = physical.content + physical.terminator;
        const trimmed = physical.content.trim();
        index += 1;

        if(trimmed == "") {
            lines.push({ kind: "blank", raw });
            continue;
        }
        let commentMarks = [";", "#"];
        if(dialect == "properties") {
            commentMarks = ["#", "!"];
        }
        if(commentMarks.includes(trimmed[0]) == true) {
            lines.push({ kind: "comment", raw, text: trimmed.slice(1).replace(/^ /, "") });
            continue;
        }
        if(dialect != "properties") {
            const sectionMatch = /^\s*\[(.*)\]\s*$/.exec(physical.content);
            if(sectionMatch != null) {
                section = sectionMatch[1].trim();
                lines.push({ kind: "section", raw, name: section });
                continue;
            }
            const entryMatch = /^(\s*)([^=\s][^=]*?)(\s*=\s*)(.*?)\s*$/.exec(physical.content);
            if(entryMatch == null || entryMatch[2].startsWith("[") == true) {
                lines.push({ kind: "invalid", raw });
                continue;
            }
            let value = entryMatch[4];
            let quote = "";
            if(value.length >= 2 && (value[0] == "\"" || value[0] == "'") && value[value.length - 1] == value[0]) {
                quote = value[0];
                value = value.slice(1, -1);
            }
            lines.push({
                kind: "entry",
                raw,
                section,
                name: entryMatch[2],
                indent: entryMatch[1],
                separator: entryMatch[3],
                value,
                quote,
                terminator: physical.terminator,
            });
            continue;
        }

        // properties: a value may continue over lines ending in an odd number of backslashes
        let logical = physical.content;
        let entryRaw = raw;
        let terminator = physical.terminator;
        while(endsWithContinuation(logical) == true && index < physicalLines.length) {
            const continuation = physicalLines[index];
            logical = logical.slice(0, -1) + continuation.content.replace(/^\s+/, "");
            entryRaw += continuation.content + continuation.terminator;
            terminator = continuation.terminator;
            index += 1;
        }
        const parts = splitPropertiesEntry(logical);
        if(parts == null) {
            lines.push({ kind: "invalid", raw: entryRaw });
            continue;
        }
        lines.push({
            kind: "entry",
            raw: entryRaw,
            section: null,
            name: parts.name,
            indent: parts.indent,
            separator: parts.separator,
            value: decodeProperties(parts.rest),
            quote: "",
            terminator,
        });
    }
    return lines;
}

class IniDocument implements FormatDocument {
    private readonly bom: boolean;
    private readonly eol: string;
    private readonly lines: IniLine[];

    constructor(text: string, private readonly dialect: Dialect) {
        const split = splitText(text);
        this.bom = split.bom;
        this.eol = split.eol;
        this.lines = parseLines(split.lines, dialect);
    }

    private entryIndexes(key: string): number[] {
        const indexes: number[] = [];
        this.lines.forEach((line, index) => {
            if(line.kind == "entry" && fullKey(line.section, line.name) == key) {
                indexes.push(index);
            }
        });
        return indexes;
    }

    private lineNumberOf(index: number): number {
        let number = 1;
        for(let position = 0; position < index; position += 1) {
            number += countLines(this.lines[position].raw);
        }
        return number;
    }

    private commentBlockStart(index: number): number {
        let start = index;
        while(start > 0 && this.lines[start - 1].kind == "comment") {
            start -= 1;
        }
        return start;
    }

    private renderValue(value: string, quote: string): string {
        if(this.dialect == "properties") {
            return encodeProperties(value);
        }
        if(value.includes("\n") == true || value.includes("\r") == true) {
            throw new UnsupportedOperationError("ini values cannot span lines");
        }
        const needsQuotes = value != value.trim() || /[;#]/.test(value) == true || /^["']/.test(value) == true;
        let chosen = quote;
        if(chosen == "" && needsQuotes == true) {
            chosen = "\"";
        }
        if(chosen != "" && value.includes(chosen) == true) {
            if(chosen == "\"") {
                chosen = "'";
            }
            else {
                chosen = "\"";
            }
            if(value.includes(chosen) == true) {
                chosen = "";
            }
        }
        return chosen + value + chosen;
    }

    private renderEntry(entry: EntryLine, name: string, value: string): string {
        return entry.indent + name + entry.separator + this.renderValue(value, entry.quote) + entry.terminator;
    }

    private commentMark(): string {
        const existing = this.lines.find((line) => line.kind == "comment");
        if(existing != null) {
            return existing.raw.trim()[0];
        }
        if(this.dialect == "ini") {
            return ";";
        }
        return "#";
    }

    private renderComment(comment: string[]): CommentLine[] {
        const mark = this.commentMark();
        return comment.map((text) => {
            let raw = mark;
            if(text != "") {
                raw = `${mark} ${text}`;
            }
            return { kind: "comment", raw: raw + this.eol, text };
        });
    }

    private reparse(raw: string, section: string | null): EntryLine {
        const parsed = parseLines(splitText(raw).lines, this.dialect)[0] as EntryLine;
        return { ...parsed, section };
    }

    list(): EntryView[] {
        const counts = new Map<string, number>();
        for(const line of this.lines) {
            if(line.kind == "entry") {
                const key = fullKey(line.section, line.name);
                counts.set(key, (counts.get(key) ?? 0) + 1);
            }
        }
        const views: EntryView[] = [];
        let lineNumber = 1;
        this.lines.forEach((line, index) => {
            if(line.kind == "entry") {
                const key = fullKey(line.section, line.name);
                const comment = this.lines.slice(this.commentBlockStart(index), index).map((commentLine) => (commentLine as CommentLine).text);
                const view: EntryView = { key, line: lineNumber, status: getValueStatus(line.value), comment: comment.join("\n") };
                if((counts.get(key) ?? 0) > 1) {
                    view.duplicate = true;
                }
                views.push(view);
            }
            lineNumber += countLines(line.raw);
        });
        return views;
    }

    get(key: string): string | null {
        const indexes = this.entryIndexes(key);
        if(indexes.length == 0) {
            return null;
        }
        return (this.lines[indexes[indexes.length - 1]] as EntryLine).value;
    }

    set(key: string, value: string): boolean {
        const indexes = this.entryIndexes(key);
        if(indexes.length == 0) {
            return false;
        }
        const index = indexes[indexes.length - 1];
        const entry = this.lines[index] as EntryLine;
        this.lines[index] = this.reparse(this.renderEntry(entry, entry.name, value), entry.section);
        return true;
    }

    insert(key: string, value: string, options: InsertOptions): { line: number; warning?: string } {
        // (1) Which section the key belongs to: the longest existing section that prefixes it
        const sections = this.lines.filter((line) => line.kind == "section").map((line) => (line as SectionLine).name);
        let section: string | null = null;
        for(const name of sections) {
            if(key.startsWith(`${name}.`) == true && (section == null || name.length > section.length)) {
                section = name;
            }
        }
        let createSection = false;
        if(section == null && this.dialect == "ini" && key.includes(".") == true) {
            section = key.slice(0, key.lastIndexOf("."));
            createSection = true;
        }
        let name = key;
        if(section != null) {
            name = key.slice(section.length + 1);
        }

        // (2) The separator style of the file's first entry, so new lines look like the old ones
        const sample = this.lines.find((line) => line.kind == "entry") as EntryLine;
        let separator = "=";
        if(sample != null) {
            separator = sample.separator;
        }
        else if(this.dialect == "ini") {
            separator = " = ";
        }
        const template: EntryLine = { kind: "entry", raw: "", section, name, indent: "", separator, value: "", quote: "", terminator: this.eol };
        const newEntry = this.reparse(this.renderEntry(template, name, value), section);

        // (3) Where: after `after` in the same section, else at the end of the section
        let warning: string | undefined = undefined;
        let position = -1;
        if(createSection == false) {
            if(options.after != null) {
                const afterIndexes = this.entryIndexes(options.after).filter((index) => (this.lines[index] as EntryLine).section == section);
                if(afterIndexes.length > 0) {
                    position = afterIndexes[afterIndexes.length - 1] + 1;
                }
                else {
                    warning = `after key not found in the same section: ${options.after}; added at the end of the section`;
                }
            }
            if(position == -1) {
                position = this.sectionEnd(section);
            }
        }

        if(position == -1 || position == this.lines.length) {
            this.terminateLastLine();
        }
        const newLines: IniLine[] = [];
        if(createSection == true && section != null) {
            newLines.push({ kind: "section", raw: `[${section}]${this.eol}`, name: section });
            position = this.lines.length;
        }
        newLines.push(...this.renderComment(options.comment ?? []), newEntry);

        // a new section or a commented key reads as its own block: blank lines around it
        const blockLike = createSection == true || (options.comment != null && options.comment.length > 0);
        if(blockLike == true) {
            const blank: BlankLine = { kind: "blank", raw: this.eol };
            const next = this.lines[position];
            if(next != null && next.kind != "blank" && next.kind != "section") {
                newLines.push(blank);
            }
            const previous = this.lines[position - 1];
            if(previous != null && previous.kind != "blank" && previous.kind != "section") {
                newLines.unshift(blank);
            }
        }
        this.lines.splice(position, 0, ...newLines);

        const entryIndex = position + newLines.indexOf(newEntry);
        const result: { line: number; warning?: string } = { line: this.lineNumberOf(entryIndex) };
        if(warning != null) {
            result.warning = warning;
        }
        return result;
    }

    /** Index right after the last non-blank line of a section (null: the part before the first section). */
    private sectionEnd(section: string | null): number {
        let start = 0;
        if(section != null) {
            start = this.lines.findIndex((line) => line.kind == "section" && line.name == section) + 1;
        }
        let end = this.lines.findIndex((line, index) => index >= start && line.kind == "section");
        if(end == -1) {
            end = this.lines.length;
        }
        while(end > start && this.lines[end - 1].kind == "blank") {
            end -= 1;
        }
        return end;
    }

    private terminateLastLine(): void {
        const last = this.lines[this.lines.length - 1];
        if(last == null || last.raw.endsWith("\n") == true) {
            return;
        }
        if(last.kind == "entry") {
            this.lines[this.lines.length - 1] = { ...last, raw: last.raw + this.eol, terminator: this.eol };
            return;
        }
        this.lines[this.lines.length - 1] = { ...last, raw: last.raw + this.eol };
    }

    remove(key: string): number {
        const indexes = this.entryIndexes(key);
        for(let position = indexes.length - 1; position >= 0; position -= 1) {
            const index = indexes[position];
            const start = this.commentBlockStart(index);
            this.lines.splice(start, index - start + 1);
        }
        return indexes.length;
    }

    rename(from: string, to: string): number {
        const indexes = this.entryIndexes(from);
        for(const index of indexes) {
            const entry = this.lines[index] as EntryLine;
            let name = to;
            if(entry.section != null) {
                if(to.startsWith(`${entry.section}.`) == false) {
                    throw new UnsupportedOperationError("rename can only change the name within the same section");
                }
                name = to.slice(entry.section.length + 1);
            }
            const head = entry.indent + entry.name;
            const raw = entry.indent + name + entry.raw.slice(head.length);
            this.lines[index] = { ...entry, raw, name };
        }
        return indexes.length;
    }

    setComment(key: string, comment: string[]): boolean {
        const indexes = this.entryIndexes(key);
        if(indexes.length == 0) {
            return false;
        }
        const index = indexes[indexes.length - 1];
        const start = this.commentBlockStart(index);
        this.lines.splice(start, index - start, ...this.renderComment(comment));
        return true;
    }

    serialize(): string {
        return joinText(this.bom, this.lines.map((line) => line.raw));
    }

    invalidLines(): number[] {
        const numbers: number[] = [];
        let lineNumber = 1;
        for(const line of this.lines) {
            if(line.kind == "invalid") {
                numbers.push(lineNumber);
            }
            lineNumber += countLines(line.raw);
        }
        return numbers;
    }
}

function baseName(relativePath: string): string {
    const parts = relativePath.split("/");
    return parts[parts.length - 1];
}

function dialectOf(relativePath: string): Dialect | null {
    const name = baseName(relativePath).toLowerCase();
    if(name == ".npmrc") {
        return "npmrc";
    }
    if(name.endsWith(".properties") == true) {
        return "properties";
    }
    if(name.endsWith(".ini") == true) {
        return "ini";
    }
    return null;
}

function isValidIniKey(key: string): boolean {
    if(key == "" || key != key.trim() || /[\r\n=]/.test(key) == true) {
        return false;
    }
    return /^[\[;#!]/.test(key) == false;
}

/**
 * One adapter for the three dialects. The dialect comes from the file name, which `parse` does not
 * receive, so the registry holds one adapter per dialect.
 */
function createIniAdapter(dialect: Dialect): FormatAdapter {
    return {
        id: "ini",
        matches: (relativePath) => dialectOf(relativePath) == dialect,
        isValidKey: (key) => {
            if(isValidIniKey(key) == false) {
                return false;
            }
            if(dialect == "properties") {
                return /[:\s]/.test(key) == false;
            }
            return true;
        },
        parse: (text) => new IniDocument(text, dialect),
    };
}

export const iniAdapter = createIniAdapter("ini");
export const npmrcAdapter = createIniAdapter("npmrc");
export const propertiesAdapter = createIniAdapter("properties");

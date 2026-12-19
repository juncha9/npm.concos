/**
 * Line model for .env files.
 *
 * Every line keeps its original text (`raw`, including its own line terminator), so a document
 * that was not modified serializes back to the exact bytes it was parsed from. Only lines an edit
 * touches are regenerated.
 */

export type QuoteStyle = "none" | "single" | "double" | "backtick";

export type LineTerminator = "\n" | "\r\n";

export interface BlankLine {
    kind: "blank";
    raw: string;
}

export interface CommentLine {
    kind: "comment";
    raw: string;
    // comment text without the leading "#" and one following space
    text: string;
}

export interface EntryLine {
    kind: "entry";
    // original text of every physical line the entry spans, terminators included
    raw: string;
    key: string;
    // decoded value
    value: string;
    quote: QuoteStyle;
    // leading whitespace before the key (or before "export")
    indent: string;
    // "export " exactly as written, or ""
    exportPrefix: string;
    // text between the key and the value, e.g. "=" or " = "
    separator: string;
    // text after the value on its last physical line: trailing spaces and an inline comment
    suffix: string;
    // terminator of the last physical line, "" when the file ends without one
    terminator: string;
}

export interface InvalidLine {
    kind: "invalid";
    raw: string;
}

export type EnvLine = BlankLine | CommentLine | EntryLine | InvalidLine;

export interface EnvDocument {
    bom: boolean;
    // terminator used for lines this package writes: the first one found in the file, else "\n"
    eol: LineTerminator;
    lines: EnvLine[];
}

const BOM = "﻿";
const ENTRY_PATTERN = /^(\s*)(export\s+)?([A-Za-z_][A-Za-z0-9_.\-]*)(\s*=\s*)(.*)$/;
const QUOTE_CHARACTERS: Record<string, QuoteStyle> = {
    "\"": "double",
    "'": "single",
    "`": "backtick",
};

interface PhysicalLine {
    content: string;
    terminator: string;
}

function splitPhysicalLines(text: string): PhysicalLine[] {
    const lines: PhysicalLine[] = [];
    let start = 0;
    while(start < text.length) {
        const newlineIndex = text.indexOf("\n", start);
        if(newlineIndex == -1) {
            lines.push({ content: text.slice(start), terminator: "" });
            break;
        }
        if(newlineIndex > start && text[newlineIndex - 1] == "\r") {
            lines.push({ content: text.slice(start, newlineIndex - 1), terminator: "\r\n" });
        }
        else {
            lines.push({ content: text.slice(start, newlineIndex), terminator: "\n" });
        }
        start = newlineIndex + 1;
    }
    return lines;
}

/** Index of the closing quote in `text` at or after `from`, or -1. Double quotes honor backslash escapes. */
function findClosingQuote(text: string, quoteCharacter: string, from: number): number {
    for(let index = from; index < text.length; index += 1) {
        const character = text[index];
        if(quoteCharacter == "\"" && character == "\\") {
            index += 1;
            continue;
        }
        if(character == quoteCharacter) {
            return index;
        }
    }
    return -1;
}

function decodeDoubleQuoted(body: string): string {
    let result = "";
    for(let index = 0; index < body.length; index += 1) {
        const character = body[index];
        if(character != "\\" || index + 1 >= body.length) {
            result += character;
            continue;
        }
        const next = body[index + 1];
        index += 1;
        if(next == "n") {
            result += "\n";
        }
        else if(next == "r") {
            result += "\r";
        }
        else if(next == "t") {
            result += "\t";
        }
        else if(next == "\\" || next == "\"") {
            result += next;
        }
        else {
            result += `\\${next}`;
        }
    }
    return result;
}

/**
 * Parses .env text into a line model.
 *
 * Lines that are not blank, a comment or a `KEY=value` entry (including an unterminated quoted
 * value) become `invalid` lines and are kept verbatim.
 */
export function parseEnv(text: string): EnvDocument {
    let body = text;
    let bom = false;
    if(body.startsWith(BOM) == true) {
        bom = true;
        body = body.slice(BOM.length);
    }

    const physicalLines = splitPhysicalLines(body);
    let eol: LineTerminator = "\n";
    const firstTerminated = physicalLines.find((line) => line.terminator != "");
    if(firstTerminated != null) {
        eol = firstTerminated.terminator as LineTerminator;
    }

    const lines: EnvLine[] = [];
    let index = 0;
    while(index < physicalLines.length) {
        const physical = physicalLines[index];
        const raw = physical.content + physical.terminator;
        const trimmed = physical.content.trim();

        if(trimmed == "") {
            lines.push({ kind: "blank", raw });
            index += 1;
            continue;
        }
        if(trimmed.startsWith("#") == true) {
            let text = trimmed.slice(1);
            if(text.startsWith(" ") == true) {
                text = text.slice(1);
            }
            lines.push({ kind: "comment", raw, text });
            index += 1;
            continue;
        }

        const match = ENTRY_PATTERN.exec(physical.content);
        if(match == null) {
            lines.push({ kind: "invalid", raw });
            index += 1;
            continue;
        }

        const indent = match[1];
        const exportPrefix = match[2] ?? "";
        const key = match[3];
        const separator = match[4];
        const rest = match[5];
        const quote = QUOTE_CHARACTERS[rest[0]];

        if(quote == null) {
            const unquoted = /^(.*?)(\s+#.*|\s*)$/.exec(rest)!;
            lines.push({
                kind: "entry",
                raw,
                key,
                value: unquoted[1],
                quote: "none",
                indent,
                exportPrefix,
                separator,
                suffix: unquoted[2],
                terminator: physical.terminator,
            });
            index += 1;
            continue;
        }

        // quoted value: may continue over following physical lines until the closing quote
        const quoteCharacter = rest[0];
        let valueText = rest.slice(1);
        let entryRaw = raw;
        let lastIndex = index;
        let closing = findClosingQuote(valueText, quoteCharacter, 0);
        while(closing == -1 && lastIndex + 1 < physicalLines.length) {
            lastIndex += 1;
            const continuation = physicalLines[lastIndex];
            const searchFrom = valueText.length + 1;
            valueText += `\n${continuation.content}`;
            entryRaw += continuation.content + continuation.terminator;
            closing = findClosingQuote(valueText, quoteCharacter, searchFrom);
        }

        let suffix: string | null = null;
        if(closing != -1) {
            suffix = valueText.slice(closing + 1);
        }
        if(suffix == null || /^\s*(#.*)?$/.test(suffix) == false) {
            lines.push({ kind: "invalid", raw });
            index += 1;
            continue;
        }

        const quotedBody = valueText.slice(0, closing);
        let value = quotedBody;
        if(quote == "double") {
            value = decodeDoubleQuoted(quotedBody);
        }
        lines.push({
            kind: "entry",
            raw: entryRaw,
            key,
            value,
            quote,
            indent,
            exportPrefix,
            separator,
            suffix,
            terminator: physicalLines[lastIndex].terminator,
        });
        index = lastIndex + 1;
    }

    return { bom, eol, lines };
}

/** Serializes a document. An unmodified document yields the exact text it was parsed from. */
export function serializeEnv(document: EnvDocument): string {
    const body = document.lines.map((line) => line.raw).join("");
    if(document.bom == true) {
        return BOM + body;
    }
    return body;
}

/** Number of physical lines a line object spans. */
export function countPhysicalLines(line: EnvLine): number {
    const terminatorCount = (line.raw.match(/\n/g) ?? []).length;
    if(line.raw.endsWith("\n") == true) {
        return terminatorCount;
    }
    return terminatorCount + 1;
}

// characters safe to write without quotes; "$" is excluded because dotenv-expand substitutes it
const PLAIN_VALUE_PATTERN = /^[A-Za-z0-9_\-.:/@+=,%~^*!?&()[\]{}|;<>]*$/;

function canHoldValue(quote: QuoteStyle, value: string): boolean {
    if(quote == "none") {
        return PLAIN_VALUE_PATTERN.test(value);
    }
    if(quote == "single") {
        return value.includes("'") == false && value.includes("\n") == false && value.includes("\r") == false;
    }
    if(quote == "backtick") {
        return value.includes("`") == false && value.includes("\n") == false && value.includes("\r") == false;
    }
    return true;
}

function encodeDoubleQuoted(value: string): string {
    const escaped = value
        .replace(/\\/g, "\\\\")
        .replace(/"/g, "\\\"")
        .replace(/\n/g, "\\n")
        .replace(/\r/g, "\\r");
    return `"${escaped}"`;
}

/**
 * Formats a value for writing. Keeps `preferred` when it can hold the value; otherwise picks the
 * simplest form that can: bare, single quotes, backticks, then double quotes with escapes.
 */
export function formatValue(value: string, preferred: QuoteStyle): string {
    let quote = preferred;
    if(canHoldValue(quote, value) == false) {
        const candidates: QuoteStyle[] = ["none", "single", "backtick", "double"];
        quote = candidates.find((candidate) => canHoldValue(candidate, value) == true) ?? "double";
    }
    if(quote == "none") {
        return value;
    }
    if(quote == "single") {
        return `'${value}'`;
    }
    if(quote == "backtick") {
        return `\`${value}\``;
    }
    return encodeDoubleQuoted(value);
}

/** Rebuilds an entry's raw text from its parts (used after an edit). */
export function renderEntry(entry: EntryLine, value: string): string {
    const formatted = formatValue(value, entry.quote);
    return entry.indent + entry.exportPrefix + entry.key + entry.separator + formatted + entry.suffix + entry.terminator;
}

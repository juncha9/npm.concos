/**
 * Key strings for tree formats (JSON, YAML): `Jwt.SigningKey`, `Servers[0].Token`.
 * A property name that is not a plain word is written as a JSON string in brackets: `Logging["Log.Level"]`.
 */

export type PathSegment = string | number;

const WORD = /^[\p{L}\p{N}_$-]+$/u;

export function formatKeyPath(path: PathSegment[]): string {
    let key = "";
    for(const segment of path) {
        if(typeof segment == "number") {
            key += `[${segment}]`;
        }
        else if(WORD.test(segment) == true) {
            key += key == "" ? segment : `.${segment}`;
        }
        else {
            key += `[${JSON.stringify(segment)}]`;
        }
    }
    return key;
}

/** The path of a key string, or null when the string is not one `formatKeyPath` could produce. */
export function parseKeyPath(key: string): PathSegment[] | null {
    const path: PathSegment[] = [];
    let index = 0;

    while(index < key.length) {
        const char = key[index];
        if(char == "[") {
            const close = key.indexOf("]", index);
            if(close < 0) {
                return null;
            }
            const inner = key.slice(index + 1, close);
            if(/^(0|[1-9][0-9]*)$/.test(inner) == true) {
                path.push(Number(inner));
                index = close + 1;
                continue;
            }
            const quoted = readQuoted(key, index + 1);
            if(quoted == null || key[quoted.end] != "]") {
                return null;
            }
            path.push(quoted.value);
            index = quoted.end + 1;
            continue;
        }
        if(char == ".") {
            if(path.length == 0) {
                return null;
            }
            index += 1;
        }
        else if(path.length > 0) {
            return null;
        }
        const match = /^[\p{L}\p{N}_$-]+/u.exec(key.slice(index));
        if(match == null) {
            return null;
        }
        path.push(match[0]);
        index += match[0].length;
    }

    return path.length > 0 ? path : null;
}

function readQuoted(key: string, start: number): { value: string; end: number } | null {
    if(key[start] != "\"") {
        return null;
    }
    for(let index = start + 1; index < key.length; index++) {
        if(key[index] == "\\") {
            index += 1;
            continue;
        }
        if(key[index] == "\"") {
            try {
                return { value: JSON.parse(key.slice(start, index + 1)) as string, end: index + 1 };
            }
            catch {
                return null;
            }
        }
    }
    return null;
}

/** Offsets of each line start, for turning text offsets into 1-based line numbers. */
export function lineStarts(text: string): number[] {
    const starts = [0];
    for(let index = 0; index < text.length; index++) {
        if(text[index] == "\n") {
            starts.push(index + 1);
        }
    }
    return starts;
}

export function lineOf(starts: number[], offset: number): number {
    let low = 0;
    let high = starts.length - 1;
    while(low < high) {
        const middle = (low + high + 1) >> 1;
        if(starts[middle] <= offset) {
            low = middle;
        }
        else {
            high = middle - 1;
        }
    }
    return low + 1;
}

export type ScalarType = "string" | "number" | "boolean";

const NUMBER = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?$/;

/** Checks that a value can be written as the given type; the message never carries the value. */
export function checkTyped(key: string, value: string, type: ScalarType): string | null {
    if(type == "number" && NUMBER.test(value) == false) {
        return `${key} holds a number; the new value is not a number`;
    }
    if(type == "boolean" && value != "true" && value != "false") {
        return `${key} holds a boolean; the new value must be true or false`;
    }
    return null;
}

export function splitBom(text: string): { bom: string; body: string } {
    return text.startsWith("﻿") ? { bom: "﻿", body: text.slice(1) } : { bom: "", body: text };
}

export function detectEol(text: string): string {
    return text.includes("\r\n") == true ? "\r\n" : "\n";
}

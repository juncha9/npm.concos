/**
 * Physical lines of a text file, keeping each line's own terminator so unmodified lines can be
 * written back byte for byte.
 */

export const BOM = "﻿";

export type LineTerminator = "\n" | "\r\n";

export interface PhysicalLine {
    content: string;
    // "\n", "\r\n", or "" for a last line without one
    terminator: string;
}

export interface SplitText {
    bom: boolean;
    // terminator for lines this package writes: the first one found in the file, else "\n"
    eol: LineTerminator;
    lines: PhysicalLine[];
}

export function splitText(text: string): SplitText {
    let body = text;
    let bom = false;
    if(body.startsWith(BOM) == true) {
        bom = true;
        body = body.slice(BOM.length);
    }

    const lines: PhysicalLine[] = [];
    let start = 0;
    while(start < body.length) {
        const newlineIndex = body.indexOf("\n", start);
        if(newlineIndex == -1) {
            lines.push({ content: body.slice(start), terminator: "" });
            break;
        }
        if(newlineIndex > start && body[newlineIndex - 1] == "\r") {
            lines.push({ content: body.slice(start, newlineIndex - 1), terminator: "\r\n" });
        }
        else {
            lines.push({ content: body.slice(start, newlineIndex), terminator: "\n" });
        }
        start = newlineIndex + 1;
    }

    let eol: LineTerminator = "\n";
    const firstTerminated = lines.find((line) => line.terminator != "");
    if(firstTerminated != null) {
        eol = firstTerminated.terminator as LineTerminator;
    }
    return { bom, eol, lines };
}

export function joinText(bom: boolean, raws: string[]): string {
    const body = raws.join("");
    if(bom == true) {
        return BOM + body;
    }
    return body;
}

/** Number of physical lines in a raw chunk (terminators included). */
export function countLines(raw: string): number {
    const terminatorCount = (raw.match(/\n/g) ?? []).length;
    if(raw.endsWith("\n") == true) {
        return terminatorCount;
    }
    return terminatorCount + 1;
}

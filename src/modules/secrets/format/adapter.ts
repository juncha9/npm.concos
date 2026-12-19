/**
 * Format adapter contract (SCAFFOLD.md section 12). Tools never see a file format: an adapter turns a
 * file into entries addressed by key strings it defines, and edits one place while keeping every
 * other byte as it was.
 */

export type ValueStatus = "empty" | "placeholder" | "set";

export interface EntryView {
    key: string;          // a string any other tool accepts back unchanged
    line: number;         // 1-based
    status: ValueStatus;
    comment: string;      // "" when the format has no comments
    duplicate?: boolean;
    detail?: string;      // non-value extra, e.g. opaque's "RSA PRIVATE KEY"
    exported?: boolean;   // dotenv only: the entry has an `export` prefix
}

export interface InsertOptions {
    after?: string;       // insert after this key; meaningful only under the same parent
    comment?: string[];
    as?: "string" | "number" | "boolean";   // type of the new value in typed formats; default string
}

export interface FormatDocument {
    list(): EntryView[];                       // scalar leaves only; objects and arrays are not entries
    get(key: string): string | null;           // the value as the program reads it, as a string; null when absent
    set(key: string, value: string): boolean;  // keeps the existing leaf's type; false when absent
    insert(key: string, value: string, options: InsertOptions): { line: number; warning?: string };
    remove(key: string): number;               // number of entries removed
    rename(from: string, to: string): number;
    setComment(key: string, comment: string[]): boolean;
    serialize(): string;                       // unmodified parts are byte-identical to the original
    invalidLines?(): number[];                 // optional: 1-based lines kept verbatim because they could not be parsed
}

export interface FormatAdapter {
    readonly id: "dotenv" | "ini" | "json" | "yaml" | "opaque" | "credstore";
    matches(relativePath: string): boolean;    // decided from the "/" path alone; never reads content
    isValidKey(key: string): boolean;
    parse(text: string): FormatDocument;       // throws FormatParseError (line number only, no content)
}

/** An operation the format does not support, e.g. comments in JSON or rename in opaque. */
export class UnsupportedOperationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "UnsupportedOperationError";
    }
}

/** A file the adapter cannot read. The message carries a line number at most, never file content. */
export class FormatParseError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "FormatParseError";
    }
}

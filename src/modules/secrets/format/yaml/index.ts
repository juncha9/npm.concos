import { isAlias, isMap, isScalar, isSeq, parseAllDocuments, parseDocument, visit, type Document, type Node, type Pair, type Scalar, type YAMLMap, type YAMLSeq } from "yaml";

import { FormatParseError, UnsupportedOperationError, type EntryView, type FormatAdapter, type FormatDocument, type InsertOptions } from "../adapter";
import { checkTyped, detectEol, formatKeyPath, lineOf, lineStarts, parseKeyPath, splitBom, type PathSegment, type ScalarType } from "../json/keypath";
import { getValueStatus } from "../value-status";

interface Leaf {
    path: PathSegment[];
    key: string;
    value: Scalar | null;       // null for `key:` with nothing after it
    keyNode?: Scalar;           // the map key when the leaf is a map value
    parent: YAMLMap | YAMLSeq;
}

class LoadError extends Error {
}

function isFlow(node: unknown): boolean {
    return (isMap(node) == true || isSeq(node) == true) && (node as YAMLMap).flow == true;
}

// one document, no anchors or aliases, no complex keys; anything else cannot be edited in place safely
function load(text: string): Document {
    const starts = lineStarts(text);
    // the library's own warnings quote source lines on stderr, so they stay off
    const documents = parseAllDocuments(text, { logLevel: "silent" });
    if(Array.isArray(documents) == false) {
        throw new LoadError("cannot parse YAML");
    }
    if(documents.length > 1) {
        throw new LoadError("YAML files with several documents are not supported");
    }
    const document = documents[0];
    if(document == null) {
        return parseDocument("", { logLevel: "silent" });
    }
    if(document.errors.length > 0) {
        const line = document.errors[0].linePos?.[0]?.line;
        throw new LoadError(line != null ? `cannot parse YAML at line ${line}` : "cannot parse YAML");
    }

    let problem: string | null = null;
    visit(document, {
        Node: (_key, node) => {
            if(isAlias(node) == true || (node as Scalar).anchor != null) {
                problem = `YAML anchors and aliases are not supported (line ${lineOf(starts, node.range?.[0] ?? 0)})`;
                return visit.BREAK;
            }
            return undefined;
        },
        Pair: (_key, pair) => {
            if(pair.key != null && isScalar(pair.key) == false) {
                problem = `complex YAML keys are not supported (line ${lineOf(starts, (pair.key as Node).range?.[0] ?? 0)})`;
                return visit.BREAK;
            }
            return undefined;
        },
    });
    if(problem != null) {
        throw new LoadError(problem);
    }
    return document;
}

function collectLeaves(node: unknown, path: PathSegment[], leaves: Leaf[]): void {
    if(isMap(node) == true) {
        const map = node as YAMLMap;
        for(const pair of map.items as Pair<Scalar, unknown>[]) {
            const childPath = [...path, String(pair.key?.value)];
            if(pair.value == null || isScalar(pair.value) == true) {
                leaves.push({ path: childPath, key: formatKeyPath(childPath), value: (pair.value as Scalar) ?? null, keyNode: pair.key, parent: map });
            }
            else {
                collectLeaves(pair.value, childPath, leaves);
            }
        }
        return;
    }
    if(isSeq(node) == true) {
        const seq = node as YAMLSeq;
        seq.items.forEach((item, index) => {
            const childPath = [...path, index];
            if(isScalar(item) == true) {
                leaves.push({ path: childPath, key: formatKeyPath(childPath), value: item as Scalar, parent: seq });
            }
            else {
                collectLeaves(item, childPath, leaves);
            }
        });
    }
}

function scalarString(value: Scalar | null): string {
    if(value == null || value.value == null) {
        return "";
    }
    return String(value.value);
}

function scalarType(value: Scalar | null): ScalarType {
    const type = typeof value?.value;
    return type == "number" || type == "boolean" ? type : "string";
}

function samePath(a: PathSegment[], b: PathSegment[]): boolean {
    return a.length == b.length && a.every((segment, index) => segment == b[index]);
}

function doubleQuoted(value: string): string {
    return JSON.stringify(value);
}

function singleQuoted(value: string): string | null {
    return /[\u0000-\u001f]/.test(value) == true ? null : `'${value.replace(/'/g, "''")}'`;
}

function plain(value: string): string | null {
    return value != "" && value.trim() == value && /[\r\n]/.test(value) == false ? value : null;
}

// a `|` block whose lines sit at `indent` columns; null when the value cannot be written as one exactly
function literalBlock(value: string, indent: number, eol: string, trailingEol: boolean): string | null {
    if(value == "" || /\r|\n\n$/.test(value) == true || /^[ \t]/.test(value) == true) {
        return null;
    }
    const chomp = value.endsWith("\n") == true ? "" : "-";
    const body = (chomp == "" ? value.slice(0, -1) : value).split("\n");
    const pad = " ".repeat(indent);
    const lines = body.map((line) => (line == "" ? "" : pad + line));
    return `|${chomp}${eol}${lines.join(eol)}${trailingEol == true ? eol : ""}`;
}

class YamlDocument implements FormatDocument {
    private readonly bom: string;
    private readonly eol: string;
    private text: string;
    private document: Document;

    constructor(source: string) {
        const { bom, body } = splitBom(source);
        this.bom = bom;
        this.eol = detectEol(body);
        this.text = body;
        try {
            this.document = load(body);
        }
        catch(error) {
            throw new FormatParseError(error instanceof LoadError ? error.message : "cannot parse YAML");
        }
    }

    list(): EntryView[] {
        const starts = lineStarts(this.text);
        return this.leaves().map((leaf) => ({
            key: leaf.key,
            line: lineOf(starts, this.entryStart(leaf)),
            status: getValueStatus(scalarString(leaf.value)),
            comment: this.commentAbove(this.entryStart(leaf)).lines.join("\n"),
        }));
    }

    get(key: string): string | null {
        const leaf = this.leaf(key);
        return leaf == null ? null : scalarString(leaf.value);
    }

    set(key: string, value: string): boolean {
        const leaf = this.leaf(key);
        if(leaf == null) {
            return false;
        }
        const type = scalarType(leaf.value);
        this.checkValue(key, value, type);

        // `key:` with nothing after it reads as a zero-length null scalar
        if(leaf.value == null || leaf.value.range == null || leaf.value.range[0] == leaf.value.range[1]) {
            const keyRange = leaf.keyNode?.range;
            if(keyRange == null) {
                throw new UnsupportedOperationError(`cannot locate key range for ${key}`);
            }
            const colon = this.text.indexOf(":", keyRange[1]);
            const indent = this.columnOf(keyRange[0]) + 2;
            const candidates = this.valueCandidates(value, type, Scalar_PLAIN, indent, false).map((text) => " " + text);
            this.writeFirst(key, candidates.map((text) => this.splice(colon + 1, colon + 1, text)), value, type);
            return true;
        }

        const [start, end] = leaf.value.range;
        const indent = this.blockIndent(leaf);
        const trailingEol = this.text.slice(start, end).endsWith("\n");
        const candidates = this.valueCandidates(value, type, leaf.value.type ?? Scalar_PLAIN, indent, trailingEol);
        this.writeFirst(key, candidates.map((text) => this.splice(start, end, text)), value, type);
        return true;
    }

    insert(key: string, value: string, options: InsertOptions): { line: number; warning?: string } {
        const path = this.pathOf(key);
        const type = options.as ?? "string";
        this.checkValue(key, value, type);
        if(this.leaf(key) != null) {
            this.set(key, value);
            return { line: this.lineOfKey(key) };
        }

        const warnings: string[] = [];
        const { container, depth } = this.deepestContainer(key, path);
        const missing = path.slice(depth);
        const parentPath = path.slice(0, -1);

        let position: number;
        let indent: number;
        if(isSeq(container) == true) {
            const seq = container as YAMLSeq;
            if(missing.length != 1 || missing[0] != seq.items.length || seq.items.length == 0) {
                throw new UnsupportedOperationError(`${key}: only appending a scalar to a non-empty block list is supported`);
            }
            const last = seq.items[seq.items.length - 1] as Node;
            const lastRange = last.range!;
            position = this.lineEndAfter(lastRange[2]);
            indent = this.columnOf(this.dashBefore(lastRange[0]));
            const lines = this.commentLines(options.comment, indent);
            const candidates = this.valueCandidates(value, type, Scalar_PLAIN, indent + 2, false)
                .map((text) => this.insertLines(position, [...lines, `${" ".repeat(indent)}- ${text}`]));
            this.writeFirst(key, candidates, value, type);
            return { line: this.lineOfKey(key) };
        }

        if(missing.some((segment) => typeof segment == "number") == true) {
            throw new UnsupportedOperationError(`${key}: creating list items is not supported`);
        }
        const map = container as YAMLMap | null;
        const pairs = (map?.items ?? []) as Pair<Scalar, Node>[];
        if(pairs.length == 0) {
            if(map != null && map.range != null) {
                throw new UnsupportedOperationError(`${key}: adding to an empty mapping is not supported`);
            }
            position = this.text.length;
            indent = 0;
        }
        else {
            indent = this.columnOf(pairs[0].key.range![0]);
            let anchor = pairs[pairs.length - 1];
            if(options.after != null) {
                const afterPath = parseKeyPath(options.after);
                const found = afterPath != null && missing.length == 1 && samePath(afterPath.slice(0, -1), parentPath) == true
                    ? pairs.find((pair) => String(pair.key.value) == afterPath[afterPath.length - 1])
                    : undefined;
                if(found == null) {
                    warnings.push(`after key not found under the same parent: ${options.after}; added at the end`);
                }
                else {
                    anchor = found;
                }
            }
            position = this.lineEndAfter(this.pairEnd(anchor));
        }

        const lines = this.commentLines(options.comment, indent + 2 * (missing.length - 1));
        const keyLines = missing.slice(0, -1).map((segment, index) => `${" ".repeat(indent + 2 * index)}${this.keyText(String(segment))}:`);
        const leafIndent = indent + 2 * (missing.length - 1);
        const leafKey = this.keyText(String(missing[missing.length - 1]));
        const candidates = this.valueCandidates(value, type, Scalar_PLAIN, leafIndent + 2, false)
            .map((text) => this.insertLines(position, [...keyLines, ...lines, `${" ".repeat(leafIndent)}${leafKey}: ${text}`]));
        this.writeFirst(key, candidates, value, type);

        const result: { line: number; warning?: string } = { line: this.lineOfKey(key) };
        if(warnings.length > 0) {
            result.warning = warnings.join("; ");
        }
        return result;
    }

    remove(key: string): number {
        const leaf = this.leaf(key);
        if(leaf == null) {
            return 0;
        }
        if(isFlow(leaf.parent) == true) {
            throw new UnsupportedOperationError(`${key} is inside a flow collection; removing from it is not supported`);
        }
        const start = this.entryStart(leaf);
        if(this.startsLine(start) == false && leaf.keyNode != null) {
            throw new UnsupportedOperationError(`${key} shares its line with a list marker; removing it is not supported`);
        }
        const from = this.commentAbove(start).start;
        const to = this.lineEndAfter(leaf.value?.range?.[2] ?? leaf.keyNode?.range?.[2] ?? start);
        this.write(key, this.splice(from, to, ""));
        return 1;
    }

    rename(from: string, to: string): number {
        const leaf = this.leaf(from);
        const toPath = this.pathOf(to);
        if(leaf == null) {
            return 0;
        }
        const newName = toPath[toPath.length - 1];
        if(leaf.keyNode == null || typeof newName != "string" || samePath(leaf.path.slice(0, -1), toPath.slice(0, -1)) == false) {
            throw new UnsupportedOperationError("rename keeps the key under the same parent and works on mapping keys only");
        }
        if(this.leaf(to) != null || this.nodeExists(toPath) == true) {
            throw new UnsupportedOperationError(`${to} already exists`);
        }
        const [start, end] = leaf.keyNode.range!;
        const candidates = [plain(newName), doubleQuoted(newName)].filter((text) => text != null).map((text) => this.splice(start, end, text));
        const value = scalarString(leaf.value);
        for(const text of candidates) {
            const next = this.tryLoad(text);
            if(next != null && this.leafIn(next, to)?.value?.value == leaf.value?.value && scalarString(this.leafIn(next, to)?.value ?? null) == value) {
                this.commit(text, next);
                return 1;
            }
        }
        throw new UnsupportedOperationError(`could not rename ${from} safely`);
    }

    setComment(key: string, comment: string[]): boolean {
        const leaf = this.leaf(key);
        if(leaf == null) {
            return false;
        }
        const start = this.entryStart(leaf);
        const lineStart = this.lineStartOf(start);
        if(/^[ \t]*(- )?$/.test(this.text.slice(lineStart, start)) == false || isFlow(leaf.parent) == true) {
            throw new UnsupportedOperationError(`${key} does not start its own line; its comment cannot be edited`);
        }
        const indent = this.text.slice(lineStart, start).replace(/- $/, "").length;
        const above = this.commentAbove(start);
        const lines = this.commentLines(comment, indent).map((line) => line + this.eol).join("");
        this.write(key, this.splice(above.start, lineStart, lines));
        return true;
    }

    serialize(): string {
        return this.bom + this.text;
    }

    private leaves(document: Document = this.document): Leaf[] {
        const leaves: Leaf[] = [];
        collectLeaves(document.contents, [], leaves);
        return leaves;
    }

    private leaf(key: string): Leaf | undefined {
        return this.leafIn(this.document, key);
    }

    private leafIn(document: Document, key: string): Leaf | undefined {
        return this.leaves(document).find((leaf) => leaf.key == key);
    }

    private nodeExists(path: PathSegment[]): boolean {
        return this.document.hasIn(path) == true;
    }

    private lineOfKey(key: string): number {
        const leaf = this.leaf(key);
        return leaf == null ? 1 : lineOf(lineStarts(this.text), this.entryStart(leaf));
    }

    private pathOf(key: string): PathSegment[] {
        const path = parseKeyPath(key);
        if(path == null) {
            throw new UnsupportedOperationError(`not a YAML key path: ${key}`);
        }
        return path;
    }

    private checkValue(key: string, value: string, type: ScalarType): void {
        const problem = checkTyped(key, value, type);
        if(problem != null) {
            throw new UnsupportedOperationError(problem);
        }
    }

    // the deepest existing block collection on the path; every node in the way must be one
    private deepestContainer(key: string, path: PathSegment[]): { container: YAMLMap | YAMLSeq | null; depth: number } {
        let node: unknown = this.document.contents;
        if(node == null) {
            return { container: null, depth: 0 };
        }
        for(let depth = 0; depth < path.length; depth++) {
            if(isFlow(node) == true) {
                throw new UnsupportedOperationError(`${key}: adding inside a flow collection is not supported`);
            }
            const segment = path[depth];
            if(isMap(node) == true && typeof segment == "string") {
                const child = (node as YAMLMap).get(segment, true);
                if(child == null) {
                    return { container: node as YAMLMap, depth };
                }
                node = child;
                continue;
            }
            if(isSeq(node) == true && typeof segment == "number") {
                const child = (node as YAMLSeq).get(segment, true);
                if(child == null) {
                    return { container: node as YAMLSeq, depth };
                }
                node = child;
                continue;
            }
            throw new UnsupportedOperationError(`${key}: ${formatKeyPath(path.slice(0, depth)) || "the root"} cannot hold this key`);
        }
        throw new UnsupportedOperationError(`${key} already exists and is not a scalar`);
    }

    private valueCandidates(value: string, type: ScalarType, style: string, blockIndent: number, trailingEol: boolean): string[] {
        if(type != "string") {
            return [value];
        }
        const block = literalBlock(value, blockIndent, this.eol, trailingEol);
        let candidates: (string | null)[];
        if(style == "BLOCK_LITERAL" || style == "BLOCK_FOLDED") {
            candidates = [block, doubleQuoted(value) + (trailingEol == true ? this.eol : "")];
        }
        else if(style == "QUOTE_DOUBLE") {
            candidates = [doubleQuoted(value)];
        }
        else if(style == "QUOTE_SINGLE") {
            candidates = [singleQuoted(value), doubleQuoted(value)];
        }
        else {
            candidates = value.includes("\n") == true ? [block, doubleQuoted(value)] : [plain(value), doubleQuoted(value)];
        }
        return candidates.filter((text) => text != null);
    }

    // keeps the first candidate text that loads and reads back the intended value
    private writeFirst(key: string, texts: string[], value: string, type: ScalarType): void {
        for(const text of texts) {
            const next = this.tryLoad(text);
            const leaf = next == null ? undefined : this.leafIn(next, key);
            if(next == null || leaf == null || scalarType(leaf.value) != type) {
                continue;
            }
            const read = scalarString(leaf.value);
            if((type == "number" && Number(read) == Number(value)) || (type != "number" && read == value)) {
                this.commit(text, next);
                return;
            }
        }
        throw new UnsupportedOperationError(`could not write ${key} safely`);
    }

    private write(key: string, text: string): void {
        const next = this.tryLoad(text);
        if(next == null) {
            throw new UnsupportedOperationError(`could not edit ${key} safely`);
        }
        this.commit(text, next);
    }

    private tryLoad(text: string): Document | null {
        try {
            return load(text);
        }
        catch {
            return null;
        }
    }

    private commit(text: string, document: Document): void {
        this.text = text;
        this.document = document;
    }

    private splice(start: number, end: number, insert: string): string {
        return this.text.slice(0, start) + insert + this.text.slice(end);
    }

    private insertLines(position: number, lines: string[]): string {
        if(position >= this.text.length && this.text != "" && this.text.endsWith("\n") == false) {
            return this.text + this.eol + lines.join(this.eol);
        }
        return this.splice(position, position, lines.map((line) => line + this.eol).join(""));
    }

    private commentLines(comment: string[] | undefined, indent: number): string[] {
        const pad = " ".repeat(indent);
        return (comment ?? []).map((line) => (line == "" ? `${pad}#` : `${pad}# ${line}`));
    }

    private keyText(name: string): string {
        const text = plain(name);
        return text != null && /^[\p{L}\p{N}_$-][\p{L}\p{N}_$.-]*$/u.test(text) == true && /^-/.test(text) == false ? text : doubleQuoted(name);
    }

    private entryStart(leaf: Leaf): number {
        return leaf.keyNode?.range?.[0] ?? leaf.value?.range?.[0] ?? 0;
    }

    private pairEnd(pair: Pair<Scalar, Node>): number {
        return (pair.value as Node | null)?.range?.[2] ?? pair.key.range?.[2] ?? 0;
    }

    private blockIndent(leaf: Leaf): number {
        const range = leaf.value?.range;
        if(range == null) {
            return this.columnOf(this.entryStart(leaf)) + 2;
        }
        const [start, end] = range;
        const content = /\n( +)\S/.exec(this.text.slice(start, end));
        if(content != null) {
            return content[1].length;
        }
        return this.columnOf(this.entryStart(leaf)) + 2;
    }

    // where the `- ` marker of a list item starts
    private dashBefore(offset: number): number {
        const dash = this.text.lastIndexOf("-", offset);
        return dash >= this.lineStartOf(offset) ? dash : offset;
    }

    private lineStartOf(offset: number): number {
        return this.text.lastIndexOf("\n", offset - 1) + 1;
    }

    private columnOf(offset: number): number {
        return offset - this.lineStartOf(offset);
    }

    private startsLine(offset: number): boolean {
        return this.text.slice(this.lineStartOf(offset), offset).trim() == "";
    }

    private lineEndAfter(offset: number): number {
        if(offset > 0 && this.text[offset - 1] == "\n") {
            return offset;
        }
        const newline = this.text.indexOf("\n", offset);
        return newline < 0 ? this.text.length : newline + 1;
    }

    // the run of comment-only lines directly above the line holding `offset`
    private commentAbove(offset: number): { start: number; lines: string[] } {
        let start = this.lineStartOf(offset);
        const lines: string[] = [];
        while(start > 0) {
            const previous = this.lineStartOf(start - 1);
            const line = this.text.slice(previous, start).replace(/\r?\n$/, "");
            const match = /^[ \t]*#(.*)$/.exec(line);
            if(match == null) {
                break;
            }
            lines.unshift(match[1].replace(/^ /, ""));
            start = previous;
        }
        return { start, lines };
    }
}

const Scalar_PLAIN = "PLAIN";

function baseName(relativePath: string): string {
    const parts = relativePath.split("/");
    return parts[parts.length - 1];
}

export const yamlAdapter: FormatAdapter = {
    id: "yaml",
    matches: (relativePath) => /\.ya?ml$/i.test(baseName(relativePath)),
    isValidKey: (key) => parseKeyPath(key) != null,
    parse: (text) => new YamlDocument(text),
};

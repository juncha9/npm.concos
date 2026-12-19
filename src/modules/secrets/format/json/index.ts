import { applyEdits, modify, parseTree, type FormattingOptions, type Node, type ParseError } from "jsonc-parser";

import { FormatParseError, UnsupportedOperationError, type EntryView, type FormatAdapter, type FormatDocument, type InsertOptions } from "../adapter";
import { checkTyped, detectEol, formatKeyPath, lineOf, lineStarts, parseKeyPath, splitBom, type PathSegment, type ScalarType } from "./keypath";
import { getValueStatus } from "../value-status";

interface Leaf {
    path: PathSegment[];
    key: string;
    node: Node;          // the scalar value node
    keyNode?: Node;      // the property name node when the leaf is an object property
}

const PARSE_OPTIONS = { allowTrailingComma: true, disallowComments: false };

function parseOrThrow(text: string): Node | undefined {
    if(text.trim() == "") {
        return undefined;
    }
    const errors: ParseError[] = [];
    const root = parseTree(text, errors, PARSE_OPTIONS);
    if(errors.length > 0) {
        throw new FormatParseError(`cannot parse JSON at line ${lineOf(lineStarts(text), errors[0].offset)}`);
    }
    return root;
}

function isScalar(node: Node): boolean {
    return node.type == "string" || node.type == "number" || node.type == "boolean" || node.type == "null";
}

function collectLeaves(node: Node | undefined, path: PathSegment[], leaves: Leaf[], keyNode?: Node): void {
    if(node == null) {
        return;
    }
    if(isScalar(node) == true) {
        if(path.length > 0) {
            leaves.push({ path, key: formatKeyPath(path), node, keyNode });
        }
        return;
    }
    if(node.type == "object") {
        for(const property of node.children ?? []) {
            const [nameNode, valueNode] = property.children ?? [];
            if(nameNode != null && valueNode != null) {
                collectLeaves(valueNode, [...path, nameNode.value as string], leaves, nameNode);
            }
        }
        return;
    }
    if(node.type == "array") {
        (node.children ?? []).forEach((child, index) => collectLeaves(child, [...path, index], leaves));
    }
}

// the node a path points to, taking the last of duplicate properties as JSON.parse does
function nodeAt(root: Node | undefined, path: PathSegment[]): Node | undefined {
    let node = root;
    for(const segment of path) {
        if(node == null) {
            return undefined;
        }
        if(typeof segment == "number") {
            node = node.type == "array" ? node.children?.[segment] : undefined;
            continue;
        }
        if(node.type != "object") {
            return undefined;
        }
        const match = (node.children ?? []).filter((property) => property.children?.[0]?.value == segment).pop();
        node = match?.children?.[1];
    }
    return node;
}

function samePath(a: PathSegment[], b: PathSegment[]): boolean {
    return a.length == b.length && a.every((segment, index) => segment == b[index]);
}

function scalarText(value: string, type: ScalarType): string {
    if(type == "string") {
        return JSON.stringify(value);
    }
    return value;
}

function typedValue(value: string, type: ScalarType): string | number | boolean {
    if(type == "number") {
        return Number(value);
    }
    if(type == "boolean") {
        return value == "true";
    }
    return value;
}

function detectFormatting(text: string): FormattingOptions {
    const eol = detectEol(text);
    const indented = /^([ \t]+)\S/m.exec(text);
    if(indented != null && indented[1].startsWith("\t") == true) {
        return { insertSpaces: false, tabSize: 1, eol };
    }
    return { insertSpaces: true, tabSize: indented != null ? indented[1].length : 2, eol };
}

class JsonDocument implements FormatDocument {
    private readonly bom: string;
    private text: string;
    private root: Node | undefined;

    constructor(source: string) {
        const { bom, body } = splitBom(source);
        this.bom = bom;
        this.text = body;
        this.root = parseOrThrow(body);
    }

    list(): EntryView[] {
        const starts = lineStarts(this.text);
        const leaves = this.leaves();
        const counts = new Map<string, number>();
        for(const leaf of leaves) {
            counts.set(leaf.key, (counts.get(leaf.key) ?? 0) + 1);
        }
        return leaves.map((leaf) => {
            const view: EntryView = {
                key: leaf.key,
                line: lineOf(starts, (leaf.keyNode ?? leaf.node).offset),
                status: getValueStatus(leafString(leaf.node)),
                comment: "",
            };
            if((counts.get(leaf.key) ?? 0) > 1) {
                view.duplicate = true;
            }
            return view;
        });
    }

    get(key: string): string | null {
        const node = this.leafNode(key);
        return node == null ? null : leafString(node);
    }

    set(key: string, value: string): boolean {
        const node = this.leafNode(key);
        if(node == null) {
            return false;
        }
        const type: ScalarType = node.type == "number" || node.type == "boolean" ? node.type : "string";
        const problem = checkTyped(key, value, type);
        if(problem != null) {
            throw new UnsupportedOperationError(problem);
        }
        this.replaceText(key, this.text.slice(0, node.offset) + scalarText(value, type) + this.text.slice(node.offset + node.length));
        return true;
    }

    insert(key: string, value: string, options: InsertOptions): { line: number; warning?: string } {
        const path = this.pathOf(key);
        const type = options.as ?? "string";
        const problem = checkTyped(key, value, type);
        if(problem != null) {
            throw new UnsupportedOperationError(problem);
        }
        if(this.leafNode(key) != null) {
            this.set(key, value);
            return { line: this.lineOfKey(key) };
        }
        this.checkParents(key, path);

        const warnings: string[] = [];
        const parentPath = path.slice(0, -1);
        let insertionIndex: ((properties: string[]) => number) | undefined;
        if(options.after != null) {
            const afterPath = parseKeyPath(options.after);
            const afterName = afterPath?.[afterPath.length - 1];
            if(afterPath == null || typeof afterName != "string" || samePath(afterPath.slice(0, -1), parentPath) == false) {
                warnings.push(`after key is not under the same parent: ${options.after}; added at the end`);
            }
            else {
                insertionIndex = (properties) => {
                    const index = properties.lastIndexOf(afterName);
                    if(index < 0) {
                        warnings.push(`after key not found: ${options.after}; added at the end`);
                        return properties.length;
                    }
                    return index + 1;
                };
            }
        }
        if(options.comment != null && options.comment.length > 0) {
            warnings.push("JSON has no comments; the comment was not written");
        }

        const edits = modify(this.text, path, typedValue(value, type), {
            formattingOptions: detectFormatting(this.text),
            getInsertionIndex: insertionIndex,
        });
        this.replaceText(key, applyEdits(this.text, edits));

        const result: { line: number; warning?: string } = { line: this.lineOfKey(key) };
        if(warnings.length > 0) {
            result.warning = warnings.join("; ");
        }
        return result;
    }

    remove(key: string): number {
        const path = parseKeyPath(key);
        if(path == null) {
            return 0;
        }
        const count = this.leaves().filter((leaf) => leaf.key == key).length;
        for(let removed = 0; removed < count; removed++) {
            const edits = modify(this.text, path, undefined, { formattingOptions: detectFormatting(this.text) });
            this.replaceText(key, applyEdits(this.text, edits));
        }
        return count;
    }

    rename(from: string, to: string): number {
        const fromPath = this.pathOf(from);
        const toPath = this.pathOf(to);
        const newName = toPath[toPath.length - 1];
        if(typeof newName != "string" || typeof fromPath[fromPath.length - 1] != "string" || samePath(fromPath.slice(0, -1), toPath.slice(0, -1)) == false) {
            throw new UnsupportedOperationError("rename keeps the key under the same parent and works on object properties only");
        }
        if(nodeAt(this.root, toPath) != null) {
            throw new UnsupportedOperationError(`${to} already exists`);
        }
        // later offsets first so earlier ones stay valid
        const names = this.leaves().filter((leaf) => leaf.key == from && leaf.keyNode != null).map((leaf) => leaf.keyNode!).reverse();
        let text = this.text;
        for(const nameNode of names) {
            text = text.slice(0, nameNode.offset) + JSON.stringify(newName) + text.slice(nameNode.offset + nameNode.length);
        }
        if(names.length > 0) {
            this.replaceText(from, text);
        }
        return names.length;
    }

    setComment(_key: string, _comment: string[]): boolean {
        throw new UnsupportedOperationError("JSON files have no comments to edit");
    }

    serialize(): string {
        return this.bom + this.text;
    }

    private leaves(): Leaf[] {
        const leaves: Leaf[] = [];
        collectLeaves(this.root, [], leaves);
        return leaves;
    }

    private leafNode(key: string): Node | undefined {
        const path = parseKeyPath(key);
        if(path == null) {
            return undefined;
        }
        const node = nodeAt(this.root, path);
        return node != null && isScalar(node) == true ? node : undefined;
    }

    private lineOfKey(key: string): number {
        const leaf = this.leaves().filter((item) => item.key == key).pop();
        return leaf == null ? 1 : lineOf(lineStarts(this.text), (leaf.keyNode ?? leaf.node).offset);
    }

    private pathOf(key: string): PathSegment[] {
        const path = parseKeyPath(key);
        if(path == null) {
            throw new UnsupportedOperationError(`not a JSON key path: ${key}`);
        }
        return path;
    }

    // every existing ancestor must be a container of the kind the next segment needs
    private checkParents(key: string, path: PathSegment[]): void {
        let node = this.root;
        for(let index = 0; index < path.length && node != null; index++) {
            const segment = path[index];
            if(typeof segment == "number") {
                if(node.type != "array") {
                    throw new UnsupportedOperationError(`${key}: ${formatKeyPath(path.slice(0, index)) || "the root"} is not an array`);
                }
                const length = node.children?.length ?? 0;
                if(segment > length || (segment == length && index < path.length - 1)) {
                    throw new UnsupportedOperationError(`${key}: index ${segment} is past the end of the array`);
                }
            }
            else if(node.type != "object") {
                throw new UnsupportedOperationError(`${key}: ${formatKeyPath(path.slice(0, index)) || "the root"} is not an object`);
            }
            node = nodeAt(node, [segment]);
        }
    }

    private replaceText(key: string, text: string): void {
        const errors: ParseError[] = [];
        const root = parseTree(text, errors, PARSE_OPTIONS);
        if(errors.length > 0) {
            throw new UnsupportedOperationError(`could not edit ${key} safely`);
        }
        this.text = text;
        this.root = root;
    }
}

function leafString(node: Node): string {
    if(node.type == "null") {
        return "";
    }
    return String(node.value);
}

function baseName(relativePath: string): string {
    const parts = relativePath.split("/");
    return parts[parts.length - 1];
}

export const jsonAdapter: FormatAdapter = {
    id: "json",
    matches: (relativePath) => /\.jsonc?$/i.test(baseName(relativePath)),
    isValidKey: (key) => parseKeyPath(key) != null,
    parse: (text) => new JsonDocument(text),
};

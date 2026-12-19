import { TITLE_MAX_CHARS } from "./limits";
import { compareText } from "./helpers";
import type { Library } from "./library";
import type { DocsDocument } from "./parse";
import { byteLength, errorResult, formatSize, pluralize, textResult, truncateChars, type ToolResult } from "./format";

const COLLAPSED_NOTE = "Folders are collapsed; call list with prefix to open one.";

interface ListLine {
    text: string;
    files: number;  // 이 줄이 대신 보이는 파일 수, 폴더 머리 줄은 0
    isFolder: boolean;  // 접힌 폴더 한 줄
}

function directoryOf(path: string): string {
    const slash = path.lastIndexOf("/");
    if(slash < 0) {
        return "";
    }
    return path.slice(0, slash);
}

function directoryLine(directory: string): ListLine {
    if(directory == "") {
        return { text: "./", files: 0, isFolder: false };
    }
    return { text: directory + "/", files: 0, isFolder: false };
}

function fileLine(document: DocsDocument): ListLine {
    const name = document.path.slice(document.path.lastIndexOf("/") + 1);
    let text = "  " + name + " | " + formatSize(document.totalBytes);
    if(document.title != null) {
        text += " | " + truncateChars(document.title, TITLE_MAX_CHARS);
    }
    return { text: text, files: 1, isFolder: false };
}

function totalBytesOf(documents: DocsDocument[]): number {
    return documents.reduce((sum, document) => sum + document.totalBytes, 0);
}

/** 폴더마다 `폴더/` 한 줄과 그 아래 파일들, 폴더는 코드 포인트 순서. */
function expandedLines(documents: DocsDocument[]): ListLine[] {
    const byDirectory = new Map<string, DocsDocument[]>();
    for(const document of documents) {
        const directory = directoryOf(document.path);
        const group = byDirectory.get(directory);
        if(group == null) {
            byDirectory.set(directory, [document]);
        }
        else {
            group.push(document);
        }
    }
    const lines: ListLine[] = [];
    for(const directory of [...byDirectory.keys()].sort(compareText)) {
        lines.push(directoryLine(directory));
        for(const document of byDirectory.get(directory) as DocsDocument[]) {
            lines.push(fileLine(document));
        }
    }
    return lines;
}

/** prefix 가 가리키는 폴더 바로 아래 파일은 그대로, 그 아래 폴더는 `폴더/ · N files · 크기` 한 줄로 접는다. */
function collapsedLines(documents: DocsDocument[], base: string): ListLine[] {
    const baseDirectory = base.replace(/\/$/, "");
    const directFiles: DocsDocument[] = [];
    const folders = new Map<string, DocsDocument[]>();
    for(const document of documents) {
        const rest = document.path.slice(base.length);
        const slash = rest.indexOf("/");
        if(slash < 0) {
            directFiles.push(document);
            continue;
        }
        const folder = base + rest.slice(0, slash + 1);
        const group = folders.get(folder);
        if(group == null) {
            folders.set(folder, [document]);
        }
        else {
            group.push(document);
        }
    }

    const lines: ListLine[] = [];
    if(directFiles.length > 0) {
        lines.push(directoryLine(baseDirectory));
        for(const document of directFiles) {
            lines.push(fileLine(document));
        }
    }
    for(const folder of [...folders.keys()].sort(compareText)) {
        const group = folders.get(folder) as DocsDocument[];
        lines.push({
            text: folder + " · " + pluralize(group.length, "file") + " · " + formatSize(totalBytesOf(group)),
            files: group.length,
            isFolder: true,
        });
    }
    return lines;
}

export function normalizePrefix(prefix: string): string {
    let normalized = prefix.trim().replace(/\\/g, "/");
    while(normalized.startsWith("./") == true) {
        normalized = normalized.slice(2);
    }
    if(normalized == ".") {
        return "";
    }
    return normalized;
}

export function runList(library: Library, args: Record<string, unknown>, maxBytes: number): ToolResult {
    if(args.prefix != null && typeof args.prefix != "string") {
        return errorResult("prefix must be a string: the start of a path such as \"guide/api\".");
    }
    let prefix = "";
    if(typeof args.prefix == "string") {
        prefix = normalizePrefix(args.prefix);
    }

    const documents = library.refresh().filter((document) => document.path.startsWith(prefix) == true);
    let label = library.name;
    if(prefix != "") {
        label = prefix;
    }
    const header = label + " · " + pluralize(documents.length, "file") + " · " + formatSize(totalBytesOf(documents));
    if(documents.length == 0) {
        return textResult(header);
    }

    const measure = (lines: ListLine[]): number => lines.reduce((sum, line) => sum + 1 + byteLength(line.text), byteLength(header));

    const expanded = expandedLines(documents);
    if(measure(expanded) <= maxBytes) {
        return textResult([header, ...expanded.map((line) => line.text)].join("\n"));
    }

    const base = prefix.slice(0, prefix.lastIndexOf("/") + 1);
    const collapsed = collapsedLines(documents, base);
    const hasFolders = collapsed.some((line) => line.isFolder == true);
    const notes: string[] = [];
    if(hasFolders == true) {
        notes.push(COLLAPSED_NOTE);
    }
    const notesBytes = notes.reduce((sum, note) => sum + 1 + byteLength(note), 0);
    if(measure(collapsed) + notesBytes <= maxBytes) {
        return textResult([header, ...collapsed.map((line) => line.text), ...notes].join("\n"));
    }

    // 접어도 넘으면 넘는 데서 자르고 나머지 파일 수를 알린다
    const moreReserve = byteLength("… " + documents.length + " more files; narrow with prefix.") + 1;
    const kept: ListLine[] = [];
    let used = byteLength(header) + notesBytes + moreReserve;
    let shownFiles = 0;
    for(const line of collapsed) {
        const lineBytes = 1 + byteLength(line.text);
        if(used + lineBytes > maxBytes) {
            break;
        }
        kept.push(line);
        used += lineBytes;
        shownFiles += line.files;
    }
    const omittedFiles = documents.length - shownFiles;
    return textResult([
        header,
        ...kept.map((line) => line.text),
        ...notes,
        "… " + pluralize(omittedFiles, "more file") + "; narrow with prefix.",
    ].join("\n"));
}

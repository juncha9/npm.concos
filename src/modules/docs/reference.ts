import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { isInside } from "./helpers";
import type { Library } from "./library";
import { makeSlug, type DocsDocument, type Heading } from "./parse";

export type Target =
    | { kind: "file"; document: DocsDocument }
    /** note: 제목을 절 번호로 찾았을 때처럼 응답 끝에 한 줄 덧붙일 안내 */
    | { kind: "section"; document: DocsDocument; heading: number; others: number[]; note?: string }
    | { kind: "range"; document: DocsDocument; start: number; end: number }
    | { kind: "block"; document: DocsDocument; line: number }
    /** `?row=키`: heading 이 null 이면 파일 전체에서, 아니면 그 절 안의 표에서 첫 칸이 key 인 행 */
    | { kind: "row"; document: DocsDocument; heading: number | null; key: string; note?: string };

/** 참조를 풀지 못했을 때 던진다. 메시지는 그대로 사용자에게 보일 영어 문장이다. */
export class ReferenceResolveError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ReferenceResolveError";
    }
}

const SIMILAR_FILE_LIMIT = 5;
const OTHER_MATCH_LIMIT = 10;
const LINE_FRAGMENT = /^L(\d+)(?:-L?(\d+))?$/i;
const LINE_SUFFIX = /^(.*):(\d+)(?:-(\d+))?$/;

const ROW_SUFFIX = "?row=";
const CLOSEST_HEADING_LIMIT = 5;

type ParsedReference =
    | { kind: "file"; pathText: string }
    | { kind: "heading"; pathText: string; fragment: string }
    | { kind: "lines"; pathText: string; start: number; end: number | null };

/** 참조 맨 끝의 `?row=키` 를 떼어 낸다. 제목 글 속의 물음표와 섞이지 않게 맨 끝의 것만 본다. */
function splitRowKey(ref: string): { rest: string; rowKey: string | null } {
    const index = ref.lastIndexOf(ROW_SUFFIX);
    if(index < 0) {
        return { rest: ref, rowKey: null };
    }
    const key = ref.slice(index + ROW_SUFFIX.length).trim();
    if(key == "") {
        throw new ReferenceResolveError("\"?row=\" needs a key, e.g. path#heading?row=Q4.");
    }
    return { rest: ref.slice(0, index), rowKey: key };
}

function splitReference(ref: string): ParsedReference {
    const hashIndex = ref.indexOf("#");
    if(hashIndex >= 0) {
        const pathText = ref.slice(0, hashIndex);
        const fragment = ref.slice(hashIndex + 1).trim();
        const lineMatch = LINE_FRAGMENT.exec(fragment);
        if(lineMatch != null) {
            let end: number | null = null;
            if(lineMatch[2] != null) {
                end = Number.parseInt(lineMatch[2], 10);
            }
            return { kind: "lines", pathText: pathText, start: Number.parseInt(lineMatch[1], 10), end: end };
        }
        if(fragment == "") {
            return { kind: "file", pathText: pathText };
        }
        return { kind: "heading", pathText: pathText, fragment: fragment };
    }
    const suffixMatch = LINE_SUFFIX.exec(ref);
    if(suffixMatch != null) {
        let end: number | null = null;
        if(suffixMatch[3] != null) {
            end = Number.parseInt(suffixMatch[3], 10);
        }
        return { kind: "lines", pathText: suffixMatch[1], start: Number.parseInt(suffixMatch[2], 10), end: end };
    }
    return { kind: "file", pathText: ref };
}

/** 이름(마지막 마디)이 같거나 그 이름을 품은 경로, 그다음 확장자를 뗀 이름을 품은 경로 순으로 5개까지. */
function findSimilarPaths(documents: DocsDocument[], text: string): string[] {
    const segments = text.split("/");
    const name = segments[segments.length - 1].toLowerCase();
    const stem = name.replace(/\.md$/, "");
    const sameName: string[] = [];
    const containsName: string[] = [];
    const containsStem: string[] = [];
    for(const document of documents) {
        const lowerPath = document.path.toLowerCase();
        const lowerName = lowerPath.slice(lowerPath.lastIndexOf("/") + 1);
        if(lowerName == name) {
            sameName.push(document.path);
        }
        else if(lowerPath.includes(name) == true) {
            containsName.push(document.path);
        }
        else if(stem != "" && stem != name && lowerPath.includes(stem) == true) {
            containsStem.push(document.path);
        }
    }
    return [...sameName, ...containsName, ...containsStem].slice(0, SIMILAR_FILE_LIMIT);
}

function findDocument(library: Library, documents: DocsDocument[], pathText: string): DocsDocument {
    let text = pathText.trim().replace(/\\/g, "/");
    while(text.startsWith("./") == true) {
        text = text.slice(2);
    }
    if(text == "") {
        throw new ReferenceResolveError("The reference has no file path. Call list to see the files.");
    }
    if(text.split("/").includes("..") == true) {
        throw new ReferenceResolveError("A path must not contain \"..\" segments: \"" + text + "\".");
    }

    if(isAbsolute(text) == true) {
        let realPath: string;
        try {
            realPath = realpathSync.native(text);
        }
        catch {
            realPath = resolve(text);
        }
        if(isInside(library.root, realPath) == false) {
            throw new ReferenceResolveError("Path is outside the docs root " + library.root + ": \"" + text + "\".");
        }
        text = relative(library.root, realPath).split(sep).join("/");
    }

    const byPath = new Map<string, DocsDocument>();
    for(const document of documents) {
        byPath.set(document.path, document);
    }

    // 3 → 4: 그대로, 그다음 첫 마디(루트 폴더 이름)를 뗀 것
    const candidates = [text];
    const segments = text.split("/");
    if(segments.length > 1 && segments[0].toLowerCase() == library.name.toLowerCase()) {
        candidates.push(segments.slice(1).join("/"));
    }
    for(const candidate of candidates) {
        const exact = byPath.get(candidate);
        if(exact != null) {
            return exact;
        }
    }

    // 5: 대소문자만 다른 파일이 하나뿐이면 그것
    for(const candidate of candidates) {
        const lowerCandidate = candidate.toLowerCase();
        const sameLetters = documents.filter((document) => document.path.toLowerCase() == lowerCandidate);
        if(sameLetters.length == 1) {
            return sameLetters[0];
        }
    }

    // 6
    const similar = findSimilarPaths(documents, text);
    let hint = "Call list to see the files.";
    if(similar.length > 0) {
        hint = "Similar: " + similar.join(", ");
    }
    throw new ReferenceResolveError("No file \"" + text + "\" under " + library.name + ". " + hint);
}

function resolveHeading(document: DocsDocument, fragment: string): Extract<Target, { kind: "section" }> {
    // outline 행의 「### 3.3 …」 를 그대로 붙여 넣은 경우도 받는다
    const slug = makeSlug(fragment.replace(/^#{1,6}[ \t]+/, ""));
    if(slug == "") {
        throw new ReferenceResolveError("The heading after \"#\" has no letters or digits to match in " + document.path + ".");
    }

    const tiers: Array<(heading: Heading) => boolean> = [
        (heading) => heading.anchor == slug || makeSlug(heading.title) == slug,
        (heading) => heading.anchor.startsWith(slug) == true,
        (heading) => heading.anchor.includes(slug) == true,
    ];
    for(const matches of tiers) {
        const found: number[] = [];
        for(let index = 0; index < document.headings.length; index++) {
            if(matches(document.headings[index]) == true) {
                found.push(index);
            }
        }
        if(found.length > 0) {
            return { kind: "section", document: document, heading: found[0], others: found.slice(1, 1 + OTHER_MATCH_LIMIT) };
        }
    }

    // 4: 제목 글이 바뀌어도 절 번호가 그대로면 그 절로 푼다(같은 번호가 하나뿐일 때만)
    const number = fragmentSectionNumber(fragment);
    if(number != null) {
        const sameNumber = document.headings
            .map((_heading, index) => index)
            .filter((index) => headingSectionNumber(document.headings[index].title) == number);
        if(sameNumber.length == 1) {
            const heading = document.headings[sameNumber[0]];
            const note = "Matched by section number; the heading is now \"" + "#".repeat(heading.level) + " " + heading.title + "\" ("
                + document.path + "#" + heading.anchor + ").";
            return { kind: "section", document: document, heading: sameNumber[0], others: [], note: note };
        }
    }

    const closest = findClosestHeadings(document, slug, number);
    let hint = "Call outline(\"" + document.path + "\") to see its headings.";
    if(closest.length > 0) {
        hint = "Closest: " + closest.map((index) => {
            const heading = document.headings[index];
            return document.path + "#" + heading.anchor + " (" + "#".repeat(heading.level) + " " + heading.title + ", lines " + heading.line + "-" + heading.end + ")";
        }).join("; ");
    }
    throw new ReferenceResolveError("No heading matching \"" + fragment + "\" in " + document.path + ". " + hint);
}

/** 참조 조각이 절 번호로 시작하면 그 번호: `7` · `7.` · `3.3` · `§7` · `7-사용자에게-…` · `## 7. 제목`. 아니면 null. */
function fragmentSectionNumber(fragment: string): string | null {
    const text = fragment.replace(/^#{1,6}[ \t]+/, "").trim().replace(/^§\s*/, "");
    const match = /^(\d+(?:\.\d+)*)/.exec(text);
    if(match == null) {
        return null;
    }
    return match[1];
}

/** 제목 글의 앞머리 절 번호: `7. 사용자에게 남은 물음` → `7`, `3.3 파이프` → `3.3`, `§7 …` → `7`. 번호 뒤에는 공백이나 끝이 와야 한다. */
function headingSectionNumber(title: string): string | null {
    const match = /^§?\s*(\d+(?:\.\d+)*)\.?(?=\s|$)/.exec(title.trim());
    if(match == null) {
        return null;
    }
    return match[1];
}

/** 슬러그를 `-` 로 나눈 낱말이 가장 많이 겹치는 제목 5개. 같으면 같은 절 번호, 그다음 문서 순서. 겹침이 없는 제목은 뺀다. */
function findClosestHeadings(document: DocsDocument, slug: string, number: string | null): number[] {
    const wanted = new Set(slug.split("-").filter((word) => word != ""));
    const scored: Array<{ index: number; overlap: number; sameNumber: boolean }> = [];
    for(let index = 0; index < document.headings.length; index++) {
        const heading = document.headings[index];
        const words = new Set(makeSlug(heading.title).split("-").filter((word) => word != ""));
        let overlap = 0;
        for(const word of wanted) {
            if(words.has(word) == true) {
                overlap += 1;
            }
        }
        if(overlap == 0) {
            continue;
        }
        const sameNumber = number != null && headingSectionNumber(heading.title) == number;
        scored.push({ index, overlap, sameNumber });
    }
    scored.sort((left, right) => {
        if(left.overlap != right.overlap) {
            return right.overlap - left.overlap;
        }
        if(left.sameNumber != right.sameNumber) {
            return left.sameNumber == true ? -1 : 1;
        }
        return left.index - right.index;
    });
    return scored.slice(0, CLOSEST_HEADING_LIMIT).map((item) => item.index);
}

/**
 * 참조 문자열을 문서의 한 부분으로 푼다(§4). 부를 때마다 library 를 훑으므로 줄 번호는 그 순간의 디스크와 맞는다.
 * @throws ReferenceResolveError 파일 · 제목 · 줄을 찾지 못했거나 참조가 루트 밖을 가리킬 때
 */
export function resolveReference(library: Library, ref: string): Target {
    const documents = library.refresh();
    const { rest, rowKey } = splitRowKey(ref.trim());
    const parsed = splitReference(rest);
    const document = findDocument(library, documents, parsed.pathText);

    if(rowKey != null) {
        if(parsed.kind == "file") {
            return { kind: "row", document: document, heading: null, key: rowKey };
        }
        if(parsed.kind == "heading") {
            const section = resolveHeading(document, parsed.fragment);
            return { kind: "row", document: document, heading: section.heading, key: rowKey, note: section.note };
        }
        throw new ReferenceResolveError("\"?row=\" goes with path or path#heading, not with a line reference.");
    }

    if(parsed.kind == "file") {
        return { kind: "file", document: document };
    }
    if(parsed.kind == "heading") {
        return resolveHeading(document, parsed.fragment);
    }

    if(parsed.start < 1) {
        throw new ReferenceResolveError("Line numbers start at 1.");
    }
    if(parsed.end != null && parsed.end < parsed.start) {
        throw new ReferenceResolveError("Line range " + parsed.start + "-" + parsed.end + " ends before it starts.");
    }
    const lineCount = document.lines.length;
    if(parsed.start > lineCount) {
        throw new ReferenceResolveError(
            "Line " + parsed.start + " is past the end of " + document.path + ", which has " + lineCount + " lines.",
        );
    }
    if(parsed.end == null) {
        return { kind: "block", document: document, line: parsed.start };
    }
    return { kind: "range", document: document, start: parsed.start, end: Math.min(parsed.end, lineCount) };
}

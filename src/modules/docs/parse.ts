export interface Heading {
    level: number;          // 1~6
    line: number;           // 제목 줄
    end: number;            // 절의 끝 줄(하위 절 포함)
    blockEnd: number;       // 블록의 끝 줄(다음 제목 앞)
    text: string;           // 원문 제목 글
    title: string;          // 인라인 마크다운을 걷은 글(자르지 않은 것)
    anchor: string;         // GitHub 앵커, 중복이면 -1 · -2
    parent: number | null;  // 조상 제목의 headings 안 위치
}

export interface DocsDocument {
    path: string;           // 루트 기준, "/" 구분
    title: string | null;   // §3 문서 제목
    titleIndex: number | null; // 문서 제목인 제목의 위치(개요에서 뺀다)
    lines: string[];
    totalBytes: number;
    headings: Heading[];
    bytesOf(start: number, end: number): number;   // 줄 start~end(1부터, 양끝 포함)의 바이트, 줄마다 LF 하나를 센다
}

const FENCE_OPENING = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSING = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const HEADING_LINE = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*$/;
const FRONT_MATTER_DELIMITER = /^---[ \t]*$/;
const FRONT_MATTER_TITLE = /^title:[ \t]*(.*?)[ \t]*$/;

/** 제목 글의 인라인 마크다운(이미지 · 링크 · HTML 태그 · 강조 · 코드)을 걷는다. */
export function stripInlineMarkdown(text: string): string {
    let result = text;
    result = result.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
    result = result.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
    result = result.replace(/<[^>]+>/g, "");
    result = result.replace(/\*\*|__|~~|`|\*/g, "");
    result = result.replace(/\s+/g, " ");
    return result.trim();
}

/** GitHub 앵커 규칙의 슬러그(중복 번호 없음): 소문자, 글자 · 숫자 · `_` · `-` 만 남기고 공백은 `-`. */
export function makeSlug(text: string): string {
    let slug = "";
    for(const character of stripInlineMarkdown(text).normalize("NFC").toLowerCase()) {
        if(/[\p{L}\p{M}\p{N}_-]/u.test(character) == true) {
            slug += character;
        }
        else if(character == " ") {
            slug += "-";
        }
    }
    return slug;
}

/** 문서 안에서 같은 슬러그가 또 나오면 `-1` · `-2` 를 붙이는 앵커 생성기. 제목을 문서 순서대로 넣는다. */
export function createAnchorMaker(): (text: string) => string {
    const seen = new Map<string, number>();
    return (text: string): string => {
        const slug = makeSlug(text);
        const count = seen.get(slug) ?? 0;
        seen.set(slug, count + 1);
        if(count == 0) {
            return slug;
        }
        return slug + "-" + count;
    };
}

function stripQuotes(value: string): string {
    const quoted = /^(["'])(.*)\1$/.exec(value);
    if(quoted == null) {
        return value;
    }
    return quoted[2];
}

/**
 * 마크다운 한 파일을 읽어 줄 · 제목 · 크기를 만든다(§3). BOM 은 떼고 CRLF 는 LF 로 본다.
 * 줄 번호는 1부터, 파일 끝 줄바꿈 뒤의 빈 줄은 세지 않는다.
 */
export function parseDocument(path: string, rawText: string): DocsDocument {
    const text = rawText.replace(/^﻿/, "").replace(/\r\n/g, "\n");
    const lines = text.split("\n");
    if(lines[lines.length - 1] == "") {
        lines.pop();
    }
    const prefixBytes = [0];
    for(const line of lines) {
        prefixBytes.push(prefixBytes[prefixBytes.length - 1] + Buffer.byteLength(line) + 1);
    }

    // front matter: 1행이 --- 이고 닫는 --- 가 있을 때만. 닫는 줄이 없으면 front matter 가 아니다.
    let scanStart = 0;
    let frontMatterTitle: string | null = null;
    if(lines.length > 0 && FRONT_MATTER_DELIMITER.test(lines[0]) == true) {
        for(let index = 1; index < lines.length; index++) {
            if(FRONT_MATTER_DELIMITER.test(lines[index]) == false) {
                continue;
            }
            scanStart = index + 1;
            for(let inner = 1; inner < index; inner++) {
                const titleMatch = FRONT_MATTER_TITLE.exec(lines[inner]);
                if(titleMatch == null) {
                    continue;
                }
                const value = stripQuotes(titleMatch[1]);
                if(value != "") {
                    frontMatterTitle = value;
                }
                break;
            }
            break;
        }
    }

    const headings: Heading[] = [];
    const makeAnchor = createAnchorMaker();
    const openAncestors: number[] = [];   // 아직 닫히지 않은 절의 headings 위치, 단계가 올라가는 순서
    let fenceCharacter: string | null = null;
    let fenceLength = 0;
    for(let index = scanStart; index < lines.length; index++) {
        const line = lines[index];
        if(fenceCharacter != null) {
            const closing = FENCE_CLOSING.exec(line);
            if(closing != null && closing[1][0] == fenceCharacter && closing[1].length >= fenceLength) {
                fenceCharacter = null;
            }
            continue;
        }
        const opening = FENCE_OPENING.exec(line);
        if(opening != null) {
            // 같은 줄에 ` 가 또 있으면 인라인 코드이지 울타리가 아니다
            const isInlineCode = opening[1][0] == "`" && opening[2].includes("`") == true;
            if(isInlineCode == false) {
                fenceCharacter = opening[1][0];
                fenceLength = opening[1].length;
                continue;
            }
        }
        const match = HEADING_LINE.exec(line);
        if(match == null) {
            continue;
        }
        const headingText = match[2].replace(/[ \t]+#+$/, "");
        const level = match[1].length;
        const lineNumber = index + 1;

        while(openAncestors.length > 0 && headings[openAncestors[openAncestors.length - 1]].level >= level) {
            const closed = headings[openAncestors.pop() as number];
            closed.end = lineNumber - 1;
        }
        let parent: number | null = null;
        if(openAncestors.length > 0) {
            parent = openAncestors[openAncestors.length - 1];
        }
        if(headings.length > 0) {
            headings[headings.length - 1].blockEnd = lineNumber - 1;
        }
        headings.push({
            level: level,
            line: lineNumber,
            end: lines.length,
            blockEnd: lines.length,
            text: headingText,
            title: stripInlineMarkdown(headingText),
            anchor: makeAnchor(headingText),
            parent: parent,
        });
        openAncestors.push(headings.length - 1);
    }

    let titleIndex: number | null = null;
    let title = frontMatterTitle;
    if(headings.length > 0 && headings[0].level == 1) {
        titleIndex = 0;
        title = headings[0].title;
        if(title == "") {
            title = frontMatterTitle;
        }
    }

    return {
        path: path,
        title: title,
        titleIndex: titleIndex,
        lines: lines,
        totalBytes: prefixBytes[lines.length],
        headings: headings,
        bytesOf: (start: number, end: number): number => prefixBytes[end] - prefixBytes[start - 1],
    };
}

export interface Block {
    start: number;                  // 블록의 첫 줄(제목 줄, 머리말이면 1)
    end: number;                    // 블록의 끝 줄
    headingIndex: number | null;    // 블록의 제목 위치, 첫 제목 앞의 머리말이면 null
}

/** `line` 이 든 블록: 그 줄 이전의 마지막 제목부터 다음 제목 앞까지, 첫 제목 앞이면 머리말. */
export function blockAt(document: DocsDocument, line: number): Block {
    const headings = document.headings;
    let low = 0;
    let high = headings.length - 1;
    let found = -1;
    while(low <= high) {
        const middle = (low + high) >> 1;
        if(headings[middle].line <= line) {
            found = middle;
            low = middle + 1;
        }
        else {
            high = middle - 1;
        }
    }
    if(found < 0) {
        let end = document.lines.length;
        if(headings.length > 0) {
            end = headings[0].line - 1;
        }
        return { start: 1, end: end, headingIndex: null };
    }
    return { start: headings[found].line, end: headings[found].blockEnd, headingIndex: found };
}

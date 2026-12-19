import { createHash } from "node:crypto";
import { TITLE_MAX_CHARS } from "./limits";
import { headingChain, truncateChars } from "./format";
import { stripInlineMarkdown, type DocsDocument } from "./parse";

export const INTRO_LABEL = "(intro)";

/** 기록에 남기는 블록 한 개: 같은 블록인지 알아보는 열쇠와, 본문이 바뀌었는지 보는 해시. 본문은 남기지 않는다. */
export interface BlockRecord {
    key: string;    // 제목 줄(`## 3. 보안`), 첫 제목 앞 머리말은 ""
    hash: string;   // 제목 줄 다음부터 블록 끝까지 본문의 해시(8자)
}

/** 지금 파일의 블록: 기록 + 줄 범위 */
export interface DocumentBlock extends BlockRecord {
    start: number;                  // 블록의 첫 줄
    end: number;                    // 블록의 끝 줄
    headingIndex: number | null;    // 블록의 제목 위치, 머리말이면 null
}

export interface DocumentBlocks {
    blocks: DocumentBlock[];
    /** 기록한 꼴(`encodeBlocks`)의 해시: 같은 블록 목록이면 같다 */
    hash: string;
}

function shortHash(text: string, length: number): string {
    return createHash("sha1").update(text).digest("base64url").slice(0, length);
}

function hashLines(document: DocsDocument, start: number, end: number): string {
    return shortHash(document.lines.slice(start - 1, end).join("\n"), 8);
}

function isBlank(document: DocsDocument, start: number, end: number): boolean {
    for(let line = start; line <= end; line += 1) {
        if(document.lines[line - 1].trim() != "") {
            return false;
        }
    }
    return true;
}

/** DB 의 blocks 칸에 들어가는 글: `[{"h":"### 3.3 Pipes","x":"k3f9a2Zq"},…]` */
export function encodeBlocks(blocks: BlockRecord[]): string {
    return JSON.stringify(blocks.map((block) => ({ h: block.key, x: block.hash })));
}

export function decodeBlocks(text: string): BlockRecord[] {
    const parsed = JSON.parse(text) as Array<{ h: string; x: string }>;
    return parsed.map((entry) => ({ key: entry.h, hash: entry.x }));
}

export function hashBlocks(blocks: BlockRecord[]): string {
    return shortHash(encodeBlocks(blocks), 16);
}

/**
 * 문서의 블록 목록: search 와 같은 블록이다(제목 줄부터 다음 제목 앞까지, 비어 있지 않은 머리말 포함).
 * 열쇠는 `#` 개수와 제목 글이라, 제목 뒤 공백이나 닫는 `#` 이 달라도 같은 블록이다.
 */
export function listBlocks(document: DocsDocument): DocumentBlocks {
    const blocks: DocumentBlock[] = [];
    const headings = document.headings;
    let introEnd = document.lines.length;
    if(headings.length > 0) {
        introEnd = headings[0].line - 1;
    }
    if(introEnd >= 1 && isBlank(document, 1, introEnd) == false) {
        blocks.push({ key: "", hash: hashLines(document, 1, introEnd), start: 1, end: introEnd, headingIndex: null });
    }
    for(let index = 0; index < headings.length; index += 1) {
        const heading = headings[index];
        blocks.push({
            key: "#".repeat(heading.level) + " " + heading.text,
            hash: hashLines(document, heading.line + 1, heading.blockEnd),
            start: heading.line,
            end: heading.blockEnd,
            headingIndex: index,
        });
    }
    return { blocks: blocks, hash: hashBlocks(blocks) };
}

/** 지금 문서의 블록 라벨: `## 3. 설치 › ### 3.3 Pipes`, 머리말은 `(intro)` */
export function labelOfBlock(document: DocsDocument, block: DocumentBlock): string {
    if(block.headingIndex == null) {
        return INTRO_LABEL;
    }
    return headingChain(document, block.headingIndex);
}

const KEY_PATTERN = /^(#{1,6}) (.*)$/;

function keyLevel(block: BlockRecord): number {
    const match = KEY_PATTERN.exec(block.key);
    if(match == null) {
        return 0;
    }
    return match[1].length;
}

function keyLabel(block: BlockRecord): string {
    const match = KEY_PATTERN.exec(block.key);
    if(match == null) {
        return INTRO_LABEL;
    }
    return match[1] + " " + truncateChars(stripInlineMarkdown(match[2]), TITLE_MAX_CHARS);
}

/**
 * 기록된 블록(본문도 줄 범위도 없다)의 라벨. 열쇠의 `#` 개수로 조상을 찾아 `labelOfBlock` 과 같은 꼴을 만든다:
 * 문서 제목(첫 제목이 `#` 한 개일 때 그 제목)은 조상에서 뺀다.
 */
export function labelOfRecord(blocks: BlockRecord[], index: number): string {
    if(blocks[index].key == "") {
        return INTRO_LABEL;
    }
    let titleIndex = -1;
    for(let position = 0; position < blocks.length; position += 1) {
        if(blocks[position].key == "") {
            continue;
        }
        if(keyLevel(blocks[position]) == 1) {
            titleIndex = position;
        }
        break;
    }

    const labels = [keyLabel(blocks[index])];
    let level = keyLevel(blocks[index]);
    for(let position = index - 1; position >= 0 && level > 1; position -= 1) {
        const ancestorLevel = keyLevel(blocks[position]);
        if(ancestorLevel == 0 || ancestorLevel >= level) {
            continue;
        }
        level = ancestorLevel;
        if(position != titleIndex) {
            labels.unshift(keyLabel(blocks[position]));
        }
    }
    return labels.join(" › ");
}

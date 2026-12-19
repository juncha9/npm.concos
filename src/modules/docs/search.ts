import { EXCERPT_BYTES, SEARCH_LIMIT_DEFAULT } from "./limits";
import { compareText } from "./helpers";
import type { DocsDocument } from "./parse";
import type { Library } from "./library";
import { errorResult, formatSize, headingChain, pluralize, textResult, truncateChars } from "./format";
import type { ToolResult } from "./format";

const INTRO_TITLE = "(intro)";
const ELLIPSIS = "…";
const ELLIPSIS_BYTES = Buffer.byteLength(ELLIPSIS);
const QUERY_ECHO_MAX_CHARS = 80;
const WORD_CHARACTERS = /[a-z0-9_]/;
const BM25_K1 = 1.2;
const BM25_B = 0.75;

interface SearchTerm {
    text: string;
    /** 검색어에 쓴 그대로의 글. 따옴표 구절은 따옴표를 붙인다(0건 안내에 보인다) */
    display: string;
    /** true: 영문 · 숫자 · `_` 로만 된 낱말 — 낱말 앞머리에서만 맞는다 */
    wordStart: boolean;
}

interface SearchMatch {
    document: DocsDocument;
    start: number;
    end: number;
    /** 조상 제목 줄 + 그 제목 줄, 예 `## 4. 갱신 › ### 4.2 refresh token 회전`. 머리말 블록은 `(intro)` */
    label: string;
    bytes: number;
    /** 낱말마다 블록 자신의 글(제목 줄 + 본문)에서 맞은 횟수. 검색어의 낱말 순서와 같다 */
    termCounts: number[];
    /** 낱말마다 이 블록에 있는지(조상 제목 포함). 모두 true 여야 결과이고, 아니면 0건 안내의 후보 */
    present: boolean[];
    presentCount: number;
    /** termCounts 의 합. 결과 행에 `N hits` 로 보인다 */
    hits: number;
    /** 조상 제목까지 합친 제목에 든 낱말 수 */
    titleHits: number;
    /** BM25 점수(IDF 없음). 이번 검색이 훑은 블록의 평균 크기를 알아야 해서 모은 뒤에 채운다 */
    score: number;
    /** 블록 본문 줄의 시작 줄(제목 줄 다음) */
    bodyStart: number;
}

function normalize(text: string): string {
    return text.normalize("NFC").toLowerCase();
}

/** 공백으로 나누되 `"..."` 로 감싼 것은 한 낱말로 둔다. 같은 낱말은 하나로 센다. */
function parseTerms(query: string): SearchTerm[] {
    const terms: SearchTerm[] = [];
    const seen = new Set<string>();
    let index = 0;
    while(index < query.length) {
        if(/\s/.test(query[index]) == true) {
            index += 1;
            continue;
        }
        let token = "";
        let quoted = false;
        if(query[index] == "\"") {
            quoted = true;
            const closing = query.indexOf("\"", index + 1);
            const end = closing == -1 ? query.length : closing;
            token = query.slice(index + 1, end);
            index = end + 1;
        }
        else {
            let end = index;
            while(end < query.length && /\s/.test(query[end]) == false) {
                end += 1;
            }
            token = query.slice(index, end);
            index = end;
        }
        const text = normalize(token).trim();
        if(text == "" || seen.has(text) == true) {
            continue;
        }
        seen.add(text);
        const display = quoted == true ? `"${token.trim()}"` : token;
        terms.push({ text, display, wordStart: /^[a-z0-9_]+$/.test(text) });
    }
    return terms;
}

/** `from` 이후 처음 맞은 자리. 맞는 곳이 없으면 -1. `lowered` 는 normalize 를 거친 글이다. */
function findTerm(lowered: string, term: SearchTerm, from: number): number {
    let position = lowered.indexOf(term.text, from);
    while(position != -1) {
        if(term.wordStart == false) {
            return position;
        }
        if(position == 0 || WORD_CHARACTERS.test(lowered[position - 1]) == false) {
            return position;
        }
        position = lowered.indexOf(term.text, position + 1);
    }
    return -1;
}

function countTerm(lowered: string, term: SearchTerm): number {
    let count = 0;
    let position = findTerm(lowered, term, 0);
    while(position != -1) {
        count += 1;
        position = findTerm(lowered, term, position + term.text.length);
    }
    return count;
}

/** 제목 위치 `index` 와 그 조상들(문서 제목은 뺀다)을 오래된 순으로 준다 */
function chainIndices(document: DocsDocument, index: number): number[] {
    const chain: number[] = [];
    let current: number | null = index;
    while(current != null) {
        if(current == index || current != document.titleIndex) {
            chain.unshift(current);
        }
        current = document.headings[current].parent;
    }
    return chain;
}

function isBlank(document: DocsDocument, start: number, end: number): boolean {
    for(let line = start; line <= end; line += 1) {
        if(document.lines[line - 1].trim() != "") {
            return false;
        }
    }
    return true;
}

function matchBlock(
    document: DocsDocument,
    start: number,
    end: number,
    chainText: string,
    label: string,
    bodyStart: number,
    terms: SearchTerm[]
): SearchMatch | null {
    const chainLowered = normalize(chainText);
    const counts = new Array<number>(terms.length).fill(0);
    for(let line = start; line <= end; line += 1) {
        const lowered = normalize(document.lines[line - 1]);
        for(let termIndex = 0; termIndex < terms.length; termIndex += 1) {
            counts[termIndex] += countTerm(lowered, terms[termIndex]);
        }
    }

    let titleHits = 0;
    let hits = 0;
    let presentCount = 0;
    const present: boolean[] = [];
    for(let termIndex = 0; termIndex < terms.length; termIndex += 1) {
        const inChain = findTerm(chainLowered, terms[termIndex], 0) != -1;
        const isPresent = inChain == true || counts[termIndex] > 0;
        present.push(isPresent);
        if(isPresent == true) {
            presentCount += 1;
        }
        if(inChain == true) {
            titleHits += 1;
        }
        hits += counts[termIndex];
    }
    if(presentCount == 0) {
        return null;
    }
    return { document, start, end, label, bytes: document.bytesOf(start, end), termCounts: counts, present, presentCount, hits, titleHits, score: 0, bodyStart };
}

/** 맞은 블록들과, 훑은 블록 전체의 평균 크기(BM25 의 avgLen) */
function collectMatches(documents: DocsDocument[], terms: SearchTerm[]): { matches: SearchMatch[]; averageBytes: number } {
    const matches: SearchMatch[] = [];
    let scannedBytes = 0;
    let scannedBlocks = 0;
    for(const document of documents) {
        const headings = document.headings;
        const introEnd = headings.length == 0 ? document.lines.length : headings[0].line - 1;
        if(introEnd >= 1 && isBlank(document, 1, introEnd) == false) {
            scannedBytes += document.bytesOf(1, introEnd);
            scannedBlocks += 1;
            const introMatch = matchBlock(document, 1, introEnd, "", INTRO_TITLE, 1, terms);
            if(introMatch != null) {
                matches.push(introMatch);
            }
        }
        for(let index = 0; index < headings.length; index += 1) {
            const heading = headings[index];
            scannedBytes += document.bytesOf(heading.line, heading.blockEnd);
            scannedBlocks += 1;
            const chainText = chainIndices(document, index).map((position) => document.headings[position].title).join("\n");
            const label = headingChain(document, index);
            const match = matchBlock(document, heading.line, heading.blockEnd, chainText, label, heading.line + 1, terms);
            if(match != null) {
                matches.push(match);
            }
        }
    }
    return { matches, averageBytes: scannedBlocks == 0 ? 1 : scannedBytes / scannedBlocks };
}

/**
 * 낱말마다 tf·(k1+1) / (tf + k1·(1 − b + b·len/avgLen)) 를 더한다(IDF 는 넣지 않는다: 모든 낱말이 든 블록만 남아 차이가 거의 없다).
 * tf 가 포화되므로 흔한 낱말이 많이 든 큰 블록이 짧고 정확한 블록 위로 오지 못한다.
 */
function scoreMatch(match: SearchMatch, averageBytes: number): number {
    const lengthFactor = 1 - BM25_B + BM25_B * (match.bytes / averageBytes);
    let score = 0;
    for(const termCount of match.termCounts) {
        score += (termCount * (BM25_K1 + 1)) / (termCount + BM25_K1 * lengthFactor);
    }
    return score;
}

function compareMatches(left: SearchMatch, right: SearchMatch): number {
    if(left.titleHits != right.titleHits) {
        return right.titleHits - left.titleHits;
    }
    if(left.score != right.score) {
        return right.score - left.score;
    }
    const byPath = compareText(left.document.path, right.document.path);
    if(byPath != 0) {
        return byPath;
    }
    return left.start - right.start;
}

/** 본문에서 처음 맞은 자리를 가운데 두고 EXCERPT_BYTES 안쪽으로 자른 한 줄 */
function buildExcerpt(match: SearchMatch, terms: SearchTerm[]): string {
    const bodyLines = match.document.lines.slice(match.bodyStart - 1, match.end);
    const body = bodyLines.join(" ").normalize("NFC").replace(/\s+/g, " ").trim();
    if(body == "") {
        return "";
    }

    const lowered = body.toLowerCase();
    let matchIndex = -1;
    let matchLength = 0;
    for(const term of terms) {
        const position = findTerm(lowered, term, 0);
        if(position != -1 && (matchIndex == -1 || position < matchIndex)) {
            matchIndex = position;
            matchLength = term.text.length;
        }
    }
    if(matchIndex == -1) {
        matchIndex = 0;
        matchLength = 0;
    }

    // EXCERPT_BYTES 안에 드는 글자 수는 EXCERPT_BYTES 를 넘지 않으므로, 맞은 자리 둘레만 잘라 글자 단위로 다룬다
    let windowStart = Math.max(0, matchIndex - EXCERPT_BYTES);
    let windowEnd = Math.min(body.length, matchIndex + matchLength + EXCERPT_BYTES);
    if(windowStart > 0 && /[\uDC00-\uDFFF]/.test(body[windowStart]) == true) {
        windowStart += 1;
    }
    if(windowEnd < body.length && /[\uD800-\uDBFF]/.test(body[windowEnd - 1]) == true) {
        windowEnd -= 1;
    }
    const characters = Array.from(body.slice(windowStart, windowEnd));
    const matchOffset = Array.from(body.slice(windowStart, matchIndex)).length;
    const matchCharacters = Math.max(1, Array.from(body.slice(matchIndex, matchIndex + matchLength)).length);

    const budget = EXCERPT_BYTES - ELLIPSIS_BYTES * 2;
    let left = matchOffset;
    let right = Math.min(characters.length, matchOffset + matchCharacters);
    let used = 0;
    for(let position = left; position < right; position += 1) {
        const size = Buffer.byteLength(characters[position]);
        if(used + size > budget) {
            right = position;
            break;
        }
        used += size;
    }
    let canGrowLeft = true;
    let canGrowRight = true;
    while(canGrowLeft == true || canGrowRight == true) {
        if(canGrowLeft == true) {
            if(left > 0 && used + Buffer.byteLength(characters[left - 1]) <= budget) {
                left -= 1;
                used += Buffer.byteLength(characters[left]);
            }
            else {
                canGrowLeft = false;
            }
        }
        if(canGrowRight == true) {
            if(right < characters.length && used + Buffer.byteLength(characters[right]) <= budget) {
                used += Buffer.byteLength(characters[right]);
                right += 1;
            }
            else {
                canGrowRight = false;
            }
        }
    }

    let excerpt = characters.slice(left, right).join("").trim();
    if(windowStart > 0 || left > 0) {
        excerpt = ELLIPSIS + excerpt;
    }
    if(windowEnd < body.length || right < characters.length) {
        excerpt = excerpt + ELLIPSIS;
    }
    return excerpt;
}

function formatResultRow(match: SearchMatch, terms: SearchTerm[]): string {
    const hitLabel = match.hits == 0 ? "heading only" : `${match.hits} ${match.hits == 1 ? "hit" : "hits"}`;
    let row = `${match.document.path}:${match.start}-${match.end} · ${match.label} · ${formatSize(match.bytes)} · ${hitLabel}`;
    const excerpt = buildExcerpt(match, terms);
    if(excerpt != "") {
        row += `\n  ${excerpt}`;
    }
    return row;
}

/**
 * 모든 낱말이 든 블록이 없을 때(낱말 둘 이상): 낱말마다 맞는 블록 수와, 가장 많은 낱말이 든 블록 최대 3개(`missing:` 표시)를 보인다.
 * 한 낱말만 든 블록뿐이면 후보는 내지 않는다. 전체가 maxBytes 를 넘지 않도록 후보 행부터 줄인다.
 */
function describeZeroResult(
    summary: string,
    scope: string,
    terms: SearchTerm[],
    candidates: SearchMatch[],
    averageBytes: number,
    maxBytes: number
): string {
    const counts = terms.map((_term, termIndex) => candidates.filter((candidate) => candidate.present[termIndex] == true).length);
    const perWordEntries = terms.map((term, termIndex) => `${term.display} ${counts[termIndex]}`);
    let perWord = perWordEntries.join(" · ");
    const perWordBudget = Math.floor(maxBytes / 2);
    if(Buffer.byteLength(perWord) > perWordBudget) {
        let kept = perWordEntries.length;
        while(kept > 1 && Buffer.byteLength(perWordEntries.slice(0, kept).join(" · ") + " · …") > perWordBudget) {
            kept -= 1;
        }
        perWord = perWordEntries.slice(0, kept).join(" · ") + " · …";
    }

    const lines = [summary, `No block${scope} contains every word. Blocks per word: ${perWord}`];
    const closing = "Search with fewer words, e.g. the rarest ones.";
    let used = Buffer.byteLength(lines.join("\n")) + 1 + Buffer.byteLength(closing) + 1;

    const best = candidates.reduce((most, candidate) => Math.max(most, candidate.presentCount), 0);
    if(best >= 2) {
        for(const candidate of candidates) {
            candidate.score = scoreMatch(candidate, averageBytes);
        }
        const closest = candidates
            .filter((candidate) => candidate.presentCount >= 2)
            .sort((left, right) => (right.presentCount - left.presentCount) || compareMatches(left, right))
            .slice(0, 3);
        const header = `Closest (${best} of ${terms.length} words):`;
        const rows: string[] = [];
        let rowsUsed = Buffer.byteLength(header) + 1;
        for(const candidate of closest) {
            const missing = terms.filter((_term, termIndex) => candidate.present[termIndex] == false).map((term) => term.display).join(", ");
            const [firstLine, ...rest] = formatResultRow(candidate, terms).split("\n");
            const row = [`${firstLine} · missing: ${missing}`, ...rest].join("\n");
            const rowBytes = Buffer.byteLength(row) + 1;
            if(used + rowsUsed + rowBytes > maxBytes) {
                break;
            }
            rows.push(row);
            rowsUsed += rowBytes;
        }
        if(rows.length > 0) {
            lines.push(header, ...rows);
        }
    }
    lines.push(closing);
    return lines.join("\n");
}

/**
 * §5.4 search — 모든 낱말이 한 블록에 든 블록을 찾는다.
 * `args` 는 서버가 스키마로 확인한 `{ query, prefix?, limit?, offset? }` 이다.
 */
export function runSearch(library: Library, args: Record<string, unknown>, maxBytes: number): ToolResult {
    if(typeof args.query != "string") {
        return errorResult("query is required: words separated by spaces; wrap a phrase in double quotes.");
    }
    const query = args.query;
    const prefix = ((args.prefix as string | undefined) ?? "").replace(/\\/g, "/").replace(/^\.\//, "");
    const limit = (args.limit as number | undefined) ?? SEARCH_LIMIT_DEFAULT;
    const offset = (args.offset as number | undefined) ?? 0;

    const terms = parseTerms(query);
    if(terms.length == 0) {
        return errorResult("Query is empty. Give one or more words; wrap a phrase in double quotes.");
    }

    const documents = library.refresh().filter((document) => document.path.startsWith(prefix));
    // collectMatches 는 낱말이 하나라도 든 블록을 모두 준다. 모든 낱말이 든 것만 결과이고, 나머지는 0건 안내의 후보다.
    const { matches: candidates, averageBytes } = collectMatches(documents, terms);
    const matches = candidates.filter((candidate) => candidate.presentCount == terms.length);
    for(const match of matches) {
        match.score = scoreMatch(match, averageBytes);
    }
    matches.sort(compareMatches);

    const fileCount = new Set(matches.map((match) => match.document.path)).size;
    const echo = JSON.stringify(truncateChars(query.trim(), QUERY_ECHO_MAX_CHARS));
    const summary = `${echo} · ${pluralize(matches.length, "block")} in ${pluralize(fileCount, "file")}`;
    if(matches.length == 0) {
        const scope = prefix == "" ? "" : ` under "${prefix}"`;
        if(terms.length == 1) {
            return textResult(`${summary}\nNo block${scope} contains every word. Try fewer words or a shorter prefix.`);
        }
        return textResult(describeZeroResult(summary, scope, terms, candidates, averageBytes, maxBytes));
    }
    if(offset >= matches.length) {
        return textResult(`${summary}\nOffset ${offset} is past the last result; results end at ${matches.length}.`);
    }

    // 머리 줄에 쪽 범위가 들어가므로, 행을 담을 수 있는 만큼 정한 뒤 머리 줄을 붙인다
    const moreReserve = Buffer.byteLength(`More: offset=${matches.length}`) + 1;
    const headerReserve = Buffer.byteLength(`${summary} · ${matches.length}-${matches.length}`) + 1;
    const rows: string[] = [];
    let used = headerReserve + moreReserve;
    const pageEnd = Math.min(matches.length, offset + limit);
    for(let position = offset; position < pageEnd; position += 1) {
        const match = matches[position];
        const row = formatResultRow(match, terms);
        const rowBytes = Buffer.byteLength(row) + 1;
        if(rows.length > 0 && used + rowBytes > maxBytes) {
            break;
        }
        rows.push(row);
        used += rowBytes;
    }

    const shown = rows.length;
    const lines = [`${summary} · ${offset + 1}-${offset + shown}`, ...rows];
    if(offset + shown < matches.length) {
        lines.push(`More: offset=${offset + shown}`);
    }
    return textResult(lines.join("\n"));
}

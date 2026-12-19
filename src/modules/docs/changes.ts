import { compareText } from "./helpers";
import { formatLocalIso } from "./helpers";
import { diffBlocks, type BlockChange } from "./block-diff";
import { labelOfBlock, labelOfRecord, type BlockRecord } from "./blocks";
import { HISTORY_BUSY_MESSAGE, HistoryBusyError, historyToolMessage, type Baseline } from "./history-store";
import type { Library } from "./library";
import type { DocsDocument } from "./parse";
import { byteLength, errorResult, formatSize, pluralize, textResult, type ToolResult } from "./format";
import { normalizePrefix } from "./list";
import { readSince } from "./since";

const SESSION_START_NOTE = "(session start)";
const ACTION_WIDTH = 7;

interface FileReport {
    path: string;
    /** 헤더의 blocks 수에 더하는 블록 수: 바뀐 파일은 보고하는 블록 수, 새 파일 · 지운 파일은 그 파일의 블록 수 */
    blockCount: number;
    /** 파일 한 덩어리 */
    text: string;
    /** 덩어리가 혼자 쪽을 넘칠 때 대신 쓰는 한 줄 */
    foldedText: string;
}

function blockLine(change: BlockChange, document: DocsDocument | null, before: BlockRecord[] | null): string {
    if(change.kind == "removed") {
        return "  " + "removed".padEnd(ACTION_WIDTH) + "  " + labelOfRecord(before as BlockRecord[], change.index);
    }
    const block = change.after;
    const current = document as DocsDocument;
    const size = formatSize(current.bytesOf(block.start, block.end));
    return "  " + change.kind.padEnd(ACTION_WIDTH) + "  " + current.path + ":" + block.start + "-" + block.end + " · " + labelOfBlock(current, block) + " · " + size;
}

/** 바뀐 파일마다 보고 한 건. 기준과 같거나 기준에도 지금도 없는 파일은 null. */
function reportFile(library: Library, document: DocsDocument | undefined, path: string, baseline: Baseline | undefined): FileReport | null {
    const history = library.history;
    const hasBaseline = baseline != null && baseline.deleted == false;

    if(document == null) {
        if(baseline == null || hasBaseline == false) {
            return null;
        }
        const text = path + " · removed";
        const count = history.blocksAt(path, baseline.observedMs)?.length ?? 0;
        return { path: path, blockCount: count, text: text, foldedText: text };
    }
    const current = history.currentBlocks(path);
    if(current == null) {
        return null;
    }
    if(baseline == null || hasBaseline == false) {
        const text = path + " · added · " + formatSize(document.totalBytes);
        return { path: path, blockCount: current.blocks.length, text: text, foldedText: text };
    }
    if(baseline.hash == current.hash) {
        return null;
    }

    const before = history.blocksAt(path, baseline.observedMs);
    if(before == null) {
        return null;
    }
    const changes = diffBlocks(before, current.blocks);
    if(changes.length == 0) {
        return null;
    }
    const removedCount = changes.filter((change) => change.kind == "removed").length;
    return {
        path: path,
        blockCount: changes.length,
        text: [path, ...changes.map((change) => blockLine(change, document, before))].join("\n"),
        foldedText: path + " · changed · " + changes.length + " of " + (current.blocks.length + removedCount) + " blocks; outline it",
    };
}

/**
 * `changes` — since(생략하면 서버 시작) 이후 추가 · 변경 · 삭제된 블록.
 * `args` 는 서버가 스키마로 확인한 `{ since?, prefix?, offset? }` 이다.
 * 기준은 history.db 에서 관찰 시각이 since 이하인 마지막 줄이고, 이번 호출의 관찰 시각(As of)을 since 로 넘기면 그 뒤 변경만 나온다.
 */
export function runChanges(library: Library, args: Record<string, unknown>, maxBytes: number): ToolResult {
    const sinceArgument = readSince(args.since);
    if(sinceArgument.ok == false) {
        return sinceArgument.result;
    }
    let prefix = "";
    if(typeof args.prefix == "string") {
        prefix = normalizePrefix(args.prefix);
    }
    let offset = 0;
    if(typeof args.offset == "number") {
        offset = args.offset;
    }

    const documents = library.refresh();
    const failedBefore = unavailableResult(library);
    if(failedBefore != null) {
        return failedBefore;
    }
    let result: ToolResult;
    try {
        result = buildReport(library, documents, { requestedSinceMs: sinceArgument.sinceMs, prefix: prefix, offset: offset, maxBytes: maxBytes });
    }
    catch(error) {
        if(error instanceof HistoryBusyError) {
            return errorResult(HISTORY_BUSY_MESSAGE);
        }
        throw error;
    }
    return unavailableResult(library) ?? result;
}

/** 기록이 꺼져 있으면 그 이유를 알리는 오류 결과 */
function unavailableResult(library: Library): ToolResult | null {
    const status = library.history.status();
    if(status == null) {
        return null;
    }
    return errorResult(historyToolMessage(library.history.file ?? "history.db", status));
}

function buildReport(
    library: Library,
    documents: DocsDocument[],
    request: { requestedSinceMs: number | null; prefix: string; offset: number; maxBytes: number }
): ToolResult {
    const { prefix, offset, maxBytes } = request;
    const history = library.history;
    const asOfMs = history.observedMs ?? Date.now();
    const startedMs = history.startedMs ?? asOfMs;
    const firstMs = history.firstObservedMs() ?? startedMs;

    let sinceMs = startedMs;
    if(request.requestedSinceMs != null) {
        sinceMs = request.requestedSinceMs;
    }
    const notes: string[] = [];
    if(sinceMs < firstMs) {
        sinceMs = firstMs;
        notes.push(`History starts ${formatLocalIso(firstMs)}; earlier edits were not recorded.`);
    }
    let sinceLabel = formatLocalIso(sinceMs);
    if(sinceMs == startedMs) {
        sinceLabel += " " + SESSION_START_NOTE;
    }
    const asOfLine = "As of " + formatLocalIso(asOfMs) + ". Pass this as `since` to see only later changes.";

    const documentByPath = new Map<string, DocsDocument>();
    for(const document of documents) {
        documentByPath.set(document.path, document);
    }
    const baselines = history.baselines(sinceMs);
    const paths = new Set<string>(documentByPath.keys());
    for(const path of baselines.keys()) {
        paths.add(path);
    }
    const reports: FileReport[] = [];
    for(const path of [...paths].filter((candidate) => candidate.startsWith(prefix) == true).sort(compareText)) {
        const report = reportFile(library, documentByPath.get(path), path, baselines.get(path));
        if(report != null) {
            reports.push(report);
        }
    }

    if(reports.length == 0) {
        let scope = "";
        if(prefix != "") {
            scope = ` under "${prefix}"`;
        }
        return textResult([`No changes since ${sinceLabel}${scope}.`, asOfLine, ...notes].join("\n"));
    }

    const totalFiles = reports.length;
    const totalBlocks = reports.reduce((sum, report) => sum + report.blockCount, 0);
    const summary = `Changes since ${sinceLabel} · ${pluralize(totalFiles, "file")} · ${pluralize(totalBlocks, "block")}`;
    if(offset >= totalFiles) {
        return textResult([summary, asOfLine, ...notes, `Offset ${offset} is past the last file; ${pluralize(totalFiles, "file")} changed.`].join("\n"));
    }

    // 머리 줄에 쪽 범위가 들어갈 수 있으므로 가장 긴 꼴로 자리를 잡고, 쪽에 담을 수 있는 만큼 파일을 담는다
    const fixedBytes = byteLength([`${summary} · files ${totalFiles}-${totalFiles}`, asOfLine, ...notes, ""].join("\n")) + 1;
    const moreReserve = byteLength(`More: offset=${totalFiles}`) + 1;
    const chunks: string[] = [];
    let used = fixedBytes;
    for(let position = offset; position < totalFiles; position += 1) {
        const report = reports[position];
        let reserve = 0;
        if(position < totalFiles - 1) {
            reserve = moreReserve;
        }
        let text = report.text;
        if(chunks.length == 0 && used + byteLength(text) + 1 + moreReserve > maxBytes) {
            text = report.foldedText;
        }
        const chunkBytes = byteLength(text) + 1;
        if(chunks.length > 0 && used + chunkBytes + reserve > maxBytes) {
            break;
        }
        chunks.push(text);
        used += chunkBytes;
    }

    const shown = chunks.length;
    let header = summary;
    if(offset > 0 || offset + shown < totalFiles) {
        header += ` · files ${offset + 1}-${offset + shown}`;
    }
    const lines = [header, asOfLine, ...notes, "", ...chunks];
    if(offset + shown < totalFiles) {
        lines.push(`More: offset=${offset + shown}`);
    }
    return textResult(lines.join("\n"));
}

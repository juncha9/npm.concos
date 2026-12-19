import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { compareText } from "./helpers";
import { isInside } from "./helpers";
import { listBlocks, type BlockRecord, type DocumentBlocks } from "./blocks";
import { DELETED_HASH, type Baseline, type HistoryStatus, type HistoryStore, type VersionEntry } from "./history-store";
import { parseDocument, type DocsDocument } from "./parse";

export interface Library {
    readonly root: string;  // 절대 경로(realpath)
    readonly name: string;  // 루트 폴더 이름
    refresh(): DocsDocument[];  // 훑고 바뀐 것만 다시 읽어 경로 순서로 준다
    readonly history: LibraryHistory;   // 파일을 (다시) 읽을 때마다 history.db 에 쌓은 블록 해시 기록
}

/** history.db 의 이 폴더 몫. 기록이 꺼져 있으면 `status()` 가 이유를 준다. */
export interface LibraryHistory {
    /** history.db 경로, 기록을 쓰지 않는 Library 면 null */
    readonly file: string | null;
    /** 첫 refresh 의 관찰 시각(ms). refresh 한 적이 없으면 null */
    readonly startedMs: number | null;
    /** 가장 최근 refresh 의 관찰 시각(ms). 직전보다 늘 1ms 이상 뒤다 */
    readonly observedMs: number | null;
    /** 기록이 꺼졌으면 그 이유(`removed` 는 실행 중에 지워졌다는 뜻), 아니면 null */
    status(): HistoryStatus | null;
    /** 지금 파일의 블록 목록(refresh 가 읽어 둔 것) */
    currentBlocks(path: string): DocumentBlocks | null;
    /** 이 폴더의 가장 이른 기록 시각 */
    firstObservedMs(): number | null;
    /** 파일마다 sinceMs 이하에서 가장 늦은 기록 */
    baselines(sinceMs: number): Map<string, Baseline>;
    blocksAt(path: string, observedMs: number): BlockRecord[] | null;
    /**
     * 세션 시작 뒤 내용이 바뀌었거나 생기거나 지워진 파일의 수(첫 refresh 는 세지 않는다).
     * 마지막 알림이나 `markChangesSeen` 뒤에 바뀐 것이 있을 때만 수를 주고 그 시각부터 다시 센다. 없거나 기록이 꺼졌으면 null.
     */
    takeChangeCount(): number | null;
    /** changes 를 불렀다: 이 시각까지의 변경은 알린 것으로 친다 */
    markChangesSeen(): void;
}

const ALWAYS_EXCLUDED_DIRECTORY = "node_modules";

interface CachedDocument {
    modifiedMs: number;     // statSync 의 mtimeMs
    size: number;           // statSync 의 size(디스크 바이트)
    document: DocsDocument;
    listed: DocumentBlocks | null;  // 기록을 쓰지 않는 Library 면 null
}

export interface ScanLimits {
    maxFiles: number;   // 이만큼 모으면 멈춘다
    maxMs: number;      // 이 시간이 지나면 멈춘다
}

export interface ScanResult {
    paths: string[];        // 루트 기준 "/" 구분 경로, 순서는 보장하지 않는다
    truncated: boolean;     // 한도에 걸려 멈췄다
}

function normalizeExclude(entry: string): string {
    return entry.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
}

/**
 * 루트 아래 md 파일 경로를 훑는다. 이름이 `.` 으로 시작하는 폴더와 node_modules, `exclude`(마디 이름 또는 루트 기준 경로)는
 * 건너뛰고 심볼릭 링크 · junction 은 따라가지 않는다. `limits` 가 있으면 한도에서 멈추고 `truncated` 로 알린다.
 */
export function listMarkdownPaths(root: string, exclude: string[], limits?: ScanLimits): ScanResult {
    const excludedNames = new Set<string>();
    const excludedPaths = new Set<string>();
    for(const entry of exclude) {
        const normalized = normalizeExclude(entry);
        if(normalized == "") {
            continue;
        }
        if(normalized.includes("/") == true) {
            excludedPaths.add(normalized);
        }
        else {
            excludedNames.add(normalized);
        }
    }

    const deadline = Date.now() + (limits?.maxMs ?? Number.POSITIVE_INFINITY);
    const found: string[] = [];
    let truncated = false;
    const isOverLimit = (): boolean => limits != null && (found.length >= limits.maxFiles || Date.now() > deadline);

    const walk = (absoluteDirectory: string, relativePrefix: string): void => {
        if(isOverLimit() == true) {
            truncated = true;
            return;
        }
        let entries;
        try {
            entries = readdirSync(absoluteDirectory, { withFileTypes: true });
        }
        catch {
            return;
        }
        for(const entry of entries) {
            if(truncated == true) {
                return;
            }
            if(entry.isSymbolicLink() == true) {
                continue;
            }
            const relativePath = relativePrefix + entry.name;
            if(excludedNames.has(entry.name) == true || excludedPaths.has(relativePath) == true) {
                continue;
            }
            if(entry.isDirectory() == true) {
                if(entry.name.startsWith(".") == true || entry.name == ALWAYS_EXCLUDED_DIRECTORY) {
                    continue;
                }
                walk(join(absoluteDirectory, entry.name), relativePath + "/");
                continue;
            }
            if(entry.isFile() == true && /\.md$/i.test(entry.name) == true) {
                found.push(relativePath);
                if(isOverLimit() == true) {
                    truncated = true;
                    return;
                }
            }
        }
    };
    walk(root, "");
    return { paths: found, truncated: truncated };
}

/**
 * 루트 아래 md 파일을 부를 때마다 훑어 mtime · 크기가 바뀐 것만 다시 읽는다(§8).
 * 이름이 `.` 으로 시작하는 폴더와 node_modules, `exclude`(마디 이름 또는 루트 기준 경로)는 건너뛰고
 * 심볼릭 링크 · junction 은 따라가지 않는다. 읽는 도중 사라진 파일은 조용히 뺀다.
 * `history` 를 주면 파일을 (다시) 읽을 때마다 블록 해시가 달라진 것만 그 기록(history.db)에 쌓는다.
 * `now` 는 관찰 시각(ms)을 주는 시계이고 시험에서 바꾼다.
 * `sessionStarts` 는 루트(realpath)마다 세션이 시작된 시각이다: 실행 중 새 코드로 갈아탄 서버가 이전 코드의 세션 시작을 이어 받아 changes 의 기본 since 를 유지한다.
 */
export function openLibrary(options: { root: string; exclude: string[]; now?: () => number; history?: HistoryStore; sessionStarts?: Record<string, number> }): Library {
    const root = realpathSync.native(resolve(options.root));
    if(statSync(root).isDirectory() == false) {
        throw new Error("root is not a folder: " + root);
    }
    let name = basename(root);
    if(name == "") {
        name = root;
    }

    const cache = new Map<string, CachedDocument>();
    const store = options.history ?? null;
    const now = options.now ?? Date.now;
    let startedMs: number | null = options.sessionStarts?.[root] ?? null;
    let observedMs: number | null = null;
    const changedAt = new Map<string, number>();          // 첫 refresh 뒤 내용이 바뀐 파일 → 마지막으로 바뀐 것을 본 관찰 시각
    let reportedMs = 0;                                   // 마지막 알림이나 changes 호출의 관찰 시각
    let lastHashes: Map<string, string> | null = null;    // 경로마다 history.db 에 마지막으로 적은 blocks_hash
    const unrecorded = new Map<string, VersionEntry>();   // 쓰지 못한 판: 파일이 그대로여도(캐시에 걸려도) 다음 refresh 에서 다시 쓴다

    function refresh(): DocsDocument[] {
        let stamp = now();
        if(observedMs != null && stamp <= observedMs) {
            stamp = observedMs + 1;
        }
        observedMs = stamp;
        if(startedMs == null) {
            startedMs = stamp;
        }

        const pending: VersionEntry[] = [];
        const isFirstRefresh = lastHashes == null;
        if(store != null && lastHashes == null) {
            try {
                lastHashes = store.lastHashes(root);
            }
            catch {
                lastHashes = new Map<string, string>();     // 잠금에 막혔다: 모두 보내도 append 가 이미 있는 줄은 거른다
            }
        }
        const noteVersion = (path: string, listed: DocumentBlocks): void => {
            if(lastHashes == null || lastHashes.get(path) == listed.hash) {
                return;
            }
            lastHashes.set(path, listed.hash);
            if(isFirstRefresh == false) {
                changedAt.set(path, stamp);
            }
            pending.push({ path: path, observedMs: stamp, blocks: listed.blocks, hash: listed.hash });
        };
        const noteDeleted = (path: string): void => {
            if(lastHashes == null) {
                return;
            }
            const last = lastHashes.get(path);
            if(last == null || last == DELETED_HASH) {
                return;
            }
            lastHashes.set(path, DELETED_HASH);
            if(isFirstRefresh == false) {
                changedAt.set(path, stamp);
            }
            pending.push({ path: path, observedMs: stamp, blocks: null, hash: DELETED_HASH });
        };

        const documents: DocsDocument[] = [];
        const seen = new Set<string>();
        for(const path of listMarkdownPaths(root, options.exclude).paths.sort(compareText)) {
            const absolutePath = join(root, path);
            let modifiedMs: number;
            let size: number;
            try {
                const stats = statSync(absolutePath);
                modifiedMs = stats.mtimeMs;
                size = stats.size;
            }
            catch {
                continue;
            }

            const cached = cache.get(path);
            if(cached != null && cached.modifiedMs == modifiedMs && cached.size == size) {
                seen.add(path);
                documents.push(cached.document);
                continue;
            }

            let document: DocsDocument;
            try {
                // 링크를 통해 루트 밖을 가리키는 파일은 읽지 않는다
                if(isInside(root, realpathSync.native(absolutePath)) == false) {
                    continue;
                }
                document = parseDocument(path, readFileSync(absolutePath, "utf8"));
            }
            catch {
                continue;
            }
            let listed: DocumentBlocks | null = null;
            if(store != null) {
                listed = listBlocks(document);
                noteVersion(path, listed);
            }
            cache.set(path, { modifiedMs: modifiedMs, size: size, document: document, listed: listed });
            seen.add(path);
            documents.push(document);
        }
        for(const path of [...cache.keys()]) {
            if(seen.has(path) == false) {
                cache.delete(path);
                noteDeleted(path);
            }
        }
        if(isFirstRefresh == true && lastHashes != null) {
            // 서버가 꺼져 있는 사이에 사라진 파일
            for(const path of [...lastHashes.keys()]) {
                if(seen.has(path) == false) {
                    noteDeleted(path);
                }
            }
        }
        if(store != null) {
            for(const entry of pending) {
                unrecorded.set(entry.path, entry);
            }
            if(store.status() != null) {
                unrecorded.clear();
            }
            else if(unrecorded.size > 0 && store.append(root, [...unrecorded.values()]) == true) {
                unrecorded.clear();
            }
        }
        return documents;
    }

    const history: LibraryHistory = {
        file: store?.file ?? null,
        get startedMs(): number | null {
            return startedMs;
        },
        get observedMs(): number | null {
            return observedMs;
        },
        status(): HistoryStatus | null {
            if(store == null) {
                return { reason: "history is not enabled", removed: false };
            }
            return store.status();
        },
        currentBlocks(path: string): DocumentBlocks | null {
            return cache.get(path)?.listed ?? null;
        },
        firstObservedMs(): number | null {
            return store?.firstObservedMs(root) ?? null;
        },
        baselines(sinceMs: number): Map<string, Baseline> {
            return store?.baselines(root, sinceMs) ?? new Map<string, Baseline>();
        },
        blocksAt(path: string, at: number): BlockRecord[] | null {
            return store?.blocksAt(root, path, at) ?? null;
        },
        takeChangeCount(): number | null {
            if(store == null || store.status() != null || observedMs == null) {
                return null;
            }
            let isFresh = false;
            for(const changed of changedAt.values()) {
                if(changed > reportedMs) {
                    isFresh = true;
                    break;
                }
            }
            if(isFresh == false) {
                return null;
            }
            reportedMs = observedMs;
            return changedAt.size;
        },
        markChangesSeen(): void {
            reportedMs = observedMs ?? reportedMs;
        },
    };

    return { root: root, name: name, refresh: refresh, history: history };
}

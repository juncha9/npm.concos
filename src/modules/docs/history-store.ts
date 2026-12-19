import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { decodeBlocks, encodeBlocks, type BlockRecord } from "./blocks";

/** history.db 의 스키마 버전. 모르는 버전이면 기록을 읽지도 쓰지도 않는다. */
export const HISTORY_SCHEMA_VERSION = "1";
/** 마지막 줄은 두고, 이보다 오래된 줄은 열 때 지운다 */
export const HISTORY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** DatabaseSync 는 기다리는 동안 이벤트 루프를 막으므로 서버의 종료 마감(2초)보다 짧아야 한다 */
export const HISTORY_BUSY_TIMEOUT_MS = 1000;
/** 지움 줄(blocks 가 NULL)의 blocks_hash */
export const DELETED_HASH = "-";

export const HISTORY_REMOVED_MESSAGE = "History was removed. Open a new session to start a new one.";
export const HISTORY_BUSY_MESSAGE = "History is busy right now; try again in a moment.";

/**
 * 기록(history.db)이 놓이는 파일. 놓는 자리를 정하는 곳은 여기 하나다.
 * `home` 은 LIBRIAN_HOME, `root` 는 문서 폴더의 realpath.
 */
export function resolveHistoryFile(home: string, root: string): string {
    void root;
    return join(home, "history.db");
}

/** 한 파일의 한 시점: `blocks` 가 null 이면 그 시점에 파일이 없었다 */
export interface VersionEntry {
    path: string;
    observedMs: number;
    blocks: BlockRecord[] | null;
    hash: string;
}

/** (root, path) 마다 기준 시각 이하에서 가장 늦은 줄 */
export interface Baseline {
    observedMs: number;
    hash: string;
    deleted: boolean;
}

/** 기록을 더 쓸 수 없는 이유. 한 번 이렇게 되면 프로세스가 끝날 때까지 꺼진 채다. */
export interface HistoryStatus {
    reason: string;
    /** 실행 중에 history.db 가 지워졌다(Uninstall · 사용자가 지움). 다시 만들지 않는다. */
    removed: boolean;
}

/** 읽는 도중 다른 연결이 잠금을 쥐고 있었다. 기록은 꺼지지 않았으니 잠시 뒤 다시 하면 된다. */
export class HistoryBusyError extends Error {
    constructor() {
        super(HISTORY_BUSY_MESSAGE);
    }
}

export interface HistoryStore {
    readonly file: string;
    /** 꺼졌으면 그 이유, 아니면 null */
    status(): HistoryStatus | null;
    /**
     * 문제가 생겼을 때 stderr 에 쓸 한 줄을 받는다: 기록이 꺼질 때 한 번, 쓰기가 잠금에 막혔을 때 프로세스당 한 번.
     * 열 때 이미 꺼졌던 것은 받지 않으니 `status()` 로 본다.
     */
    onTrouble(listener: (line: string) => void): void;
    /** (root, path) 마다 마지막 줄의 blocks_hash(지움 줄은 DELETED_HASH). 잠금에 막히면 HistoryBusyError */
    lastHashes(root: string): Map<string, string>;
    /**
     * 직전 줄과 해시가 다른 것만 한 트랜잭션으로 더한다. 다른 프로세스가 먼저 같은 내용을 적었어도 한 줄이다.
     * 쓰지 못했으면 false(잠금에 막혔거나 꺼졌다): 부른 쪽이 다음에 다시 보낸다.
     */
    append(root: string, entries: VersionEntry[]): boolean;
    /** root 의 가장 이른 기록 시각. 잠금에 막히면 HistoryBusyError */
    firstObservedMs(root: string): number | null;
    baselines(root: string, sinceMs: number): Map<string, Baseline>;
    blocksAt(root: string, path: string, observedMs: number): BlockRecord[] | null;
    /** 그 뒤로는 꺼진 것으로 본다. 서버를 끝낼 때 새 쓰기를 막으려고 부른다. */
    close(): void;
}

/** 한 줄로 쓰는 stderr 안내 */
export function describeHistoryTrouble(file: string, status: HistoryStatus): string {
    if(status.removed == true) {
        return "librian: history.db was removed; changes is off for this session. Open a new session to start a new history.";
    }
    return `librian: history is unavailable: ${status.reason}; changes is off. Delete ${file} to start over.`;
}

/** changes 가 돌려주는 오류 글 */
export function historyToolMessage(file: string, status: HistoryStatus): string {
    if(status.removed == true) {
        return HISTORY_REMOVED_MESSAGE;
    }
    return `History is unavailable: ${status.reason}. Delete ${file} to start over.`;
}

let sqliteModule: typeof import("node:sqlite") | null = null;

/**
 * node:sqlite 는 처음 쓸 때 읽는다. 일부 Node 22 에서는 읽을 때 ExperimentalWarning 이 stderr 에 찍혀서,
 * 읽는 동안만 그 경고를 걸러 낸다(다른 경고는 그대로 지나간다).
 */
function loadSqlite(): typeof import("node:sqlite") {
    if(sqliteModule != null) {
        return sqliteModule;
    }
    const originalEmitWarning = process.emitWarning;
    process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
        const text = typeof warning == "string" ? warning : warning.message;
        if(/sqlite/i.test(text) == true) {
            return;
        }
        return (originalEmitWarning as (...args: unknown[]) => void).call(process, warning, ...rest);
    }) as typeof process.emitWarning;
    try {
        sqliteModule = process.getBuiltinModule("node:sqlite");
    }
    finally {
        process.emitWarning = originalEmitWarning;
    }
    return sqliteModule;
}

function describeError(error: unknown): string {
    if(error instanceof Error) {
        return error.message;
    }
    return String(error);
}

/** SQLITE_BUSY(5) · SQLITE_LOCKED(6): 다른 연결의 잠금 때문에 기다리다 포기했다 */
function isBusyError(error: unknown): boolean {
    if((error instanceof Error) == false) {
        return false;
    }
    const code = (error as { errcode?: number }).errcode;
    if(typeof code == "number" && ((code & 0xff) == 5 || (code & 0xff) == 6)) {
        return true;
    }
    return /database is locked|database table is locked|busy/i.test((error as Error).message);
}

/**
 * history.db 를 만들고 연다. 열지 못해도 던지지 않고 `status()` 로 알린다. 파일은 여기서만 만든다.
 * `create` 가 false 이면 파일이 없을 때 만들지 않고 지워진 것으로 본다(`removed`): 실행 중 새 코드로 갈아탄 서버가 쓴다.
 * 연결은 쓰기 · 읽기마다 열고 바로 닫는다: Windows 는 열려 있는 파일을 지우지 못하는데, 세션이 떠 있는 동안에도 Uninstall 이 지울 수 있어야 한다.
 * `now` 는 보존 기간을 셈할 때 쓰는 시계다.
 */
export function openHistoryStore(file: string, now: () => number = Date.now, options: { create?: boolean } = {}): HistoryStore {
    let status: HistoryStatus | null = null;
    let hasWarnedBusy = false;
    const listeners: Array<(line: string) => void> = [];

    function say(line: string): void {
        for(const listener of listeners) {
            listener(line);
        }
    }

    function disable(reason: string, removed: boolean): void {
        if(status != null) {
            return;
        }
        status = { reason: reason, removed: removed };
        say(describeHistoryTrouble(file, status));
    }

    // 만들기: 파일이 없으면 만들고 스키마 버전 1 로 맞춘다. 보존 기간이 지난 줄을 지운다.
    if(options.create == false && existsSync(file) == false) {
        status = { reason: "history.db is gone", removed: true };
    }
    else {
        try {
            mkdirSync(dirname(file), { recursive: true });
            const opened = new (loadSqlite().DatabaseSync)(file);
            try {
                opened.exec(`PRAGMA busy_timeout=${HISTORY_BUSY_TIMEOUT_MS}`);
                opened.exec("PRAGMA journal_mode=WAL");
                opened.exec("CREATE TABLE IF NOT EXISTS meta (key text PRIMARY KEY, value text)");
                const knownVersion = opened.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get() as { value: string } | undefined;
                if(knownVersion != null && knownVersion.value != HISTORY_SCHEMA_VERSION) {
                    throw new Error(`unknown history schema version ${knownVersion.value}`);
                }
                opened.exec(`CREATE TABLE IF NOT EXISTS file_version (
                    root        text    NOT NULL,
                    path        text    NOT NULL,
                    observed_at integer NOT NULL,
                    blocks_hash text    NOT NULL,
                    blocks      text,
                    CONSTRAINT pk_file_version PRIMARY KEY (root, path, observed_at)
                )`);
                opened.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('schema_version', ?)").run(HISTORY_SCHEMA_VERSION);
                opened.prepare(`DELETE FROM file_version
                    WHERE observed_at < ?
                      AND observed_at < (SELECT MAX(newer.observed_at) FROM file_version newer WHERE newer.root = file_version.root AND newer.path = file_version.path)`)
                    .run(now() - HISTORY_RETENTION_MS);
            }
            finally {
                opened.close();
            }
        }
        catch(error) {
            status = { reason: describeError(error), removed: false };
        }
    }

    /** 연결 하나를 열어 일을 하고 닫는다. 잠금에 막히면 HistoryBusyError, 그 밖의 실패는 기록을 끈 뒤 같은 오류를 던진다. */
    function use<T>(work: (opened: DatabaseSync) => T): T {
        if(status != null) {
            throw new Error(status.reason);
        }
        if(existsSync(file) == false) {
            disable("history.db is gone", true);
            throw new Error("history.db is gone");
        }
        let opened: DatabaseSync | null = null;
        try {
            opened = new (loadSqlite().DatabaseSync)(file);
            opened.exec(`PRAGMA busy_timeout=${HISTORY_BUSY_TIMEOUT_MS}`);
            return work(opened);
        }
        catch(error) {
            if(isBusyError(error) == true) {
                throw new HistoryBusyError();
            }
            disable(describeError(error), false);
            throw error;
        }
        finally {
            try {
                opened?.close();
            }
            catch {
                // 닫다 실패해도 할 일은 끝났다
            }
        }
    }

    /** 읽기: 꺼졌으면 fallback, 잠금에 막히면 HistoryBusyError */
    function read<T>(fallback: T, work: (opened: DatabaseSync) => T): T {
        if(status != null) {
            return fallback;
        }
        try {
            return use(work);
        }
        catch(error) {
            if(error instanceof HistoryBusyError) {
                throw error;
            }
            return fallback;
        }
    }

    function readBaselines(root: string, sinceMs: number): Map<string, Baseline> {
        return read(new Map<string, Baseline>(), (opened) => {
            const rows = opened.prepare(`SELECT v.path AS path, v.observed_at AS observed_at, v.blocks_hash AS blocks_hash, v.blocks IS NULL AS deleted
                FROM file_version v
                JOIN (SELECT path, MAX(observed_at) AS at FROM file_version WHERE root = ? AND observed_at <= ? GROUP BY path) latest
                  ON latest.path = v.path AND latest.at = v.observed_at
                WHERE v.root = ?`).all(root, sinceMs, root) as Array<{ path: string; observed_at: number; blocks_hash: string; deleted: number }>;
            const result = new Map<string, Baseline>();
            for(const row of rows) {
                result.set(row.path, { observedMs: row.observed_at, hash: row.blocks_hash, deleted: row.deleted != 0 });
            }
            return result;
        });
    }

    return {
        file: file,
        status: () => status,
        onTrouble(listener: (line: string) => void): void {
            listeners.push(listener);
        },
        lastHashes(root: string): Map<string, string> {
            const result = new Map<string, string>();
            for(const [path, baseline] of readBaselines(root, Number.MAX_SAFE_INTEGER)) {
                result.set(path, baseline.hash);
            }
            return result;
        },
        append(root: string, entries: VersionEntry[]): boolean {
            if(entries.length == 0) {
                return true;
            }
            try {
                use((opened) => {
                    const selectLast = opened.prepare("SELECT blocks_hash FROM file_version WHERE root = ? AND path = ? ORDER BY observed_at DESC LIMIT 1");
                    const insert = opened.prepare("INSERT INTO file_version (root, path, observed_at, blocks_hash, blocks) VALUES (?, ?, ?, ?, ?) ON CONFLICT (root, path, observed_at) DO NOTHING");
                    opened.exec("BEGIN IMMEDIATE");
                    try {
                        for(const entry of entries) {
                            const last = selectLast.get(root, entry.path) as { blocks_hash: string } | undefined;
                            if(last != null && last.blocks_hash == entry.hash) {
                                continue;
                            }
                            let blocksText: string | null = null;
                            if(entry.blocks != null) {
                                blocksText = encodeBlocks(entry.blocks);
                            }
                            insert.run(root, entry.path, entry.observedMs, entry.hash, blocksText);
                        }
                        opened.exec("COMMIT");
                    }
                    catch(error) {
                        try {
                            opened.exec("ROLLBACK");
                        }
                        catch {
                            // 시작하지 못한 트랜잭션이면 되돌릴 것이 없다
                        }
                        throw error;
                    }
                });
                return true;
            }
            catch(error) {
                if(error instanceof HistoryBusyError && hasWarnedBusy == false) {
                    hasWarnedBusy = true;
                    say("librian: history.db is locked by another process; the change will be recorded on a later round.");
                }
                return false;
            }
        },
        firstObservedMs(root: string): number | null {
            return read(null, (opened) => {
                const row = opened.prepare("SELECT MIN(observed_at) AS first FROM file_version WHERE root = ?").get(root) as { first: number | null };
                return row.first;
            });
        },
        baselines: readBaselines,
        blocksAt(root: string, path: string, observedMs: number): BlockRecord[] | null {
            return read(null, (opened) => {
                const row = opened.prepare("SELECT blocks FROM file_version WHERE root = ? AND path = ? AND observed_at = ?").get(root, path, observedMs) as { blocks: string | null } | undefined;
                if(row == null || row.blocks == null) {
                    return null;
                }
                return decodeBlocks(row.blocks);
            });
        },
        close(): void {
            if(status == null) {
                status = { reason: "the history was closed", removed: false };
            }
        },
    };
}

const sharedStores = new Map<string, HistoryStore>();

/** 같은 파일은 프로세스 안에서 한 번만 연다(카탈로그의 여러 항목이 한 history.db 를 나눠 쓴다). */
export function sharedHistoryStore(file: string, options: { create?: boolean } = {}): HistoryStore {
    let store = sharedStores.get(file);
    if(store == null) {
        store = openHistoryStore(file, Date.now, options);
        sharedStores.set(file, store);
    }
    return store;
}

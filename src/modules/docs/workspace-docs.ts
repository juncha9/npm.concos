import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ConcosSettings } from "../server/contracts";
import { canonicalPathKey, discoverWorkspaceDocs } from "../workspace/conventions";
import type { ResolvedDocsLibrary } from "../workspace/conventions";
import { checkFolder as checkDocsFolder } from "./folder-check";
import type { FolderCheck } from "./folder-check";
import { openHistoryStore } from "./history-store";
import type { HistoryStore } from "./history-store";
import { openLibrary } from "./library";
import type { Library } from "./library";

export interface OpenedDocsLibrary {
    readonly config: ResolvedDocsLibrary;
    readonly library: Library;
    readonly maxBytes: number;
}

export interface OpenedWorkspaceDocs {
    readonly workspacePath: string;
    readonly libraries: OpenedDocsLibrary[];
}

interface CachedLibraryEntry {
    readonly canonicalKey: string;
    readonly excludeKey: string;
    readonly root: string;
    readonly history: HistoryStore;
    readonly library: Library;
}

function historyDbPath(dataDirectory: string, canonicalKey: string): string {
    const hash = crypto.createHash("sha256").update(canonicalKey).digest("hex").slice(0, 16);
    return path.join(dataDirectory, "docs-history", `${hash}.db`);
}

function makeExcludeKey(exclude: string[]): string {
    return [...exclude].sort().join("\0");
}

/**
 * Caches opened `Library` + `HistoryStore` instances keyed by canonical folder path so multiple
 * MCP sessions sharing the same docs folder reuse one index and one SQLite history database.
 */
export class WorkspaceDocsManager {
    private readonly cache = new Map<string, CachedLibraryEntry>();

    constructor(
        private readonly dataDirectory: string,
        private readonly now: () => number = Date.now,
    ) {}

    resolveForWorkspace(workspacePath: string, settings: ConcosSettings): OpenedWorkspaceDocs {
        const discovered = discoverWorkspaceDocs(workspacePath, settings);
        const opened: OpenedDocsLibrary[] = [];

        for(const config of discovered) {
            if(config.available == false) {
                continue;
            }
            const entry = this.getOrOpen(config.root, config.exclude);
            if(entry == null) {
                continue;
            }
            opened.push({
                config: config,
                library: entry.library,
                maxBytes: config.maxBytes,
            });
        }

        return {
            workspacePath: path.resolve(workspacePath),
            libraries: opened,
        };
    }

    checkFolder(root: string, exclude: string[] = []): FolderCheck {
        return checkDocsFolder(root, exclude);
    }

    close(): void {
        for(const entry of this.cache.values()) {
            try {
                entry.history.close();
            }
            catch {
                // ignore close errors during daemon shutdown
            }
        }
        this.cache.clear();
    }

    get cachedCount(): number {
        return this.cache.size;
    }

    private getOrOpen(root: string, exclude: string[]): CachedLibraryEntry | null {
        const canonicalKey = canonicalPathKey(root);
        const excludeKey = makeExcludeKey(exclude);
        const existing = this.cache.get(canonicalKey);
        if(existing != null && existing.excludeKey == excludeKey) {
            return existing;
        }
        if(existing != null) {
            try {
                existing.history.close();
            }
            catch {
                // ignore
            }
            this.cache.delete(canonicalKey);
        }

        try {
            const historyDir = path.join(this.dataDirectory, "docs-history");
            fs.mkdirSync(historyDir, { recursive: true });
            const dbFile = historyDbPath(this.dataDirectory, canonicalKey);
            const history = openHistoryStore(dbFile, this.now, { create: true });
            const library = openLibrary({
                root: root,
                exclude: exclude,
                now: this.now,
                history: history,
            });
            const entry: CachedLibraryEntry = {
                canonicalKey: canonicalKey,
                excludeKey: excludeKey,
                root: root,
                history: history,
                library: library,
            };
            this.cache.set(canonicalKey, entry);
            return entry;
        }
        catch {
            return null;
        }
    }
}

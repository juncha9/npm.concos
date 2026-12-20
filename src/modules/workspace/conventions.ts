import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ConcosSettings, DocsFolderConfig, WorkspaceProfile } from "../server/contracts";

export const DEFAULT_DOCS_MAX_BYTES = 24 * 1024;
export const MIN_DOCS_MAX_BYTES = 1024;
const ENTRY_NAME_PATTERN = /^[a-z][a-z0-9_]{0,23}$/;
const FORBIDDEN_SECRET_SEGMENTS = new Set([".creds", ".credentials", ".git"]);
const ENV_TEMPLATE_NAMES = new Set([".env.example", ".env.sample", ".env.template"]);

export type DocsLibrarySource = "auto-sibling" | "auto-child" | "concos-json" | "workspace" | "shared";

export interface ResolvedDocsLibrary {
    name: string;
    root: string;
    source: DocsLibrarySource;
    exclude: string[];
    maxBytes: number;
    available: boolean;
    fileCount?: number;
}

export interface WorkspaceInspection {
    workspacePath: string;
    projectName: string;
    hasConcosJson: boolean;
    concosJsonError: string | null;
    docs: ResolvedDocsLibrary[];
    secrets: {
        hasCredsDir: boolean;
        hasEnvFile: boolean;
        gitignoreWarnings: string[];
    };
}

export interface ConcosJsonDocsFolder {
    name?: string;
    path: string;
    exclude?: string[];
    maxBytes?: number;
}

export interface ConcosJsonConfig {
    docs?: {
        autoDetect?: boolean;
        folders?: ConcosJsonDocsFolder[];
        exclude?: string[];
    };
}

export interface ConcosJsonReadResult {
    exists: boolean;
    config: ConcosJsonConfig | null;
    error: string | null;
}

export function canonicalPathKey(targetPath: string): string {
    let resolved = path.resolve(targetPath);
    try {
        resolved = fs.realpathSync(resolved);
    }
    catch {
        // Path may not exist yet; fall back to lexical resolution.
    }
    if(process.platform == "win32") {
        return resolved.toLowerCase();
    }
    return resolved;
}

function isSamePath(left: string, right: string): boolean {
    const leftResolved = path.resolve(left);
    const rightResolved = path.resolve(right);
    if(process.platform == "win32") {
        return leftResolved.toLowerCase() == rightResolved.toLowerCase();
    }
    return leftResolved == rightResolved;
}

export function isHomeOrDriveRoot(folderPath: string): boolean {
    const resolved = path.resolve(folderPath);
    return isSamePath(resolved, os.homedir()) || isSamePath(resolved, path.parse(resolved).root);
}

/**
 * Security invariant: home directory, drive root, dot-prefixed folders (`.creds`, `.credentials`,
 * `.git`, etc.), and symlinks pointing to any dot-prefixed or secret folder are never allowed as docs.
 */
export function isForbiddenDocsFolder(folderPath: string): boolean {
    const resolved = path.resolve(folderPath);
    if(isHomeOrDriveRoot(resolved) == true) {
        return true;
    }
    const baseName = path.basename(resolved);
    if(baseName.startsWith(".") == true) {
        return true;
    }
    const segments = resolved.split(/[\\/]+/).map((segment) => segment.toLowerCase());
    for(const segment of segments) {
        if(FORBIDDEN_SECRET_SEGMENTS.has(segment) == true) {
            return true;
        }
    }

    try {
        const lstat = fs.lstatSync(resolved);
        const realPath = fs.realpathSync(resolved);
        if(isHomeOrDriveRoot(realPath) == true) {
            return true;
        }
        const realBase = path.basename(realPath);
        if(realBase.startsWith(".") == true) {
            return true;
        }
        const realSegments = realPath.split(/[\\/]+/).map((segment) => segment.toLowerCase());
        for(const segment of realSegments) {
            if(FORBIDDEN_SECRET_SEGMENTS.has(segment) == true) {
                return true;
            }
        }
        if(lstat.isSymbolicLink() == true && realBase.startsWith(".") == true) {
            return true;
        }
    }
    catch {
        // Non-existent path: lexical checks above still apply.
    }
    return false;
}

export function checkEntryName(name: string): string | null {
    const trimmed = name.trim();
    if(ENTRY_NAME_PATTERN.test(trimmed) == false) {
        return "Docs library name must match /^[a-z][a-z0-9_]{0,23}$/ (lowercase letters, digits, underscores, starting with a letter).";
    }
    return null;
}

export function defaultEntryName(rootPath: string, taken: Iterable<string> = []): string {
    const used = new Set<string>(taken);
    let base = path.basename(path.resolve(rootPath));
    if(base.toLowerCase().endsWith(".docs") == true) {
        base = base.slice(0, -5);
    }
    let normalized = base
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
    if(normalized == "" || /^[a-z]/.test(normalized) == false) {
        normalized = normalized == "" ? "docs" : `d_${normalized}`;
    }
    normalized = normalized.slice(0, 24).replace(/_+$/g, "");
    if(normalized == "") {
        normalized = "docs";
    }

    if(used.has(normalized) == false) {
        return normalized;
    }
    for(let suffix = 2; suffix < 1000; suffix += 1) {
        const tag = `_${suffix}`;
        const candidate = `${normalized.slice(0, Math.max(1, 24 - tag.length))}${tag}`;
        if(used.has(candidate) == false) {
            return candidate;
        }
    }
    return `docs_${Date.now().toString(36).slice(-8)}`;
}

function clampMaxBytes(value: unknown): number {
    if(typeof value != "number" || Number.isFinite(value) == false) {
        return DEFAULT_DOCS_MAX_BYTES;
    }
    return Math.max(MIN_DOCS_MAX_BYTES, Math.floor(value));
}

function sanitizeExcludeList(raw: unknown): string[] {
    if(Array.isArray(raw) == false) {
        return [];
    }
    return raw
        .filter((item): item is string => typeof item == "string")
        .map((item) => item.trim())
        .filter((item) => item != "");
}

function mergeExcludes(...lists: (string[] | undefined)[]): string[] {
    const merged: string[] = [];
    const seen = new Set<string>();
    for(const list of lists) {
        if(list == null) {
            continue;
        }
        for(const item of list) {
            const trimmed = item.trim();
            if(trimmed != "" && seen.has(trimmed) == false) {
                seen.add(trimmed);
                merged.push(trimmed);
            }
        }
    }
    return merged;
}

/**
 * Reads optional `<workspace>/.concos.json` (read-only docs metadata only).
 */
export function readConcosJson(workspacePath: string): ConcosJsonReadResult {
    const filePath = path.join(path.resolve(workspacePath), ".concos.json");
    if(fs.existsSync(filePath) == false) {
        return { exists: false, config: null, error: null };
    }
    try {
        const raw = fs.readFileSync(filePath, "utf8");
        const parsed: unknown = JSON.parse(raw);
        if(typeof parsed != "object" || parsed == null || Array.isArray(parsed) == true) {
            return { exists: true, config: null, error: ".concos.json must be a JSON object." };
        }
        const root = parsed as Record<string, unknown>;
        if(root.docs == null) {
            return { exists: true, config: {}, error: null };
        }
        if(typeof root.docs != "object" || Array.isArray(root.docs) == true) {
            return { exists: true, config: null, error: ".concos.json \"docs\" must be an object." };
        }
        const docsObj = root.docs as Record<string, unknown>;
        const autoDetect = typeof docsObj.autoDetect == "boolean" ? docsObj.autoDetect : undefined;
        const exclude = sanitizeExcludeList(docsObj.exclude);
        const folders: ConcosJsonDocsFolder[] = [];
        if(Array.isArray(docsObj.folders) == true) {
            for(const entry of docsObj.folders) {
                if(typeof entry != "object" || entry == null || Array.isArray(entry) == true) {
                    continue;
                }
                const record = entry as Record<string, unknown>;
                if(typeof record.path != "string" || record.path.trim() == "") {
                    continue;
                }
                folders.push({
                    name: typeof record.name == "string" && record.name.trim() != "" ? record.name.trim() : undefined,
                    path: record.path.trim(),
                    exclude: sanitizeExcludeList(record.exclude),
                    maxBytes: typeof record.maxBytes == "number" ? record.maxBytes : undefined,
                });
            }
        }
        return {
            exists: true,
            config: {
                docs: {
                    autoDetect: autoDetect,
                    folders: folders,
                    exclude: exclude,
                },
            },
            error: null,
        };
    }
    catch(ex) {
        const message = ex instanceof Error ? ex.message : String(ex);
        return { exists: true, config: null, error: `Invalid .concos.json: ${message}` };
    }
}

function isExistingDirectory(folderPath: string): boolean {
    try {
        return fs.statSync(folderPath).isDirectory() == true;
    }
    catch {
        return false;
    }
}

function findWorkspaceProfile(workspacePath: string, settings: ConcosSettings): WorkspaceProfile | null {
    const targetKey = canonicalPathKey(workspacePath);
    for(const profile of settings.workspaces ?? []) {
        if(canonicalPathKey(profile.workspacePath) == targetKey) {
            return profile;
        }
    }
    return null;
}

/**
 * Discovers all docs libraries for `workspacePath` in official priority order:
 *  1) `../<workspace-name>.docs` (`auto-sibling`) and `./*.docs` (`auto-child`)
 *  2) `<workspace>/.concos.json` (`concos-json`)
 *  3) `settings.workspaces` (`workspace`)
 *  4) `settings.sharedDocs` (`shared`)
 * Deduplicates by canonical realpath and enforces forbidden-folder security invariants.
 */
export function discoverWorkspaceDocs(workspacePath: string, settings: ConcosSettings): ResolvedDocsLibrary[] {
    const resolvedWorkspace = path.resolve(workspacePath);
    const profile = findWorkspaceProfile(resolvedWorkspace, settings);
    const concosJson = readConcosJson(resolvedWorkspace);
    const autoDetect = (profile?.autoDetectDocs ?? true) && (concosJson.config?.docs?.autoDetect ?? true);
    const sharedAutoExcludes = mergeExcludes(profile?.docsExclude, concosJson.config?.docs?.exclude);

    const results: ResolvedDocsLibrary[] = [];
    const seenRoots = new Set<string>();
    const takenNames = new Set<string>();

    const tryAdd = (input: {
        preferredName?: string;
        root: string;
        source: DocsLibrarySource;
        exclude?: string[];
        maxBytes?: number;
        requireExisting: boolean;
    }): void => {
        const resolvedRoot = path.resolve(input.root);
        if(isForbiddenDocsFolder(resolvedRoot) == true) {
            return;
        }
        const available = isExistingDirectory(resolvedRoot);
        if(input.requireExisting == true && available == false) {
            return;
        }
        const canonicalKey = canonicalPathKey(resolvedRoot);
        if(seenRoots.has(canonicalKey) == true) {
            return;
        }
        seenRoots.add(canonicalKey);

        let name: string;
        if(input.preferredName != null && checkEntryName(input.preferredName) == null && takenNames.has(input.preferredName) == false) {
            name = input.preferredName;
        }
        else {
            name = defaultEntryName(resolvedRoot, takenNames);
        }
        takenNames.add(name);

        results.push({
            name: name,
            root: resolvedRoot,
            source: input.source,
            exclude: mergeExcludes(input.exclude),
            maxBytes: clampMaxBytes(input.maxBytes),
            available: available,
        });
    };

    // (1) Official *.docs auto-detection
    if(autoDetect == true && isExistingDirectory(resolvedWorkspace) == true) {
        const workspaceBase = path.basename(resolvedWorkspace);
        const siblingDocs = path.join(path.dirname(resolvedWorkspace), `${workspaceBase}.docs`);
        tryAdd({
            root: siblingDocs,
            source: "auto-sibling",
            exclude: sharedAutoExcludes,
            requireExisting: true,
        });

        try {
            const entries = fs.readdirSync(resolvedWorkspace, { withFileTypes: true });
            const childDocsNames = entries
                .filter((entry) => entry.name.toLowerCase().endsWith(".docs") && entry.name.startsWith(".") == false)
                .map((entry) => entry.name)
                .sort((left, right) => left.toLowerCase().localeCompare(right.toLowerCase()));
            for(const name of childDocsNames) {
                const candidate = path.join(resolvedWorkspace, name);
                tryAdd({
                    root: candidate,
                    source: "auto-child",
                    exclude: sharedAutoExcludes,
                    requireExisting: true,
                });
            }
        }
        catch {
            // Unreadable workspace directory: skip child scan.
        }
    }

    // (2) .concos.json docs.folders
    for(const folder of concosJson.config?.docs?.folders ?? []) {
        const resolvedRoot = path.isAbsolute(folder.path)
            ? folder.path
            : path.resolve(resolvedWorkspace, folder.path);
        tryAdd({
            preferredName: folder.name,
            root: resolvedRoot,
            source: "concos-json",
            exclude: mergeExcludes(concosJson.config?.docs?.exclude, folder.exclude),
            maxBytes: folder.maxBytes,
            requireExisting: false,
        });
    }

    // (3) settings.workspaces profile docs
    for(const entry of profile?.docs ?? []) {
        const resolvedRoot = path.isAbsolute(entry.root)
            ? entry.root
            : path.resolve(resolvedWorkspace, entry.root);
        tryAdd({
            preferredName: entry.name,
            root: resolvedRoot,
            source: "workspace",
            exclude: mergeExcludes(profile?.docsExclude, entry.exclude),
            maxBytes: entry.maxBytes,
            requireExisting: false,
        });
    }

    // (4) settings.sharedDocs
    for(const entry of (settings.sharedDocs ?? []) as DocsFolderConfig[]) {
        tryAdd({
            preferredName: entry.name,
            root: entry.root,
            source: "shared",
            exclude: entry.exclude,
            maxBytes: entry.maxBytes,
            requireExisting: false,
        });
    }

    return results;
}

function hasEnvFiles(workspacePath: string): boolean {
    try {
        const entries = fs.readdirSync(workspacePath, { withFileTypes: true });
        for(const entry of entries) {
            if(entry.isFile() == false) {
                continue;
            }
            const lower = entry.name.toLowerCase();
            if(lower == ".env" || (lower.startsWith(".env.") == true && ENV_TEMPLATE_NAMES.has(lower) == false)) {
                return true;
            }
        }
    }
    catch {
        // ignore
    }
    return false;
}

/** The folder and its parents up to the root of the git repository it is in; empty outside a repository. */
function foldersUpToRepositoryRoot(workspacePath: string): string[] {
    const folders: string[] = [];
    let current = workspacePath;
    while(true) {
        folders.push(current);
        // a file instead of a folder in a worktree or submodule
        if(fs.existsSync(path.join(current, ".git")) == true) {
            return folders;
        }
        const parent = path.dirname(current);
        if(parent == current) {
            return [];
        }
        current = parent;
    }
}

/** Patterns of every `.gitignore` in `folders`; null when there is none. */
function gitignoreLines(folders: string[]): string[] | null {
    let lines: string[] | null = null;
    for(const folder of folders) {
        let text: string;
        try {
            text = fs.readFileSync(path.join(folder, ".gitignore"), "utf8");
        }
        catch {
            continue;
        }
        const patterns = text
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line != "" && line.startsWith("#") == false && line.startsWith("!") == false);
        lines = [...(lines ?? []), ...patterns];
    }
    return lines;
}

function matchesCredsIgnore(lines: string[], dirName: ".creds" | ".credentials"): boolean {
    const normalized = lines.map((line) => line.replace(/^\/+/, "").replace(/\/+$/, ""));
    return normalized.some((line) => line == dirName || line == `${dirName}/*` || line == `**/${dirName}`);
}

function matchesEnvIgnore(lines: string[]): boolean {
    const normalized = lines.map((line) => line.replace(/^\/+/, ""));
    return normalized.some((line) => line == ".env" || line == ".env*" || line == ".env.*" || line == "**/.env" || line == "**/.env*");
}

/**
 * Inspects a workspace for its resolved docs libraries, `.concos.json` health, and `.creds`/`.env`
 * `.gitignore` coverage warnings. A folder outside any git repository, such as one that only holds
 * several projects, gets no warnings: nothing in it can be committed from there.
 */
export function inspectWorkspace(workspacePath: string, settings: ConcosSettings): WorkspaceInspection {
    const resolvedWorkspace = path.resolve(workspacePath);
    const projectName = path.basename(resolvedWorkspace) || resolvedWorkspace;
    const concosJson = readConcosJson(resolvedWorkspace);
    const docs = discoverWorkspaceDocs(resolvedWorkspace, settings);

    const hasCreds = isExistingDirectory(path.join(resolvedWorkspace, ".creds"));
    const hasCredentials = isExistingDirectory(path.join(resolvedWorkspace, ".credentials"));
    const hasCredsDir = hasCreds || hasCredentials;
    const hasEnvFile = hasEnvFiles(resolvedWorkspace);

    const gitignoreWarnings: string[] = [];
    const repositoryFolders = hasCredsDir == true || hasEnvFile == true ? foldersUpToRepositoryRoot(resolvedWorkspace) : [];
    if(repositoryFolders.length > 0) {
        const lines = gitignoreLines(repositoryFolders);
        if(lines == null) {
            if(hasCredsDir == true) {
                gitignoreWarnings.push("No .gitignore found; add .creds/ to .gitignore so secret files are never committed.");
            }
            if(hasEnvFile == true) {
                gitignoreWarnings.push("No .gitignore found; add .env and .env.* to .gitignore so environment secrets are never committed.");
            }
        }
        else {
            if(hasCreds == true && matchesCredsIgnore(lines, ".creds") == false) {
                gitignoreWarnings.push(".creds/ exists but is not listed in .gitignore.");
            }
            if(hasCredentials == true && matchesCredsIgnore(lines, ".credentials") == false) {
                gitignoreWarnings.push(".credentials/ exists but is not listed in .gitignore.");
            }
            if(hasEnvFile == true && matchesEnvIgnore(lines) == false) {
                gitignoreWarnings.push(".env file exists but .env is not listed in .gitignore.");
            }
        }
    }

    return {
        workspacePath: resolvedWorkspace,
        projectName: projectName,
        hasConcosJson: concosJson.exists,
        concosJsonError: concosJson.error,
        docs: docs,
        secrets: {
            hasCredsDir: hasCredsDir,
            hasEnvFile: hasEnvFile,
            gitignoreWarnings: gitignoreWarnings,
        },
    };
}

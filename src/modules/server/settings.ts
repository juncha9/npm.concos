import fs from "node:fs";
import path from "node:path";
import { $logger } from "../../_libs/logger";
import { DEFAULT_SETTINGS } from "./contracts";
import type { ConcosSettings, DocsFolderConfig, WorkspaceProfile } from "./contracts";

export const SETTINGS_FILE_NAME = "settings.json";
const DOCS_NAME_PATTERN = /^[a-z][a-z0-9_]{0,23}$/;
const MIN_DOCS_MAX_BYTES = 1024;

export function settingsFilePath(dataDirectory: string): string {
    return path.join(dataDirectory, SETTINGS_FILE_NAME);
}

function isValidPort(value: unknown): value is number {
    if(typeof value != "number" || Number.isInteger(value) == false) {
        return false;
    }
    return value == 0 || (value >= 1024 && value <= 65535);
}

function cloneDefaultSettings(): ConcosSettings {
    return {
        webUi: { ...DEFAULT_SETTINGS.webUi },
        modules: {
            docs: { ...DEFAULT_SETTINGS.modules.docs },
            secrets: { ...DEFAULT_SETTINGS.modules.secrets },
        },
        workspaces: [],
        sharedDocs: [],
    };
}

function normalizeStringList(raw: unknown): string[] | null {
    if(raw === undefined) {
        return undefined as unknown as string[];
    }
    if(Array.isArray(raw) == false) {
        return null;
    }
    const list: string[] = [];
    for(const item of raw) {
        if(typeof item != "string") {
            return null;
        }
        const trimmed = item.trim();
        if(trimmed != "") {
            list.push(trimmed);
        }
    }
    return list;
}

function normalizeDocsFolderConfig(raw: unknown): DocsFolderConfig | null {
    if(typeof raw != "object" || raw == null || Array.isArray(raw) == true) {
        return null;
    }
    const record = raw as Record<string, unknown>;
    if(typeof record.name != "string" || DOCS_NAME_PATTERN.test(record.name) == false) {
        return null;
    }
    if(typeof record.root != "string" || record.root.trim() == "") {
        return null;
    }
    const config: DocsFolderConfig = {
        name: record.name,
        root: record.root.trim(),
    };
    if(record.exclude !== undefined) {
        const exclude = normalizeStringList(record.exclude);
        if(exclude == null) {
            return null;
        }
        if(exclude.length > 0) {
            config.exclude = exclude;
        }
    }
    if(record.maxBytes !== undefined) {
        if(typeof record.maxBytes != "number" || Number.isInteger(record.maxBytes) == false || record.maxBytes < MIN_DOCS_MAX_BYTES) {
            return null;
        }
        config.maxBytes = record.maxBytes;
    }
    return config;
}

function normalizeWorkspaceProfile(raw: unknown): WorkspaceProfile | null {
    if(typeof raw != "object" || raw == null || Array.isArray(raw) == true) {
        return null;
    }
    const record = raw as Record<string, unknown>;
    if(typeof record.workspacePath != "string" || record.workspacePath.trim() == "") {
        return null;
    }
    const profile: WorkspaceProfile = {
        workspacePath: record.workspacePath.trim(),
    };
    if(record.autoDetectDocs !== undefined) {
        if(typeof record.autoDetectDocs != "boolean") {
            return null;
        }
        profile.autoDetectDocs = record.autoDetectDocs;
    }
    if(record.docs !== undefined) {
        if(Array.isArray(record.docs) == false) {
            return null;
        }
        const docs: DocsFolderConfig[] = [];
        for(const entry of record.docs) {
            const parsed = normalizeDocsFolderConfig(entry);
            if(parsed == null) {
                return null;
            }
            docs.push(parsed);
        }
        profile.docs = docs;
    }
    if(record.docsExclude !== undefined) {
        const docsExclude = normalizeStringList(record.docsExclude);
        if(docsExclude == null) {
            return null;
        }
        if(docsExclude.length > 0) {
            profile.docsExclude = docsExclude;
        }
    }
    return profile;
}

export function normalizeSettings(raw: unknown): ConcosSettings | null {
    if(typeof raw != "object" || raw == null || Array.isArray(raw) == true) {
        return null;
    }
    const root = raw as Record<string, unknown>;
    const defaults = cloneDefaultSettings();

    // webUi
    let enabled = defaults.webUi.enabled;
    let port = defaults.webUi.port;
    if(root.webUi !== undefined && root.webUi !== null) {
        if(typeof root.webUi != "object" || Array.isArray(root.webUi) == true) {
            return null;
        }
        const web = root.webUi as Record<string, unknown>;
        if(web.enabled !== undefined) {
            if(typeof web.enabled != "boolean") {
                return null;
            }
            enabled = web.enabled;
        }
        if(web.port !== undefined) {
            if(isValidPort(web.port) == false) {
                return null;
            }
            port = web.port;
        }
    }

    // modules
    let docsEnabled = defaults.modules.docs.enabled;
    let secretsEnabled = defaults.modules.secrets.enabled;
    if(root.modules !== undefined && root.modules !== null) {
        if(typeof root.modules != "object" || Array.isArray(root.modules) == true) {
            return null;
        }
        const modules = root.modules as Record<string, unknown>;
        if(modules.docs !== undefined && modules.docs !== null) {
            if(typeof modules.docs != "object" || Array.isArray(modules.docs) == true) {
                return null;
            }
            const docs = modules.docs as Record<string, unknown>;
            if(docs.enabled !== undefined) {
                if(typeof docs.enabled != "boolean") {
                    return null;
                }
                docsEnabled = docs.enabled;
            }
        }
        if(modules.secrets !== undefined && modules.secrets !== null) {
            if(typeof modules.secrets != "object" || Array.isArray(modules.secrets) == true) {
                return null;
            }
            const secrets = modules.secrets as Record<string, unknown>;
            if(secrets.enabled !== undefined) {
                if(typeof secrets.enabled != "boolean") {
                    return null;
                }
                secretsEnabled = secrets.enabled;
            }
        }
    }

    // workspaces
    const workspaces: WorkspaceProfile[] = [];
    if(root.workspaces !== undefined && root.workspaces !== null) {
        if(Array.isArray(root.workspaces) == false) {
            return null;
        }
        for(const item of root.workspaces) {
            const profile = normalizeWorkspaceProfile(item);
            if(profile == null) {
                return null;
            }
            workspaces.push(profile);
        }
    }

    // sharedDocs
    const sharedDocs: DocsFolderConfig[] = [];
    if(root.sharedDocs !== undefined && root.sharedDocs !== null) {
        if(Array.isArray(root.sharedDocs) == false) {
            return null;
        }
        for(const item of root.sharedDocs) {
            const folder = normalizeDocsFolderConfig(item);
            if(folder == null) {
                return null;
            }
            sharedDocs.push(folder);
        }
    }

    return {
        webUi: { enabled: enabled, port: port },
        modules: {
            docs: { enabled: docsEnabled },
            secrets: { enabled: secretsEnabled },
        },
        workspaces: workspaces,
        sharedDocs: sharedDocs,
    };
}

/**
 * Loads `<dataDirectory>/settings.json`. Returns DEFAULT_SETTINGS when the file is missing
 * or corrupt without overwriting the corrupt file on disk.
 */
export function loadSettings(dataDirectory: string): ConcosSettings {
    const filePath = settingsFilePath(dataDirectory);
    if(fs.existsSync(filePath) == false) {
        return cloneDefaultSettings();
    }
    try {
        const raw = fs.readFileSync(filePath, "utf8");
        const parsed: unknown = JSON.parse(raw);
        const normalized = normalizeSettings(parsed);
        if(normalized == null) {
            $logger.warn(`invalid concos settings.json at ${filePath}; falling back to defaults`);
            return cloneDefaultSettings();
        }
        return normalized;
    }
    catch(ex) {
        $logger.error(ex, `failed to read concos settings.json at ${filePath}; falling back to defaults`);
        return cloneDefaultSettings();
    }
}

/**
 * Atomically writes `<dataDirectory>/settings.json` with 0o600 permissions on POSIX.
 */
export function saveSettings(dataDirectory: string, settings: Partial<ConcosSettings>): ConcosSettings {
    const normalized = normalizeSettings(settings);
    if(normalized == null) {
        throw new Error("invalid concos settings");
    }
    fs.mkdirSync(dataDirectory, { recursive: true });
    const filePath = settingsFilePath(dataDirectory);
    const temporaryPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
    const body = `${JSON.stringify(normalized, null, 2)}\n`;
    try {
        fs.writeFileSync(temporaryPath, body, { encoding: "utf8", mode: 0o600 });
        if(process.platform != "win32") {
            fs.chmodSync(temporaryPath, 0o600);
        }
        fs.renameSync(temporaryPath, filePath);
        if(process.platform != "win32") {
            fs.chmodSync(filePath, 0o600);
        }
        return normalized;
    }
    catch(ex) {
        fs.rmSync(temporaryPath, { force: true });
        throw ex;
    }
}

import fs from "node:fs";
import path from "node:path";
import { $logger } from "../../_libs/logger";
import { DEFAULT_SETTINGS } from "./contracts";
import type { ConcosSettings } from "./contracts";

export const SETTINGS_FILE_NAME = "settings.json";

export function settingsFilePath(dataDirectory: string): string {
    return path.join(dataDirectory, SETTINGS_FILE_NAME);
}

function isValidPort(value: unknown): value is number {
    if(typeof value != "number" || Number.isInteger(value) == false) {
        return false;
    }
    return value == 0 || (value >= 1024 && value <= 65535);
}

export function normalizeSettings(raw: unknown): ConcosSettings | null {
    if(typeof raw != "object" || raw == null || Array.isArray(raw) == true) {
        return null;
    }
    const root = raw as Record<string, unknown>;
    const webUi = root.webUi;
    if(webUi == null) {
        return { webUi: { ...DEFAULT_SETTINGS.webUi } };
    }
    if(typeof webUi != "object" || Array.isArray(webUi) == true) {
        return null;
    }
    const web = webUi as Record<string, unknown>;
    let enabled = DEFAULT_SETTINGS.webUi.enabled;
    if(web.enabled !== undefined) {
        if(typeof web.enabled != "boolean") {
            return null;
        }
        enabled = web.enabled;
    }
    let port = DEFAULT_SETTINGS.webUi.port;
    if(web.port !== undefined) {
        if(isValidPort(web.port) == false) {
            return null;
        }
        port = web.port;
    }
    return { webUi: { enabled: enabled, port: port } };
}

/**
 * Loads `<dataDirectory>/settings.json`. Returns DEFAULT_SETTINGS when the file is missing
 * or corrupt without overwriting the corrupt file on disk.
 */
export function loadSettings(dataDirectory: string): ConcosSettings {
    const filePath = settingsFilePath(dataDirectory);
    if(fs.existsSync(filePath) == false) {
        return { webUi: { ...DEFAULT_SETTINGS.webUi } };
    }
    try {
        const raw = fs.readFileSync(filePath, "utf8");
        const parsed: unknown = JSON.parse(raw);
        const normalized = normalizeSettings(parsed);
        if(normalized == null) {
            $logger.warn(`invalid concos settings.json at ${filePath}; falling back to defaults`);
            return { webUi: { ...DEFAULT_SETTINGS.webUi } };
        }
        return normalized;
    }
    catch(ex) {
        $logger.error(ex, `failed to read concos settings.json at ${filePath}; falling back to defaults`);
        return { webUi: { ...DEFAULT_SETTINGS.webUi } };
    }
}

/**
 * Atomically writes `<dataDirectory>/settings.json` with 0o600 permissions on POSIX.
 */
export function saveSettings(dataDirectory: string, settings: ConcosSettings): ConcosSettings {
    const normalized = normalizeSettings(settings);
    if(normalized == null) {
        throw new Error("invalid concos settings: webUi.enabled must be boolean and webUi.port must be 0 or 1024-65535");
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

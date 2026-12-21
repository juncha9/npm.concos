import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { OFFLINE_AFTER_MS } from "../../_defs";
import { resolveDataDirectory } from "../../_libs/paths";
import { CONCOS_VERSION } from "../../_libs/version";
import { DAILY_BACKUP_MARKER, DATABASE_FILE_NAME } from "../store/database";
import { ensureServerRunning, getServerStatus, restartServer, stopServer } from "../server/lifecycle";
import { PromptBackError } from "./prompter";
import type { Prompter, SelectItem } from "./prompter";
import { fetchLatestVersion, isGlobalInstallation, newer, showSelfUpdate } from "./self-update";
import type { AvailableUpdate, SelfUpdateOptions } from "./self-update";
import { installedShimPath, resolveNativeShim } from "./shim-resolver";

const DAY_MS = 24 * 60 * 60 * 1000;
/** The version shown for a live card no MCP server has reported one for: a session only its hooks keep alive. */
const UNREPORTED = "not reported";

/** How this concos was installed: only a global npm install can update itself from the menu. */
type InstallKind = "global npm install" | "npx" | "npm link" | "checkout";

/** What the Runtime screen shows of the data folder, read without migrating or writing anything. */
export interface RuntimeData {
    folder: string;
    /** Null before any session made the database. */
    database: { bytes: number; schema: number | null } | null;
    /** Day of the newest daily backup, `YYYY-MM-DD`. */
    newestBackup: string | null;
    /** Lines of `wake-failures.log` from the last day. */
    failedWakes: number;
    /** Live sessions on this PC by the concos version their MCP server reported, newest first. */
    sessions: { version: string; count: number }[];
}

export function readRuntimeData(dataDirectory: string, nowMs: number = Date.now()): RuntimeData {
    const data: RuntimeData = { folder: dataDirectory, database: null, newestBackup: null, failedWakes: 0, sessions: [] };
    const databasePath = path.join(dataDirectory, DATABASE_FILE_NAME);
    const databaseFile = fs.statSync(databasePath, { throwIfNoEntry: false });
    if(databaseFile != null) {
        data.database = { bytes: databaseFile.size, schema: null };
        // read-only: opening it the usual way could migrate it or take a backup, which a look must not
        try {
            const database = new DatabaseSync(databasePath, { readOnly: true });
            try {
                data.database.schema = (database.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
                data.sessions = database.prepare(`
                    SELECT COALESCE(concos_version, :unreported) AS version, COUNT(*) AS count
                    FROM agent
                    WHERE is_human = 0 AND left_at IS NULL AND disconnected_at IS NULL AND last_seen_at >= :online_since
                    GROUP BY COALESCE(concos_version, :unreported)
                `).all({ online_since: new Date(nowMs - OFFLINE_AFTER_MS).toISOString(), unreported: UNREPORTED }) as { version: string; count: number }[];
                // newest first; a card no MCP server has reported a version for yet goes last
                data.sessions.sort((left, right) => {
                    if(left.version == UNREPORTED || right.version == UNREPORTED) {
                        return Number(left.version == UNREPORTED) - Number(right.version == UNREPORTED);
                    }
                    return right.version.localeCompare(left.version, undefined, { numeric: true });
                });
            }
            finally { database.close(); }
        }
        catch {
            // a database another process holds in an odd state shows its size only
        }
    }
    let names: string[] = [];
    try {
        names = fs.readdirSync(dataDirectory);
    }
    catch {
        return data;
    }
    const days = names.filter((name) => name.startsWith(`${DATABASE_FILE_NAME}${DAILY_BACKUP_MARKER}`))
        .map((name) => name.slice(`${DATABASE_FILE_NAME}${DAILY_BACKUP_MARKER}`.length)).sort();
    data.newestBackup = days.at(-1) ?? null;
    try {
        for(const line of fs.readFileSync(path.join(dataDirectory, "wake-failures.log"), "utf8").split("\n")) {
            const at = Date.parse((JSON.parse(line || "{}") as { at?: string }).at ?? "");
            if(Number.isNaN(at) == false && nowMs - at < DAY_MS) {
                data.failedWakes += 1;
            }
        }
    }
    catch {
        // no failures recorded yet, or a line cut short
    }
    return data;
}

function installKind(cliPath: string): InstallKind {
    if(isGlobalInstallation(cliPath)) return "global npm install";
    if(cliPath.split(/[\\/]/).includes("_npx")) return "npx";
    try {
        if(fs.realpathSync(cliPath) != path.resolve(cliPath)) return "npm link";
    }
    catch { /* a path that does not exist is shown as it is */ }
    return "checkout";
}

function formatBytes(bytes: number): string {
    if(bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * The Runtime screen: the install, its data and the sessions running it, with the update when
 * one is out. `known` is what the main menu's quiet check found. Resolves `exit` after an
 * installed update, when the menu must leave its old code, and with the update known by then.
 *
 * Flow:
 *  1) Read the install, the data folder and the live sessions
 *  2) Show them, and only what can be done now: update, or check npm again
 *  3) Check: ask npm and show the answer; Update: install, and leave when it succeeded
 */
export async function showRuntime(
    prompter: Prompter,
    selfUpdate: SelfUpdateOptions | false | undefined,
    known: AvailableUpdate | null | undefined,
): Promise<{ exit: boolean; update: AvailableUpdate | null | undefined }> {
    const options = selfUpdate || {};
    const cliPath = options.cliPath ?? process.argv[1] ?? "";
    const currentVersion = options.currentVersion ?? CONCOS_VERSION;
    const kind = installKind(cliPath);
    // undefined: npm not asked yet; null: npm could not be read
    let latest: string | null | undefined = known?.latestVersion;
    let cursor = "update";
    const top = prompter.mark();
    for(;;) {
        prompter.eraseTo(top);
        // (1) Read
        const paint = prompter.paint;
        const dataDirectory = resolveDataDirectory();
        const data = readRuntimeData(dataDirectory);
        const serverStatus = await getServerStatus(dataDirectory);
        const stagedShim = installedShimPath(dataDirectory);
        let shimPath: string | null = null;
        if(fs.existsSync(stagedShim) == true) {
            shimPath = stagedShim;
        }
        else {
            shimPath = resolveNativeShim();
        }
        let packageRoot = path.dirname(path.dirname(cliPath));
        try {
            packageRoot = path.dirname(path.dirname(fs.realpathSync(cliPath)));
        }
        catch { /* shown as given */ }
        const target = kind == "global npm install" && latest != null && newer(currentVersion, latest) ? latest : null;

        // (2) Show
        const row = (label: string, value: string) => prompter.write(`  ${paint.dim(label.padEnd(11))}  ${value}\n`);
        prompter.write(`\n${paint.bold("Runtime")}\n`);
        row("concos-mcp", `${paint.accent(currentVersion)} ${paint.dim(`· ${kind}`)}`);
        row("Location", packageRoot);
        row("Node", `${process.execPath} ${paint.dim(`· ${process.version}`)}`);
        if(kind != "global npm install") row("Latest", paint.dim(`update it where it came from (${kind})`));
        else if(target != null) row("Latest", paint.warning(`${target} available`));
        else if(latest === null) row("Latest", paint.warning("could not reach npm"));
        else if(latest !== undefined) row("Latest", `${latest} ${paint.dim("· up to date")}`);
        else row("Latest", paint.dim("not checked"));

        prompter.write(`\n${paint.bold("Single server")}\n`);
        if(serverStatus.running == true && serverStatus.info != null) {
            row("Status", `${paint.success("running")} ${paint.dim(`· pid ${serverStatus.info.pid}`)}`);
            row("IPC", serverStatus.info.ipcEndpoint);
            row("Web UI", serverStatus.info.webUi.enabled == true && serverStatus.info.webUi.url != null
                ? serverStatus.info.webUi.url
                : paint.dim("disabled"));
        }
        else {
            row("Status", paint.dim("not running"));
        }
        row("Native shim", shimPath != null ? `${paint.success("active")} ${paint.dim(`· ${shimPath}`)}` : paint.dim("Node fallback"));

        prompter.write(`\n${paint.bold("Data")}\n`);
        row("Folder", data.folder);
        if(data.database == null) row("Database", paint.dim("not created yet"));
        else row("Database", `${DATABASE_FILE_NAME} · ${formatBytes(data.database.bytes)}${data.database.schema == null ? "" : ` · schema ${data.database.schema}`}`);
        row("Backups", data.newestBackup == null ? paint.dim("none yet") : `newest daily ${data.newestBackup}`);
        if(data.failedWakes == 0) row("Wake log", paint.dim("no failed wakes in the last 24 hours"));
        else row("Wake log", `${paint.warning(`${data.failedWakes} failed wake${data.failedWakes == 1 ? "" : "s"} in the last 24 hours`)} ${paint.dim("· wake-failures.log")}`);

        prompter.write(`\n${paint.bold("Sessions on this PC")}\n`);
        if(data.sessions.length == 0) prompter.write(`  ${paint.dim("none live")}\n`);
        for(const group of data.sessions) {
            const older = group.version != UNREPORTED && newer(group.version, currentVersion);
            row(group.version, `${group.count} session${group.count == 1 ? "" : "s"}${older ? paint.dim(" · older than this install") : ""}`);
        }
        prompter.write("\n");

        const items: SelectItem<string>[] = [];
        if(target != null) items.push({ value: "update", label: `Update to ${target}`, hint: `installed ${currentVersion}` });
        else if(kind == "global npm install" && selfUpdate !== false) items.push({ value: "check", label: "Check for updates", hint: "asks npm for the latest release" });
        if(serverStatus.running == true) {
            items.push({ value: "server:restart", key: "restart", label: "Restart server", hint: `pid ${serverStatus.info?.pid ?? ""}`.trim() });
            items.push({ value: "server:stop", key: "stop", label: "Stop server", hint: "active bridges reconnect when needed" });
        }
        else {
            items.push({ value: "server:start", key: "start", label: "Start server", hint: "background IPC daemon" });
        }
        if(items.length > 0) items.push({ separator: true });
        items.push({ value: "back", label: "Back" });
        const defaultValue = items.some((item) => "value" in item && item.value == cursor) ? cursor : (items[0] as { value: string }).value;
        const previousTransient = prompter.transient;
        prompter.transient = true;
        let action: string;
        try {
            action = await prompter.select("concos · Runtime", items, { defaultValue: defaultValue, cancelValue: "back" });
        }
        finally {
            prompter.transient = previousTransient;
        }

        // (3) Act
        if(action == "back") {
            // what the main menu's Runtime row tells of updates from now on
            let update: AvailableUpdate | null | undefined = known;
            if(latest !== undefined) {
                update = null;
                if(target != null) {
                    update = { currentVersion: currentVersion, latestVersion: target };
                }
            }
            return { exit: false, update: update };
        }
        cursor = action;
        if(action == "check") {
            latest = await fetchLatestVersion(options);
            cursor = "update";
        }
        else if(action == "update" && target != null) {
            if(await showSelfUpdate(prompter, { currentVersion: currentVersion, latestVersion: target }, options)) {
                return { exit: true, update: null };
            }
        }
        else if(action == "server:start") {
            try {
                await ensureServerRunning({ dataDirectory: dataDirectory });
            }
            catch(ex) {
                prompter.write(`\n${paint.warning(ex instanceof Error ? ex.message : String(ex))}\n`);
                await prompter.pause();
            }
        }
        else if(action == "server:restart") {
            try {
                await restartServer({ dataDirectory: dataDirectory });
            }
            catch(ex) {
                prompter.write(`\n${paint.warning(ex instanceof Error ? ex.message : String(ex))}\n`);
                await prompter.pause();
            }
        }
        else if(action == "server:stop") {
            let confirmed = false;
            try {
                confirmed = await prompter.askYesNo("Stop the single concos background server?", false);
            }
            catch(ex) {
                if((ex instanceof PromptBackError) == false) {
                    throw ex;
                }
            }
            if(confirmed == true) {
                await stopServer(dataDirectory);
            }
        }
    }
}

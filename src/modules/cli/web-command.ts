import { spawn } from "node:child_process";
import { parseArgs } from "node:util";
import { resolveDataDirectory } from "../../_libs/paths";
import { ensureServerRunning, pingServer, requestOnce } from "../server/lifecycle";
import { loadSettings, saveSettings } from "../server/settings";
import type { ConcosSettings, ServerInfo } from "../server/contracts";
import { RoomError } from "../store/room-error";
import { PromptBackError } from "./prompter";
import type { Prompter, SelectItem } from "./prompter";

const SAFE_TICKET_URL_PATTERN = /^http:\/\/127\.0\.0\.1:\d+\/auth\?ticket=[0-9a-f]+$/;

interface IssuedTicketResult {
    ticket: string;
    url: string;
    expiresAt: string;
}

function parsePortValue(raw: string): number {
    const trimmed = raw.trim().toLowerCase();
    if(trimmed == "auto" || trimmed == "0") {
        return 0;
    }
    if(/^\d+$/.test(trimmed) == false) {
        throw new RoomError("Port must be 0 (auto) or an integer between 1024 and 65535.");
    }
    const parsed = Number.parseInt(trimmed, 10);
    if(parsed < 1024 || parsed > 65535) {
        throw new RoomError("Port must be 0 (auto) or an integer between 1024 and 65535.");
    }
    return parsed;
}

export function openUrlInBrowser(url: string): boolean {
    if(SAFE_TICKET_URL_PATTERN.test(url) == false) {
        return false;
    }
    try {
        let command: string;
        let args: string[];
        if(process.platform == "win32") {
            command = process.env.ComSpec ?? "cmd.exe";
            args = ["/d", "/c", "start", "", url];
        }
        else if(process.platform == "darwin") {
            command = "open";
            args = [url];
        }
        else {
            command = "xdg-open";
            args = [url];
        }
        const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
        child.unref();
        return true;
    }
    catch {
        return false;
    }
}

async function applySettingsAndReload(dataDirectory: string, next: ConcosSettings, startIfNeeded: boolean): Promise<ServerInfo | null> {
    saveSettings(dataDirectory, next);
    const running = await pingServer(dataDirectory, 500);
    if(running == null) {
        if(startIfNeeded == true) {
            const started = await ensureServerRunning({ dataDirectory });
            return started;
        }
        return null;
    }
    const reloaded = await requestOnce<ServerInfo>("server.reload_settings", undefined, { dataDirectory, timeoutMs: 5000 });
    return reloaded;
}

export interface WebCommandOptions {
    dataDirectory?: string;
    openBrowser?: (url: string) => boolean;
}

export async function runWebCommand(args: string[], options: WebCommandOptions = {}): Promise<string> {
    const { values } = parseArgs({
        args: args,
        options: {
            enable: { type: "boolean" },
            disable: { type: "boolean" },
            port: { type: "string" },
            "no-open": { type: "boolean" },
            json: { type: "boolean" },
        },
    });
    if(values.enable == true && values.disable == true) {
        throw new RoomError("Use either --enable or --disable, not both.");
    }

    const dataDirectory = options.dataDirectory ?? resolveDataDirectory();
    const current = loadSettings(dataDirectory);

    if(values.disable == true) {
        const next: ConcosSettings = {
            webUi: { enabled: false, port: current.webUi.port },
        };
        const info = await applySettingsAndReload(dataDirectory, next, false);
        if(values.json == true) {
            return JSON.stringify({ settings: next, server: info }, null, 2);
        }
        return "Web UI disabled (no TCP port is open).";
    }

    if(values.enable == true || values.port != null) {
        const nextPort = values.port != null ? parsePortValue(values.port) : current.webUi.port;
        const nextEnabled = values.enable == true ? true : current.webUi.enabled;
        const next: ConcosSettings = {
            webUi: { enabled: nextEnabled, port: nextPort },
        };
        const info = await applySettingsAndReload(dataDirectory, next, nextEnabled);
        if(values.json == true) {
            return JSON.stringify({ settings: next, server: info }, null, 2);
        }
        if(nextEnabled == false) {
            const portText = nextPort == 0 ? "auto" : String(nextPort);
            return `Web UI port saved (${portText}). Web UI is still disabled; run \`concos web --enable\` to turn it on.`;
        }
        const urlText = info?.webUi.url ?? "pending";
        return `Web UI enabled on ${urlText}. Run \`concos web\` to open it with a one-time ticket.`;
    }

    if(current.webUi.enabled == false) {
        throw new RoomError("Web UI is disabled (default: no TCP port). Run `concos web --enable` or enable Web UI in `concos`.");
    }

    await ensureServerRunning({ dataDirectory });
    const issued = await requestOnce<IssuedTicketResult>("web.issue_ticket", undefined, { dataDirectory, timeoutMs: 5000 });
    const opener = options.openBrowser ?? openUrlInBrowser;
    const opened = values["no-open"] == true ? false : opener(issued.url);

    if(values.json == true) {
        return JSON.stringify({ ...issued, opened: opened }, null, 2);
    }
    if(opened == true) {
        return `Opened Web UI in browser (one-time ticket valid until ${issued.expiresAt}).`;
    }
    return `Open this one-time URL in your browser (expires ${issued.expiresAt}):\n${issued.url}`;
}

export function webUiMenuHint(dataDirectory: string = resolveDataDirectory()): { hint: string; hintStatus?: "success" } {
    const settings = loadSettings(dataDirectory);
    if(settings.webUi.enabled == false) {
        return { hint: "Off (no TCP port)" };
    }
    const portLabel = settings.webUi.port == 0 ? "127.0.0.1:auto" : `127.0.0.1:${settings.webUi.port}`;
    return { hint: `On · ${portLabel}`, hintStatus: "success" };
}

type WebMenuAction = "open" | "toggle" | "port" | "back";

export async function showWebSettings(
    prompter: Prompter,
    options: WebCommandOptions = {},
): Promise<void> {
    const dataDirectory = options.dataDirectory ?? resolveDataDirectory();
    const opener = options.openBrowser ?? openUrlInBrowser;
    const top = prompter.mark();

    for(;;) {
        prompter.eraseTo(top);
        const settings = loadSettings(dataDirectory);
        const serverInfo = await pingServer(dataDirectory, 300);
        const portLabel = settings.webUi.port == 0 ? "auto (ephemeral)" : String(settings.webUi.port);
        const statusText = settings.webUi.enabled == true
            ? (serverInfo?.webUi.url ?? `Enabled · port ${portLabel} (starts with server)`)
            : "Disabled (zero TCP ports opened)";

        const items: SelectItem<WebMenuAction>[] = [];
        if(settings.webUi.enabled == true) {
            items.push({ value: "open", label: "Open Web UI", hint: "Issues a one-time ticket and opens your browser" });
        }
        items.push({
            value: "toggle",
            label: settings.webUi.enabled == true ? "Turn Web UI off" : "Turn Web UI on",
            hint: settings.webUi.enabled == true ? "Closes the loopback HTTP listener" : "Listens on 127.0.0.1 only with ticket auth",
        });
        items.push({ value: "port", label: "Port", hint: portLabel });
        items.push({ separator: true });
        items.push({ value: "back", label: "Back" });

        prompter.write(`${prompter.paint.bold("Web UI")}  ${prompter.paint.dim(statusText)}\n`);
        prompter.write(`${prompter.paint.dim("Optional browser dashboard. Off by default; agents always use the local pipe/socket.")}\n\n`);

        let choice: WebMenuAction;
        try {
            choice = await prompter.select<WebMenuAction>("Web UI settings", items, {
                defaultValue: settings.webUi.enabled == true ? "open" : "toggle",
                cancelValue: "back",
            });
        }
        catch(ex) {
            if(ex instanceof PromptBackError) {
                return;
            }
            throw ex;
        }

        if(choice == "back") {
            return;
        }
        if(choice == "toggle") {
            const nextEnabled = settings.webUi.enabled == false;
            const next: ConcosSettings = {
                webUi: { enabled: nextEnabled, port: settings.webUi.port },
            };
            const info = await applySettingsAndReload(dataDirectory, next, nextEnabled);
            if(nextEnabled == true) {
                const urlText = info?.webUi.url ?? "127.0.0.1";
                prompter.write(`\nWeb UI enabled on ${urlText}.\n\n`);
            }
            else {
                prompter.write("\nWeb UI disabled. No TCP port is open.\n\n");
            }
            await prompter.pause();
            continue;
        }
        if(choice == "port") {
            try {
                const typed = await prompter.ask("Loopback port (0 or auto for automatic, or 1024-65535)", {
                    initialValue: settings.webUi.port == 0 ? "auto" : String(settings.webUi.port),
                });
                const nextPort = parsePortValue(typed);
                const next: ConcosSettings = {
                    webUi: { enabled: settings.webUi.enabled, port: nextPort },
                };
                await applySettingsAndReload(dataDirectory, next, false);
                prompter.write(`\nSaved Web UI port: ${nextPort == 0 ? "auto" : nextPort}.\n\n`);
                await prompter.pause();
            }
            catch(ex) {
                if(ex instanceof PromptBackError) {
                    continue;
                }
                if(ex instanceof RoomError) {
                    prompter.write(`\n${ex.message}\n\n`);
                    await prompter.pause();
                    continue;
                }
                throw ex;
            }
            continue;
        }
        if(choice == "open") {
            await ensureServerRunning({ dataDirectory });
            const issued = await requestOnce<IssuedTicketResult>("web.issue_ticket", undefined, { dataDirectory, timeoutMs: 5000 });
            const opened = opener(issued.url);
            if(opened == true) {
                prompter.write(`\nOpened Web UI in browser (one-time ticket expires ${issued.expiresAt}).\n\n`);
            }
            else {
                prompter.write(`\nOpen this one-time URL in your browser:\n${issued.url}\n\n`);
            }
            await prompter.pause();
        }
    }
}

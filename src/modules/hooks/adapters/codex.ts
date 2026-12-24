import { execFile, spawn } from "node:child_process";
import type { ChildProcess, ExecFileOptions, SpawnOptions } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CONCOS_VERSION } from "../../../_libs/version";
import { RoomError } from "../../store/room-error";
import type { ClientHook, HostAdapter } from "../types";
import { contextOutput, continueOutput, failed, normalizeEvent, object, patchFiles, withContinue } from "./shared";
import { newestContextSize, tokenCount } from "./transcript";

const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Days of Codex's dated session folders searched for a thread's record, newest first. */
const ROLLOUT_SEARCH_DAYS = 31;
/** How long the register screen waits for Codex to list its hooks; it answered in about 0.2 s here. */
const HOOKS_LIST_TIMEOUT_MS = 5000;
const HOOK_TRUST = ["trusted", "untrusted", "modified", "managed"];

/**
 * Codex's record of a thread: `sessions/<year>/<month>/<day>/rollout-<time>-<thread id>.jsonl`
 * under CODEX_HOME, in the folder of the day it started. For a hook not told the record's path.
 */
function findRollout(sessionId: string): string | null {
    if(THREAD_ID.test(sessionId) == false) {
        return null;
    }
    const root = path.join(process.env.CODEX_HOME ?? path.join(os.homedir(), ".codex"), "sessions");
    const newestFirst = (folder: string) => {
        try {
            return fs.readdirSync(folder).filter((name) => /^\d+$/.test(name)).sort().reverse().map((name) => path.join(folder, name));
        }
        catch {
            return [];
        }
    };
    const suffix = `-${sessionId}.jsonl`;
    let days = 0;
    for(const year of newestFirst(root)) {
        for(const month of newestFirst(year)) {
            for(const day of newestFirst(month)) {
                if(days >= ROLLOUT_SEARCH_DAYS) {
                    return null;
                }
                days += 1;
                try {
                    const name = fs.readdirSync(day).find((file) => file.endsWith(suffix));
                    if(name != null) {
                        return path.join(day, name);
                    }
                }
                catch {
                    // an unreadable day folder is skipped
                }
            }
        }
    }
    return null;
}
/**
 * The longest wake line cmd.exe takes on Windows once its line breaks are marks: a command line
 * ends at 8,191 characters, and codex.cmd runs node with the paths to node and Codex in front.
 */
const CMD_LINE_ROOM = 7500;
const QUEUE_TIMEOUT_MS = 60_000;
/** Characters of `codex queue`'s stderr kept when it fails. */
const QUEUE_ERROR_LENGTH = 500;
/** On Windows a line break would end the command, so it shows as a mark and a carried message keeps its lines. */
const windowsLine = (message: string) => message.replace(/\r?\n/g, " ⏎ ");

/**
 * The Codex thread an MCP tool call came from. Codex names it in each call's `_meta`, as
 * `thread_id` in `x-codex-turn-metadata` and as `threadId` (seen in Codex 0.166.0), so a session
 * whose hooks never ran can still be woken (2026-10-31). Null for other clients, whose calls lack
 * the Codex key, and for a value that is not a thread id.
 */
export function codexThreadOf(meta: unknown): string | null {
    if(meta == null || typeof meta != "object") {
        return null;
    }
    const fields = meta as Record<string, unknown>;
    const turn = fields["x-codex-turn-metadata"];
    if(turn == null || typeof turn != "object") {
        return null;
    }
    const thread = (turn as Record<string, unknown>).thread_id ?? fields.threadId;
    if(typeof thread != "string" || THREAD_ID.test(thread) == false) {
        return null;
    }
    return thread;
}

/**
 * Codex idle wake. `codex queue` adds the line to the session's queue through Codex's shared
 * app-server daemon; an idle session that Codex has open starts a turn with it. For a session no
 * Codex process has open, the line is only stored.
 */
async function queueMessage(sessionId: string, message: string): Promise<void> {
    // the session id goes into a command line
    if(THREAD_ID.test(sessionId) == false) {
        throw new RoomError("invalid Codex session id");
    }
    let file = "codex";
    let args = ["queue", "--thread", sessionId, "--message", message];
    let options: ExecFileOptions = { timeout: QUEUE_TIMEOUT_MS, windowsHide: true };
    if(process.platform == "win32") {
        // npm installs codex as codex.cmd, which only cmd.exe runs. Inside the quotes cmd still
        // reads " and % and ends the line at a control character, so the line goes without them;
        // trailing backslashes are doubled so they do not escape the closing quote
        const text = windowsLine(message).replace(/[\x00-\x1f\x7f]/g, " ").replaceAll("\"", "'").replaceAll("%", "").replace(/(\\+)$/, "$1$1");
        file = process.env.ComSpec ?? "cmd.exe";
        args = ["/d", "/v:off", "/s", "/c", `"codex queue --thread ${sessionId} --message "${text}""`];
        options = { ...options, windowsVerbatimArguments: true };
    }
    await new Promise<void>((resolve, reject) => {
        execFile(file, args, options, (error, _stdout, stderr) => {
            if(error != null) {
                // not error.message: it repeats the command line, and that holds the carried message's text
                let ending = `exit ${error.code}`;
                if(error.killed == true) {
                    ending = `no answer in ${QUEUE_TIMEOUT_MS / 1000} seconds`;
                }
                reject(new Error(`codex queue failed (${ending}): ${String(stderr).trim().slice(0, QUEUE_ERROR_LENGTH)}`));
                return;
            }
            resolve();
        });
    });
}

/**
 * Codex's own view of the hooks it would run (2026-10-31 user decision: on a PC where Codex never
 * trusted the concos hooks, none ran and no Codex session could be woken, while the register
 * screen showed them on). A `codex app-server` started for this answers `hooks/list` with each
 * hook's trust status and ends once its input closes. Null when Codex is not installed, too old to
 * list hooks, or silent for HOOKS_LIST_TIMEOUT_MS.
 */
function listHooks(clientHome: string, cwd: string): Promise<ClientHook[] | null> {
    let file = "codex";
    let args = ["app-server"];
    let options: SpawnOptions = { stdio: ["pipe", "pipe", "ignore"], windowsHide: true, env: { ...process.env, CODEX_HOME: clientHome } };
    if(process.platform == "win32") {
        // codex.cmd from npm runs only under cmd.exe; closing the input ends the codex behind it too
        file = process.env.ComSpec ?? "cmd.exe";
        args = ["/d", "/s", "/c", "\"codex app-server\""];
        options = { ...options, windowsVerbatimArguments: true };
    }
    return new Promise((resolve) => {
        let child: ChildProcess;
        try {
            child = spawn(file, args, options);
        }
        catch {
            resolve(null);
            return;
        }
        let settled = false;
        const finish = (hooks: ClientHook[] | null): void => {
            if(settled == true) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            child.stdin?.end();
            // a process Codex started can hold this pipe after Codex ends, and concos would wait for it
            child.stdout?.destroy();
            resolve(hooks);
        };
        const timer = setTimeout(() => {
            finish(null);
            child.kill();
        }, HOOKS_LIST_TIMEOUT_MS);
        const send = (message: object): void => {
            child.stdin?.write(`${JSON.stringify(message)}\n`);
        };
        child.on("error", () => finish(null));
        child.on("exit", () => finish(null));
        child.stdin?.on("error", () => finish(null));
        let buffer = "";
        child.stdout?.on("data", (chunk: Buffer) => {
            buffer += chunk.toString();
            let end = buffer.indexOf("\n");
            while(end >= 0) {
                const line = buffer.slice(0, end);
                buffer = buffer.slice(end + 1);
                end = buffer.indexOf("\n");
                let message: { id?: unknown; result?: unknown; error?: unknown };
                try {
                    message = JSON.parse(line);
                }
                catch {
                    continue;
                }
                if(message.id == 1) {
                    if(message.error != null) {
                        finish(null);
                        return;
                    }
                    send({ method: "initialized" });
                    send({ id: 2, method: "hooks/list", params: { cwds: [cwd] } });
                }
                else if(message.id == 2) {
                    // an older Codex answers "method not found"
                    finish(message.error == null ? clientHooks(message.result) : null);
                    return;
                }
            }
        });
        send({ id: 1, method: "initialize", params: { clientInfo: { name: "concos", title: null, version: CONCOS_VERSION } } });
    });
}

/** The command hooks in a `hooks/list` result: `{ data: [{ hooks: [{ command, trustStatus, enabled }] }] }`. */
function clientHooks(result: unknown): ClientHook[] | null {
    const data = object(result).data;
    if(Array.isArray(data) == false) {
        return null;
    }
    const hooks: ClientHook[] = [];
    for(const entry of data) {
        const listed = object(entry).hooks;
        for(const hook of Array.isArray(listed) ? listed : []) {
            const fields = object(hook);
            if(typeof fields.command != "string" || HOOK_TRUST.includes(String(fields.trustStatus)) == false) {
                continue;
            }
            hooks.push({ command: fields.command, trust: fields.trustStatus as ClientHook["trust"], enabled: fields.enabled != false });
        }
    }
    return hooks;
}

export const codex: HostAdapter = {
    id: "codex",
    label: "Codex",
    registrations: [
        { event: "SessionStart", kind: "session-start", timeout: 10 },
        { event: "UserPromptSubmit", kind: "prompt", timeout: 10 },
        // nothing to hand back, so the edit does not wait for a shell to start
        { event: "PostToolUse", kind: "file-edited", matcher: "^apply_patch$", timeout: 10, async: true },
        { event: "Stop", kind: "turn-end", timeout: 10 },
        // Codex allows at most 3 seconds here
        { event: "SessionEnd", kind: "session-end", timeout: 3 },
    ],
    // the hook starts the watch in a node of its own and ends, so this timeout never binds the watch;
    // it stays as registered, since Codex may ask to trust a changed hook again
    wake: [{ event: "Stop", kind: "watch", timeout: 3660, async: true }],
    deliverWake: queueMessage,
    listHooks: listHooks,
    // what cmd.exe would alter or cut goes by number, so a carried text is never received changed
    wakeCarries: (body, whole) => process.platform != "win32"
        || (/["%\x00-\x1f\x7f]/.test(body.replace(/\r?\n/g, "")) == false && windowsLine(whole).length <= CMD_LINE_ROOM),
    normalize(kind, raw) {
        const payload = object(raw);
        let files: string[] = [];
        if(kind == "file-edited") {
            if(payload.tool_name != "apply_patch" || failed(payload.tool_response)) return null;
            // Codex PostToolUse also fires on failures; only successful patches claim files.
            const response = typeof payload.tool_response == "string" ? payload.tool_response : JSON.stringify(payload.tool_response);
            if(!response?.includes("Success. Updated the following files:")) return null;
            files = patchFiles(object(payload.tool_input).command);
            if(files.length == 0) return null;
        }
        return withContinue(normalizeEvent("codex", kind, raw, files), kind, raw);
    },
    output: (kind, context) => contextOutput(kind == "session-start" ? "SessionStart" : "UserPromptSubmit", context),
    continueTurn: continueOutput,
    // Codex records each call's usage as a token_count event, with the model's context window
    contextSize(event) {
        const file = event.transcriptPath ?? findRollout(event.sessionId);
        if(file == null) {
            return null;
        }
        return newestContextSize(file, (record) => {
            const payload = object(record.payload);
            if(record.type != "event_msg" || payload.type != "token_count") {
                return null;
            }
            const info = object(payload.info);
            const tokens = tokenCount(object(info.last_token_usage).input_tokens);
            if(tokens == null || tokens == 0) {
                return null;
            }
            return { tokens: tokens, window: tokenCount(info.model_context_window) };
        });
    },
    setup: {
        userHooks: ".codex/hooks.json", userMcp: ".codex/config.toml", hookFormat: "grouped", mcpFormat: "toml",
    },
};

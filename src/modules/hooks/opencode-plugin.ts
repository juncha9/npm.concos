export const OPENCODE_PLUGIN_VERSION = 1;
export const OPENCODE_PLUGIN_MARKER = "// concos-opencode-plugin ";

export interface OpenCodePluginMeta {
    version: number;
    wake: boolean;
    command: string;
    args: string[];
}

export function parseOpenCodePluginHeader(text: string): OpenCodePluginMeta | null {
    const firstLine = text.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0] ?? "";
    if(firstLine.startsWith(OPENCODE_PLUGIN_MARKER) == false) {
        return null;
    }
    try {
        const parsed = JSON.parse(firstLine.slice(OPENCODE_PLUGIN_MARKER.length)) as Record<string, unknown>;
        if(parsed == null || typeof parsed != "object" || Array.isArray(parsed) == true) {
            return null;
        }
        if(typeof parsed.version != "number" || Number.isInteger(parsed.version) == false || parsed.version < 1) {
            return null;
        }
        if(typeof parsed.wake != "boolean") {
            return null;
        }
        if(typeof parsed.command != "string" || parsed.command.trim() == "") {
            return null;
        }
        if(Array.isArray(parsed.args) == false || parsed.args.every((arg) => typeof arg == "string") == false) {
            return null;
        }
        return {
            version: parsed.version,
            wake: parsed.wake,
            command: parsed.command,
            args: [...(parsed.args as string[])],
        };
    }
    catch {
        return null;
    }
}

export function renderOpenCodePlugin(meta: OpenCodePluginMeta): string {
    const normalized: OpenCodePluginMeta = {
        version: meta.version,
        wake: meta.wake,
        command: meta.command,
        args: [...meta.args],
    };
    const header = `${OPENCODE_PLUGIN_MARKER}${JSON.stringify(normalized)}`;
    return `${header}
import { spawn } from "node:child_process";

const META = ${JSON.stringify(normalized)};
const HOOK_TIMEOUT_MS = 5000;
const EDIT_TOOL_PATTERN = /(?:^|_)(?:write|edit|replace|patch)(?:$|_)/i;

function runHook(kind, payload) {
    return new Promise((resolve) => {
        let settled = false;
        let stdout = "";
        let child = null;
        const finish = (value) => {
            if (settled === true) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            resolve(value);
        };
        const timer = setTimeout(() => {
            try {
                child?.kill();
            }
            catch {
                // process already exited
            }
            finish(null);
        }, HOOK_TIMEOUT_MS);
        try {
            child = spawn(META.command, [...META.args, "hook", kind, "--host", "opencode"], {
                stdio: ["pipe", "pipe", "ignore"],
                windowsHide: true,
                shell: process.platform === "win32" && META.command === "concos",
            });
        }
        catch {
            finish(null);
            return;
        }
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk) => {
            stdout += chunk;
        });
        child.on("error", () => finish(null));
        child.on("close", () => {
            const trimmed = stdout.trim();
            if (trimmed === "") {
                finish(null);
                return;
            }
            try {
                finish(JSON.parse(trimmed));
            }
            catch {
                finish(null);
            }
        });
        try {
            child.stdin.on("error", () => {});
            child.stdin.write(JSON.stringify(payload));
            child.stdin.end();
        }
        catch {
            finish(null);
        }
    });
}

export const ConcosPlugin = async ({ client, directory }) => {
    const childSessions = new Set();
    const pendingContext = new Map();
    const continuingSessions = new Set();
    const selfInjected = new Set();
    const watchers = new Map();

    const stopWatch = (sessionID) => {
        const current = watchers.get(sessionID);
        if (current == null) {
            return;
        }
        watchers.delete(sessionID);
        try {
            current.child.kill();
        }
        catch {
            // process already exited
        }
    };

    const sendPrompt = async (sessionID, text) => {
        try {
            await client?.session?.promptAsync?.({
                path: { id: sessionID },
                query: { directory },
                body: { parts: [{ type: "text", text }] },
            });
            return true;
        }
        catch {
            return false;
        }
    };

    const startWatch = (sessionID) => {
        if (META.wake !== true) {
            return;
        }
        stopWatch(sessionID);
        let child;
        try {
            child = spawn(META.command, [...META.args, "hook", "watch", "--host", "opencode"], {
                stdio: ["pipe", "ignore", "pipe"],
                windowsHide: true,
                shell: process.platform === "win32" && META.command === "concos",
            });
        }
        catch {
            return;
        }
        const entry = { child };
        let stderr = "";
        watchers.set(sessionID, entry);
        child.stderr.setEncoding("utf8");
        child.stderr.on("data", (chunk) => {
            stderr += chunk;
        });
        child.on("error", () => {
            if (watchers.get(sessionID) === entry) {
                watchers.delete(sessionID);
            }
        });
        child.on("close", (code) => {
            if (watchers.get(sessionID) !== entry) {
                return;
            }
            watchers.delete(sessionID);
            const wakeText = stderr.trim();
            if (code === 2 && wakeText !== "") {
                void sendPrompt(sessionID, wakeText);
            }
        });
        try {
            child.stdin.on("error", () => {});
            child.stdin.write(JSON.stringify({
                session_id: sessionID,
                cwd: directory,
                client_pid: process.pid,
            }));
            child.stdin.end();
        }
        catch {
            if (watchers.get(sessionID) === entry) {
                watchers.delete(sessionID);
            }
            try {
                child.kill();
            }
            catch {
                // process already exited
            }
        }
    };

    const onExit = () => {
        for (const sessionID of [...watchers.keys()]) {
            stopWatch(sessionID);
        }
    };
    process.once("exit", onExit);

    return {
        event: async ({ event }) => {
            try {
                if (event == null || typeof event.type !== "string") {
                    return;
                }
                const properties = event.properties ?? {};
                if (event.type === "session.created" || event.type === "session.updated") {
                    const info = properties.info;
                    if (info?.id && info.parentID != null && info.parentID !== "") {
                        childSessions.add(info.id);
                    }
                    return;
                }
                if (event.type === "session.idle") {
                    const sessionID = properties.sessionID;
                    if (!sessionID || childSessions.has(sessionID) === true) {
                        return;
                    }
                    const wasContinuing = continuingSessions.has(sessionID);
                    const response = await runHook("turn-end", {
                        session_id: sessionID,
                        cwd: directory,
                        stop_hook_active: wasContinuing,
                        client_pid: process.pid,
                    });
                    if (response?.decision === "block" && typeof response.reason === "string" && response.reason !== "") {
                        continuingSessions.add(sessionID);
                        selfInjected.add(sessionID);
                        const sent = await sendPrompt(sessionID, response.reason);
                        if (sent === false) {
                            selfInjected.delete(sessionID);
                        }
                        return;
                    }
                    continuingSessions.delete(sessionID);
                    if (META.wake === true) {
                        startWatch(sessionID);
                    }
                    return;
                }
                if (event.type === "session.deleted") {
                    const sessionID = properties.info?.id ?? properties.sessionID;
                    if (!sessionID) {
                        return;
                    }
                    stopWatch(sessionID);
                    pendingContext.delete(sessionID);
                    continuingSessions.delete(sessionID);
                    selfInjected.delete(sessionID);
                    const isChild = childSessions.delete(sessionID);
                    if (isChild === false) {
                        await runHook("session-end", {
                            session_id: sessionID,
                            cwd: directory,
                            client_pid: process.pid,
                        });
                    }
                }
            }
            catch {
                // never break the host session on concos failures
            }
        },
        "chat.message": async (input) => {
            try {
                const sessionID = input?.sessionID;
                if (!sessionID || childSessions.has(sessionID) === true) {
                    return;
                }
                stopWatch(sessionID);
                if (selfInjected.delete(sessionID) === false) {
                    continuingSessions.delete(sessionID);
                }
                const response = await runHook("prompt", {
                    session_id: sessionID,
                    cwd: directory,
                    client_pid: process.pid,
                });
                if (typeof response?.additionalContext === "string" && response.additionalContext !== "") {
                    pendingContext.set(sessionID, response.additionalContext);
                }
            }
            catch {
                // never break the host session on concos failures
            }
        },
        "experimental.chat.system.transform": async (input, output) => {
            try {
                const sessionID = input?.sessionID;
                if (!sessionID) {
                    return;
                }
                const context = pendingContext.get(sessionID);
                if (context != null && context !== "") {
                    pendingContext.delete(sessionID);
                    if (Array.isArray(output?.system) === true) {
                        output.system.push(context);
                    }
                }
            }
            catch {
                // never break the host session on concos failures
            }
        },
        "tool.execute.after": async (input) => {
            try {
                const sessionID = input?.sessionID;
                if (!sessionID || childSessions.has(sessionID) === true) {
                    return;
                }
                const toolName = String(input?.tool ?? "");
                if (EDIT_TOOL_PATTERN.test(toolName) === false) {
                    return;
                }
                void runHook("file-edited", {
                    session_id: sessionID,
                    cwd: directory,
                    tool: toolName,
                    args: input?.args ?? {},
                    client_pid: process.pid,
                });
            }
            catch {
                // never break the host session on concos failures
            }
        },
    };
};
`;
}

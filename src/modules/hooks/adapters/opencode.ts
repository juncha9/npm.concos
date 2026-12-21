import type { HostAdapter } from "../types";
import { failed, normalizeEvent, object, patchFiles, withContinue } from "./shared";

const EDIT_TOOL_PATTERN = /(?:^|_)(?:write|edit|replace|patch)(?:$|_)/i;
const FILE_PATH_ARGUMENT = /^(?:(?:target|file|notebook)[_-]?)?path$|^target[_-]?file$/i;

function extractEditedFiles(toolArgs: unknown): string[] {
    const args = object(toolArgs);
    const files: string[] = [];
    for(const [key, value] of Object.entries(args)) {
        if(typeof value != "string" || value.trim() == "") {
            continue;
        }
        if(FILE_PATH_ARGUMENT.test(key) == true) {
            files.push(value);
            continue;
        }
        const patched = patchFiles(value);
        if(patched.length > 0) {
            files.push(...patched);
        }
    }
    return [...new Set(files)];
}

export const opencode: HostAdapter = {
    id: "opencode",
    label: "OpenCode",
    cardAtFirstPrompt: true,
    registrations: [
        { event: "session.created", kind: "session-start" },
        { event: "chat.message", kind: "prompt" },
        { event: "tool.execute.after", kind: "file-edited" },
        { event: "session.idle", kind: "turn-end" },
        { event: "session.deleted", kind: "session-end" },
    ],
    wake: [
        { event: "session.idle", kind: "watch" },
    ],
    normalize(kind, raw) {
        const payload = object(raw);
        if((typeof payload.parent_id == "string" && payload.parent_id.trim() != "")
            || (typeof payload.parentID == "string" && payload.parentID.trim() != "")) {
            return null;
        }
        let files: string[] = [];
        if(kind == "file-edited") {
            const toolName = String(payload.tool ?? payload.tool_name ?? "");
            if(EDIT_TOOL_PATTERN.test(toolName) == false) {
                return null;
            }
            if(failed(payload) == true) {
                return null;
            }
            files = extractEditedFiles(payload.args ?? payload.tool_input);
            if(files.length == 0) {
                return null;
            }
        }
        const event = withContinue(normalizeEvent("opencode", kind, raw, files), kind, raw);
        if(event != null) {
            const clientPid = Number(payload.client_pid);
            if(Number.isInteger(clientPid) && clientPid > 0) {
                event.clientPid = clientPid;
            }
        }
        return event;
    },
    output(kind, context) {
        if((kind == "session-start" || kind == "prompt") && context != null && context != "") {
            return { additionalContext: context };
        }
        return {};
    },
    continueTurn(reason) {
        return { decision: "block", reason: reason };
    },
    setup: {
        userHooks: ".config/opencode/plugins/concos.js",
        userMcp: ".config/opencode/opencode.json",
        hookFormat: "opencode-plugin",
        mcpFormat: "opencode",
    },
};

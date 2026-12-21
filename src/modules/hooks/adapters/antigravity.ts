import type { HostAdapter } from "../types";
import { failed, normalizeEvent, object, patchFiles } from "./shared";
import { newestContextSize, tokenCount } from "./transcript";

/** Matches file-mutating tool names by token (`write`, `edit`, `replace`, `patch`) without locking to fixed names. */
const EDIT_TOOL_MATCHER = "(?:^|_)(?:write|edit|replace|patch)(?:$|_)";
const EDIT_TOOL_PATTERN = new RegExp(EDIT_TOOL_MATCHER, "i");
const FILE_PATH_ARGUMENT = /^(?:(?:target|file|notebook)[_-]?)?path$|^target[_-]?file$/i;

function injectSystemMessage(context?: string): Record<string, unknown> {
    if(context == null || context == "") {
        return {};
    }
    return {
        injectSteps: [
            {
                systemMessage: {
                    systemMessage: context,
                },
            },
        ],
    };
}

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

export const antigravity: HostAdapter = {
    id: "antigravity",
    label: "Antigravity CLI",
    backgroundWaitWake: { sessionIdEnv: "ANTIGRAVITY_CONVERSATION_ID" },
    registrations: [
        { event: "SessionStart", kind: "session-start", timeout: 10 },
        { event: "PreInvocation", kind: "prompt", timeout: 10 },
        { event: "PostToolUse", kind: "file-edited", matcher: EDIT_TOOL_MATCHER, timeout: 10 },
        { event: "Stop", kind: "turn-end", timeout: 10 },
    ],
    normalize(kind, raw) {
        const payload = object(raw);
        // PreInvocation fires before every model call in a turn; only invocation 0 starts the turn
        if(kind == "prompt" && typeof payload.invocationNum == "number" && payload.invocationNum > 0) {
            return null;
        }
        let files: string[] = [];
        if(kind == "file-edited") {
            const toolCall = object(payload.toolCall);
            const toolName = String(toolCall.name ?? "");
            if(EDIT_TOOL_PATTERN.test(toolName) == false) {
                return null;
            }
            const toolFailed = typeof payload.error == "string" ? payload.error.trim() != "" : failed(payload);
            if(toolFailed == true) {
                return null;
            }
            files = extractEditedFiles(toolCall.args);
            if(files.length == 0) {
                return null;
            }
        }
        const event = normalizeEvent("antigravity", kind, raw, files);
        if(event != null && kind == "turn-end") {
            const reason = payload.terminationReason;
            const normalStop = reason == null || reason === "" || reason === "NO_TOOL_CALL";
            event.canContinue = payload.continuationActive !== true && normalStop;
        }
        return event;
    },
    output(kind, context) {
        if(kind == "session-start" || kind == "prompt") {
            return injectSystemMessage(context);
        }
        return {};
    },
    continueTurn(reason) {
        return { decision: "continue", reason: reason };
    },
    // PLANNER_RESPONSE lines record input_tokens (uncached) and cache_read_tokens separately
    contextSize(event) {
        if(event.transcriptPath == null) {
            return null;
        }
        return newestContextSize(event.transcriptPath, (record) => {
            if(record.type != "PLANNER_RESPONSE") {
                return null;
            }
            const input = tokenCount(record.input_tokens);
            if(input == null) {
                return null;
            }
            const tokens = input + (tokenCount(record.cache_read_tokens) ?? 0);
            return tokens > 0 ? { tokens: tokens, window: null } : null;
        });
    },
    setup: {
        userHooks: ".gemini/config/hooks.json",
        userMcp: ".gemini/config/mcp_config.json",
        hookFormat: "antigravity",
    },
};

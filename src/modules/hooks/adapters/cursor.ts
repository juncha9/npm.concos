import type { HostAdapter } from "../types";
import { fileArgument, normalizeEvent, object } from "./shared";

export const cursor: HostAdapter = {
    id: "cursor",
    label: "Cursor",
    backgroundWaitWake: {},
    registrations: [
        { event: "sessionStart", kind: "session-start", timeout: 10 },
        { event: "beforeSubmitPrompt", kind: "prompt", timeout: 10 },
        { event: "afterFileEdit", kind: "file-edited", timeout: 10 },
        { event: "stop", kind: "turn-end", timeout: 10 },
        { event: "sessionEnd", kind: "session-end", timeout: 10 },
    ],
    normalize(kind, raw) {
        const files = kind == "file-edited" ? fileArgument(raw, "file_path") : [];
        if(kind == "file-edited" && files.length == 0) {
            return null;
        }
        const event = normalizeEvent("cursor", kind, raw, files);
        if(event != null && kind == "turn-end") {
            const payload = object(raw);
            const status = payload.status;
            const completed = status == null || status === "" || status === "completed";
            const loopCount = payload.loop_count;
            const firstTurn = (loopCount == null || loopCount === 0) && payload.stop_hook_active !== true;
            event.canContinue = completed && firstTurn;
        }
        return event;
    },
    output(kind, context) {
        if(kind == "session-start" && context) {
            return { additional_context: context };
        }
        if(kind == "prompt") {
            return { continue: true };
        }
        return {};
    },
    continueTurn(reason) {
        return { followup_message: reason };
    },
    setup: {
        userHooks: ".cursor/hooks.json", userMcp: ".cursor/mcp.json", hookFormat: "cursor",
    },
};

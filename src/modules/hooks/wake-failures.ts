import fs from "node:fs";
import path from "node:path";
import { WAKE_FAILURE_LOG_BYTES } from "../../_defs";
import { resolveDataDirectory } from "../../_libs/paths";

/**
 * Why a wake did not reach its session, one JSON line each in `wake-failures.log` beside the
 * database: a detached watch has no stderr anyone reads, and a failed wake left no trace of its
 * reason (2026-11-02 user decision). The record never decides what happens to the wake.
 */
export function recordWakeFailure(source: "watch" | "fallback" | "board", agentId: string, error: unknown): void {
    let reason = String(error);
    if(error instanceof Error) {
        reason = error.message;
    }
    const line = JSON.stringify({ at: new Date().toISOString(), source: source, agent_id: agentId, reason: reason });
    try {
        const file = path.join(resolveDataDirectory(), "wake-failures.log");
        const size = fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
        if(size > WAKE_FAILURE_LOG_BYTES) {
            fs.renameSync(file, `${file}.old`);
        }
        fs.appendFileSync(file, `${line}\n`);
    }
    catch {
        // a full disk or a locked file leaves the failure unrecorded; the wake is still tried again
    }
}

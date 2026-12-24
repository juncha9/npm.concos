import fs from "node:fs";
import path from "node:path";

const HANDOVER_LIFETIME_MS = 60_000;

function handoverPath(dataDirectory: string): string {
    return path.join(dataDirectory, "web-sessions.json");
}

/** Leaves the signed-in browsers of a restarting server for the next one, as hashes of their session ids. */
export function leaveWebSessions(dataDirectory: string, sessionHashes: string[]): void {
    if(sessionHashes.length == 0) {
        return;
    }
    fs.writeFileSync(
        handoverPath(dataDirectory),
        JSON.stringify({ savedAtMs: Date.now(), sessionHashes: sessionHashes }),
        { encoding: "utf8", mode: 0o600 },
    );
}

/** Takes what the server before left, once; anything older than a restart takes is dropped. */
export function takeWebSessions(dataDirectory: string): string[] {
    const filePath = handoverPath(dataDirectory);
    let text: string;
    try {
        text = fs.readFileSync(filePath, "utf8");
    }
    catch {
        return [];
    }
    fs.rmSync(filePath, { force: true });
    try {
        const parsed = JSON.parse(text) as { savedAtMs?: unknown; sessionHashes?: unknown };
        const fresh = typeof parsed.savedAtMs == "number" && Math.abs(Date.now() - parsed.savedAtMs) <= HANDOVER_LIFETIME_MS;
        if(fresh == false || Array.isArray(parsed.sessionHashes) == false) {
            return [];
        }
        return parsed.sessionHashes.filter((item): item is string => typeof item == "string" && /^[0-9a-f]{64}$/.test(item));
    }
    catch {
        return [];
    }
}

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { planRegistration } from "../src/modules/cli/setup";
import { markEnded } from "../src/web/_libs/agents";
import { describeFailure, describeFailureText } from "../src/web/_libs/failures";
import { describeSetupNote } from "../src/web/_libs/format";
import { describeMessageText } from "../src/web/_libs/messages";
import { removeDirectory } from "./remove-directory";

let directory: string;

beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-web-copy-"));
});

afterEach(() => removeDirectory(directory));

describe("web copy", () => {
    it("shows every setup note in Korean", () => {
        const notes = new Set<string>();
        for(const host of ["claude", "claude-desktop", "codex", "antigravity", "cursor", "opencode"] as const) {
            const target = { host, home: directory };
            const changes = planRegistration(target, { wake: false });
            if(host == "claude" || host == "codex" || host == "opencode") {
                changes.push(...planRegistration(target, { wake: true }));
            }
            for(const note of changes.flatMap((change) => change.notes)) {
                notes.add(note);
            }
        }
        expect(notes.size).toBeGreaterThan(3);
        for(const note of notes) {
            expect(describeSetupNote(note), note).toMatch(/[가-힣]/);
        }
        expect(describeSetupNote("Something new.")).toBe("Something new.");
    });

    it("gives the reason of a failure in Korean", () => {
        const messages = [
            "Authentication required.",
            "Internal server error.",
            "a message has at most 4000 characters",
            "the console writes to agents, and this card is a person",
            "no task #12; it was deleted or never opened (task tool, action list)",
            "Pending secret request not found: sec_1",
            "ini values cannot span lines",
            "db.items: adding inside a flow collection is not supported",
            "file changed since it was read; read it again and retry",
            "Failed to save secret (Error)",
            "C:\\Users\\a\\.claude.json: invalid JSON; settings were not changed",
            "C:\\Users\\a\\.claude.json changed since preview; run setup again",
            "Docs folder path is not allowed for security reasons: C:\\Windows",
        ];
        for(const message of messages) {
            const reason = describeFailureText(message);
            expect(reason, message).toMatch(/[가-힣]/);
            expect(reason, message).not.toContain("알 수 없는 오류");
        }
        expect(describeFailure(new TypeError("Failed to fetch"))).toContain("연결하지 못했습니다");
        expect(describeFailureText("C:\\u\\.claude.json: invalid JSON; settings were not changed")).toContain("(C:\\u\\.claude.json)");
        expect(describeFailureText("Something new")).toContain("Something new");
    });

    it("shows the messages concos sends itself in Korean", () => {
        // as src/modules/server words them
        expect(describeMessageText("Please check in with concos: report your current status.")).toBe("지금 상태를 concos에 알려 주세요.");
        expect(describeMessageText("Secret saved: .env · API_KEY (written directly to file; value is never shown in chat).")).toContain(".env의 API_KEY");
        expect(describeMessageText("Secret saved: .creds/a.pem · content (written directly to file; value is never shown in chat).")).not.toContain("content");
        expect(describeMessageText("Please review your posted notice(s) (#3, #4) and remove or update any that are no longer current.")).toContain("#3, #4");
        expect(describeMessageText("Secret of the day")).toBe("Secret of the day");
    });

    it("counts a card that was taken down as ended", () => {
        const card = { agent_id: "agt_1", name: "A", client: "Codex", status: "finished" };
        expect(markEnded({ ...card, left: true, ended: false }).ended).toBe(true);
        expect(markEnded({ ...card, left: false, ended: false }).ended).toBe(false);
    });
});

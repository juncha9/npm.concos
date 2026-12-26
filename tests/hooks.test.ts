import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WAKE_FALLBACK_MS, HOOK_TEXT_LIMIT } from "../src/_defs";
import { openDatabase } from "../src/modules/store/database";
import { SCHEMA_STEPS } from "../src/modules/store/schema";
import { RoomStore } from "../src/modules/store/room-store";
import { hookClientPid, processHook } from "../src/modules/hooks/handler";
import { getHostAdapter, HOST_ADAPTERS } from "../src/modules/hooks/adapters";
import { codexThreadOf } from "../src/modules/hooks/adapters/codex";
import { watchForWake } from "../src/modules/hooks/watch";
import { describeWake } from "../src/modules/hooks/notices";
import type { HookEvent, HookEventKind } from "../src/modules/hooks/types";
import { removeDirectory } from "./remove-directory";

let directory: string;
let database: DatabaseSync;
let store: RoomStore;

beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-hooks-"));
    database = await openDatabase(directory);
    store = new RoomStore(database);
});
afterEach(async () => {
    database.close();
    await removeDirectory(directory);
});

function event(kind: HookEventKind, extra: Partial<HookEvent> = {}): HookEvent {
    return { host: "claude", sessionId: "session-1", cwd: directory, files: [], kind, ...extra };
}
function start(extra: Partial<HookEvent> = {}) {
    return store.applyHookEvent(event("session-start", extra), "dev")!.joined!;
}
function card(agentId: string) {
    return store.inspectAgent(agentId, { agentId, checkpointLimit: null, beforeCheckpointId: null }).card;
}

describe("client process liveness", () => {
    const seenAt = (agentId: string) => (database.prepare("SELECT last_seen_at FROM agent WHERE id = ?").get(agentId) as { last_seen_at: string }).last_seen_at;
    const age = (agentId: string, at: string) => database.prepare("UPDATE agent SET last_seen_at = ? WHERE id = ?").run(at, agentId);
    const old = "2026-01-01T00:00:00.000Z";

    it("keeps a session's card online from its client's MCP server before the model joins", () => {
        const joined = start({ clientPid: 4242 });
        const other = start({ sessionId: "session-2", clientPid: 5151 });
        age(joined.agent_id, old);
        age(other.agent_id, old);
        store.keepAliveForClient(4242, "9.9.9");
        expect(seenAt(joined.agent_id)).not.toBe(old);
        expect(seenAt(other.agent_id)).toBe(old);
        expect(database.prepare("SELECT concos_version FROM agent WHERE id = ?").get(joined.agent_id)).toEqual({ concos_version: "9.9.9" });
        // its session's end lets go of it
        store.applyHookEvent(event("session-end"), "dev");
        age(joined.agent_id, old);
        store.keepAliveForClient(4242);
        expect(seenAt(joined.agent_id)).toBe(old);
    });

    it("moves a client process to the session that started in it last, and learns it from any later hook", () => {
        const cleared = start({ clientPid: 4242 });
        // `/clear` starts a new session in the same client
        const next = start({ sessionId: "session-2", clientPid: 4242 });
        age(cleared.agent_id, old);
        store.keepAliveForClient(4242);
        expect(seenAt(cleared.agent_id)).toBe(old);
        expect(seenAt(next.agent_id)).not.toBe(old);
        // a session from before this version names its client on its next prompt
        const earlier = start({ sessionId: "session-3" });
        store.applyHookEvent(event("prompt", { sessionId: "session-3", clientPid: 6161 }), "dev");
        age(earlier.agent_id, old);
        store.keepAliveForClient(6161);
        expect(seenAt(earlier.agent_id)).not.toBe(old);
    });

    it("keeps the client process when the model's join merges the hook card into its earlier card", () => {
        const earlier = store.join({ room: "main", displayName: "Server", client: "Claude Code", workingDirectory: directory, workspaceRoot: null, resumeHandle: null });
        const hook = start({ clientPid: 4242 });
        const joined = store.join({ room: "main", displayName: "Server", client: "Claude Code", workingDirectory: directory, workspaceRoot: null, resumeHandle: hook.handle });
        expect(joined.agent_id).toBe(earlier.agent_id);
        age(earlier.agent_id, old);
        store.keepAliveForClient(4242);
        expect(seenAt(earlier.agent_id)).not.toBe(old);
    });

    it("reads the client process from the variable the client names, and from nothing else", () => {
        try {
            vi.stubEnv("CLAUDE_PID", "4242");
            expect(hookClientPid(getHostAdapter("claude"))).toBe(4242);
            // a Codex hook started from a Claude session's shell must not take that session's process
            expect(hookClientPid(getHostAdapter("codex"))).toBeUndefined();
            vi.stubEnv("CLAUDE_PID", "not-a-pid");
            expect(hookClientPid(getHostAdapter("claude"))).toBeUndefined();
        }
        finally { vi.unstubAllEnvs(); }
    });
});

describe("hook lifecycle", () => {
    it("restores a stable private handle across processes and keeps different hosts/sessions separate", async () => {
        const first = start();
        const second = start({ sessionId: "session-2" });
        const third = start({ host: "codex" });
        expect(new Set([first.agent_id, second.agent_id, third.agent_id]).size).toBe(3);
        // an open session's card stays when its agent finishes; its handle comes back on a restart
        expect(store.leave(first.agent_id, { summary: "kept", nextStep: null, checkpoint: "checkpoint" })).toEqual({ left: false, status: "finished", stays_until: "session_end" });
        const connection = await openDatabase(directory);
        try {
            const restarted = new RoomStore(connection).applyHookEvent(event("session-start"), "dev")!.joined!;
            expect(restarted).toMatchObject({ agent_id: first.agent_id, handle: first.handle, resumed: true });
            expect(card(first.agent_id)).toMatchObject({ left: false, summary: "kept" });
        }
        finally { connection.close(); }
        expect(store.applyHookEvent(event("session-start"), "other-room")!.joined!.agent_id).toBe(first.agent_id);
    });

    it("shares a participant with explicit MCP resume without merging same-folder agents", () => {
        const joined = start();
        const mcp = store.join({ room: "dev", displayName: "UI", client: "Claude Code", workingDirectory: directory, workspaceRoot: null, resumeHandle: joined.handle });
        expect(mcp.agent_id).toBe(joined.agent_id);
        start();
        expect(card(joined.agent_id).name).toBe("UI");
        const separate = store.join({ room: "dev", displayName: "another", client: "Claude Code", workingDirectory: directory, workspaceRoot: null, resumeHandle: null });
        expect(separate.agent_id).not.toBe(joined.agent_id);
    });

    it("adds and deduplicates edits, clears on turn/session end, and preserves model context", () => {
        const joined = start();
        store.checkIn(joined.agent_id, { update: { summary: "model summary", task: "real work" }, receivedMessageIds: [], checkpoint: "record", cursor: null, expectedRevision: null });
        store.applyHookEvent(event("file-edited", { files: ["src/a.ts", path.join(directory, "src", "b.ts")] }), "dev");
        store.applyHookEvent(event("file-edited", { files: ["src/a.ts"] }), "dev");
        expect(card(joined.agent_id).editing).toEqual(["src/a.ts", "src/b.ts"]);
        store.applyHookEvent(event("turn-end"), "dev");
        expect(card(joined.agent_id)).toMatchObject({ status: "waiting", editing: [], summary: "model summary", task: "real work" });
        store.applyHookEvent(event("prompt"), "dev");
        expect(card(joined.agent_id).status).toBe("working");
        store.applyHookEvent(event("file-edited", { files: ["src/c.ts"] }), "dev");
        store.applyHookEvent(event("session-end"), "dev");
        store.heartbeat([joined.agent_id]);
        expect(card(joined.agent_id)).toMatchObject({ online: false, left: false, editing: [] });
        expect(store.inspectAgent(joined.agent_id, { agentId: joined.agent_id, checkpointLimit: null, beforeCheckpointId: null }).checkpoints).toHaveLength(1);
    });

    it("keeps the folder a session first started in through joins and resumes from other folders", () => {
        const joined = start();
        const docs = path.join(directory, "docs-repo");
        fs.mkdirSync(docs);
        store.join({ room: "main", displayName: "Designer", client: "Claude Code", workingDirectory: docs, workspaceRoot: null, resumeHandle: joined.handle });
        expect(card(joined.agent_id)).toMatchObject({ working_directory: directory, current_directory: docs });
        // resumed or compacted after a cd: the session start's folder is where it works now
        store.applyHookEvent(event("session-start", { cwd: docs }), "dev");
        expect(card(joined.agent_id)).toMatchObject({ working_directory: directory, workspace: { path: directory }, current_directory: docs });
        store.applyHookEvent(event("session-start"), "dev");
        expect(card(joined.agent_id).current_directory).toBeUndefined();
        // a new session is a new card, with the folder it starts in
        const fresh = start({ sessionId: "session-2", cwd: docs });
        expect(card(fresh.agent_id)).toMatchObject({ working_directory: docs });
    });

    it("does not create participants on late events or revive an explicitly left participant", () => {
        expect(store.applyHookEvent(event("turn-end"), "dev")).toBeNull();
        expect(store.applyHookEvent(event("file-edited", { files: ["x.ts"] }), "dev")).toBeNull();
        const joined = start();
        // once its session ended, leaving does leave
        store.applyHookEvent(event("session-end"), "dev");
        expect(store.leave(joined.agent_id, { summary: null, nextStep: null, checkpoint: null })).toEqual({ left: true });
        expect(store.applyHookEvent(event("file-edited", { files: ["x.ts"] }), "dev")).toBeNull();
        expect(store.applyHookEvent(event("prompt"), "dev")).toBeNull();
        expect(card(joined.agent_id).left).toBe(true);
    });

    it("keeps an open session's card in the room when its agent finishes, reachable and blocked by nothing", () => {
        const joined = start();
        store.checkIn(joined.agent_id, { update: { blocker: "waiting for review", editing: ["a.ts"] }, receivedMessageIds: [], checkpoint: null, cursor: null, expectedRevision: null });
        store.leave(joined.agent_id, { summary: "done", nextStep: null, checkpoint: null });
        expect(card(joined.agent_id)).toMatchObject({ left: false, status: "finished", blocker: "", editing: [], summary: "done" });
        // a request sent next reaches it, and its hooks keep working
        const from = store.join({ room: "main", displayName: "Asker", client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: null }).agent_id;
        const question = store.sendMessage(from, { to: joined.agent_id, kind: "question", text: "one more?", replyTo: null, requestId: null }).message_id;
        expect(store.hookNotices(joined.agent_id, 0, true).map((notice) => notice.id)).toEqual([question]);
        expect(store.applyHookEvent(event("prompt"), "dev")?.notices).toMatchObject([{ id: question }]);
        expect(card(joined.agent_id).status).toBe("working");
    });

    it("keeps a message to a card that left for when it joins again", () => {
        const gone = store.join({ room: "main", displayName: "Helper", client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: null });
        store.leave(gone.agent_id, { summary: null, nextStep: null, checkpoint: null });
        const from = store.join({ room: "main", displayName: "Asker", client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: null }).agent_id;
        const sent = store.sendMessage(from, { to: gone.agent_id, kind: "question", text: "still there?", replyTo: null, requestId: null });
        expect(sent).toMatchObject({ recipient_count: 1, inactive_recipients: [gone.agent_id] });
        store.join({ room: "main", displayName: "Helper", client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: gone.handle });
        expect(store.readMessages(gone.agent_id, { messageIds: null, limit: null }).messages.map((message) => message.id)).toEqual([sent.message_id]);
    });

    it("repeats a blocker in check_in and at a turn's start until it is cleared, and clears it when work finishes", () => {
        const joined = start();
        const report = (update: Record<string, unknown>) => store.checkIn(joined.agent_id, { update, receivedMessageIds: [], checkpoint: null, cursor: null, expectedRevision: null });
        expect(report({ blocker: "needs schema review" }).blocker).toBe("needs schema review");
        expect(report({ task: "next part" }).blocker).toBe("needs schema review");
        expect(processHook(store, event("prompt"), "dev")?.context).toContain(`your card still reports blocker "needs schema review"`);
        expect(report({ blocker: "" }).blocker).toBeUndefined();
        expect(processHook(store, event("prompt"), "dev")?.context ?? "").not.toContain("blocker");
        report({ blocker: "again" });
        expect(report({ status: "finished" }).blocker).toBeUndefined();
        expect(card(joined.agent_id).blocker).toBe("");
    });

    it("dates a blocker from when it was set, for every writer, and forgets the date when it clears", () => {
        const joined = start();
        const since = () => store.getRoomOverview("main", 0).agents.find((agent) => agent.agent_id == joined.agent_id)?.blocker_since;
        expect(since()).toBeNull();
        // a writer that never names the column, as an older bridge does
        database.prepare("UPDATE agent SET blocker = 'needs review' WHERE id = ?").run(joined.agent_id);
        const first = since();
        expect(Date.now() - Date.parse(first!)).toBeLessThan(5000);
        // the same blocker again keeps its date
        database.prepare("UPDATE agent SET blocker = 'needs review', task = 'x' WHERE id = ?").run(joined.agent_id);
        expect(since()).toBe(first);
        database.prepare("UPDATE agent SET blocker = '' WHERE id = ?").run(joined.agent_id);
        expect(since()).toBeNull();
    });

    it("gives a session whose hooks came on after it started a card at its first prompt, which its own card can take over", () => {
        // the model joined by itself while no hook knew the session
        const earlier = store.join({ room: "main", displayName: "ADX/CONCOS02", client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: null });
        const prompt = event("prompt", { host: "codex", client: "Codex" });
        const result = processHook(store, prompt, "dev");
        expect(result?.context).toContain("this session's name as display_name");
        const handle = /handle=([\w-]+)/.exec(result?.context ?? "")?.[1] ?? "";
        // joining under the session's name with that handle: the earlier card takes the session over
        const named = store.join({ room: "main", displayName: "ADX/CONCOS02", client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: handle });
        expect(named).toMatchObject({ agent_id: earlier.agent_id, merged_from: expect.any(String) });
        expect(store.applyHookEvent(event("turn-end", { host: "codex" }), "dev")?.agentId).toBe(earlier.agent_id);
        expect(card(earlier.agent_id).status).toBe("waiting");
        // a session the hooks know: its prompt names only what is unread
        expect(processHook(store, prompt, "dev")).toBeUndefined();
    });

    it("points at unread messages by number only, without acknowledging them or moving the MCP cursor", () => {
        const joined = start();
        const sender = store.ensureHumanParticipant("dev", "human");
        const question = store.sendMessage(sender, { to: joined.agent_id, text: "private question body", kind: "question", replyTo: null, requestId: null });
        const sent = (["note", "notice", "reply"] as const).map((kind) => store.sendMessage(sender, {
            to: joined.agent_id, text: "body", kind, replyTo: kind == "reply" ? question.message_id : null, requestId: null,
        }).message_id);
        const before = database.prepare("SELECT delivered_seq FROM agent WHERE id = ?").get(joined.agent_id);
        const output = processHook(store, event("prompt"), "dev");
        // notes and notices are named too; an answer to another's question is only counted
        expect(output?.context).toBe(`concos: unread for you — question #${question.message_id} from human; note #${sent[0]} from human; notice #${sent[1]} from human; plus 1 other unread. Read them with read_messages.`);
        expect(database.prepare("SELECT delivered_seq FROM agent WHERE id = ?").get(joined.agent_id)).toEqual(before);
        expect(store.getInbox(joined.agent_id)).toEqual({ questions: 1, notes: 3 });
        store.checkIn(joined.agent_id, { update: {}, receivedMessageIds: [question.message_id, sent[0], sent[1]], cursor: null, expectedRevision: null, checkpoint: null });
        expect(processHook(store, event("prompt"), "dev")?.context).toBe("concos: unread for you — 1 message. Read them with read_messages.");
        expect(store.getInbox(joined.agent_id)).toEqual({ questions: 0, notes: 1 });
    });

    it("names a new hook participant after its client and folder, and tells the model how to keep it", () => {
        const result = processHook(store, event("session-start", { client: "Claude Code" }), "dev");
        expect(result?.context).toContain("resume_handle=");
        expect(result?.context).toContain("this session's name as display_name");
        const agentId = /agent_id=(agt_\w+);/.exec(result?.context ?? "")?.[1] ?? "";
        expect(card(agentId).name).toBe(`Claude Code · ${path.basename(directory)}`);
    });
});

describe("recent edited folders", () => {
    it("keeps three distinct workspace-relative folders in edit order and refreshes repeats", () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        try {
            vi.setSystemTime("2026-10-27T09:00:00.000Z");
            const joined = start();
            store.applyHookEvent(event("file-edited", { files: ["src/a.ts", "README.md", "docs/a.md", "tests/a.ts"] }));
            expect(card(joined.agent_id).recent_folders).toEqual([
                { path: "tests", at: "2026-10-27T09:00:00.000Z" },
                { path: "docs", at: "2026-10-27T09:00:00.000Z" },
                { path: ".", at: "2026-10-27T09:00:00.000Z" },
            ]);
            vi.setSystemTime("2026-10-27T09:01:00.000Z");
            store.applyHookEvent(event("file-edited", { cwd: path.join(directory, "src"), files: ["../docs/b.md", path.join(directory, "README.md")] }));
            const folders = [
                { path: ".", at: "2026-10-27T09:01:00.000Z" },
                { path: "docs", at: "2026-10-27T09:01:00.000Z" },
                { path: "tests", at: "2026-10-27T09:00:00.000Z" },
            ];
            expect(card(joined.agent_id).recent_folders).toEqual(folders);
            expect(store.getRoomOverview("main", 10).agents.find((agent) => agent.agent_id == joined.agent_id)?.recent_folders).toEqual(folders);
        }
        finally { vi.useRealTimers(); }
    });

    it("keeps outside-project edits as claims without replacing recent folders", () => {
        const joined = start();
        store.applyHookEvent(event("file-edited", { files: [path.join(directory, "..", "outside", "a.ts")] }));
        expect(card(joined.agent_id)).toMatchObject({ editing: ["../outside/a.ts"], recent_folders: [] });
        // A name beginning with two dots is still inside the project unless it is a parent segment.
        store.applyHookEvent(event("file-edited", { files: ["..internal/a.ts"] }));
        const folders = card(joined.agent_id).recent_folders;
        expect(folders[0].path).toBe("..internal");
        const files = [path.join(directory, "..", "outside", "b.ts")];
        if(process.platform == "win32") {
            const otherDrive = path.parse(directory).root[0].toUpperCase() == "C" ? "D" : "C";
            files.push(`${otherDrive}:/outside/c.ts`);
        }
        store.applyHookEvent(event("file-edited", { files }));
        expect(card(joined.agent_id).recent_folders).toEqual(folders);
        expect(card(joined.agent_id).editing).toContain("../outside/b.ts");
        if(process.platform == "win32") expect(card(joined.agent_id).editing).toContain(files[1]);
    });

    it("records only edit hooks and adds no check_in payload or change sequence for a repeated file", () => {
        const joined = start();
        const reader = store.join({ displayName: "Reader", client: "test", workingDirectory: directory, workspaceRoot: null, resumeHandle: null });
        const check = (agentId: string, editing?: string[]) => store.checkIn(agentId, {
            update: editing == null ? {} : { editing }, receivedMessageIds: [], checkpoint: null, cursor: null, expectedRevision: null,
        });
        check(joined.agent_id, ["claimed/a.ts"]);
        expect(card(joined.agent_id).recent_folders).toEqual([]);
        const empty = check(reader.agent_id);
        expect(empty.agents!.find((agent) => agent.agent_id == joined.agent_id)).not.toHaveProperty("recent_folders");
        store.applyHookEvent(event("file-edited", { files: ["src/a.ts"] }));
        expect(check(reader.agent_id).agents!.find((agent) => agent.agent_id == joined.agent_id)).not.toHaveProperty("recent_folders");
        const state = () => database.prepare("SELECT revision, changed_seq, content_changed_seq, updated_at, editing_updated_at FROM agent WHERE id = ?").get(joined.agent_id);
        const before = state();
        const folders = card(joined.agent_id).recent_folders;
        vi.useFakeTimers({ toFake: ["Date"] });
        try {
            vi.setSystemTime(Date.parse(folders[0].at) + 1000);
            store.applyHookEvent(event("file-edited", { files: ["src/a.ts"] }));
        }
        finally { vi.useRealTimers(); }
        expect(card(joined.agent_id).recent_folders[0].at).not.toBe(folders[0].at);
        expect(state()).toEqual(before);
        expect(check(reader.agent_id).agents).toBeUndefined();
        store.applyHookEvent(event("file-edited"));
        expect(state()).toEqual(before);
    });

    it("keeps folders through turn end, bridge restart and compaction, then clears on session end or leave", () => {
        const joined = start();
        store.applyHookEvent(event("file-edited", { files: ["src/a.ts"] }));
        const folders = card(joined.agent_id).recent_folders;
        store.applyHookEvent(event("turn-end"));
        expect(card(joined.agent_id)).toMatchObject({ editing: [], recent_folders: folders });
        store.disconnect([joined.agent_id]);
        start();
        expect(card(joined.agent_id).recent_folders).toEqual(folders);
        store.applyHookEvent(event("session-end"));
        expect(card(joined.agent_id).recent_folders).toEqual([]);
        start();
        store.applyHookEvent(event("file-edited", { files: ["docs/a.md"] }));
        // finishing while the session is open keeps the card, and where it last worked
        store.leave(joined.agent_id, { summary: null, nextStep: null, checkpoint: null });
        expect(card(joined.agent_id).recent_folders).toEqual([expect.objectContaining({ path: "docs" })]);
        store.applyHookEvent(event("session-end"));
        expect(card(joined.agent_id).recent_folders).toEqual([]);
        store.leave(joined.agent_id, { summary: null, nextStep: null, checkpoint: null });
        expect(store.applyHookEvent(event("file-edited", { files: ["late/a.ts"] }))).toBeNull();
    });

    it("transfers hook folders to the named card and rebases them when the project root moves", () => {
        const nested = path.join(directory, "repo");
        fs.mkdirSync(nested);
        const earlier = store.join({ displayName: "Named", client: "test", workingDirectory: nested, workspaceRoot: null, resumeHandle: null });
        const hooked = start({ cwd: nested });
        store.applyHookEvent(event("file-edited", { cwd: nested, files: ["README.md", "src/a.ts"] }));
        const folders = card(hooked.agent_id).recent_folders;
        const merged = store.join({ displayName: "Named", client: "test", workingDirectory: nested, workspaceRoot: null, resumeHandle: hooked.handle });
        expect(merged.agent_id).toBe(earlier.agent_id);
        expect(card(merged.agent_id).recent_folders).toEqual(folders);
        store.join({ displayName: "Named", client: "test", workingDirectory: nested, workspaceRoot: directory, resumeHandle: hooked.handle });
        expect(card(merged.agent_id).recent_folders).toEqual([
            { path: "repo/src", at: folders[0].at }, { path: "repo", at: folders[1].at },
        ]);
        store.applyHookEvent(event("file-edited", { cwd: nested, files: ["src/b.ts"] }));
        expect(card(merged.agent_id).recent_folders.map((folder) => folder.path)).toEqual(["repo/src", "repo"]);
    });
});

describe("turn end", () => {
    function joinOther(displayName: string) {
        return store.join({ room: "main", displayName, client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: null });
    }
    function send(from: string, to: string | string[], kind: "question" | "reply" | "note" = "question", replyTo: number | null = null) {
        return store.sendMessage(from, { to, kind, text: "body", replyTo, requestId: null }).message_id;
    }
    const turnEnd = (canContinue: boolean) => store.applyHookEvent(event("turn-end", { canContinue }), "dev");

    it("continues once for a new question, staying at work with its editing claims", () => {
        const joined = start();
        const asker = joinOther("Asker");
        store.applyHookEvent(event("prompt"), "dev");
        store.applyHookEvent(event("file-edited", { files: ["src/a.ts"] }), "dev");
        const first = send(asker.agent_id, joined.agent_id);
        expect(turnEnd(true)?.continueFor?.map((notice) => notice.id)).toEqual([first]);
        expect(card(joined.agent_id)).toMatchObject({ status: "working", editing: ["src/a.ts"] });
        // the same message, still unacknowledged because the next MCP call has not come: no second continuation
        expect(turnEnd(true)?.continueFor).toBeUndefined();
        expect(card(joined.agent_id)).toMatchObject({ status: "waiting", editing: [] });
        const second = send(asker.agent_id, joined.agent_id);
        expect(turnEnd(true)?.continueFor?.map((notice) => notice.id)).toEqual([second]);
    });

    it("receives at the turn end what went out in full during the turn, and continues only for the rest", () => {
        const joined = start();
        const asker = joinOther("Asker");
        const read = send(asker.agent_id, joined.agent_id);
        const previewed = send(asker.agent_id, joined.agent_id);
        // read_messages gave the first one whole; the second showed only as a cut preview
        store.markDelivered(joined.agent_id, [read]);
        expect(turnEnd(true)?.continueFor?.map((notice) => notice.id)).toEqual([previewed]);
        expect(store.getInbox(joined.agent_id)).toEqual({ questions: 1, notes: 0 });
        // a turn end that does not continue receives too
        store.markDelivered(joined.agent_id, [previewed]);
        turnEnd(false);
        expect(store.getInbox(joined.agent_id)).toBeUndefined();
    });

    it("lets a turn the host is already continuing end, and points out its message at the next turn end", () => {
        const joined = start();
        const asker = joinOther("Asker");
        const question = send(asker.agent_id, joined.agent_id);
        expect(turnEnd(false)?.continueFor).toBeUndefined();
        expect(card(joined.agent_id).status).toBe("waiting");
        expect(turnEnd(true)?.continueFor?.map((notice) => notice.id)).toEqual([question]);
    });

    it("points at questions named to it and answers to its own questions only", () => {
        const joined = start();
        const asker = joinOther("Asker");
        const other = joinOther("Other");
        const direct = send(asker.agent_id, joined.agent_id);
        const group = send(asker.agent_id, [joined.agent_id, other.agent_id]);
        send(asker.agent_id, "all");
        const note = send(asker.agent_id, joined.agent_id, "note");
        const mine = send(joined.agent_id, asker.agent_id);
        const answer = send(asker.agent_id, joined.agent_id, "reply", mine);
        // an answer to the asker's own question, and an answer to an answer
        send(asker.agent_id, joined.agent_id, "reply", direct);
        const myAnswer = send(joined.agent_id, asker.agent_id, "reply", direct);
        const answerToMine = send(asker.agent_id, joined.agent_id, "reply", myAnswer);
        expect(store.hookNotices(joined.agent_id).map((notice) => notice.id)).toEqual([direct, group, answer]);
        // a prompt's line names notes and answers to its answers too; a turn end still continues only for the others
        expect(store.applyHookEvent(event("prompt"), "dev")?.notices?.map((notice) => notice.id)).toEqual([direct, group, note, answer, answerToMine]);
        expect(processHook(store, event("prompt"), "dev")?.context).toContain(`note #${note} from Asker`);
        expect(turnEnd(true)?.continueFor?.map((notice) => notice.id)).toEqual([direct, group, answer]);
    });

    it("names up to three messages with sender and first topic, counts the rest, and carries all their texts", () => {
        const joined = start();
        const asker = joinOther("Asker");
        const ids = [1, 2, 3, 4].map((n) => store.sendMessage(asker.agent_id, {
            to: joined.agent_id, kind: "question", text: `body ${n}`, replyTo: null, requestId: null, topics: ["concos_hooks"],
        }).message_id);
        const result = processHook(store, event("turn-end", { canContinue: true }), "dev");
        const reason = result?.continueReason ?? "";
        expect(reason).toContain(`question #${ids[0]} from Asker [concos_hooks]; question #${ids[1]}`);
        expect(reason).toContain("; 1 more.");
        expect(reason).toContain(`#${ids[0]} question from Asker:\nbody 1\n\n#${ids[1]} question from Asker:\nbody 2`);
        // the fourth goes unnamed in the line, but its text comes too, so nothing is left to read
        expect(reason).toContain(`#${ids[3]} question from Asker:\nbody 4`);
        expect(reason).toMatch(/\n\nThe texts above count as read\. Answer questions with kind reply if they need one, then finish\.$/);
        expect(result?.delivered).toEqual({ agentId: joined.agent_id, messageIds: ids });
        // a prompt only names them
        expect(processHook(store, event("prompt"), "dev")?.context).not.toContain("body 1");
    });

    it("carries every text that fits the hook limit, and none a host would alter or cut", () => {
        const joined = start();
        const asker = joinOther("Asker");
        const ask = (text: string) => store.sendMessage(asker.agent_id, { to: joined.agent_id, kind: "question", text: text, replyTo: null, requestId: null }).message_id;
        const first = ask("a".repeat(4000));
        const second = ask("b".repeat(4000));
        ask("c".repeat(4000));
        const small = ask("50% done");
        const notices = store.hookNotices(joined.agent_id, 0, true);
        const wake = describeWake(notices, 4);
        // the third would take the text past the limit; the small one after it still fits
        expect(wake.delivered).toEqual([first, second, small]);
        expect(wake.text.length).toBeLessThanOrEqual(HOOK_TEXT_LIMIT);
        expect(wake.text).toContain(`#${small} question from Asker:\n50% done`);
        expect(wake.text).toContain("Read the rest with read_messages.");
        // cmd.exe takes one 4,000-character text and would drop the %, so the rest go by number there
        const codexWake = describeWake(notices, 4, getHostAdapter("codex").wakeCarries);
        expect(codexWake.delivered).toEqual(process.platform == "win32" ? [first] : [first, second, small]);
    });

    it("does not point a prompt at what a wake already carried in full", () => {
        const joined = start();
        const asker = joinOther("Asker");
        const carried = store.sendMessage(asker.agent_id, { to: joined.agent_id, kind: "note", text: "role changed", replyTo: null, requestId: null }).message_id;
        // the wake that started this turn carried it; it counts as received when the turn ends
        store.markDelivered(joined.agent_id, [carried]);
        expect(processHook(store, event("prompt"), "dev")?.context).toBeUndefined();
        const waiting = store.sendMessage(asker.agent_id, { to: joined.agent_id, kind: "question", text: "which?", replyTo: null, requestId: null }).message_id;
        expect(processHook(store, event("prompt"), "dev")?.context).toBe(`concos: unread for you — question #${waiting} from Asker. Read them with read_messages.`);
        // still unread until the turn ends, so the board and a new session still see it
        expect(store.pendingFor(joined.agent_id).map((message) => message.id)).toEqual([carried, waiting]);
    });

    it("never points out a message sent with wake false, and tells the board why", () => {
        const joined = start();
        const asker = joinOther("Asker");
        const quiet = store.sendMessage(asker.agent_id, { to: joined.agent_id, kind: "note", text: "fyi", replyTo: null, requestId: null, wake: false }).message_id;
        // a question always wakes
        const question = store.sendMessage(asker.agent_id, { to: joined.agent_id, kind: "question", text: "which?", replyTo: null, requestId: null, wake: false }).message_id;
        expect(store.hookNotices(joined.agent_id, 0, true).map((notice) => notice.id)).toEqual([question]);
        expect(store.pendingFor(joined.agent_id)).toMatchObject([
            { id: quiet, wake_target: false, wake_reason: "sent_without_wake" },
            { id: question, wake_target: true, wake_reason: null },
        ]);
        expect(processHook(store, event("prompt"), "dev")?.context).toMatch(/question #\d+ from Asker; plus 1 other unread\./);
    });

    it("never continues a turn on a host without a way to continue it", () => {
        const payload = { session_id: "s", sessionId: "s", conversation_id: "s", conversationId: "s", cwd: directory };
        expect(HOST_ADAPTERS.filter((adapter) => adapter.continueTurn != null).map((adapter) => adapter.id)).toEqual(["claude", "codex", "antigravity", "cursor", "opencode"]);
        for(const id of ["claude", "codex"]) {
            const adapter = getHostAdapter(id);
            expect(adapter.normalize("turn-end", { ...payload, stop_hook_active: false })?.canContinue).toBe(true);
            expect(adapter.normalize("turn-end", { ...payload, stop_hook_active: true })?.canContinue).toBe(false);
            expect(adapter.continueTurn?.("why")).toEqual({ decision: "block", reason: "why" });
        }
        const antigravity = getHostAdapter("antigravity");
        expect(antigravity.normalize("turn-end", { ...payload, continuationActive: false, terminationReason: "NO_TOOL_CALL" })?.canContinue).toBe(true);
        expect(antigravity.normalize("turn-end", { ...payload, continuationActive: true, terminationReason: "NO_TOOL_CALL" })?.canContinue).toBe(false);
        expect(antigravity.normalize("turn-end", { ...payload, continuationActive: false, terminationReason: "USER_CANCELED" })?.canContinue).toBe(false);
        expect(antigravity.normalize("turn-end", { ...payload, continuationActive: false, terminationReason: "ERROR" })?.canContinue).toBe(false);
        expect(antigravity.continueTurn?.("why")).toEqual({ decision: "continue", reason: "why" });
        const cursor = getHostAdapter("cursor");
        expect(cursor.normalize("turn-end", { ...payload, status: "completed", loop_count: 0 })?.canContinue).toBe(true);
        expect(cursor.normalize("turn-end", payload)?.canContinue).toBe(true);
        expect(cursor.normalize("turn-end", { ...payload, status: "aborted", loop_count: 0 })?.canContinue).toBe(false);
        expect(cursor.normalize("turn-end", { ...payload, status: "error", loop_count: 0 })?.canContinue).toBe(false);
        expect(cursor.normalize("turn-end", { ...payload, status: "completed", loop_count: 1 })?.canContinue).toBe(false);
        expect(cursor.normalize("turn-end", { ...payload, status: "completed", loop_count: 0, stop_hook_active: true })?.canContinue).toBe(false);
        expect(cursor.continueTurn?.("why")).toEqual({ followup_message: "why" });
        const opencode = getHostAdapter("opencode");
        expect(opencode.normalize("turn-end", { ...payload, stop_hook_active: false })?.canContinue).toBe(true);
        expect(opencode.normalize("turn-end", { ...payload, stop_hook_active: true })?.canContinue).toBe(false);
        expect(opencode.continueTurn?.("why")).toEqual({ decision: "block", reason: "why" });
        const copilot = getHostAdapter("copilot").normalize("turn-end", payload);
        expect(copilot?.canContinue).toBeUndefined();
        const joined = start({ host: "copilot" });
        send(joinOther("Asker").agent_id, joined.agent_id);
        expect(store.applyHookEvent({ ...copilot!, host: "copilot", sessionId: "session-1" }, "dev")?.continueFor).toBeUndefined();
    });
});

describe("idle wake", () => {
    function asker() {
        return store.join({ room: "main", displayName: "Asker", client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: null }).agent_id;
    }
    function ask(from: string, to: string) {
        return store.sendMessage(from, { to, kind: "question", text: "body", replyTo: null, requestId: null }).message_id;
    }
    const watch = () => store.startWakeWatch(event("watch"))!;

    it("wakes once a question is waiting after the quiet time, then ends that watch", () => {
        const joined = start();
        const from = asker();
        const live = watch();
        expect(store.checkWakeWatch(live, true)).toEqual({ state: "wait" });
        const question = ask(from, joined.agent_id);
        expect(store.checkWakeWatch(live, false)).toEqual({ state: "wait" });
        expect(store.checkWakeWatch(live, true)).toMatchObject({ state: "wake", notices: [{ id: question }] });
        expect(store.checkWakeWatch(live, true)).toEqual({ state: "stop" });
        // pointed out once: neither the next turn end nor the next watch comes back to it
        expect(store.applyHookEvent(event("turn-end", { canContinue: true }), "dev")?.continueFor).toBeUndefined();
        expect(store.checkWakeWatch(watch(), true)).toEqual({ state: "wait" });
    });

    it("wakes for a note or notice named to the session too, but never for a post to the room", () => {
        const joined = start();
        const from = asker();
        const live = watch();
        store.sendMessage(from, { to: "all", kind: "notice", text: "for reference", replyTo: null, requestId: null });
        expect(store.checkWakeWatch(live, true)).toEqual({ state: "wait" });
        const note = store.sendMessage(from, { to: joined.agent_id, kind: "notice", text: "report", replyTo: null, requestId: null }).message_id;
        expect(store.checkWakeWatch(live, true)).toMatchObject({ state: "wake", notices: [{ id: note, kind: "notice" }] });
        // a turn end still continues only for questions and answers
        store.sendMessage(from, { to: joined.agent_id, kind: "note", text: "fyi", replyTo: null, requestId: null });
        expect(store.applyHookEvent(event("turn-end", { canContinue: true }), "dev")?.continueFor).toBeUndefined();
    });

    it.each(["note", "notice"] as const)("receives a %s read as the woken turn's last call when its guarded Stop runs", async (kind) => {
        const joined = start();
        const from = asker();
        const delivered = store.sendMessage(from, { to: joined.agent_id, kind, text: "read this whole message", replyTo: null, requestId: null }).message_id;
        const reminded = store.sendMessage(from, { to: joined.agent_id, kind: "note", text: "only named by the reminder", replyTo: null, requestId: null }).message_id;
        expect(store.checkWakeWatch(watch(), true)).toMatchObject({ state: "wake", notices: [{ id: delivered }, { id: reminded }] });
        store.applyHookEvent(event("prompt"), "dev");

        // The woken model reads one whole message, then makes no further MCP call. Its bridge
        // records delivery; a separate Stop process must receive it even with stop_hook_active.
        const bridge = await openDatabase(directory);
        try {
            const bridgeStore = new RoomStore(bridge);
            const result = bridgeStore.readMessages(joined.agent_id, { messageIds: [delivered], limit: null });
            expect(result.messages.map((message) => message.id)).toEqual([delivered]);
            bridgeStore.markDelivered(joined.agent_id, result.messages.map((message) => message.id));
        }
        finally { bridge.close(); }
        expect(store.getInbox(joined.agent_id)).toEqual({ questions: 0, notes: 2 });
        const stop = getHostAdapter("claude").normalize("turn-end", {
            session_id: "session-1", cwd: directory, stop_hook_active: true,
        })!;
        expect(stop.canContinue).toBe(false);
        expect(processHook(store, stop, "dev")).toBeUndefined();
        expect(card(joined.agent_id).status).toBe("waiting");
        expect(store.getInbox(joined.agent_id)).toEqual({ questions: 0, notes: 1 });
        expect(store.readMessages(joined.agent_id, { messageIds: null, limit: null }).messages.map((message) => message.id)).toEqual([reminded]);
        expect(store.checkWakeWatch(watch(), true)).toEqual({ state: "wait" });
    });

    it("wakes for an answer to its own answer, which a turn end does not continue for", () => {
        const joined = start();
        const from = asker();
        const question = ask(joined.agent_id, from);
        const answer = store.sendMessage(from, { to: joined.agent_id, kind: "reply", text: "done, may I ship it?", replyTo: question, requestId: null }).message_id;
        const report = store.sendMessage(joined.agent_id, { to: from, kind: "reply", text: "reviewed, ship it?", replyTo: answer, requestId: null }).message_id;
        const approval = store.sendMessage(from, { to: joined.agent_id, kind: "reply", text: "approved", replyTo: report, requestId: null }).message_id;
        store.acknowledge(joined.agent_id, [answer]);
        expect(store.applyHookEvent(event("turn-end", { canContinue: true }), "dev")?.continueFor).toBeUndefined();
        expect(store.checkWakeWatch(watch(), true)).toMatchObject({ state: "wake", notices: [{ id: approval, kind: "reply" }] });
    });

    it("leaves a group answer to another's message for the copied agent's next turn", () => {
        const joined = start();
        const from = asker();
        const other = store.join({ room: "main", displayName: "Other", client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: null }).agent_id;
        const question = ask(other, from);
        const answer = store.sendMessage(from, { to: [other, joined.agent_id], kind: "reply", text: "answer", replyTo: question, requestId: null }).message_id;
        const followUp = store.sendMessage(other, { to: [from, joined.agent_id], kind: "reply", text: "one more thing", replyTo: answer, requestId: null }).message_id;
        expect(store.hookNotices(joined.agent_id, 0, true)).toEqual([]);
        expect(store.readMessages(joined.agent_id, { messageIds: null, limit: null }).messages.map((message) => message.id)).toEqual([answer, followUp]);
        expect(store.checkWakeWatch(watch(), true)).toEqual({ state: "wait" });
    });

    it.each(["note", "notice"] as const)("wakes for an answer to its own %s, which a turn end does not continue for", (kind) => {
        const joined = start();
        const from = asker();
        const handedOver = store.sendMessage(joined.agent_id, { to: from, kind, text: "please do this", replyTo: null, requestId: null }).message_id;
        const result = store.sendMessage(from, { to: joined.agent_id, kind: "reply", text: "done", replyTo: handedOver, requestId: null }).message_id;
        expect(store.applyHookEvent(event("turn-end", { canContinue: true }), "dev")?.continueFor).toBeUndefined();
        expect(store.checkWakeWatch(watch(), true)).toMatchObject({ state: "wake", notices: [{ id: result, kind: "reply" }] });
    });

    it("wakes for a question the last turn end could not point out", () => {
        const joined = start();
        const question = ask(asker(), joined.agent_id);
        // a turn the host was already continuing ends without continuing again
        store.applyHookEvent(event("turn-end", { canContinue: false }), "dev");
        expect(store.checkWakeWatch(watch(), true)).toMatchObject({ state: "wake", notices: [{ id: question }] });
    });

    it("ends a watch when a prompt arrives, a newer watch starts, or the session ends", () => {
        start();
        const first = watch();
        store.applyHookEvent(event("prompt"), "dev");
        expect(store.checkWakeWatch(first, true)).toEqual({ state: "stop" });
        const second = watch();
        const third = watch();
        expect(store.checkWakeWatch(second, true)).toEqual({ state: "stop" });
        expect(store.checkWakeWatch(third, true)).toEqual({ state: "wait" });
        store.applyHookEvent(event("session-end"), "dev");
        expect(store.checkWakeWatch(third, true)).toEqual({ state: "stop" });
        expect(store.startWakeWatch(event("watch", { sessionId: "never-started" }))).toBeNull();
    });

    it("leaves the ending to the prompt's own watch where prompts start one, whichever hook runs first", () => {
        const joined = start();
        // the prompt's watch starts before the prompt hook records the prompt: the prompt does not end it
        const fromPrompt = watch();
        store.applyHookEvent(event("prompt", { keepsWatch: true }), "dev");
        expect(store.checkWakeWatch(fromPrompt, true)).toEqual({ state: "wait" });
        // the next prompt's watch replaces it, as a turn end's does
        const next = watch();
        store.applyHookEvent(event("prompt", { keepsWatch: true }), "dev");
        expect(store.checkWakeWatch(fromPrompt, true)).toEqual({ state: "stop" });
        // that turn is stopped with Esc and never runs Stop: its prompt's watch is still there to wake the session
        const question = ask(asker(), joined.agent_id);
        expect(store.checkWakeWatch(next, true)).toMatchObject({ state: "wake", notices: [{ id: question }] });
    });

    it("waits a little for the card of a session whose start hook runs beside its watch", async () => {
        const waking = watchForWake(store, event("watch"), { idleMs: 0, pollMs: 20, watchMs: 2000, startTries: 5 });
        await new Promise((resolve) => setTimeout(resolve, 30));
        const joined = start();
        ask(asker(), joined.agent_id);
        expect(await waking).toContain("question");
        expect(await watchForWake(store, event("watch", { sessionId: "never-started" }), { idleMs: 0, pollMs: 5, watchMs: 2000, startTries: 5 })).toBeNull();
    });

    it("wakes a session for every new message with no hourly limit, keeping the last hour's wake times", () => {
        const joined = start();
        const from = asker();
        const nowMs = Date.now();
        for(let index = 0; index < 6; index += 1) {
            ask(from, joined.agent_id);
            expect(store.checkWakeWatch(watch(), true, nowMs + index * 1000).state).toBe("wake");
        }
        ask(from, joined.agent_id);
        expect(store.checkWakeWatch(watch(), true, nowMs + 60 * 60 * 1000 + 2500).state).toBe("wake");
        // the wakes at +0, +1 and +2 seconds are over an hour old by then
        const row = database.prepare("SELECT woken_at_list FROM agent WHERE id = ?").get(joined.agent_id) as { woken_at_list: string };
        expect(JSON.parse(row.woken_at_list)).toHaveLength(4);
    });

    it("keeps a session's card connected, and its watch going, when one of its MCP servers exits", () => {
        const joined = start();
        const live = watch();
        // a client restarting its MCP server within the open session
        store.disconnect([joined.agent_id]);
        expect(database.prepare("SELECT disconnected_at FROM agent WHERE id = :id").get({ id: joined.agent_id })).toEqual({ disconnected_at: null });
        expect(store.checkWakeWatch(live, true)).toEqual({ state: "wait" });
        // the session's own end still ends it
        store.applyHookEvent(event("session-end"), "dev");
        expect(store.checkWakeWatch(live, true)).toEqual({ state: "stop" });
    });

    it("tells of the other unread messages in the wake line, so the woken turn reads them too", async () => {
        const joined = start();
        const from = asker();
        // a note sent with wake false wakes nobody, but stays unread
        store.sendMessage(from, { to: joined.agent_id, kind: "note", text: "fyi", replyTo: null, requestId: null, wake: false });
        const waking = watchForWake(store, event("watch"), { idleMs: 0, pollMs: 5, watchMs: 2000 });
        setTimeout(() => ask(from, joined.agent_id), 30);
        expect(await waking).toMatch(/^concos: unread for you — question #\d+ from Asker; plus 1 other unread\.\n\n#\d+ question from Asker:\nbody\n\nThe texts above count as read\. Read the rest with read_messages\./);
        // the woken turn's prompt names only what the wake did not carry
        expect(processHook(store, event("prompt"), "dev")?.context).toBe("concos: unread for you — 1 message. Read them with read_messages.");
    });

    it("keeps the waiting card online while it watches, and ends once the client that ran it is gone", async () => {
        const joined = start();
        database.prepare("UPDATE agent SET last_seen_at = :old WHERE id = :id").run({ old: "2026-01-01T00:00:00.000Z", id: joined.agent_id });
        // stands in for the Claude Code process that started the watch, then quits
        const client = spawn(process.execPath, ["-e", "setTimeout(() => {}, 300)"], { stdio: "ignore" });
        const startedMs = Date.now();
        expect(await watchForWake(store, event("watch"), { idleMs: 0, pollMs: 10, watchMs: 10_000, keepAliveMs: 0 }, { keepOnline: true, parentPid: client.pid })).toBeNull();
        expect(Date.now() - startedMs).toBeLessThan(5000);
        const seen = database.prepare("SELECT last_seen_at FROM agent WHERE id = :id").get({ id: joined.agent_id }) as { last_seen_at: string };
        expect(Date.now() - Date.parse(seen.last_seen_at)).toBeLessThan(5000);
    });

    it("does not keep the card online for a parent already gone when the watch starts, but still watches", async () => {
        const joined = start();
        database.prepare("UPDATE agent SET last_seen_at = :old WHERE id = :id").run({ old: "2026-01-01T00:00:00.000Z", id: joined.agent_id });
        // a launcher that ran the watch and left: nothing vouches for the session any more
        const launcher = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
        await new Promise((resolve) => launcher.once("exit", resolve));
        const waking = watchForWake(store, event("watch"), { idleMs: 0, pollMs: 5, watchMs: 2000, keepAliveMs: 0 }, { keepOnline: true, parentPid: launcher.pid });
        setTimeout(() => ask(asker(), joined.agent_id), 50);
        expect(await waking).toMatch(/^concos: unread for you — question #\d+ from Asker\./);
        expect(database.prepare("SELECT last_seen_at FROM agent WHERE id = :id").get({ id: joined.agent_id })).toEqual({ last_seen_at: "2026-01-01T00:00:00.000Z" });
        // started through a shell, which outlives a killed client: the watch only wakes
        expect(await watchForWake(store, event("watch"), { idleMs: 0, pollMs: 5, watchMs: 100, keepAliveMs: 0 }, { keepOnline: false })).toBeNull();
        expect(database.prepare("SELECT last_seen_at FROM agent WHERE id = :id").get({ id: joined.agent_id })).toEqual({ last_seen_at: "2026-01-01T00:00:00.000Z" });
    });

    it("resolves the watch with the wake line when a question arrives, or with nothing when its time runs out", async () => {
        const joined = start();
        const from = asker();
        const waking = watchForWake(store, event("watch"), { idleMs: 0, pollMs: 5, watchMs: 2000 });
        let id = 0;
        setTimeout(() => { id = ask(from, joined.agent_id); }, 30);
        expect(await waking).toMatch(/^concos: unread for you — question #\d+ from Asker\.\n\n#\d+ question from Asker:\nbody\n\nThe texts above count as read\. Answer questions with kind reply if they need one\.$/);
        // carried in full: delivered now, received when the woken turn ends
        const receipt = () => database.prepare("SELECT delivered_at IS NOT NULL AS delivered, received_at IS NOT NULL AS received FROM message_receipt WHERE message_id = ?").get(id);
        expect(receipt()).toEqual({ delivered: 1, received: 0 });
        store.applyHookEvent(event("turn-end", { canContinue: true }), "dev");
        expect(receipt()).toEqual({ delivered: 1, received: 1 });
        expect(await watchForWake(store, event("watch"), { idleMs: 0, pollMs: 5, watchMs: 40 })).toBeNull();
    });

    it("carries a message's references with its text, and goes by number when the host could not carry them", () => {
        const joined = start();
        const from = asker();
        const id = store.sendMessage(from, {
            to: joined.agent_id, kind: "question", text: "body", replyTo: null, requestId: null, references: ["docs/api.md:40-72", "docs/a%20b.md"],
        }).message_id;
        const notices = store.hookNotices(joined.agent_id, 0, true);
        expect(notices).toMatchObject([{ id, references: ["docs/api.md:40-72", "docs/a%20b.md"] }]);
        const carried = describeWake(notices, 1);
        expect(carried.text).toContain(`#${id} question from Asker:\nbody\nReferences:\n- docs/api.md:40-72\n- docs/a%20b.md\n\nThe texts above count as read.`);
        // the host's check sees the references too: cmd.exe would eat their % as it would the text's
        const byNumber = describeWake(notices, 1, (body) => /["%]/.test(body) == false);
        expect(byNumber).toEqual({ text: expect.stringContaining(`question #${id} from Asker`), delivered: [] });
        expect(byNumber.text).not.toContain("References:");
    });

    it("takes a wake the host did not take back, keeps the reason, and counts nothing as delivered", async () => {
        const joined = start();
        const from = asker();
        const id = ask(from, joined.agent_id);
        vi.stubEnv("CONCOS_HOME", directory);
        let failed: string | null = "not finished";
        try {
            failed = await watchForWake(store, event("watch"), { idleMs: 0, pollMs: 5, watchMs: 2000 }, { keepOnline: true }, {
                deliver: () => Promise.reject(new Error("codex queue failed (exit 1): no such thread")),
            });
        }
        finally { vi.unstubAllEnvs(); }
        expect(failed).toBeNull();
        expect(database.prepare("SELECT delivered_at FROM message_receipt WHERE message_id = ?").get(id)).toEqual({ delivered_at: null });
        expect(store.pendingFor(joined.agent_id)).toMatchObject([{ id: id, notified: false, wake_target: true }]);
        const logged = JSON.parse(fs.readFileSync(path.join(directory, "wake-failures.log"), "utf8"));
        expect(logged).toMatchObject({ source: "watch", agent_id: joined.agent_id, reason: "codex queue failed (exit 1): no such thread" });
        // nothing else needs to come for it: the next watch wakes for the same message
        expect(await watchForWake(store, event("watch"), { idleMs: 0, pollMs: 5, watchMs: 2000 })).toContain(`question #${id}`);
    });

    it("still takes the wake back when the database stays busy for a moment", async () => {
        const joined = start();
        const id = ask(asker(), joined.agent_id);
        const undo = vi.spyOn(store, "undoWake").mockImplementationOnce(() => { throw new Error("database is locked"); });
        vi.stubEnv("CONCOS_HOME", directory);
        try {
            await watchForWake(store, event("watch"), { idleMs: 0, pollMs: 5, watchMs: 2000 }, { keepOnline: true }, {
                deliver: () => Promise.reject(new Error("codex queue failed")),
            });
        }
        finally {
            vi.unstubAllEnvs();
            undo.mockRestore();
        }
        expect(store.pendingFor(joined.agent_id)).toMatchObject([{ id: id, notified: false }]);
    });
});

describe("Codex idle wake", () => {
    const codex = getHostAdapter("codex");
    const THREAD_ID = "01a16d85-083e-7373-9dd6-6ae1676b6d7c";

    it("watches in the background and hands the wake line to the session with codex queue", async () => {
        expect(codex.wake).toEqual([{ event: "Stop", kind: "watch", timeout: 3660, async: true }]);
        // a stand-in codex first on PATH writes down what it was given
        const bin = path.join(directory, "bin");
        fs.mkdirSync(bin);
        const record = path.join(bin, "args.json");
        fs.writeFileSync(path.join(bin, "fake-codex.cjs"), `require("node:fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));`);
        if(process.platform == "win32") {
            fs.writeFileSync(path.join(bin, "codex.cmd"), `@"${process.execPath}" "%~dp0fake-codex.cjs" %*\r\n`);
        }
        else {
            fs.writeFileSync(path.join(bin, "codex"), `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/fake-codex.cjs" "$@"\n`, { mode: 0o755 });
        }
        const line = `concos: unread for you — question #7 from A&B "Ops" 100% [ops_deploy]. Read them with read_messages.`;
        vi.stubEnv("PATH", `${bin}${path.delimiter}${process.env.PATH}`);
        let carried: string[] = [];
        try {
            await codex.deliverWake!(THREAD_ID, "#7 question from A:\nfirst line\r\nsecond line");
            carried = JSON.parse(fs.readFileSync(record, "utf8"));
            await codex.deliverWake!(THREAD_ID, line);
        }
        finally { vi.unstubAllEnvs(); }
        // cmd.exe still reads " and % inside quotes, so on Windows the line goes without them
        const delivered = process.platform == "win32"
            ? `concos: unread for you — question #7 from A&B 'Ops' 100 [ops_deploy]. Read them with read_messages.`
            : line;
        expect(JSON.parse(fs.readFileSync(record, "utf8"))).toEqual(["queue", "--thread", THREAD_ID, "--message", delivered]);
        // a carried message keeps its lines: cmd.exe ends the command at a line break, so they show as a mark
        expect(carried[4]).toBe(process.platform == "win32" ? "#7 question from A: ⏎ first line ⏎ second line" : "#7 question from A:\nfirst line\r\nsecond line");
    });

    it("refuses a session id that is not a Codex thread id, before running anything", async () => {
        await expect(codex.deliverWake!("session-1 & calc", "line")).rejects.toThrow(/invalid Codex session id/);
    });

    it("reports a failed codex queue by its exit code and stderr, never the text it was given", async () => {
        const bin = path.join(directory, "bin");
        fs.mkdirSync(bin);
        fs.writeFileSync(path.join(bin, "fake-codex.cjs"), `console.error("no such thread"); process.exit(3);`);
        if(process.platform == "win32") {
            fs.writeFileSync(path.join(bin, "codex.cmd"), `@"${process.execPath}" "%~dp0fake-codex.cjs" %*\r\n`);
        }
        else {
            fs.writeFileSync(path.join(bin, "codex"), `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/fake-codex.cjs" "$@"\n`, { mode: 0o755 });
        }
        vi.stubEnv("PATH", `${bin}${path.delimiter}${process.env.PATH}`);
        try {
            await expect(codex.deliverWake!(THREAD_ID, "a private message")).rejects.toThrow(/^codex queue failed \(exit 3\): no such thread$/);
        }
        finally { vi.unstubAllEnvs(); }
    });

    const asker = () => store.join({ room: "main", displayName: "Asker", client: "Claude Code", workingDirectory: directory, workspaceRoot: null, resumeHandle: null }).agent_id;
    const ask = (from: string, to: string) => store.sendMessage(from, { to, kind: "question", text: "body", replyTo: null, requestId: null }).message_id;
    // runs `act` with the clock at `ms`
    const at = <T>(ms: number, act: () => T): T => {
        vi.useFakeTimers({ now: ms, toFake: ["Date"] });
        try {
            return act();
        }
        finally { vi.useRealTimers(); }
    };
    // a live session's own server keeps its card online with a heartbeat
    const online = (agentId: string, ms: number) => at(ms, () => store.keepAlive(agentId));

    it("lets the MCP server wake a session no watch woke, once the message and the agent have been quiet long enough", () => {
        const session = { host: "codex", sessionId: THREAD_ID } as const;
        const joined = start(session);
        const from = asker();
        const live = store.startWakeWatch(event("watch", session))!;
        // a failed turn: the prompt came and the Stop hook never did, so the card stays working
        store.applyHookEvent(event("prompt", session), "dev");
        const question = ask(from, joined.agent_id);
        const nowMs = Date.now();
        online(joined.agent_id, nowMs + WAKE_FALLBACK_MS - 5000);
        expect(store.fallbackWake(joined.agent_id, ["codex"], nowMs + WAKE_FALLBACK_MS - 5000)).toBeNull();
        online(joined.agent_id, nowMs + WAKE_FALLBACK_MS + 1000);
        expect(store.fallbackWake(joined.agent_id, ["claude"], nowMs + WAKE_FALLBACK_MS + 1000)).toBeNull();
        expect(store.fallbackWake(joined.agent_id, ["codex"], nowMs + WAKE_FALLBACK_MS + 1000)).toEqual({
            host: "codex", sessionId: THREAD_ID, notices: [expect.objectContaining({ id: question })], unread: 1,
        });
        // pointed out once, by one of them: the fallback does not come back to it and older watches end
        expect(store.fallbackWake(joined.agent_id, ["codex"], nowMs + WAKE_FALLBACK_MS + 2000)).toBeNull();
        expect(store.checkWakeWatch(live, true)).toEqual({ state: "stop" });
        expect(card(joined.agent_id).status).toBe("working");
    });

    it("tries a wake that was taken back again after the wait, not at every heartbeat", () => {
        const joined = start({ host: "codex", sessionId: THREAD_ID });
        const question = ask(asker(), joined.agent_id);
        const tried = Date.now() + WAKE_FALLBACK_MS + 1000;
        online(joined.agent_id, tried);
        const wake = store.fallbackWake(joined.agent_id, ["codex"], tried)!;
        expect(wake.notices).toMatchObject([{ id: question }]);
        store.undoWake(joined.agent_id, wake.notices);
        online(joined.agent_id, tried + WAKE_FALLBACK_MS - 1000);
        expect(store.fallbackWake(joined.agent_id, ["codex"], tried + WAKE_FALLBACK_MS - 1000)).toBeNull();
        online(joined.agent_id, tried + WAKE_FALLBACK_MS);
        expect(store.fallbackWake(joined.agent_id, ["codex"], tried + WAKE_FALLBACK_MS)).toMatchObject({ notices: [{ id: question }] });
        // this try went out: nothing more to wake for
        expect(store.fallbackWake(joined.agent_id, ["codex"], tried + 2 * WAKE_FALLBACK_MS)).toBeNull();
    });

    it("waits between tries on a card no hook bound too, but holds back no newer message after a wake that went out", () => {
        const joined = store.join({ room: "main", displayName: "No hooks", client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: null });
        store.recordMcpSession(joined.agent_id, "codex", THREAD_ID);
        const from = asker();
        const nowMs = Date.now();
        at(nowMs, () => ask(from, joined.agent_id));
        expect(store.fallbackWake(joined.agent_id, ["codex"], nowMs + 1000)).not.toBeNull();
        const newer = at(nowMs + 2000, () => ask(from, joined.agent_id));
        const failed = store.fallbackWake(joined.agent_id, ["codex"], nowMs + 3000)!;
        expect(failed.notices).toMatchObject([{ id: newer }]);
        store.undoWake(joined.agent_id, failed.notices);
        expect(store.fallbackWake(joined.agent_id, ["codex"], nowMs + 4000)).toBeNull();
        online(joined.agent_id, nowMs + 3000 + WAKE_FALLBACK_MS);
        expect(store.fallbackWake(joined.agent_id, ["codex"], nowMs + 3000 + WAKE_FALLBACK_MS)).toMatchObject({ notices: [{ id: newer }] });
    });

    it("leaves the position alone when a newer wake moved it past the one taken back", () => {
        const joined = start({ host: "codex", sessionId: THREAD_ID });
        const from = asker();
        ask(from, joined.agent_id);
        const tried = Date.now() + WAKE_FALLBACK_MS + 1000;
        online(joined.agent_id, tried);
        const first = store.fallbackWake(joined.agent_id, ["codex"], tried)!;
        ask(from, joined.agent_id);
        expect(store.fallbackWake(joined.agent_id, ["codex"], tried + 1000, { force: true })).not.toBeNull();
        store.undoWake(joined.agent_id, first.notices);
        expect(store.pendingFor(joined.agent_id).map((message) => message.notified)).toEqual([true, true]);
    });

    it("leaves the wake to the watch while the agent acts or the message is new", () => {
        const joined = start({ host: "codex", sessionId: THREAD_ID });
        const from = asker();
        const nowMs = Date.now();
        // a message that came after a long quiet is still new
        at(nowMs + WAKE_FALLBACK_MS, () => ask(from, joined.agent_id));
        online(joined.agent_id, nowMs + WAKE_FALLBACK_MS + 1000);
        expect(store.fallbackWake(joined.agent_id, ["codex"], nowMs + WAKE_FALLBACK_MS + 1000)).toBeNull();
        // the agent acts late in the period: the clock starts again from its last call
        at(nowMs + 2 * WAKE_FALLBACK_MS - 1000, () => store.recordCall(joined.agent_id));
        expect(store.fallbackWake(joined.agent_id, ["codex"], nowMs + 2 * WAKE_FALLBACK_MS + 1000)).toBeNull();
        online(joined.agent_id, nowMs + 3 * WAKE_FALLBACK_MS);
        expect(store.fallbackWake(joined.agent_id, ["codex"], nowMs + 3 * WAKE_FALLBACK_MS)).not.toBeNull();
    });

    it("leaves an offline card alone, since its session may have closed without its end hook", () => {
        const joined = start({ host: "codex", sessionId: THREAD_ID });
        ask(asker(), joined.agent_id);
        const later = Date.now() + WAKE_FALLBACK_MS + 1000;
        expect(store.fallbackWakeCandidates(["codex"], later)).toEqual([]);
        expect(store.fallbackWake(joined.agent_id, ["codex"], later)).toBeNull();
    });

    it("finds every online, quiet session of a host it can wake, whichever server they joined through", () => {
        const first = start({ host: "codex", sessionId: THREAD_ID });
        const second = start({ host: "codex", sessionId: "01a16d85-083e-7373-9dd6-6ae1676b6d7d" });
        const busy = start({ host: "codex", sessionId: "01a16d85-083e-7373-9dd6-6ae1676b6d7e" });
        const claude = start({ sessionId: "claude-session" });
        const from = asker();
        for(const card of [first, second, busy, claude]) {
            ask(from, card.agent_id);
        }
        const later = Date.now() + WAKE_FALLBACK_MS + 1000;
        for(const card of [first, second, busy, claude]) {
            online(card.agent_id, later);
        }
        // one that called concos a minute ago is still at work
        at(later - 60 * 1000, () => store.recordCall(busy.agent_id));
        expect(store.fallbackWakeCandidates(["codex"], later)).toEqual([first.agent_id, second.agent_id].sort());
        expect(store.fallbackWakeCandidates([], later)).toEqual([]);
        const woken = store.fallbackWakeCandidates(["codex"], later).map((agentId) => store.fallbackWake(agentId, ["codex"], later)?.sessionId);
        expect(woken.sort()).toEqual([THREAD_ID, "01a16d85-083e-7373-9dd6-6ae1676b6d7d"]);
    });

    it("lets the person at the board wake an offline session at once, still once per message", () => {
        const joined = start({ host: "codex", sessionId: THREAD_ID });
        const question = ask(asker(), joined.agent_id);
        // offline and just asked: the timed fallback leaves it, a forced wake does not
        const later = Date.now() + 10 * 60 * 1000;
        expect(store.fallbackWake(joined.agent_id, ["codex"], later)).toBeNull();
        expect(store.fallbackWake(joined.agent_id, ["codex"], later, { force: true })).toMatchObject({ sessionId: THREAD_ID, notices: [{ id: question }] });
        expect(store.fallbackWake(joined.agent_id, ["codex"], later, { force: true })).toBeNull();
    });

    it("lists the sessions the board can try to wake, offline ones included, but not ended, left or day-old ones", () => {
        const live = start({ host: "codex", sessionId: THREAD_ID });
        const idle = start({ sessionId: "claude-idle" });
        const ended = start({ sessionId: "claude-ended" });
        store.applyHookEvent(event("session-end", { sessionId: "claude-ended" }), "dev");
        const mcpOnly = asker();
        const nowMs = Date.now();
        online(live.agent_id, nowMs + 20 * 60 * 1000);
        const targets = store.wakeTargets(nowMs + 20 * 60 * 1000);
        expect(targets.map((target) => target.agent_id).sort()).toEqual([live.agent_id, idle.agent_id, mcpOnly].sort());
        expect(targets.find((target) => target.agent_id == live.agent_id)).toMatchObject({ host: "codex", session_id: THREAD_ID, online: true });
        expect(targets.find((target) => target.agent_id == idle.agent_id)).toMatchObject({ host: "claude", online: false });
        expect(targets.find((target) => target.agent_id == mcpOnly)).toMatchObject({ host: null, session_id: null });
        expect(targets.some((target) => target.agent_id == ended.agent_id)).toBe(false);
        expect(store.wakeTargets(nowMs + 49 * 60 * 60 * 1000).map((target) => target.agent_id)).toEqual([]);
    });

    it("reads the thread a Codex tool call names, and nothing from other clients", () => {
        const meta = { threadId: THREAD_ID, "x-codex-turn-metadata": { thread_id: THREAD_ID, turn_id: "t" } };
        expect(codexThreadOf(meta)).toBe(THREAD_ID);
        expect(codexThreadOf({ ...meta, threadId: undefined })).toBe(THREAD_ID);
        expect(codexThreadOf({ "x-codex-turn-metadata": {}, threadId: THREAD_ID })).toBe(THREAD_ID);
        // no Codex key: another client's threadId is not taken for a Codex thread
        expect(codexThreadOf({ threadId: THREAD_ID })).toBeNull();
        expect(codexThreadOf({ "x-codex-turn-metadata": { thread_id: "1 & calc" } })).toBeNull();
        expect(codexThreadOf(undefined)).toBeNull();
        expect(codexThreadOf("text")).toBeNull();
    });

    it("wakes a card no hook bound through the thread its tool calls named, without telling it hooks run", () => {
        const joined = store.join({ room: "main", displayName: "No hooks", client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: null });
        const question = ask(asker(), joined.agent_id);
        const later = Date.now() + WAKE_FALLBACK_MS + 1000;
        online(joined.agent_id, later);
        expect(store.fallbackWakeCandidates(["codex"], later)).toEqual([]);
        store.recordMcpSession(joined.agent_id, "codex", THREAD_ID);
        expect(store.fallbackWakeCandidates(["codex"], later)).toEqual([joined.agent_id]);
        expect(store.fallbackWakeCandidates(["claude"], later)).toEqual([]);
        expect(store.wakeTargets(later).find((target) => target.agent_id == joined.agent_id)).toMatchObject({ host: "codex", session_id: THREAD_ID });
        expect(store.fallbackWake(joined.agent_id, ["codex"], later)).toEqual({
            host: "codex", sessionId: THREAD_ID, notices: [expect.objectContaining({ id: question })], unread: 1,
        });
        // the card is still the model's own: no hook manages its status, and a bridge that ends ends it
        const binding = () => database.prepare("SELECT host, host_session_id, disconnected_at IS NOT NULL AS ended FROM agent WHERE id = ?").get(joined.agent_id);
        expect(binding()).toEqual({ host: null, host_session_id: null, ended: 0 });
        const again = store.join({ room: "main", displayName: "No hooks", client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: joined.handle });
        expect(again.hooks_manage_status_and_editing).toBeUndefined();
        store.disconnect([joined.agent_id]);
        expect(binding()).toEqual({ host: null, host_session_id: null, ended: 1 });
    });

    it("wakes a card no hook bound as soon as a message comes, even while it calls concos", () => {
        const joined = store.join({ room: "main", displayName: "No hooks", client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: null });
        store.recordMcpSession(joined.agent_id, "codex", THREAD_ID);
        const question = ask(asker(), joined.agent_id);
        store.recordCall(joined.agent_id);
        expect(store.fallbackWakeCandidates(["codex"])).toEqual([joined.agent_id]);
        expect(store.fallbackWake(joined.agent_id, ["codex"])).toMatchObject({ sessionId: THREAD_ID, notices: [{ id: question }] });
        expect(store.fallbackWake(joined.agent_id, ["codex"])).toBeNull();
    });

    it("does not wake a card no hook bound for what reached it in full, since no turn end receives it", () => {
        const joined = store.join({ room: "main", displayName: "No hooks", client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: null });
        store.recordMcpSession(joined.agent_id, "codex", THREAD_ID);
        const from = asker();
        const seen = ask(from, joined.agent_id);
        store.markDelivered(joined.agent_id, [seen]);
        expect(store.fallbackWake(joined.agent_id, ["codex"])).toBeNull();
        // a message it has not seen wakes it, with only that one pointed out
        const unseen = ask(from, joined.agent_id);
        expect(store.fallbackWake(joined.agent_id, ["codex"])).toMatchObject({ notices: [{ id: unseen }], unread: 2 });
        // the person at the board may still wake it for what went out in full
        const other = store.join({ room: "main", displayName: "Board pick", client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: null });
        store.recordMcpSession(other.agent_id, "codex", "01a16d85-083e-7373-9dd6-6ae1676b6d7f");
        const sent = ask(from, other.agent_id);
        store.markDelivered(other.agent_id, [sent]);
        expect(store.fallbackWake(other.agent_id, ["codex"], Date.now(), { force: true })).toMatchObject({ notices: [{ id: sent }] });
    });

    it("keeps a hook's binding first and one card per named thread", () => {
        const hooked = start({ host: "codex", sessionId: THREAD_ID });
        const other = "01a16d85-083e-7373-9dd6-6ae1676b6d7f";
        store.recordMcpSession(hooked.agent_id, "codex", other);
        expect(store.wakeTargets().find((target) => target.agent_id == hooked.agent_id)).toMatchObject({ session_id: THREAD_ID });
        // a second card that names the same thread takes it over
        const first = store.join({ room: "main", displayName: "First", client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: null });
        const second = store.join({ room: "main", displayName: "Second", client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: null });
        store.recordMcpSession(first.agent_id, "codex", other);
        store.recordMcpSession(second.agent_id, "codex", other);
        const sessions = database.prepare("SELECT id, mcp_session_id FROM agent WHERE id IN (?, ?, ?)").all(hooked.agent_id, first.agent_id, second.agent_id);
        expect(sessions).toEqual(expect.arrayContaining([
            { id: hooked.agent_id, mcp_session_id: null },
            { id: first.agent_id, mcp_session_id: null },
            { id: second.agent_id, mcp_session_id: other },
        ]));
    });
});

describe("conversation size", () => {
    const write = (name: string, records: unknown[]) => {
        const file = path.join(directory, name);
        fs.writeFileSync(file, records.map((record) => JSON.stringify(record)).join("\n") + "\n");
        return file;
    };
    const assistant = (input: number, read: number, created: number, extra: Record<string, unknown> = {}) => ({
        type: "assistant", message: { usage: { input_tokens: input, cache_read_input_tokens: read, cache_creation_input_tokens: created, output_tokens: 9 } }, ...extra,
    });
    const tokenCount = (input: number, window?: number) => ({
        type: "event_msg", payload: { type: "token_count", info: { last_token_usage: { input_tokens: input, cached_input_tokens: input - 10 }, model_context_window: window } },
    });

    it("takes the client's record path from the hook payload, only when absolute", () => {
        const payload = { session_id: "s", cwd: directory, stop_hook_active: false };
        expect(getHostAdapter("claude").normalize("turn-end", { ...payload, transcript_path: path.join(directory, "s.jsonl") })?.transcriptPath).toBe(path.join(directory, "s.jsonl"));
        expect(getHostAdapter("claude").normalize("turn-end", { ...payload, transcript_path: "s.jsonl" })?.transcriptPath).toBeUndefined();
    });

    it("reads Claude Code's last main call, past later records and a subagent's calls", () => {
        const file = write("claude.jsonl", [
            assistant(10, 1000, 50),
            assistant(3, 400_000, 2000),
            assistant(1, 5, 5, { isSidechain: true }),
            { type: "system", subtype: "stop_hook_summary" },
        ]);
        expect(getHostAdapter("claude").contextSize!(event("turn-end", { transcriptPath: file }))).toEqual({ tokens: 402_003, window: null });
        expect(getHostAdapter("claude").contextSize!(event("turn-end"))).toBeNull();
        expect(getHostAdapter("claude").contextSize!(event("turn-end", { transcriptPath: path.join(directory, "missing.jsonl") }))).toBeNull();
    });

    it("reads further back when a long record follows the last call", () => {
        const file = write("long.jsonl", [assistant(7, 70_000, 0), { type: "user", message: { content: "x".repeat(600 * 1024) } }]);
        expect(getHostAdapter("claude").contextSize!(event("turn-end", { transcriptPath: file }))).toEqual({ tokens: 70_007, window: null });
    });

    it("reads Codex's last token count with its window, finding the thread's record under CODEX_HOME", () => {
        const thread = "01a16d85-083e-7373-9dd6-6ae1676b6d7c";
        const day = path.join(directory, "codex-home", "sessions", "2026", "10", "24");
        fs.mkdirSync(day, { recursive: true });
        fs.writeFileSync(path.join(day, `rollout-2026-10-24T19-46-37-${thread}.jsonl`), [tokenCount(100_000, 475_000), tokenCount(205_493, 475_000), { type: "event_msg", payload: { type: "task_complete" } }].map((record) => JSON.stringify(record)).join("\n"));
        vi.stubEnv("CODEX_HOME", path.join(directory, "codex-home"));
        try {
            const codexEvent = (extra: Partial<HookEvent> = {}) => event("turn-end", { host: "codex", sessionId: thread, ...extra });
            expect(getHostAdapter("codex").contextSize!(codexEvent())).toEqual({ tokens: 205_493, window: 475_000 });
            expect(getHostAdapter("codex").contextSize!(codexEvent({ sessionId: "00000000-0000-0000-0000-000000000000" }))).toBeNull();
            // a path the hook was given wins
            const given = write("given.jsonl", [tokenCount(1234)]);
            expect(getHostAdapter("codex").contextSize!(codexEvent({ transcriptPath: given }))).toEqual({ tokens: 1234, window: null });
        }
        finally { vi.unstubAllEnvs(); }
    });

    it("keeps the size on the card at a turn end for the board, without telling other agents of a card change", () => {
        const joined = start();
        store.applyHookEvent(event("turn-end", { context: { tokens: 562_000, window: null } }), "dev");
        const agent = store.getRoomOverview("dev", 0).agents.find((item) => item.agent_id == joined.agent_id)!;
        expect(agent.context).toEqual({ tokens: 562_000, window: null, at: expect.any(String) });
        // the turn end itself may move the card; the size adds nothing to that
        const after = database.prepare("SELECT revision, changed_seq, content_changed_seq FROM agent WHERE id = ?").get(joined.agent_id);
        store.applyHookEvent(event("turn-end", { context: { tokens: 600_000, window: 1_000_000 } }), "dev");
        expect(database.prepare("SELECT revision, changed_seq, content_changed_seq FROM agent WHERE id = ?").get(joined.agent_id)).toEqual(after);
        expect(store.getRoomOverview("dev", 0).agents.find((item) => item.agent_id == joined.agent_id)!.context).toMatchObject({ tokens: 600_000, window: 1_000_000 });
    });
});

describe("cards no model used, the roster and the wake preference", () => {
    const join = (name: string, project = "project") =>
        store.join({ displayName: name, client: "Codex", workingDirectory: path.join(directory, project), workspaceRoot: null, resumeHandle: null }).agent_id;
    const check = (agentId: string, update: Parameters<RoomStore["checkIn"]>[1]["update"] = {}) =>
        store.checkIn(agentId, { update, receivedMessageIds: [], checkpoint: null, cursor: null, expectedRevision: null });
    const exists = (agentId: string) => database.prepare("SELECT 1 FROM agent WHERE id = ?").get(agentId) != null;

    it("keeps a session-start hook's card out of other agents' check_in until its model uses it", () => {
        const reader = join("Reader");
        check(reader);
        const hooked = start();
        expect(check(reader).agents?.some((card) => card.agent_id == hooked.agent_id) ?? false).toBe(false);
        // its model joins with the handle the hook gave it
        store.join({ displayName: "Worker", client: "Claude Code", workingDirectory: directory, workspaceRoot: null, resumeHandle: hooked.handle });
        expect(check(reader).agents?.find((card) => card.agent_id == hooked.agent_id)).toMatchObject({ name: "Worker" });
    });

    it("makes no card at a deferred session start, and makes it with the join instructions at the first prompt", () => {
        const deferred = { sessionId: "ahead-of-use", client: "Claude Code", defersCard: true };
        expect(processHook(store, event("session-start", deferred), "dev")).toBeUndefined();
        expect(database.prepare("SELECT COUNT(*) AS count FROM agent").get()).toEqual({ count: 0 });
        // other events of a session without a card stay ignored
        expect(store.applyHookEvent(event("turn-end", { sessionId: "ahead-of-use" }), "dev")).toBeNull();
        const prompted = processHook(store, event("prompt", { sessionId: "ahead-of-use", client: "Claude Code" }), "dev");
        expect(prompted?.context).toContain("resume_handle=");
        const card = database.prepare("SELECT id, display_name, status FROM agent").all() as { id: string }[];
        expect(card).toEqual([expect.objectContaining({ display_name: `Claude Code · ${path.basename(directory)}`, status: "working" })]);
        // a session that has its card comes back to it at a deferred start too
        expect(store.applyHookEvent(event("session-start", deferred), "dev")!.joined!.agent_id).toBe(card[0].id);
    });

    it("removes a hook's card no model used once its session ends, and nothing else", () => {
        const helper = start({ sessionId: "helper-run" });
        store.applyHookEvent(event("prompt", { sessionId: "helper-run" }), "dev");
        const used = start({ sessionId: "used" });
        check(used.agent_id, { task: "real work" });
        const live = start({ sessionId: "still-open" });
        const written = start({ sessionId: "written-to" });
        store.sendMessage(join("Sender"), { to: written.agent_id, kind: "note", text: "for you", replyTo: null, requestId: null });
        for(const sessionId of ["helper-run", "used", "written-to"]) {
            store.applyHookEvent(event("session-end", { sessionId }), "dev");
        }
        store.cleanUp();
        expect(exists(helper.agent_id)).toBe(false);
        expect(exists(used.agent_id)).toBe(true);
        expect(exists(live.agent_id)).toBe(true);
        expect(exists(written.agent_id)).toBe(true);
    });

    it("lists every live agent but the caller in one roster, by project then name", () => {
        const me = join("Me", "alpha");
        const zed = join("Zed", "alpha");
        const amy = join("Amy", "beta");
        check(amy, { status: "working", task: "Console stage 2", role: "Console server", blocker: "waiting for the login answer" });
        start();
        const gone = join("Gone");
        store.leave(gone, { summary: null, nextStep: null, checkpoint: null });
        store.ensureHumanParticipant("main", "Person");
        expect(store.roster(me)).toEqual([
            { agent_id: zed, name: "Zed", client: "Codex", status: "working", task: "", role: "", project: "alpha" },
            { agent_id: amy, name: "Amy", client: "Codex", status: "working", task: "Console stage 2", role: "Console server", project: "beta", blocker: "waiting for the login answer" },
        ]);
    });

    it("wakes an agent that chose questions only for questions and answers to its questions", () => {
        const joined = start();
        const sender = join("Sender");
        expect(check(joined.agent_id, { wakeFor: "questions" }).wake_for).toBe("questions");
        const note = store.sendMessage(sender, { to: joined.agent_id, kind: "note", text: "test server checked", replyTo: null, requestId: null }).message_id;
        const watch = store.startWakeWatch(event("watch"))!;
        expect(store.checkWakeWatch(watch, true)).toEqual({ state: "wait" });
        expect(store.pendingFor(joined.agent_id)).toMatchObject([{ id: note, wake_target: false, wake_reason: "agent_wakes_for_questions" }]);
        const question = store.sendMessage(sender, { to: joined.agent_id, kind: "question", text: "which port?", replyTo: null, requestId: null }).message_id;
        expect(store.checkWakeWatch(watch, true)).toMatchObject({ state: "wake", notices: [{ id: question }] });
        // the note still shows on the next prompt
        expect(processHook(store, event("prompt"), "dev")?.context).toContain(`note #${note}`);
        expect(check(joined.agent_id, { wakeFor: "all" }).wake_for).toBeUndefined();
    });

    it("counts older cards with a name or content as used, and only empty hook cards as not", async () => {
        const oldDirectory = path.join(directory, "version16");
        fs.mkdirSync(oldDirectory);
        const old = new DatabaseSync(path.join(oldDirectory, "concos.db"));
        old.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON");
        for(const step of SCHEMA_STEPS.slice(0, 16)) old.exec(step);
        old.exec("PRAGMA user_version = 16");
        const now = new Date().toISOString();
        const insert = old.prepare(`
            INSERT INTO agent (id, room, handle_hash, display_name, client, changed_seq, joined_at, updated_at, last_seen_at, task)
            VALUES (?, 'main', ?, ?, 'Claude Code', 1, ?, ?, ?, ?)
        `);
        insert.run("named", "h1", "KS:D Master", now, now, now, "");
        insert.run("placeholder", "h2", "Claude Code · akms", now, now, now, "");
        insert.run("placeholder-with-task", "h3", "Claude Code · akms", now, now, now, "reviewing");
        old.close();
        const upgraded = await openDatabase(oldDirectory);
        try {
            expect(upgraded.prepare("SELECT id, model_joined_at IS NOT NULL AS used, wake_for FROM agent ORDER BY id").all()).toEqual([
                { id: "named", used: 1, wake_for: "all" },
                { id: "placeholder", used: 0, wake_for: "all" },
                { id: "placeholder-with-task", used: 1, wake_for: "all" },
            ]);
        }
        finally { upgraded.close(); }
    });
});

describe("schema migration", () => {
    it("adds empty folders to version 13 without changing records and lets older writers clear them", async () => {
        const oldDirectory = path.join(directory, "version13");
        fs.mkdirSync(oldDirectory);
        const old = new DatabaseSync(path.join(oldDirectory, "concos.db"));
        old.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON");
        for(const step of SCHEMA_STEPS.slice(0, 13)) old.exec(step);
        old.exec("PRAGMA user_version = 13");
        const now = new Date().toISOString();
        const insert = old.prepare(`
            INSERT INTO agent (id, room, handle_hash, display_name, client, changed_seq, joined_at, updated_at, last_seen_at)
            VALUES (?, 'main', ?, ?, 'legacy', 1, ?, ?, ?)
        `);
        insert.run("legacy", "legacy-hash", "Legacy", now, now, now);
        old.exec("INSERT INTO card_delivery VALUES ('legacy', 'legacy', 1)");
        const before = old.prepare("SELECT * FROM agent").get();
        const delivery = old.prepare("SELECT * FROM card_delivery").all();
        // Prepared on the old schema, then used after another connection migrates it.
        const end = old.prepare("UPDATE agent SET editing_list = '[]', disconnected_at = ? WHERE id = 'legacy'");
        const leave = old.prepare("UPDATE agent SET editing_list = '[]', left_at = ? WHERE id = 'legacy'");
        const upgraded = await openDatabase(oldDirectory);
        try {
            expect(upgraded.prepare("PRAGMA user_version").get()).toMatchObject({ user_version: SCHEMA_STEPS.length });
            expect(upgraded.prepare("SELECT * FROM agent").get()).toEqual({
                ...before, recent_folder_list: "[]", client_pid: null, blocker_since: null, context_tokens: null, context_window: null, context_at: null,
                // a card with a name of its own counts as one a model used
                model_joined_at: (before as { joined_at: string }).joined_at, wake_for: "all",
                mcp_host: null, mcp_session_id: null, watch_seen_at: null, task_id: null, task_notified_id: 0, work_due_since: null,
            });
            expect(upgraded.prepare("SELECT * FROM card_delivery").all()).toEqual(delivery);
            const folders = JSON.stringify([{ path: "src", at: now }]);
            const setFolders = upgraded.prepare("UPDATE agent SET recent_folder_list = ? WHERE id = 'legacy'");
            const get = () => upgraded.prepare("SELECT recent_folder_list, changed_seq, content_changed_seq FROM agent WHERE id = 'legacy'").get();
            setFolders.run(folders);
            end.run(null);
            expect(get()).toEqual({ recent_folder_list: folders, changed_seq: 1, content_changed_seq: 1 });
            end.run(now);
            expect(get()).toEqual({ recent_folder_list: "[]", changed_seq: 1, content_changed_seq: 1 });
            end.run(null);
            setFolders.run(folders);
            leave.run(now);
            expect(get()).toEqual({ recent_folder_list: "[]", changed_seq: 1, content_changed_seq: 1 });
            insert.run("new-old-card", "new-old-hash", "New old card", now, now, now);
            expect(old.prepare("SELECT recent_folder_list FROM agent WHERE id = 'new-old-card'").get()).toEqual({ recent_folder_list: "[]" });
            expect(upgraded.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
            const backupName = fs.readdirSync(oldDirectory).find((name) => name.includes(".bak-v13-"))!;
            const backup = new DatabaseSync(path.join(oldDirectory, backupName));
            try {
                expect(backup.prepare("PRAGMA user_version").get()).toMatchObject({ user_version: 13 });
                expect(backup.prepare("SELECT * FROM agent").get()).toEqual(before);
                expect(backup.prepare("SELECT * FROM card_delivery").all()).toEqual(delivery);
            }
            finally { backup.close(); }
        }
        finally { upgraded.close(); old.close(); }
    });

    it("preserves version 12 records and tracks already-open writers through content, resume and deletion", async () => {
        const oldDirectory = path.join(directory, "version12");
        fs.mkdirSync(oldDirectory);
        const old = new DatabaseSync(path.join(oldDirectory, "concos.db"));
        old.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON");
        for(const step of SCHEMA_STEPS.slice(0, 12)) old.exec(step);
        old.exec("PRAGMA user_version = 12");
        const now = new Date().toISOString();
        const insert = old.prepare(`
            INSERT INTO agent (id, room, handle_hash, display_name, client, changed_seq, role, joined_at, updated_at, last_seen_at, last_call_at)
            VALUES (?, 'main', ?, ?, 'legacy', ?, 'original role', ?, ?, ?, ?)
        `);
        insert.run("legacy", "legacy-hash", "Legacy", 1, now, now, now, now);
        insert.run("reader", "reader-hash", "Reader", 2, now, now, now, now);
        old.prepare("INSERT INTO checkpoint (agent_id, body, created_at) VALUES ('legacy', 'old checkpoint', ?)").run(now);
        old.prepare("INSERT INTO message (id, seq, room, sender_agent_id, recipient_agent_id, kind, body, created_at) VALUES (1, 3, 'main', 'legacy', 'reader', 'note', 'keep message', ?)").run(now);
        old.prepare("INSERT INTO message_receipt (message_id, agent_id, received_at) VALUES (1, 'reader', ?)").run(now);
        old.exec("UPDATE meta SET value = '3' WHERE key = 'last_seq'");
        const messageBefore = old.prepare("SELECT * FROM message").all();
        const receiptsBefore = old.prepare("SELECT * FROM message_receipt").all();
        const checkpointsBefore = old.prepare("SELECT * FROM checkpoint").all();
        const upgraded = await openDatabase(oldDirectory);
        try {
            expect(upgraded.prepare("PRAGMA user_version").get()).toMatchObject({ user_version: SCHEMA_STEPS.length });
            expect(upgraded.prepare("SELECT id, changed_seq, content_changed_seq FROM agent ORDER BY changed_seq").all()).toEqual([
                { id: "legacy", changed_seq: 1, content_changed_seq: 1 }, { id: "reader", changed_seq: 2, content_changed_seq: 2 },
            ]);
            // messages written before schema 16 wake, as they always did, and those before 19 point at nothing, nor does one before 23 bring an answer
            expect(upgraded.prepare("SELECT * FROM message").all()).toEqual(messageBefore.map((row) => ({ ...row, wake: 1, reference_list: "[]", proposal_id: null })));
            expect(upgraded.prepare("SELECT * FROM message_receipt").all()).toEqual(receiptsBefore);
            expect(upgraded.prepare("SELECT * FROM checkpoint").all()).toEqual(checkpointsBefore);
            expect(upgraded.prepare("SELECT * FROM card_delivery").all()).toEqual([]);
            const backupName = fs.readdirSync(oldDirectory).find((name) => name.includes(".bak-v12-"))!;
            const backup = new DatabaseSync(path.join(oldDirectory, backupName));
            try {
                expect(backup.prepare("PRAGMA user_version").get()).toMatchObject({ user_version: 12 });
                expect(backup.prepare("SELECT * FROM message").all()).toEqual(messageBefore);
            }
            finally { backup.close(); }

            const current = new RoomStore(upgraded);
            const check = (id: string) => current.checkIn(id, { cursor: null, expectedRevision: null, update: {}, checkpoint: null, receivedMessageIds: [] });
            expect(check("reader").agents![0].role).toBe("original role");
            const nextSeq = () => (old.prepare("UPDATE meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'last_seq' RETURNING CAST(value AS INTEGER) AS seq").get() as { seq: number }).seq;
            // The same schema-12 connection remains open; these statements omit the new column.
            old.prepare("UPDATE agent SET role = 'changed by old bridge', changed_seq = ? WHERE id = 'legacy'").run(nextSeq());
            expect(check("reader").agents![0]).toMatchObject({ role: "changed by old bridge", checkpoint: "old checkpoint" });
            old.prepare("UPDATE agent SET role = 'changed by old bridge', status = 'waiting', changed_seq = ? WHERE id = 'legacy'").run(nextSeq());
            expect(check("reader").agents![0].detail).toBe("status");
            old.prepare("UPDATE agent SET changed_seq = ? WHERE id = 'legacy'").run(nextSeq());
            old.prepare("INSERT INTO checkpoint (agent_id, body, created_at) VALUES ('legacy', 'new checkpoint', ?)").run(now);
            expect(check("reader").agents![0]).toMatchObject({ role: "changed by old bridge", checkpoint: "new checkpoint" });

            old.exec("UPDATE agent SET client = client, working_directory = working_directory WHERE id = 'reader'");
            expect(check("reader").agents![0]).toMatchObject({ role: "changed by old bridge" });
            insert.run("merging", "merging-hash", "Merging", nextSeq(), now, now, now, now);
            old.prepare("INSERT INTO checkpoint (agent_id, body, created_at) VALUES ('merging', 'transferred checkpoint', ?)").run(now);
            check("reader");
            old.exec("UPDATE checkpoint SET agent_id = 'legacy' WHERE agent_id = 'merging'");
            old.prepare("UPDATE agent SET changed_seq = ? WHERE id = 'legacy'").run(nextSeq());
            old.exec("DELETE FROM agent WHERE id = 'merging'");
            expect(check("reader").agents![0]).toMatchObject({ checkpoint: "transferred checkpoint" });
            expect(upgraded.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
            expect(upgraded.prepare("SELECT * FROM card_delivery WHERE viewer_agent_id = 'merging' OR agent_id = 'merging'").all()).toEqual([]);
        }
        finally { upgraded.close(); old.close(); }
    });

    it("merges version 2 rooms without losing identities, messages, receipts, checkpoints or cursor pages", async () => {
        const oldDirectory = path.join(directory, "multiple-rooms");
        fs.mkdirSync(oldDirectory);
        const old = new DatabaseSync(path.join(oldDirectory, "concos.db"));
        old.exec("PRAGMA journal_mode = WAL");
        old.exec(SCHEMA_STEPS[0]);
        old.exec(SCHEMA_STEPS[1]);
        old.exec("PRAGMA user_version = 2");
        // Version 2 rows are written as SQL: today's store reads and fills tables and columns that
        // version 2 does not have. Handles are hashed as the store hashes them, and the hook
        // session's handle comes from the version 2 secret, as session-start derives it.
        const nextSeq = () => (old.prepare("UPDATE meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'last_seq' RETURNING CAST(value AS INTEGER) AS seq").get() as { seq: number }).seq;
        const now = new Date().toISOString();
        const workspaceId = "ws_version2";
        old.prepare("INSERT INTO workspace (id, display_path, compare_path, is_verified, created_at) VALUES (?, ?, ?, 1, ?)")
            .run(workspaceId, directory, directory, now);
        const secret = (old.prepare("SELECT value FROM meta WHERE key = 'hook_handle_secret'").get() as { value: string }).value;
        const agents = Array.from({ length: 6 }, (_, index) => {
            const agentId = `agt_version2_${index}`;
            let handle = `version2-handle-${index}`;
            let host: string | null = null;
            let sessionId: string | null = null;
            if(index == 0) {
                host = "claude";
                sessionId = "preserved-session";
                handle = createHmac("sha256", secret).update(JSON.stringify([host, sessionId])).digest("base64url");
            }
            old.prepare(`
                INSERT INTO agent (id, room, handle_hash, display_name, client, workspace_id, working_directory,
                    changed_seq, joined_at, updated_at, last_seen_at, host, host_session_id)
                VALUES (?, 'main', ?, ?, 'test', ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(agentId, createHash("sha256").update(handle).digest("hex"), `Agent ${index}`, workspaceId, directory,
                nextSeq(), now, now, now, host, sessionId);
            return { agent_id: agentId, handle: handle, workspace_id: workspaceId };
        });
        // agent 1 has already been delivered every old card before the message is recorded
        old.prepare("UPDATE agent SET delivered_seq = (SELECT CAST(value AS INTEGER) FROM meta WHERE key = 'last_seq') WHERE id = ?").run(agents[1].agent_id);
        const question = old.prepare(`
            INSERT INTO message (seq, room, sender_agent_id, recipient_agent_id, kind, body, request_id, created_at)
            VALUES (?, 'main', ?, ?, 'question', 'Keep this question', 'preserved-request', ?)
            RETURNING id AS message_id
        `).get(nextSeq(), agents[0].agent_id, agents[1].agent_id, now) as { message_id: number };
        old.prepare("INSERT INTO message_receipt (message_id, agent_id) VALUES (?, ?)").run(question.message_id, agents[1].agent_id);
        old.prepare(`
            UPDATE agent
            SET summary = 'Keep this context', editing_list = '["work.ts"]', revision = revision + 1,
                changed_seq = ?, updated_at = ?, editing_updated_at = ?
            WHERE id = ?
        `).run(nextSeq(), now, now, agents[0].agent_id);
        old.prepare("INSERT INTO checkpoint (agent_id, workspace_id, body, created_at) VALUES (?, ?, 'Keep this checkpoint', ?)")
            .run(agents[0].agent_id, agents[0].workspace_id, now);
        old.prepare("UPDATE agent SET room = CASE WHEN id = ? THEN 'project-b' ELSE 'project-a' END").run(agents[1].agent_id);
        old.exec("UPDATE message SET room = 'project-a'");
        const upgraded = await openDatabase(oldDirectory);
        try {
            const current = new RoomStore(upgraded);
            expect(upgraded.prepare("PRAGMA user_version").get()).toMatchObject({ user_version: SCHEMA_STEPS.length });
            expect(current.listRooms()).toEqual(["main"]);
            expect(current.requireAgentIdByHandle(agents[0].handle)).toBe(agents[0].agent_id);
            expect(current.inspectAgent(agents[1].agent_id, { agentId: agents[0].agent_id, checkpointLimit: null, beforeCheckpointId: null }))
                .toMatchObject({ card: { summary: "Keep this context", editing: ["work.ts"], workspace: { id: agents[0].workspace_id } }, checkpoints: [{ text: "Keep this checkpoint" }] });
            expect(current.getInbox(agents[1].agent_id)).toEqual({ questions: 1, notes: 0 });
            const seen = new Set<string>();
            const messages: number[] = [];
            for(let page = 0; page < 10; page++) {
                const result = current.checkIn(agents[1].agent_id, { update: {}, checkpoint: null, receivedMessageIds: [], cursor: null, expectedRevision: null });
                for(const agent of result.agents ?? []) seen.add(agent.agent_id);
                messages.push(...(result.messages ?? []).map((message) => message.id));
                if(!result.has_more) break;
            }
            expect(seen).toEqual(new Set(agents.filter((agent) => agent.agent_id != agents[1].agent_id).map((agent) => agent.agent_id)));
            expect(messages).toEqual([question.message_id]);
            expect(current.applyHookEvent(event("session-start", { sessionId: "preserved-session" }))!.joined!.handle).toBe(agents[0].handle);
            expect(upgraded.prepare("SELECT COUNT(*) AS count FROM agent").get()).toMatchObject({ count: 6 });
            expect(upgraded.prepare("SELECT COUNT(*) AS count FROM message_receipt").get()).toMatchObject({ count: 1 });
            expect(() => upgraded.exec("UPDATE agent SET room = 'another'")).toThrow(/shared room/);
            const backupName = fs.readdirSync(oldDirectory).find((file) => file.includes(".bak-v2-"))!;
            const backup = new DatabaseSync(path.join(oldDirectory, backupName));
            try {
                expect(backup.prepare("PRAGMA user_version").get()).toMatchObject({ user_version: 2 });
                expect(backup.prepare("SELECT COUNT(DISTINCT room) AS count FROM agent").get()).toMatchObject({ count: 2 });
            }
            finally { backup.close(); }
        }
        finally { upgraded.close(); old.close(); }
    });

    it("turns version 7 room-wide messages into posts without receipts, including ones older bridges stored as direct", async () => {
        const oldDirectory = path.join(directory, "version7");
        fs.mkdirSync(oldDirectory);
        const old = new DatabaseSync(path.join(oldDirectory, "concos.db"));
        for(const step of SCHEMA_STEPS.slice(0, 7)) old.exec(step);
        old.exec("PRAGMA user_version = 7");
        const now = new Date().toISOString();
        const insertAgent = old.prepare(`
            INSERT INTO agent (id, room, handle_hash, display_name, client, changed_seq, joined_at, updated_at, last_seen_at, last_call_at)
            VALUES (?, 'main', ?, ?, 'test', 1, ?, ?, ?, ?)
        `);
        for(const name of ["sender", "reader"]) insertAgent.run(name, `hash-${name}`, name, now, now, now, now);
        const insertMessage = old.prepare(`
            INSERT INTO message (seq, room, sender_agent_id, recipient_agent_id, recipient_scope, kind, body, created_at)
            VALUES (?, 'main', 'sender', ?, ?, 'notice', ?, ?)
            RETURNING id
        `);
        const posted = (insertMessage.get(1, null, "all", "posted", now) as { id: number }).id;
        const mislabeled = (insertMessage.get(2, null, "direct", "from an old bridge", now) as { id: number }).id;
        const direct = (insertMessage.get(3, "reader", "direct", "to the reader", now) as { id: number }).id;
        const insertReceipt = old.prepare("INSERT INTO message_receipt (message_id, agent_id) VALUES (?, 'reader')");
        for(const id of [posted, mislabeled, direct]) insertReceipt.run(id);
        old.close();

        const upgraded = await openDatabase(oldDirectory);
        try {
            const messages = new RoomStore(upgraded).getRoomOverview("main", 10).messages;
            expect(messages.map((message) => [message.id, message.posted])).toEqual([[posted, true], [mislabeled, true], [direct, false]]);
            expect(upgraded.prepare("SELECT message_id FROM message_receipt").all()).toEqual([{ message_id: direct }]);
            // version 9 counts message numbers on from the highest kept
            expect(upgraded.prepare("SELECT value FROM meta WHERE key = 'last_message_id'").get()).toEqual({ value: String(direct) });
        }
        finally { upgraded.close(); }
    });

    it("keeps only the backup taken before this migration, removing earlier schemas' backups", async () => {
        const oldDirectory = path.join(directory, "many-backups");
        fs.mkdirSync(oldDirectory);
        const old = new DatabaseSync(path.join(oldDirectory, "concos.db"));
        for(const step of SCHEMA_STEPS.slice(0, 9)) old.exec(step);
        old.exec("PRAGMA user_version = 9");
        old.close();
        const earlier = ["concos.db.bak-v10-2026-10-01T00-00-00-000Z", "concos.db.bak-v8-2026-09-01T00-00-00-000Z", "concos.db.bak-v7-2026-08-01T00-00-00-000Z"];
        for(const name of earlier) fs.writeFileSync(path.join(oldDirectory, name), "copy");
        const upgraded = await openDatabase(oldDirectory);
        upgraded.close();
        const kept = fs.readdirSync(oldDirectory).filter((name) => name.includes(".bak-v"));
        expect(kept).toHaveLength(1);
        expect(kept[0]).toMatch(/^concos\.db\.bak-v9-/);
        // every name carries only characters every file system accepts
        expect(kept[0]).toMatch(/^[\w.-]+$/);
    });

    it("does not change version 1 when its migration backup cannot be completed", async () => {
        const oldDirectory = path.join(directory, "failed-backup");
        fs.mkdirSync(oldDirectory);
        const old = new DatabaseSync(path.join(oldDirectory, "concos.db"));
        old.exec(SCHEMA_STEPS[0]);
        old.exec("PRAGMA user_version = 1");
        const rename = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => { throw new Error("backup write failed"); });
        try {
            await expect(openDatabase(oldDirectory)).rejects.toThrow(/backup failed/);
            expect(old.prepare("PRAGMA user_version").get()).toMatchObject({ user_version: 1 });
            expect(old.prepare("SELECT name FROM pragma_table_info('agent') WHERE name = 'host'").get()).toBeUndefined();
        }
        finally { rename.mockRestore(); old.close(); }
    });

    it("backs up the version 1 database including WAL data before preserving its records in the current schema", async () => {
        const oldDirectory = path.join(directory, "old");
        fs.mkdirSync(oldDirectory);
        const old = new DatabaseSync(path.join(oldDirectory, "concos.db"));
        old.exec("PRAGMA journal_mode = WAL");
        old.exec(SCHEMA_STEPS[0]);
        old.exec("PRAGMA user_version = 1");
        old.prepare("INSERT INTO meta (key, value) VALUES ('sentinel', 'keep')").run();
        const joined = { agent_id: "legacy-agent", handle: "legacy-handle" };
        old.prepare(`INSERT INTO agent (id, room, handle_hash, display_name, client, changed_seq, joined_at, updated_at, last_seen_at)
            VALUES (?, 'dev', ?, 'legacy', 'test', 1, '2026-01-01', '2026-01-01', '2026-01-01')`)
            .run(joined.agent_id, createHash("sha256").update(joined.handle).digest("hex"));
        const upgraded = await openDatabase(oldDirectory);
        try {
            expect(upgraded.prepare("PRAGMA user_version").get()).toMatchObject({ user_version: SCHEMA_STEPS.length });
            expect(new RoomStore(upgraded).requireAgentIdByHandle(joined.handle)).toBe(joined.agent_id);
            const name = fs.readdirSync(oldDirectory).find((file) => file.includes(".bak-v1-"))!;
            const backup = new DatabaseSync(path.join(oldDirectory, name));
            try {
                expect(backup.prepare("PRAGMA user_version").get()).toMatchObject({ user_version: 1 });
                expect(backup.prepare("SELECT value FROM meta WHERE key = 'sentinel'").get()).toMatchObject({ value: "keep" });
                expect(backup.prepare("SELECT id FROM agent").get()).toMatchObject({ id: joined.agent_id });
            }
            finally { backup.close(); }
        }
        finally { upgraded.close(); old.close(); }
    });
});

describe("renaming a card", () => {
    it("lets an agent rename its card through check_in without joining again", () => {
        const joined = start();
        store.checkIn(joined.agent_id, { cursor: null, expectedRevision: null, update: { displayName: "Dev / API 02" }, checkpoint: null, receivedMessageIds: [] });
        expect(card(joined.agent_id).name).toBe("Dev / API 02");
        store.checkIn(joined.agent_id, { cursor: null, expectedRevision: null, update: { displayName: "  " }, checkpoint: null, receivedMessageIds: [] });
        expect(card(joined.agent_id).name).toBe("Dev / API 02");
    });
});

describe("host payload adapters", () => {
    it.each(HOST_ADAPTERS)("normalizes $id sessions and never blocks on an empty output", (adapter) => {
        const payload = { session_id: "s", sessionId: "s", conversation_id: "s", conversationId: "s", cwd: directory };
        expect(adapter.normalize("session-start", payload)).toMatchObject({ host: adapter.id, sessionId: "s", cwd: directory });
        expect(adapter.output("turn-end")).toEqual({});
        expect(adapter.normalize("file-edited", { ...payload, tool_name: "Read", toolName: "view", toolCall: { name: "read_file", args: { Path: "a.ts" } } })).toBeNull();
        expect(adapter.normalize("session-start", { ...payload, agent_id: "subagent" })).toBeNull();
        expect(() => adapter.normalize("session-start", {})).toThrow();
    });

    it("extracts successful Codex patch paths including renames and excludes failures", () => {
        const adapter = getHostAdapter("codex");
        const payload = {
            session_id: "s", cwd: directory, tool_name: "apply_patch",
            tool_input: { command: "*** Begin Patch\n*** Update File: a.ts\n*** Move to: b.ts\n@@\n-foo\n+*** Update File: fake.ts\n*** Add File: c.ts\n+hi\n*** Delete File: d.ts\n*** End Patch" },
            tool_response: "Success. Updated the following files:\nM b.ts\nA c.ts\nD d.ts",
        };
        expect(adapter.normalize("file-edited", payload)?.files).toEqual(["a.ts", "b.ts", "c.ts", "d.ts"]);
        expect(adapter.normalize("file-edited", { ...payload, tool_response: "Failed to find expected lines" })).toBeNull();
        expect(adapter.output("session-start", "context")).toEqual({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "context" } });
    });

    it("uses each host's edit payload and context output", () => {
        const base = { session_id: "s", sessionId: "s", conversationId: "s", cwd: directory };
        expect(getHostAdapter("claude").normalize("file-edited", { ...base, tool_name: "NotebookEdit", tool_input: { notebook_path: "notes.ipynb" } })?.files).toEqual(["notes.ipynb"]);
        const antigravity = getHostAdapter("antigravity");
        expect(antigravity.normalize("prompt", { ...base, invocationNum: 0 })).toMatchObject({ host: "antigravity", kind: "prompt", sessionId: "s" });
        expect(antigravity.normalize("prompt", { ...base, invocationNum: 1 })).toBeNull();
        expect(antigravity.normalize("session-start", { conversationId: "s", workspacePaths: [directory] })?.cwd).toBe(directory);
        expect(() => antigravity.normalize("session-start", { conversationId: "s", workspacePaths: [directory, path.dirname(directory)] })).toThrow();
        expect(antigravity.normalize("file-edited", { ...base, toolCall: { name: "write_file", args: { Path: "file.ts" } } })?.files).toEqual(["file.ts"]);
        expect(antigravity.normalize("file-edited", { ...base, toolCall: { name: "edit_file", args: { Path: "edit.ts" } } })?.files).toEqual(["edit.ts"]);
        expect(antigravity.normalize("file-edited", { ...base, toolCall: { name: "replace_file_content", args: { TargetFile: "ide.ts" } } })?.files).toEqual(["ide.ts"]);
        expect(antigravity.normalize("file-edited", { ...base, toolCall: { name: "patch_file", args: { FilePath: "future.ts" } } })?.files).toEqual(["future.ts"]);
        expect(antigravity.normalize("file-edited", { ...base, toolCall: { name: "notebook_edit", args: { notebook_path: "book.ipynb" } } })?.files).toEqual(["book.ipynb"]);
        expect(antigravity.normalize("file-edited", { ...base, toolCall: { name: "apply_patch", args: { patch: "*** Begin Patch\n*** Update File: patched.ts\n*** End Patch" } } })?.files).toEqual(["patched.ts"]);
        expect(antigravity.normalize("file-edited", { ...base, toolCall: { name: "edit_custom_skill", args: { name: "my-skill" } } })).toBeNull();
        expect(antigravity.normalize("file-edited", { ...base, toolCall: { name: "edit_file", args: { Path: "file.ts" } }, error: "exit status 1" })).toBeNull();
        expect(antigravity.output("session-start", "hi")).toEqual({ injectSteps: [{ systemMessage: { systemMessage: "hi" } }] });
        expect(antigravity.output("prompt", "hi")).toEqual({ injectSteps: [{ systemMessage: { systemMessage: "hi" } }] });
        expect(antigravity.output("prompt")).toEqual({});
        expect(antigravity.output("file-edited", "hi")).toEqual({});
        const transcript = path.join(directory, "transcript.jsonl");
        fs.writeFileSync(transcript, [
            JSON.stringify({ type: "USER_INPUT", content: "hi" }),
            JSON.stringify({ type: "PLANNER_RESPONSE", input_tokens: 1000, cache_read_tokens: 5000 }),
            JSON.stringify({ type: "GENERIC", content: "tool output" }),
            JSON.stringify({ type: "PLANNER_RESPONSE", input_tokens: 2500, cache_read_tokens: 12000 }),
        ].join("\n") + "\n");
        const turnEnd = antigravity.normalize("turn-end", { ...base, transcriptPath: transcript });
        expect(turnEnd?.transcriptPath).toBe(transcript);
        expect(antigravity.contextSize!(turnEnd!)).toEqual({ tokens: 14500, window: null });
        expect(getHostAdapter("copilot").normalize("file-edited", { ...base, toolName: "edit", toolArgs: JSON.stringify({ path: "file.ts" }), toolResult: { resultType: "success" } })?.files).toEqual(["file.ts"]);
        const cursor = getHostAdapter("cursor");
        expect(cursor.normalize("session-start", { session_id: "s", workspace_roots: [directory], is_background_agent: false, composer_mode: "agent" })).toMatchObject({ host: "cursor", sessionId: "s", cwd: directory });
        expect(cursor.normalize("file-edited", { conversation_id: "s", workspace_roots: [directory], file_path: "file.ts", edits: [{ old_string: "a", new_string: "b" }] })?.files).toEqual(["file.ts"]);
        expect(cursor.normalize("session-end", { session_id: "s", workspace_roots: [directory], reason: "completed", duration_ms: 100 })).toMatchObject({ host: "cursor", kind: "session-end", sessionId: "s" });
        expect(() => cursor.normalize("session-start", { conversation_id: "s", workspace_roots: [directory, path.dirname(directory)] })).toThrow();
        expect(cursor.output("session-start", "hi")).toEqual({ additional_context: "hi" });
        expect(getHostAdapter("copilot").output("session-start", "hi")).toEqual({ additionalContext: "hi" });
        expect(cursor.output("prompt", "hi")).toEqual({ continue: true });
        expect(cursor.output("session-end", "hi")).toEqual({});
        expect(cursor.output("turn-end", "hi")).toEqual({});
        expect(getHostAdapter("copilot").output("prompt", "hi")).toEqual({});
    });
});

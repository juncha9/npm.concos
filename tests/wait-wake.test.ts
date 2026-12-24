import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runWaitWake } from "../src/modules/cli/wait-wake";
import { createRoomTools } from "../src/modules/mcp/room-tools";
import type { HookEventResponse, WakeWaitAgentResponse } from "../src/modules/server/contracts";
import { startServerDaemon } from "../src/modules/server/daemon";
import type { ServerDaemon } from "../src/modules/server/daemon";
import { IpcClient } from "../src/modules/server/ipc-client";
import { resolveIpcEndpoint } from "../src/modules/server/ipc-protocol";
import { DATABASE_FILE_NAME, openDatabase } from "../src/modules/store/database";
import { RoomError } from "../src/modules/store/room-error";
import { RoomStore } from "../src/modules/store/room-store";
import { removeDirectory } from "./remove-directory";

let dataDirectory: string;
let workDirectory: string;
const daemons: ServerDaemon[] = [];

function createBufferStream(): { stream: { write(chunk: string): boolean }; text: () => string } {
    let buffer = "";
    return {
        stream: {
            write(chunk: string) {
                buffer += chunk;
                return true;
            },
        },
        text: () => buffer,
    };
}

function readWatchSeenAt(dir: string, agentId: string): string | null {
    const db = new DatabaseSync(path.join(dir, DATABASE_FILE_NAME), { readOnly: true });
    try {
        const row = db.prepare("SELECT watch_seen_at FROM agent WHERE id = ?").get(agentId) as { watch_seen_at: string | null } | undefined;
        return row?.watch_seen_at ?? null;
    }
    finally {
        db.close();
    }
}

beforeEach(() => {
    dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-wait-wake-"));
    workDirectory = path.join(dataDirectory, "work");
    fs.mkdirSync(workDirectory, { recursive: true });
});

afterEach(async () => {
    vi.restoreAllMocks();
    for(const daemon of daemons.splice(0)) {
        await daemon.close().catch(() => undefined);
    }
    await removeDirectory(dataDirectory);
});

describe("concos wait-wake", () => {
    it("auto-detects ANTIGRAVITY_CONVERSATION_ID and prints wake text to stdout", async () => {
        const daemon = await startServerDaemon({
            dataDirectory,
            wakeIdleMs: 30,
            wakeWatchMs: 5000,
        });
        daemons.push(daemon);

        const hookClient = new IpcClient(resolveIpcEndpoint(dataDirectory));
        await hookClient.connect();
        try {
            const started = await hookClient.call<HookEventResponse>("hook.event", {
                host: "antigravity",
                kind: "session-start",
                raw: { conversationId: "agy-auto-1", cwd: workDirectory },
            });
            const outputText = JSON.stringify(started.output);
            expect(outputText).toContain("concos wait-wake");
            const match = /agent_id=([\w-]+)/.exec(outputText);
            expect(match).not.toBeNull();
            const agentId = match![1];

            const stdout = createBufferStream();
            const stderr = createBufferStream();
            const waitPromise = runWaitWake(["--idle", "0.04", "--timeout", "5"], {
                dataDirectory,
                environment: { ANTIGRAVITY_CONVERSATION_ID: "agy-auto-1" },
                stdout: stdout.stream,
                stderr: stderr.stream,
            });

            await vi.waitFor(() => {
                expect(daemon.wakeHub.activeWaiterCount).toBe(1);
                expect(readWatchSeenAt(dataDirectory, agentId)).not.toBeNull();
            }, { timeout: 2000 });

            await new Promise((resolve) => setTimeout(resolve, 60));
            daemon.boardService.sendMessage({
                to: [agentId],
                kind: "question",
                text: "Auto-detected Antigravity wake",
                senderName: "Master",
            });

            await waitPromise;
            expect(stderr.text()).toBe("");
            expect(stdout.text()).toContain("Auto-detected Antigravity wake");
            expect(stdout.text().endsWith("\n")).toBe(true);
        }
        finally {
            hookClient.close();
        }
    });

    it("waits by explicit --agent id even without session environment variables", async () => {
        const daemon = await startServerDaemon({
            dataDirectory,
            wakeIdleMs: 30,
            wakeWatchMs: 5000,
        });
        daemons.push(daemon);

        const joined = daemon.mcpRouter.openSession({ cwd: workDirectory });
        try {
            const joinResult = await daemon.mcpRouter.handleRequest({
                sessionId: joined.sessionId,
                line: JSON.stringify({
                    jsonrpc: "2.0",
                    id: 1,
                    method: "tools/call",
                    params: {
                        name: "join",
                        arguments: {
                            display_name: "Agy Dev 01",
                            client: "Antigravity",
                            working_directory: workDirectory,
                        },
                    },
                }),
            });
            const rpc = JSON.parse(joinResult.responses[0]) as { result: { content: { text: string }[] } };
            const parsed = JSON.parse(rpc.result.content[0].text) as { agent_id: string; idle_wake?: string };
            expect(parsed.idle_wake).toContain(`concos wait-wake --agent ${parsed.agent_id}`);

            const stdout = createBufferStream();
            const stderr = createBufferStream();
            const waitPromise = runWaitWake(["--agent", parsed.agent_id, "--idle", "0.03", "--timeout", "5"], {
                dataDirectory,
                environment: {},
                stdout: stdout.stream,
                stderr: stderr.stream,
            });

            await vi.waitFor(() => {
                expect(daemon.wakeHub.activeWaiterCount).toBe(1);
            }, { timeout: 2000 });

            await new Promise((resolve) => setTimeout(resolve, 60));
            daemon.boardService.sendMessage({
                to: [parsed.agent_id],
                kind: "note",
                text: "Explicit agent wake",
                senderName: "Master",
            });

            await waitPromise;
            expect(stderr.text()).toBe("");
            expect(stdout.text()).toContain("Explicit agent wake");
        }
        finally {
            daemon.mcpRouter.closeSession(joined.sessionId);
        }
    });

    it("rejects Claude Code and Codex cards with native_wake", async () => {
        const daemon = await startServerDaemon({
            dataDirectory,
            wakeIdleMs: 30,
            wakeWatchMs: 5000,
        });
        daemons.push(daemon);

        const client = new IpcClient(resolveIpcEndpoint(dataDirectory));
        await client.connect();
        try {
            const claudeStarted = await client.call<HookEventResponse>("hook.event", {
                host: "claude",
                kind: "prompt",
                raw: { session_id: "claude-native-1", cwd: workDirectory },
            });
            const claudeText = JSON.stringify(claudeStarted.output);
            expect(claudeText).not.toContain("wait-wake");
            const claudeId = /agent_id=([\w-]+)/.exec(claudeText)![1];

            const codexStarted = await client.call<HookEventResponse>("hook.event", {
                host: "codex",
                kind: "session-start",
                raw: { session_id: "codex-native-1", cwd: workDirectory },
            });
            const codexText = JSON.stringify(codexStarted.output);
            expect(codexText).not.toContain("wait-wake");
            const codexId = /agent_id=([\w-]+)/.exec(codexText)![1];

            const claudeResp = await client.call<WakeWaitAgentResponse>("wake.wait_agent", {
                agentId: claudeId,
                idleMs: 20,
                watchMs: 1000,
            });
            expect(claudeResp).toEqual({ action: "stop", reason: "native_wake", host: "claude" });

            const codexResp = await client.call<WakeWaitAgentResponse>("wake.wait_agent", {
                agentId: codexId,
                idleMs: 20,
                watchMs: 1000,
            });
            expect(codexResp).toEqual({ action: "stop", reason: "native_wake", host: "codex" });

            const stdout = createBufferStream();
            const stderr = createBufferStream();
            await runWaitWake(["--agent", claudeId, "--idle", "0", "--timeout", "1"], {
                dataDirectory,
                environment: {},
                stdout: stdout.stream,
                stderr: stderr.stream,
            });
            expect(stdout.text()).toBe("");
            expect(stderr.text()).toContain("native idle wake");
        }
        finally {
            client.close();
        }
    });

    it("keeps watch alive across Stop hook and cancels immediately on PreInvocation hook", async () => {
        const daemon = await startServerDaemon({
            dataDirectory,
            wakeIdleMs: 50,
            wakeWatchMs: 5000,
        });
        daemons.push(daemon);

        const endpoint = resolveIpcEndpoint(dataDirectory);
        const hookClient = new IpcClient(endpoint);
        const waitClient = new IpcClient(endpoint);
        await hookClient.connect();
        await waitClient.connect();

        try {
            const started = await hookClient.call<HookEventResponse>("hook.event", {
                host: "antigravity",
                kind: "session-start",
                raw: { conversationId: "agy-hooks-1", cwd: workDirectory },
            });
            const agentId = /agent_id=([\w-]+)/.exec(JSON.stringify(started.output))![1];

            const waitPromise = waitClient.call<WakeWaitAgentResponse>("wake.wait_agent", {
                host: "antigravity",
                sessionId: "agy-hooks-1",
                idleMs: 50,
                watchMs: 5000,
            });

            await vi.waitFor(() => {
                expect(daemon.wakeHub.activeWaiterCount).toBe(1);
            }, { timeout: 2000 });

            // Stop hook (turn-end) must NOT cancel wait-wake
            await hookClient.call<HookEventResponse>("hook.event", {
                host: "antigravity",
                kind: "turn-end",
                raw: { conversationId: "agy-hooks-1", cwd: workDirectory, continuationActive: false },
            });
            await new Promise((resolve) => setTimeout(resolve, 40));
            expect(daemon.wakeHub.activeWaiterCount).toBe(1);
            expect(readWatchSeenAt(dataDirectory, agentId)).not.toBeNull();

            // PreInvocation hook (prompt, invocationNum 0) must cancel immediately
            await hookClient.call<HookEventResponse>("hook.event", {
                host: "antigravity",
                kind: "prompt",
                raw: { conversationId: "agy-hooks-1", cwd: workDirectory, invocationNum: 0 },
            });

            expect(await waitPromise).toEqual({ action: "stop", reason: "replaced_or_ended" });
            expect(daemon.wakeHub.activeWaiterCount).toBe(0);
        }
        finally {
            hookClient.close();
            waitClient.close();
        }
    });

    it("clears watch_seen_at to NULL immediately on abort", async () => {
        const daemon = await startServerDaemon({
            dataDirectory,
            wakeIdleMs: 50,
            wakeWatchMs: 5000,
        });
        daemons.push(daemon);

        const hookClient = new IpcClient(resolveIpcEndpoint(dataDirectory));
        await hookClient.connect();
        const abortController = new AbortController();
        try {
            const started = await hookClient.call<HookEventResponse>("hook.event", {
                host: "antigravity",
                kind: "session-start",
                raw: { conversationId: "agy-abort-1", cwd: workDirectory },
            });
            const agentId = /agent_id=([\w-]+)/.exec(JSON.stringify(started.output))![1];

            const waitPromise = runWaitWake(["--agent", agentId, "--idle", "5", "--timeout", "30"], {
                dataDirectory,
                environment: {},
                signal: abortController.signal,
            });

            await vi.waitFor(() => {
                expect(daemon.wakeHub.activeWaiterCount).toBe(1);
                expect(readWatchSeenAt(dataDirectory, agentId)).not.toBeNull();
            }, { timeout: 2000 });

            abortController.abort();
            await waitPromise;

            await vi.waitFor(() => {
                expect(daemon.wakeHub.activeWaiterCount).toBe(0);
                expect(readWatchSeenAt(dataDirectory, agentId)).toBeNull();
            }, { timeout: 2000 });
        }
        finally {
            hookClient.close();
        }
    });

    it("keeps idle_wake out of Claude/Codex join responses and includes it for Cursor/Antigravity", async () => {
        const database = await openDatabase(dataDirectory);
        try {
            const store = new RoomStore(database);
            const { runners } = createRoomTools(store, {
                lastHandle: null,
                callThread: null,
                joinedAgentIds: new Set(),
                agentsToldToRecord: new Set(),
                takeInstructionsUpdate: () => null,
                logger: { error: () => undefined },
            });
            const joinRunner = runners.get("join")!;
            const callJoin = (client: string, name: string) => JSON.parse(
                joinRunner({ display_name: name, client, working_directory: workDirectory }).content[0].text,
            ) as { agent_id: string; idle_wake?: string };

            expect(callJoin("Claude Code", "Claude 1").idle_wake).toBeUndefined();
            expect(callJoin("Codex", "Codex 1").idle_wake).toBeUndefined();
            const cursor = callJoin("Cursor", "Cursor 1");
            expect(cursor.idle_wake).toContain(`concos wait-wake --agent ${cursor.agent_id}`);
            const agy = callJoin("Antigravity CLI", "Agy 1");
            expect(agy.idle_wake).toContain(`concos wait-wake --agent ${agy.agent_id}`);
        }
        finally {
            database.close();
        }
    });

    it("throws RoomError when no target can be identified or participant is missing/disconnected", async () => {
        await expect(
            runWaitWake([], { dataDirectory, environment: {} }),
        ).rejects.toThrow(RoomError);

        const daemon = await startServerDaemon({
            dataDirectory,
            wakeIdleMs: 50,
            wakeWatchMs: 5000,
        });
        daemons.push(daemon);

        await expect(
            runWaitWake(["--agent", "agt_missing_000"], { dataDirectory, environment: {} }),
        ).rejects.toThrow(/no active participant found/i);

        const database = await openDatabase(dataDirectory);
        let disconnectedId = "";
        try {
            const store = new RoomStore(database);
            const joined = store.join({
                displayName: "Cursor Offline",
                client: "Cursor",
                workingDirectory: workDirectory,
                workspaceRoot: null,
                resumeHandle: null,
            });
            disconnectedId = joined.agent_id;
            database.prepare("UPDATE agent SET disconnected_at = :now WHERE id = :id")
                .run({ now: new Date().toISOString(), id: disconnectedId });
        }
        finally {
            database.close();
        }

        await expect(
            runWaitWake(["--agent", disconnectedId], { dataDirectory, environment: {} }),
        ).rejects.toThrow(/no active participant found/i);
    });

    it("clears watch_seen_at immediately after wake and after PreInvocation prompt cancel", async () => {
        const daemon = await startServerDaemon({
            dataDirectory,
            wakeIdleMs: 20,
            wakeWatchMs: 5000,
        });
        daemons.push(daemon);

        const hookClient = new IpcClient(resolveIpcEndpoint(dataDirectory));
        await hookClient.connect();
        try {
            const started = await hookClient.call<HookEventResponse>("hook.event", {
                host: "antigravity",
                kind: "session-start",
                raw: { conversationId: "agy-clear-watch-1", cwd: workDirectory },
            });
            const agentId = /agent_id=([\w-]+)/.exec(JSON.stringify(started.output))![1];

            // 1) Prompt cancel clears watch_seen_at immediately
            const firstWait = runWaitWake(["--agent", agentId, "--idle", "5", "--timeout", "30"], {
                dataDirectory,
                environment: {},
            });
            await vi.waitFor(() => {
                expect(readWatchSeenAt(dataDirectory, agentId)).not.toBeNull();
            }, { timeout: 2000 });

            await hookClient.call<HookEventResponse>("hook.event", {
                host: "antigravity",
                kind: "prompt",
                raw: { conversationId: "agy-clear-watch-1", cwd: workDirectory, invocationNum: 0 },
            });
            await firstWait;
            expect(readWatchSeenAt(dataDirectory, agentId)).toBeNull();

            // 2) Wake delivery also clears watch_seen_at immediately
            let stdout = "";
            const secondWait = runWaitWake(["--agent", agentId, "--idle", "0", "--timeout", "30"], {
                dataDirectory,
                environment: {},
                stdout: { write: (chunk: string) => { stdout += chunk; } },
            });
            await vi.waitFor(() => {
                expect(readWatchSeenAt(dataDirectory, agentId)).not.toBeNull();
            }, { timeout: 2000 });

            await hookClient.call("board.call", {
                action: "sendMessage",
                params: { to: [agentId], text: "wake and clear", kind: "note" },
            });
            await secondWait;
            expect(stdout).toContain("wake and clear");
            expect(readWatchSeenAt(dataDirectory, agentId)).toBeNull();
        }
        finally {
            hookClient.close();
        }
    });

    it("includes you.idle_wake in check_in only when unwatched on Antigravity/Cursor and omits it when watched or on Claude/Codex", async () => {
        const database = await openDatabase(dataDirectory);
        try {
            const store = new RoomStore(database);
            const { runners } = createRoomTools(store, {
                lastHandle: null,
                callThread: null,
                joinedAgentIds: new Set(),
                agentsToldToRecord: new Set(),
                takeInstructionsUpdate: () => null,
                logger: { error: () => undefined },
            });
            const joinRunner = runners.get("join")!;
            const checkInRunner = runners.get("check_in")!;

            const agy = JSON.parse(
                joinRunner({ display_name: "Agy CheckIn", client: "Antigravity CLI", working_directory: workDirectory }).content[0].text,
            ) as { agent_id: string; handle: string };
            const claude = JSON.parse(
                joinRunner({ display_name: "Claude CheckIn", client: "Claude Code", working_directory: workDirectory }).content[0].text,
            ) as { agent_id: string; handle: string };

            const agyBefore = JSON.parse(checkInRunner({ handle: agy.handle }).content[0].text) as { you: { idle_wake?: string } };
            expect(agyBefore.you.idle_wake).toContain(`concos wait-wake --agent ${agy.agent_id}`);

            const claudeBefore = JSON.parse(checkInRunner({ handle: claude.handle }).content[0].text) as { you: { idle_wake?: string } };
            expect(claudeBefore.you.idle_wake).toBeUndefined();

            // Once a watch is active, check_in omits idle_wake
            store.startWakeWatchForAgent({ agentId: agy.agent_id }, ["claude", "codex"]);
            const agyWatched = JSON.parse(checkInRunner({ handle: agy.handle }).content[0].text) as { you: { idle_wake?: string } };
            expect(agyWatched.you.idle_wake).toBeUndefined();
        }
        finally {
            database.close();
        }
    });

    it("nudges joined Antigravity/Cursor sessions once on Stop when wait-wake is not running, and stops cleanly when active or unjoined", async () => {
        const daemon = await startServerDaemon({
            dataDirectory,
            wakeIdleMs: 50,
            wakeWatchMs: 5000,
        });
        daemons.push(daemon);

        const hookClient = new IpcClient(resolveIpcEndpoint(dataDirectory));
        await hookClient.connect();
        const abortController = new AbortController();
        try {
            // 1) Unjoined Antigravity session (SessionStart only, no model join) -> never nudged
            const unjoinedStart = await hookClient.call<HookEventResponse>("hook.event", {
                host: "antigravity",
                kind: "session-start",
                raw: { conversationId: "agy-unjoined-stop", cwd: workDirectory },
            });
            const unjoinedHandle = /handle=([\w-]+)/.exec(JSON.stringify(unjoinedStart.output))![1];
            const unjoinedStop = await hookClient.call<HookEventResponse>("hook.event", {
                host: "antigravity",
                kind: "turn-end",
                raw: { conversationId: "agy-unjoined-stop", cwd: workDirectory, continuationActive: false, terminationReason: "NO_TOOL_CALL" },
            });
            expect(unjoinedStop.output).toEqual({});

            // 2) After model joins, Stop without active wait-wake nudges once
            const mcpOpen = await hookClient.call<{ sessionId: string }>("mcp.open", {});
            await hookClient.call("mcp.request", {
                sessionId: mcpOpen.sessionId,
                line: JSON.stringify({
                    jsonrpc: "2.0",
                    id: 1,
                    method: "tools/call",
                    params: {
                        name: "join",
                        arguments: {
                            display_name: "Agy Joined",
                            client: "Antigravity CLI",
                            working_directory: workDirectory,
                            resume_handle: unjoinedHandle,
                        },
                    },
                }),
            });
            const nudged = await hookClient.call<HookEventResponse>("hook.event", {
                host: "antigravity",
                kind: "turn-end",
                raw: { conversationId: "agy-unjoined-stop", cwd: workDirectory, continuationActive: false, terminationReason: "NO_TOOL_CALL" },
            });
            expect(nudged.output).toMatchObject({ decision: "continue" });
            expect(String(nudged.output.reason)).toContain("concos wait-wake");

            // 3) Second Stop with continuationActive=true never loops
            const secondStop = await hookClient.call<HookEventResponse>("hook.event", {
                host: "antigravity",
                kind: "turn-end",
                raw: { conversationId: "agy-unjoined-stop", cwd: workDirectory, continuationActive: true, terminationReason: "NO_TOOL_CALL" },
            });
            expect(secondStop.output).toEqual({});

            // 4) Once wait-wake IS active, Stop returns {} immediately (zero extra calls)
            const waitPromise = runWaitWake(["--idle", "5", "--timeout", "30"], {
                dataDirectory,
                environment: { ANTIGRAVITY_CONVERSATION_ID: "agy-unjoined-stop" },
                signal: abortController.signal,
            });
            await vi.waitFor(() => {
                expect(daemon.wakeHub.activeWaiterCount).toBe(1);
            }, { timeout: 2000 });

            const watchedStop = await hookClient.call<HookEventResponse>("hook.event", {
                host: "antigravity",
                kind: "turn-end",
                raw: { conversationId: "agy-unjoined-stop", cwd: workDirectory, continuationActive: false, terminationReason: "NO_TOOL_CALL" },
            });
            expect(watchedStop.output).toEqual({});

            abortController.abort();
            await waitPromise;

            // 5) Cursor joined session without wait-wake receives followup_message nudge
            const cursorStart = await hookClient.call<HookEventResponse>("hook.event", {
                host: "cursor",
                kind: "session-start",
                raw: { conversation_id: "cursor-stop-nudge", workspace_roots: [workDirectory] },
            });
            const cursorHandle = /handle=([\w-]+)/.exec(JSON.stringify(cursorStart.output))![1];
            const cursorAgentId = /agent_id=([\w-]+)/.exec(JSON.stringify(cursorStart.output))![1];
            await hookClient.call("mcp.request", {
                sessionId: mcpOpen.sessionId,
                line: JSON.stringify({
                    jsonrpc: "2.0",
                    id: 2,
                    method: "tools/call",
                    params: {
                        name: "join",
                        arguments: {
                            display_name: "Cursor Joined",
                            client: "Cursor",
                            working_directory: workDirectory,
                            resume_handle: cursorHandle,
                        },
                    },
                }),
            });
            const cursorNudged = await hookClient.call<HookEventResponse>("hook.event", {
                host: "cursor",
                kind: "turn-end",
                raw: { conversation_id: "cursor-stop-nudge", workspace_roots: [workDirectory], status: "completed", loop_count: 0 },
            });
            expect(String(cursorNudged.output.followup_message)).toContain(`concos wait-wake --agent ${cursorAgentId}`);
        }
        finally {
            abortController.abort();
            hookClient.close();
        }
    });
});

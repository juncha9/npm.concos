import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runToolCommand } from "../src/modules/cli/tool-command";
import { codex } from "../src/modules/hooks/adapters/codex";
import type { HookEventResponse, WakeWaitResponse } from "../src/modules/server/contracts";
import { startServerDaemon } from "../src/modules/server/daemon";
import type { ServerDaemon } from "../src/modules/server/daemon";
import { IpcClient } from "../src/modules/server/ipc-client";
import { resolveIpcEndpoint } from "../src/modules/server/ipc-protocol";
import { removeDirectory } from "./remove-directory";

let dataDirectory: string;
let workDirectory: string;
const daemons: ServerDaemon[] = [];

beforeEach(() => {
    dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-ipc-wake-"));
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

describe("IPC event-driven wake hub", () => {
    it("pushes Claude wake.wait immediately when a message arrives after idleMs", async () => {
        const daemon = await startServerDaemon({
            dataDirectory,
            wakeIdleMs: 50,
            wakeWatchMs: 5000,
        });
        daemons.push(daemon);

        const endpoint = resolveIpcEndpoint(dataDirectory);
        const hookClient = new IpcClient(endpoint);
        const wakeClient = new IpcClient(endpoint);
        await hookClient.connect();
        await wakeClient.connect();

        try {
            // Claude Code creates its card on first prompt
            const prompted = await hookClient.call<HookEventResponse>("hook.event", {
                host: "claude",
                kind: "prompt",
                raw: { session_id: "claude-sess-1", cwd: workDirectory },
            });
            const agentMatch = /agent_id=([\w-]+)/.exec(JSON.stringify(prompted.output));
            expect(agentMatch).not.toBeNull();
            const agentId = agentMatch![1];

            await hookClient.call<HookEventResponse>("hook.event", {
                host: "claude",
                kind: "turn-end",
                raw: { session_id: "claude-sess-1", cwd: workDirectory, stop_hook_active: false },
            });

            const waitPromise = wakeClient.call<WakeWaitResponse>("wake.wait", {
                host: "claude",
                raw: { session_id: "claude-sess-1", cwd: workDirectory },
                idleMs: 50,
                watchMs: 5000,
            });

            // Wait past idleMs, then send a message via BoardService -> EventBus triggers immediate push
            await new Promise((resolve) => setTimeout(resolve, 90));
            const sentAt = Date.now();
            daemon.boardService.sendMessage({
                to: [agentId],
                kind: "question",
                text: "Immediate wake test message",
                senderName: "Master",
            });

            const response = await waitPromise;
            const elapsedMs = Date.now() - sentAt;
            expect(response.action).toBe("wake");
            if(response.action == "wake") {
                expect(response.text).toContain("Immediate wake test message");
            }
            // Event-driven push should resolve well under 500ms (no 3s polling delay!)
            expect(elapsedMs).toBeLessThan(500);
        }
        finally {
            hookClient.close();
            wakeClient.close();
        }
    });

    it("cancels an older Claude wake.wait with stop when a newer wake.wait or session-end arrives", async () => {
        const daemon = await startServerDaemon({
            dataDirectory,
            wakeIdleMs: 50,
            wakeWatchMs: 5000,
        });
        daemons.push(daemon);

        const endpoint = resolveIpcEndpoint(dataDirectory);
        const client1 = new IpcClient(endpoint);
        const client2 = new IpcClient(endpoint);
        await client1.connect();
        await client2.connect();

        try {
            await client1.call("hook.event", {
                host: "claude",
                kind: "prompt",
                raw: { session_id: "claude-cancel-1", cwd: workDirectory },
            });

            const firstWait = client1.call<WakeWaitResponse>("wake.wait", {
                host: "claude",
                raw: { session_id: "claude-cancel-1", cwd: workDirectory },
                idleMs: 50,
                watchMs: 5000,
            });

            await new Promise((resolve) => setTimeout(resolve, 40));

            // Second wake.wait for the same session must cancel the first immediately
            const secondWait = client2.call<WakeWaitResponse>("wake.wait", {
                host: "claude",
                raw: { session_id: "claude-cancel-1", cwd: workDirectory },
                idleMs: 50,
                watchMs: 5000,
            });

            expect(await firstWait).toEqual({ action: "stop" });

            // session-end hook must cancel the second waiter immediately
            await client1.call("hook.event", {
                host: "claude",
                kind: "session-end",
                raw: { session_id: "claude-cancel-1", cwd: workDirectory },
            });

            expect(await secondWait).toEqual({ action: "stop" });
            expect(daemon.wakeHub.activeWaiterCount).toBe(0);
        }
        finally {
            client1.close();
            client2.close();
        }
    });

    it("wakes Codex directly from the server WakeHub via deliverWake without spawning a detached watch process", async () => {
        const deliverSpy = vi.spyOn(codex, "deliverWake").mockResolvedValue(undefined);
        const daemon = await startServerDaemon({
            dataDirectory,
            wakeIdleMs: 50,
            wakeWatchMs: 5000,
        });
        daemons.push(daemon);

        const client = new IpcClient(resolveIpcEndpoint(dataDirectory));
        await client.connect();

        try {
            const started = await client.call<HookEventResponse>("hook.event", {
                host: "codex",
                kind: "session-start",
                raw: { session_id: "codex-sess-1", cwd: workDirectory },
            });
            const agentMatch = /agent_id=([\w-]+)/.exec(JSON.stringify(started.output));
            expect(agentMatch).not.toBeNull();
            const agentId = agentMatch![1];

            // Turn end registers an in-server direct watch (no PowerShell or child watch process!)
            await client.call<HookEventResponse>("hook.event", {
                host: "codex",
                kind: "turn-end",
                raw: { session_id: "codex-sess-1", cwd: workDirectory, stop_hook_active: false },
            });
            expect(daemon.wakeHub.activeDirectWatcherCount).toBe(1);

            await new Promise((resolve) => setTimeout(resolve, 80));
            daemon.boardService.sendMessage({
                to: [agentId],
                kind: "question",
                text: "Direct Codex wake from server",
                senderName: "Master",
            });

            await vi.waitFor(() => {
                expect(deliverSpy).toHaveBeenCalledTimes(1);
            }, { timeout: 2000 });
            expect(deliverSpy.mock.calls[0][0]).toBe("codex-sess-1");
            expect(deliverSpy.mock.calls[0][1]).toContain("Direct Codex wake from server");
        }
        finally {
            client.close();
        }
    });

    it("tells an open console about a call made with concos tool", async () => {
        const daemon = await startServerDaemon({ dataDirectory });
        daemons.push(daemon);
        const client = new IpcClient(resolveIpcEndpoint(dataDirectory));
        await client.connect();
        const kinds: string[] = [];
        client.onPush((push) => kinds.push((push.event as { kind: string }).kind));
        await client.call("board.subscribe");
        vi.stubEnv("CONCOS_HOME", dataDirectory);
        try {
            const io = { environment: {}, readInput: async () => "" };
            const joined = await runToolCommand(["join", "--display_name", "A", "--client", "test", "--working_directory", workDirectory], io);
            expect(joined.failed).toBe(false);
            const { handle } = JSON.parse(joined.text) as { handle: string };
            await runToolCommand(["proposal", "--handle", handle, "--action", "list"], io);
            await vi.waitFor(() => expect(kinds).toEqual(["agents", "proposals"]));
        }
        finally {
            vi.unstubAllEnvs();
            client.close();
        }
    });
});

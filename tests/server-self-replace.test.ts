import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONCOS_VERSION } from "../src/_libs/version";
import type { HookEventResponse, WakeWaitResponse } from "../src/modules/server/contracts";
import { startServerDaemon } from "../src/modules/server/daemon";
import type { ServerDaemon, ServerDaemonOptions } from "../src/modules/server/daemon";
import { IpcClient, IpcDisconnectedError } from "../src/modules/server/ipc-client";
import { resolveIpcEndpoint } from "../src/modules/server/ipc-protocol";
import { stopServer } from "../src/modules/server/lifecycle";
import { waitAcrossRestarts } from "../src/modules/server/resumable-wait";
import { runsVersion, SelfReplacer } from "../src/modules/server/self-replace";
import { leaveWebSessions, takeWebSessions } from "../src/modules/server/web-session-handover";
import { WebAuthStore } from "../src/modules/web/auth";
import { removeDirectory } from "./remove-directory";

const NEWER = "999.0.0";

let dataDirectory: string;
let workDirectory: string;
const daemons: ServerDaemon[] = [];
const clients: IpcClient[] = [];

beforeEach(() => {
    dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-self-replace-"));
    workDirectory = path.join(dataDirectory, "work");
    fs.mkdirSync(workDirectory, { recursive: true });
});

afterEach(async () => {
    for(const client of clients.splice(0)) {
        client.close();
    }
    for(const daemon of daemons.splice(0)) {
        await daemon.close().catch(() => undefined);
    }
    await removeDirectory(dataDirectory);
});

async function start(options: ServerDaemonOptions = {}): Promise<ServerDaemon> {
    const daemon = await startServerDaemon({ dataDirectory, wakeIdleMs: 20, wakeWatchMs: 20_000, ...options });
    daemons.push(daemon);
    return daemon;
}

async function connect(): Promise<IpcClient> {
    const client = new IpcClient(resolveIpcEndpoint(dataDirectory));
    await client.connect();
    clients.push(client);
    return client;
}

/** Opens a Claude session whose turn has ended, and returns its agent id. */
async function idleSession(client: IpcClient, sessionId: string): Promise<string> {
    const raw = { session_id: sessionId, cwd: workDirectory };
    const prompted = await client.call<HookEventResponse>("hook.event", { host: "claude", kind: "prompt", raw });
    await client.call("hook.event", { host: "claude", kind: "turn-end", raw: { ...raw, stop_hook_active: false } });
    return /agent_id=([\w-]+)/.exec(JSON.stringify(prompted.output))![1];
}

function replacer(version: string | null, overrides: Partial<ConstructorParameters<typeof SelfReplacer>[0]> = {}) {
    const calls = { replace: vi.fn(async () => undefined), onFound: vi.fn(), verify: vi.fn(async () => true) };
    const self = new SelfReplacer({
        installed: { read: () => version },
        isQuiet: () => true,
        ...calls,
        ...overrides,
    });
    return { self, calls };
}

describe("SelfReplacer", () => {
    it("replaces the server on the second look at a newer install, once", async () => {
        const { self, calls } = replacer(NEWER);
        await self.check();
        expect(calls.onFound).toHaveBeenCalledTimes(1);
        expect(calls.replace).not.toHaveBeenCalled();

        await self.check();
        await self.check();
        expect(calls.verify).toHaveBeenCalledWith(NEWER);
        expect(calls.replace).toHaveBeenCalledTimes(1);
    });

    it.each([["the same version", CONCOS_VERSION], ["an older version", "0.0.1"], ["no readable install", null]])("keeps running with %s", async (_name, version) => {
        const { self, calls } = replacer(version);
        await self.check();
        await self.check();
        expect(self.newerVersion()).toBeNull();
        expect(calls.replace).not.toHaveBeenCalled();
    });

    it("waits while work is going on, and when the new version does not start", async () => {
        let quiet = false;
        let runs = false;
        const { self, calls } = replacer(NEWER, { isQuiet: () => quiet, verify: async () => runs });
        await self.check();
        await self.check();
        expect(calls.replace).not.toHaveBeenCalled();
        quiet = true;
        await self.check();
        expect(calls.replace).not.toHaveBeenCalled();
        runs = true;
        await self.check();
        expect(calls.replace).toHaveBeenCalledTimes(1);
    });

    it("accepts only a CLI that starts and reports the version", async () => {
        const cli = path.resolve("dist/cli.js");
        expect(await runsVersion(cli, CONCOS_VERSION)).toBe(true);
        expect(await runsVersion(cli, NEWER)).toBe(false);
        expect(await runsVersion(path.join(dataDirectory, "missing.js"), CONCOS_VERSION)).toBe(false);
    }, 20_000);
});

describe("server restart for a newer install", () => {
    const selfReplace = { installed: { read: () => NEWER }, verify: async () => true, checkMs: 30 };

    it("shows the newer version and holds back while a wait would not come back", async () => {
        const onRestart = vi.fn(async () => undefined);
        const daemon = await start({ selfReplace, onRestart });
        expect(daemon.getServerInfo().newerVersion).toBe(NEWER);

        const hooks = await connect();
        const watching = await connect();
        await idleSession(hooks, "old-watch");
        // an old shim sends no waitedMs
        const waiting = watching.call<WakeWaitResponse>("wake.wait", {
            host: "claude",
            raw: { session_id: "old-watch", cwd: workDirectory },
        }).catch(() => undefined);
        await vi.waitFor(() => expect(daemon.wakeHub.activeWaiterCount).toBe(1));
        onRestart.mockClear();
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(onRestart).not.toHaveBeenCalled();

        watching.close();
        await waiting;
        await vi.waitFor(() => expect(onRestart).toHaveBeenCalled());
    });

    it("restarts under waits that come back", async () => {
        const onRestart = vi.fn(async () => undefined);
        let installed: string | null = null;
        const daemon = await start({ selfReplace: { ...selfReplace, installed: { read: () => installed } }, onRestart });
        const hooks = await connect();
        const watching = await connect();
        await idleSession(hooks, "new-watch");
        void watching.call("wake.wait", {
            host: "claude",
            raw: { session_id: "new-watch", cwd: workDirectory },
            waitedMs: 0,
        }).catch(() => undefined);
        await vi.waitFor(() => expect(daemon.wakeHub.activeWaiterCount).toBe(1));
        expect(onRestart).not.toHaveBeenCalled();
        installed = NEWER;
        await vi.waitFor(() => expect(onRestart).toHaveBeenCalledTimes(1));
    });

    it("carries a waiting session over to the next server, which then wakes it", async () => {
        await start();
        const agentId = await idleSession(await connect(), "carried");
        const wait = waitAcrossRestarts<WakeWaitResponse>("wake.wait", {
            host: "claude",
            raw: { session_id: "carried", cwd: workDirectory },
        }, { dataDirectory });
        await vi.waitFor(() => expect(daemons[0].wakeHub.activeWaiterCount).toBe(1));

        await stopServer(dataDirectory, 5000, { restarting: true });
        const next = await start();
        await vi.waitFor(() => expect(next.wakeHub.activeWaiterCount).toBe(1), { timeout: 5000 });
        next.boardService.sendMessage({ to: [agentId], kind: "question", text: "after the restart", senderName: "Master" });

        const response = await wait;
        expect(response.action).toBe("wake");
        expect(JSON.stringify(response)).toContain("after the restart");
    }, 15_000);

    it("answers waits with stop when the server is stopped, and drops them when it restarts", async () => {
        for(const [restarting, sessionId] of [[false, "stopped"], [true, "restarted"]] as const) {
            const daemon = await start();
            await idleSession(await connect(), sessionId);
            const watching = await connect();
            const outcome = watching.call<WakeWaitResponse>("wake.wait", {
                host: "claude",
                raw: { session_id: sessionId, cwd: workDirectory },
                waitedMs: 0,
            }).then((response) => response.action, (error: unknown) => error);
            await vi.waitFor(() => expect(daemon.wakeHub.activeWaiterCount).toBe(1));
            await stopServer(dataDirectory, 5000, { restarting });
            if(restarting == true) {
                expect(await outcome).toBeInstanceOf(IpcDisconnectedError);
            }
            else {
                expect(await outcome).toBe("stop");
            }
        }
    }, 15_000);
});

describe("web sign-in across a restart", () => {
    it("keeps a signed-in browser signed in without storing its session id", () => {
        const before = new WebAuthStore();
        const ticket = before.issueTicket("http://127.0.0.1:1").ticket;
        const sessionId = before.consumeTicket(ticket)!;
        leaveWebSessions(dataDirectory, before.sessionHashes());
        const file = path.join(dataDirectory, "web-sessions.json");
        expect(fs.readFileSync(file, "utf8")).not.toContain(sessionId);

        const after = new WebAuthStore({ sessionHashes: takeWebSessions(dataDirectory) });
        expect(after.hasValidSession(sessionId)).toBe(true);
        expect(after.hasValidSession(before.sessionHashes()[0])).toBe(false);
        expect(fs.existsSync(file)).toBe(false);
        expect(takeWebSessions(dataDirectory)).toEqual([]);
    });

    it("drops what an earlier server left long ago", () => {
        fs.writeFileSync(path.join(dataDirectory, "web-sessions.json"), JSON.stringify({ savedAtMs: Date.now() - 120_000, sessionHashes: ["a".repeat(64)] }));
        expect(takeWebSessions(dataDirectory)).toEqual([]);
    });

    it.each([[true, true], [false, false]])("hands sign-ins over only when restarting (%s)", async (restarting, handed) => {
        const received: (string[] | undefined)[] = [];
        const webUiRuntime = {
            start: async (_backend: unknown, _settings: unknown, sessionHashes?: string[]) => {
                received.push(sessionHashes);
                return {
                    url: "http://127.0.0.1:45678",
                    issueTicket: () => ({ ticket: "t", url: "u", expiresAt: "" }),
                    sessionHashes: () => ["b".repeat(64)],
                    stop: async () => undefined,
                };
            },
        };
        fs.writeFileSync(path.join(dataDirectory, "settings.json"), JSON.stringify({ webUi: { enabled: true, port: 0 } }));
        await start({ webUiRuntime });
        await stopServer(dataDirectory, 5000, { restarting });
        await start({ webUiRuntime });
        expect(received).toEqual([[], handed ? ["b".repeat(64)] : []]);
    });
});

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { IpcBoardClient } from "../src/modules/cli/board-client";
import { RoomActivity } from "../src/modules/cli/room-activity";
import { DEFAULT_SETTINGS } from "../src/modules/server/contracts";
import type { BoardChangeEvent, WebUiRuntime } from "../src/modules/server/contracts";
import { startServerDaemon } from "../src/modules/server/daemon";
import type { ServerDaemon } from "../src/modules/server/daemon";
import { IpcClient, IpcRemoteError } from "../src/modules/server/ipc-client";
import { resolveIpcEndpoint } from "../src/modules/server/ipc-protocol";
import { ServerAlreadyRunningError } from "../src/modules/server/ipc-server";
import { ensureServerRunning, getServerStatus, pingServer, readServerPid, restartServer, stopServer } from "../src/modules/server/lifecycle";
import { loadSettings, saveSettings, settingsFilePath } from "../src/modules/server/settings";
import { removeDirectory } from "./remove-directory";

const CLI_PATH = path.resolve("dist/cli.js");
const E2E_TIMEOUT_MS = 25000;

let dataDirectory: string;
let workDirectory: string;
const daemons: ServerDaemon[] = [];
const mcpClients: Client[] = [];

function childEnvironment(): Record<string, string> {
    const environment: Record<string, string> = {};
    for(const [key, value] of Object.entries(process.env)) {
        if(value != null) {
            environment[key] = value;
        }
    }
    environment.CONCOS_HOME = dataDirectory;
    environment.CODEX_HOME = path.join(dataDirectory, "codex-home");
    return environment;
}

async function callTool(client: Client, name: string, args: Record<string, unknown>): Promise<Record<string, any>> {
    const result = await client.callTool({ name: name, arguments: args });
    const content = result.content as { type: string; text: string }[];
    if(result.isError == true) {
        throw new Error(`${name} failed: ${content[0].text}`);
    }
    return JSON.parse(content[0].text);
}

beforeEach(() => {
    dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-single-server-"));
    workDirectory = path.join(dataDirectory, "work");
    fs.mkdirSync(workDirectory, { recursive: true });
});

afterEach(async () => {
    for(const client of mcpClients.splice(0)) {
        await client.close().catch(() => undefined);
    }
    for(const daemon of daemons.splice(0)) {
        await daemon.close().catch(() => undefined);
    }
    await removeDirectory(dataDirectory, () => stopServer(dataDirectory));
});

describe("single-server core", () => {
    it("prevents duplicate server instances and keeps web UI disabled with zero TCP ports by default", async () => {
        const daemon = await startServerDaemon({ dataDirectory });
        daemons.push(daemon);

        const info = await pingServer(dataDirectory);
        expect(info).not.toBeNull();
        expect(info?.pid).toBe(process.pid);
        expect(info?.webUi).toEqual({ enabled: false, url: null });
        expect(readServerPid(dataDirectory)?.pid).toBe(process.pid);

        // Second daemon on the same data directory must fail cleanly
        await expect(startServerDaemon({ dataDirectory })).rejects.toBeInstanceOf(ServerAlreadyRunningError);

        // web.issue_ticket must be rejected when webUi.enabled is false
        const client = new IpcClient(resolveIpcEndpoint(dataDirectory));
        await client.connect();
        try {
            await expect(client.call("web.issue_ticket")).rejects.toMatchObject({
                name: "IpcRemoteError",
                code: "WEB_UI_DISABLED",
            });
        }
        finally {
            client.close();
        }
    });

    it("auto-starts the background server once under concurrent ensureServerRunning calls", async () => {
        const results = await Promise.all([
            ensureServerRunning({ dataDirectory, cliEntry: CLI_PATH }),
            ensureServerRunning({ dataDirectory, cliEntry: CLI_PATH }),
            ensureServerRunning({ dataDirectory, cliEntry: CLI_PATH }),
        ]);

        // All callers observe the exact same single daemon PID
        const pids = new Set(results.map((info) => info.pid));
        expect(pids.size).toBe(1);

        const status = await getServerStatus(dataDirectory);
        expect(status.running).toBe(true);
        expect(status.info?.pid).toBe(results[0].pid);

        const stopped = await stopServer(dataDirectory);
        expect(stopped.stopped).toBe(true);
        expect(await pingServer(dataDirectory)).toBeNull();
    }, E2E_TIMEOUT_MS);

    it("loads default settings on missing or corrupt settings.json without overwriting corrupt files, and attaches optional webUiRuntime on reload", async () => {
        expect(loadSettings(dataDirectory)).toEqual(DEFAULT_SETTINGS);

        const filePath = settingsFilePath(dataDirectory);
        fs.writeFileSync(filePath, "{ not valid json", "utf8");
        expect(loadSettings(dataDirectory)).toEqual(DEFAULT_SETTINGS);
        expect(fs.readFileSync(filePath, "utf8")).toBe("{ not valid json");

        let startedCount = 0;
        let stoppedCount = 0;
        const fakeRuntime: WebUiRuntime = {
            start: async () => {
                startedCount += 1;
                return {
                    url: "http://127.0.0.1:45678",
                    issueTicket: () => ({
                        ticket: "tkt_test",
                        url: "http://127.0.0.1:45678/?ticket=tkt_test",
                        expiresAt: new Date(Date.now() + 60_000).toISOString(),
                    }),
                    stop: async () => {
                        stoppedCount += 1;
                    },
                };
            },
        };

        saveSettings(dataDirectory, { webUi: { enabled: false, port: 0 } });
        const daemon = await startServerDaemon({ dataDirectory, webUiRuntime: fakeRuntime });
        daemons.push(daemon);
        expect(startedCount).toBe(0);

        saveSettings(dataDirectory, { webUi: { enabled: true, port: 0 } });
        const reloaded = await daemon.reloadSettings();
        expect(startedCount).toBe(1);
        expect(reloaded.webUi).toEqual({ enabled: true, url: "http://127.0.0.1:45678" });

        const client = new IpcClient(resolveIpcEndpoint(dataDirectory));
        await client.connect();
        try {
            const ticket = await client.call<{ ticket: string; url: string }>("web.issue_ticket");
            expect(ticket.ticket).toBe("tkt_test");
        }
        finally {
            client.close();
        }

        saveSettings(dataDirectory, { webUi: { enabled: false, port: 0 } });
        const disabled = await daemon.reloadSettings();
        expect(stoppedCount).toBe(1);
        expect(disabled.webUi).toEqual({ enabled: false, url: null });
    });

    it("routes MCP tools over IPC and seamlessly reconnects the stdio bridge across a server restart", async () => {
        const transport = new StdioClientTransport({
            command: process.execPath,
            args: [CLI_PATH, "mcp"],
            env: childEnvironment(),
            cwd: workDirectory,
            stderr: "pipe",
        });
        const client = new Client({ name: "concos-reconnect-test", version: "0.0.0" });
        await client.connect(transport);
        mcpClients.push(client);

        const joined = await callTool(client, "join", {
            display_name: "BridgeReconnect",
            client: "Codex",
            working_directory: workDirectory,
        });
        expect(joined.agent_id).toBeTruthy();

        const beforeRestart = await pingServer(dataDirectory);
        expect(beforeRestart).not.toBeNull();

        // Restart the single background server while the MCP stdio bridge stays open!
        const afterRestart = await restartServer({ dataDirectory, cliEntry: CLI_PATH });
        expect(afterRestart.pid).not.toBe(beforeRestart?.pid);

        // Next tool call succeeds without re-joining, proving handle & session state survived restart
        const checkedIn = await callTool(client, "check_in", {
            summary: "still connected after server restart",
            next_step: "verify board sees update",
        });
        expect(checkedIn.you.revision).toBeGreaterThan(1);

        const inspected = await callTool(client, "inspect_agent", { agent_id: joined.agent_id });
        expect(inspected.card.summary).toBe("still connected after server restart");
    }, E2E_TIMEOUT_MS);

    it("pushes BoardChangeEvent to subscribed CLI boards over IPC and keeps idle RoomActivity non-animating", async () => {
        const daemon = await startServerDaemon({ dataDirectory });
        daemons.push(daemon);

        const boardClient = new IpcBoardClient(dataDirectory);
        await boardClient.connect();
        const received: BoardChangeEvent[] = [];
        const unsubscribe = boardClient.onBoardEvent((event) => received.push(event));

        try {
            // Mutate via board.call and verify immediate push event with monotonic seq
            const sent = await boardClient.sendMessage({
                to: "all",
                text: "Hello from IPC board test",
                kind: "notice",
                senderName: "Tester",
            });
            expect(sent.id).toBeGreaterThan(0);

            await new Promise<void>((resolve) => setTimeout(resolve, 40));
            expect(received.some((event) => event.kind == "messages")).toBe(true);

            const overview = await boardClient.getOverview(20);
            expect(overview.messages.some((message) => message.id == sent.id)).toBe(true);

            // Verify idle animation gating (prevents 140ms redraw churn when board is idle)
            const activity = new RoomActivity(true, true, true, true);
            const now = Date.now();
            activity.update(overview.agents, overview.messages, "tab:agents", now);
            expect(activity.isAnimating(now)).toBe(false);
        }
        finally {
            unsubscribe();
            boardClient.close();
        }
    });
});

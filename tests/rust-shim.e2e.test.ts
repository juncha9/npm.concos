import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startServerDaemon } from "../src/modules/server/daemon";
import type { ServerDaemon } from "../src/modules/server/daemon";
import { pingServer, restartServer, stopServer } from "../src/modules/server/lifecycle";
import { removeDirectory } from "./remove-directory";

const CLI_PATH = path.resolve("dist/cli.js");
const SHIM_FILE = process.platform == "win32" ? "concos-shim.exe" : "concos-shim";
const BUILT_SHIM = path.resolve("shim/target/release", SHIM_FILE);
// without a local cargo build, the released binary npm installed
const SHIM_BINARY = fs.existsSync(BUILT_SHIM)
    ? BUILT_SHIM
    : path.resolve("node_modules/concos-mcp-shim/bin", `${process.platform}-${process.arch}`, SHIM_FILE);
const E2E_TIMEOUT_MS = 25000;

let dataDirectory: string;
let workDirectory: string;
const daemons: ServerDaemon[] = [];
const openClients: Client[] = [];

function shimEnvironment(): Record<string, string> {
    const environment: Record<string, string> = {};
    for(const [key, value] of Object.entries(process.env)) {
        if(value != null) {
            environment[key] = value;
        }
    }
    environment.CONCOS_HOME = dataDirectory;
    environment.CODEX_HOME = path.join(dataDirectory, "codex-home");
    environment.CONCOS_NODE = process.execPath;
    environment.CONCOS_CLI_JS = CLI_PATH;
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

function runShimAsync(args: string[], input: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
    return new Promise((resolve) => {
        const child = spawn(SHIM_BINARY, args, {
            env: shimEnvironment(),
            stdio: ["pipe", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
        child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
        child.once("exit", (code) => resolve({ code, stdout, stderr }));
        child.stdin.end(input);
    });
}

beforeEach(() => {
    dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-rust-shim-"));
    workDirectory = path.join(dataDirectory, "work");
    fs.mkdirSync(workDirectory, { recursive: true });
});

afterEach(async () => {
    for(const client of openClients.splice(0)) {
        await client.close().catch(() => undefined);
    }
    for(const daemon of daemons.splice(0)) {
        await daemon.close().catch(() => undefined);
    }
    await stopServer(dataDirectory);
    await removeDirectory(dataDirectory);
});

describe("Rust concos-shim release binary E2E", () => {
    it("prints version and platform tag", () => {
        expect(fs.existsSync(SHIM_BINARY)).toBe(true);
        const output = execFileSync(SHIM_BINARY, ["--version"], { encoding: "utf8" }).trim();
        expect(output).toMatch(/^concos-shim \d+\.\d+\.\d+ \((win32|darwin|linux)-(x64|arm64)\)$/);
    });

    it("(a)(b) serves MCP initialize/tools/list/join/check_in and reconnects seamlessly across a forced server restart", async () => {
        const transport = new StdioClientTransport({
            command: SHIM_BINARY,
            args: ["mcp"],
            env: shimEnvironment(),
            cwd: workDirectory,
            stderr: "pipe",
        });
        const client = new Client({ name: "rust-shim-e2e", version: "0.0.0" });
        await client.connect(transport);
        openClients.push(client);

        const listed = await client.listTools();
        expect(listed.tools.some((tool) => tool.name == "join")).toBe(true);
        expect(listed.tools.some((tool) => tool.name == "check_in")).toBe(true);

        const joined = await callTool(client, "join", {
            display_name: "RustShimAgent",
            client: "Codex",
            working_directory: workDirectory,
        });
        expect(joined.agent_id).toBeTruthy();

        const beforeRestart = await pingServer(dataDirectory);
        expect(beforeRestart).not.toBeNull();

        // Force-restart the background Node server while concos-shim.exe stays alive
        const afterRestart = await restartServer({ dataDirectory, cliEntry: CLI_PATH });
        expect(afterRestart.pid).not.toBe(beforeRestart?.pid);

        // Next tool call succeeds with preserved handle without re-joining
        const checkedIn = await callTool(client, "check_in", {
            summary: "survived server restart via rust shim",
            next_step: "verify inspect_agent",
        });
        expect(checkedIn.you.revision).toBeGreaterThan(1);

        const inspected = await callTool(client, "inspect_agent", { agent_id: joined.agent_id });
        expect(inspected.card.summary).toBe("survived server restart via rust shim");
    }, E2E_TIMEOUT_MS);

    it("(c) forwards hook events over IPC and exits 0 with {} on malformed input", () => {
        const started = JSON.parse(
            execFileSync(SHIM_BINARY, ["hook", "session-start", "--host", "codex"], {
                env: shimEnvironment(),
                input: JSON.stringify({ session_id: "shim-codex-1", cwd: workDirectory }),
                encoding: "utf8",
                stdio: ["pipe", "pipe", "pipe"],
            }),
        );
        expect(JSON.stringify(started)).toContain("resume_handle=");

        const malformed = execFileSync(SHIM_BINARY, ["hook", "turn-end", "--host", "codex"], {
            env: shimEnvironment(),
            input: "{not-json",
            encoding: "utf8",
            stdio: ["pipe", "pipe", "pipe"],
        });
        expect(JSON.parse(malformed)).toEqual({});

        // Codex watch exits immediately with {}
        const codexWatch = execFileSync(SHIM_BINARY, ["hook", "watch", "--host", "codex"], {
            env: shimEnvironment(),
            input: JSON.stringify({ session_id: "shim-codex-1", cwd: workDirectory }),
            encoding: "utf8",
            stdio: ["pipe", "pipe", "pipe"],
        });
        expect(JSON.parse(codexWatch)).toEqual({});
    }, E2E_TIMEOUT_MS);

    it("(d) wakes Claude hook watch with exit code 2 and a single stderr line", async () => {
        const daemon = await startServerDaemon({
            dataDirectory,
            wakeIdleMs: 50,
            wakeWatchMs: 5000,
        });
        daemons.push(daemon);

        const promptedResult = await runShimAsync(
            ["hook", "prompt", "--host", "claude"],
            JSON.stringify({ session_id: "shim-claude-wake", cwd: workDirectory }),
        );
        expect(promptedResult.code).toBe(0);
        const prompted = JSON.parse(promptedResult.stdout);
        const match = /agent_id=([\w-]+)/.exec(JSON.stringify(prompted));
        expect(match).not.toBeNull();
        const agentId = match![1];

        const turnEndResult = await runShimAsync(
            ["hook", "turn-end", "--host", "claude"],
            JSON.stringify({ session_id: "shim-claude-wake", cwd: workDirectory, stop_hook_active: false }),
        );
        expect(turnEndResult.code).toBe(0);

        const watchChild = spawn(SHIM_BINARY, ["hook", "watch", "--host", "claude"], {
            env: shimEnvironment(),
            stdio: ["pipe", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        watchChild.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
        watchChild.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
        watchChild.stdin.end(JSON.stringify({ session_id: "shim-claude-wake", cwd: workDirectory }));

        const exited = new Promise<number | null>((resolve) => {
            watchChild.once("exit", (code) => resolve(code));
        });

        // Wait past idleMs, then send a message to trigger immediate wake push
        await new Promise((resolve) => setTimeout(resolve, 150));
        daemon.boardService.sendMessage({
            to: [agentId],
            kind: "question",
            text: "Wake up via Rust shim",
            senderName: "Master",
        });

        const exitCode = await exited;
        expect(exitCode).toBe(2);
        expect(stdout).toBe("");
        expect(stderr).not.toContain("ExperimentalWarning");
        expect(stderr.trim()).toMatch(/^concos:/);
        expect(stderr).toContain("Wake up via Rust shim");
    }, E2E_TIMEOUT_MS);

    it("(d2) keeps a Claude hook watch waiting across a server restart, then wakes it", async () => {
        const timing = { dataDirectory, wakeIdleMs: 50, wakeWatchMs: 20_000 };
        const first = await startServerDaemon(timing);
        daemons.push(first);
        const session = { session_id: "shim-claude-restart", cwd: workDirectory };
        const prompted = await runShimAsync(["hook", "prompt", "--host", "claude"], JSON.stringify(session));
        const agentId = /agent_id=([\w-]+)/.exec(prompted.stdout)![1];
        await runShimAsync(["hook", "turn-end", "--host", "claude"], JSON.stringify({ ...session, stop_hook_active: false }));

        const watch = runShimAsync(["hook", "watch", "--host", "claude"], JSON.stringify(session));
        await vi.waitFor(() => expect(first.wakeHub.activeWaiterCount).toBe(1), { timeout: 5000 });
        // the watch says it comes back, so a newer install may replace the server under it
        expect(first.wakeHub.blocksRestart).toBe(false);

        await stopServer(dataDirectory, 5000, { restarting: true });
        const second = await startServerDaemon(timing);
        daemons.push(second);
        await vi.waitFor(() => expect(second.wakeHub.activeWaiterCount).toBe(1), { timeout: 10_000 });
        second.boardService.sendMessage({ to: [agentId], kind: "question", text: "Wake up after the restart", senderName: "Master" });

        const ended = await watch;
        expect(ended.code).toBe(2);
        expect(ended.stdout).toBe("");
        expect(ended.stderr).toContain("Wake up after the restart");
    }, E2E_TIMEOUT_MS);

    it("(e)(f) measures live PrivateMemorySize < 10 MB and exits 0 immediately on stdin EOF", async () => {
        const daemon = await startServerDaemon({ dataDirectory });
        daemons.push(daemon);

        const child = spawn(SHIM_BINARY, ["mcp"], {
            env: shimEnvironment(),
            cwd: workDirectory,
            stdio: ["pipe", "pipe", "pipe"],
        });
        let stdout = "";
        child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });

        // Send initialize so the shim is fully active and connected over IPC
        child.stdin.write(`${JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "mem-check", version: "0.0.0" } },
        })}\n`);

        await new Promise<void>((resolve, reject) => {
            const deadline = setTimeout(() => reject(new Error("timed out waiting for initialize response")), 3000);
            const check = (): void => {
                if(stdout.includes("\"serverInfo\"")) {
                    clearTimeout(deadline);
                    resolve();
                    return;
                }
                setTimeout(check, 20);
            };
            check();
        });

        if(process.platform == "win32" && child.pid != null) {
            const raw = execFileSync(
                "powershell.exe",
                [
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    `Get-Process -Id ${child.pid} | Select-Object PrivateMemorySize64,WorkingSet64 | ConvertTo-Json -Compress`,
                ],
                { encoding: "utf8" },
            ).trim();
            const stats = JSON.parse(raw) as { PrivateMemorySize64: number; WorkingSet64: number };
            const privateMb = stats.PrivateMemorySize64 / (1024 * 1024);
            const wsMb = stats.WorkingSet64 / (1024 * 1024);
            console.log(`[rust-shim memory] Private=${privateMb.toFixed(2)} MB, WS=${wsMb.toFixed(2)} MB (pid=${child.pid})`);
            expect(privateMb).toBeLessThan(10);
        }

        // Closing stdin must exit 0 immediately
        const closedAt = Date.now();
        const exitCode = await new Promise<number | null>((resolve) => {
            child.once("exit", (code) => resolve(code));
            child.stdin.end();
        });
        expect(exitCode).toBe(0);
        expect(Date.now() - closedAt).toBeLessThan(2000);
    }, E2E_TIMEOUT_MS);
});

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parse as parseJson } from "jsonc-parser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    applySetup,
    inspectHooks,
    inspectSettings,
    inspectSetup,
    inspectWake,
    planHooks,
    planRegistration,
    planSetup,
    planUnregister,
    planUpdate,
    planWake,
    resolveHooksPath,
    resolveMcpPath,
} from "../src/modules/cli/setup";
import { comparableText } from "../src/modules/cli/settings-diff";
import { getHostAdapter } from "../src/modules/hooks/adapters";
import { OPENCODE_PLUGIN_VERSION, parseOpenCodePluginHeader, renderOpenCodePlugin } from "../src/modules/hooks/opencode-plugin";
import { startServerDaemon } from "../src/modules/server/daemon";
import type { ServerDaemon } from "../src/modules/server/daemon";
import { openDatabase } from "../src/modules/store/database";
import { RoomStore } from "../src/modules/store/room-store";
import { NODE_FLAGS } from "../src/_defs";
import { removeDirectory } from "./remove-directory";

const CLI_PATH = path.resolve("dist/cli.js");

let directory: string;
beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-opencode-"));
});
afterEach(async () => {
    vi.unstubAllEnvs();
    await removeDirectory(directory);
});

describe("opencode adapter", () => {
    const adapter = getHostAdapter("opencode");

    it("normalizes lifecycle events, ignores child sessions, extracts edited files, and guards continuation", () => {
        expect(adapter.cardAtFirstPrompt).toBe(true);
        expect(adapter.wake).toEqual([{ event: "session.idle", kind: "watch" }]);
        expect(adapter.normalize("session-start", { session_id: "s1", cwd: directory, client_pid: 4242 })).toMatchObject({
            host: "opencode",
            kind: "session-start",
            sessionId: "s1",
            cwd: directory,
            clientPid: 4242,
        });
        expect(adapter.normalize("prompt", { session_id: "s1", cwd: directory, parentID: "parent-1" })).toBeNull();
        expect(adapter.normalize("prompt", { session_id: "s1", cwd: directory, parent_id: "parent-1" })).toBeNull();

        expect(adapter.normalize("file-edited", {
            session_id: "s1",
            cwd: directory,
            tool: "edit",
            args: { filePath: "src/a.ts" },
        })?.files).toEqual(["src/a.ts"]);
        expect(adapter.normalize("file-edited", {
            session_id: "s1",
            cwd: directory,
            tool: "apply_patch",
            args: { patchText: "*** Begin Patch\n*** Update File: src/b.ts\n*** Add File: src/c.ts\n*** End Patch" },
        })?.files).toEqual(["src/b.ts", "src/c.ts"]);
        expect(adapter.normalize("file-edited", {
            session_id: "s1",
            cwd: directory,
            tool: "read",
            args: { filePath: "src/a.ts" },
        })).toBeNull();
        expect(adapter.normalize("file-edited", {
            session_id: "s1",
            cwd: directory,
            tool: "write",
            args: { filePath: "src/a.ts" },
            error: "permission denied",
        })).toBeNull();

        expect(adapter.normalize("turn-end", { session_id: "s1", cwd: directory, stop_hook_active: false })?.canContinue).toBe(true);
        expect(adapter.normalize("turn-end", { session_id: "s1", cwd: directory, stop_hook_active: true })?.canContinue).toBe(false);
        expect(adapter.continueTurn?.("check messages")).toEqual({ decision: "block", reason: "check messages" });
        expect(adapter.output("prompt", "hello")).toEqual({ additionalContext: "hello" });
        expect(adapter.output("session-start", "hello")).toEqual({ additionalContext: "hello" });
        expect(adapter.output("turn-end")).toEqual({});
    });
});

describe("opencode setup and plugin management", () => {
    it("resolves OPENCODE_CONFIG_DIR > XDG_CONFIG_HOME > ~/.config/opencode and prefers jsonc when present", () => {
        const xdg = path.join(directory, "xdg");
        const explicit = path.join(directory, "custom-opencode");

        vi.stubEnv("OPENCODE_CONFIG_DIR", "");
        vi.stubEnv("XDG_CONFIG_HOME", xdg);
        expect(resolveMcpPath({ host: "opencode" })).toBe(path.join(xdg, "opencode", "opencode.json"));
        expect(resolveHooksPath({ host: "opencode" })).toBe(path.join(xdg, "opencode", "plugins", "concos.js"));

        vi.stubEnv("OPENCODE_CONFIG_DIR", explicit);
        expect(resolveMcpPath({ host: "opencode" })).toBe(path.join(explicit, "opencode.json"));
        expect(resolveHooksPath({ host: "opencode" })).toBe(path.join(explicit, "plugins", "concos.js"));

        fs.mkdirSync(explicit, { recursive: true });
        const jsonPath = path.join(explicit, "opencode.json");
        const jsoncPath = path.join(explicit, "opencode.jsonc");
        fs.writeFileSync(jsoncPath, '// user comment\n{\n  "mcp": {\n    "other": { "type": "local", "command": ["other"] }\n  }\n}\n');
        expect(resolveMcpPath({ host: "opencode" })).toBe(jsoncPath);

        // If opencode.json already owns mcp.concos and jsonc does not, keep opencode.json
        fs.writeFileSync(jsonPath, JSON.stringify({ mcp: { concos: { type: "local", command: ["concos", "mcp"] } } }));
        expect(resolveMcpPath({ host: "opencode" })).toBe(jsonPath);

        // Verify .jsonc formatting in settings-diff while .js stays raw
        const compactJsonc = '// keep\n{"mcp":{"concos":{"type":"local","command":["concos","mcp"]}}}';
        expect(comparableText(jsoncPath, compactJsonc).formatted).toBe(true);
        const pluginSample = renderOpenCodePlugin({ version: 1, wake: true, command: "concos", args: [] });
        expect(comparableText(path.join(explicit, "plugins", "concos.js"), pluginSample).formatted).toBe(false);
    });

    it("registers, preserves jsonc comments, propagates CONCOS_HOME, updates plugin launch while preserving wake, and deletes plugin on unregister", () => {
        const home = path.join(directory, "home");
        const concosHome = path.join(directory, "concos-data");
        vi.stubEnv("CONCOS_HOME", concosHome);
        const configDir = path.join(home, ".config", "opencode");
        const jsoncPath = path.join(configDir, "opencode.jsonc");
        const pluginPath = path.join(configDir, "plugins", "concos.js");
        fs.mkdirSync(configDir, { recursive: true });
        fs.writeFileSync(jsoncPath, '// keep my comment\n{\n  "mcp": {\n    "other": { "type": "local", "command": ["other-mcp"] }\n  }\n}\n');

        const input = { host: "opencode", home };
        const regChanges = planRegistration(input, { wake: true });
        expect(regChanges.map((change) => change.path)).toEqual([jsoncPath, pluginPath]);
        expect(regChanges[1].notes.join(" ")).toContain("promptAsync");
        applySetup(regChanges);

        const rawJsonc = fs.readFileSync(jsoncPath, "utf8");
        expect(rawJsonc).toContain("// keep my comment");
        const parsed = parseJson(rawJsonc);
        expect(parsed.mcp.other).toEqual({ type: "local", command: ["other-mcp"] });
        expect(parsed.mcp.concos).toEqual({
            type: "local",
            command: ["concos", "mcp"],
            environment: { CONCOS_HOME: concosHome },
        });
        expect(inspectSetup(input)).toEqual({ registered: true, room: "main" });
        expect(inspectHooks(input)).toEqual({ state: "on", present: 5, expected: 5 });
        expect(inspectWake(input)).toBe(true);
        expect(inspectSettings(input)).toEqual([]);
        expect(planRegistration(input, { wake: true })).toEqual([]);

        // Turning wake off rewrites plugin header with wake: false
        applySetup(planWake(input, "off"));
        expect(inspectWake(input)).toBe(false);
        expect(planWake(input, "off")).toEqual([]);
        expect(planHooks(input, "on")).toEqual([]);

        // Outdated plugin launch is updated while preserving wake: false
        fs.writeFileSync(pluginPath, renderOpenCodePlugin({
            version: OPENCODE_PLUGIN_VERSION,
            wake: false,
            command: "old-concos-bin",
            args: ["--legacy"],
        }));
        const updates = planUpdate(input);
        expect(updates).toHaveLength(1);
        expect(updates[0].path).toBe(pluginPath);
        applySetup(updates);
        expect(parseOpenCodePluginHeader(fs.readFileSync(pluginPath, "utf8"))).toEqual({
            version: OPENCODE_PLUGIN_VERSION,
            wake: false,
            command: "concos",
            args: [],
        });

        // Unregister removes mcp.concos and deletes plugins/concos.js, leaving other server and comment
        applySetup(planUnregister(input));
        expect(fs.existsSync(pluginPath)).toBe(false);
        expect(inspectSetup(input).registered).toBe(false);
        expect(inspectHooks(input).state).toBe("off");
        const afterUnreg = fs.readFileSync(jsoncPath, "utf8");
        expect(afterUnreg).toContain("// keep my comment");
        expect(parseJson(afterUnreg)).toEqual({ mcp: { other: { type: "local", command: ["other-mcp"] } } });
        // Backups do not end in .js so OpenCode never loads them as plugins
        const pluginDirFiles = fs.readdirSync(path.dirname(pluginPath));
        expect(pluginDirFiles.some((name) => name.endsWith(".js"))).toBe(false);
    });

    it("refuses to overwrite or delete a user-authored plugins/concos.js without the concos marker", () => {
        const home = path.join(directory, "home");
        const pluginPath = path.join(home, ".config", "opencode", "plugins", "concos.js");
        fs.mkdirSync(path.dirname(pluginPath), { recursive: true });
        const userCode = "export const MyPlugin = async () => ({});\n";
        fs.writeFileSync(pluginPath, userCode);

        const input = { host: "opencode", home };
        applySetup(planSetup(input));
        expect(inspectSettings(input)).toEqual([`${pluginPath}: existing file is not managed by concos`]);
        expect(() => planHooks(input, "on")).toThrow(/not managed by concos/);
        expect(() => planHooks(input, "off")).toThrow(/not managed by concos/);
        expect(() => planUpdate(input)).toThrow(/not managed by concos/);
        expect(fs.readFileSync(pluginPath, "utf8")).toBe(userCode);
    });

    it("rolls back a deleted plugin file when a sibling setup change fails during apply", () => {
        const home = path.join(directory, "home");
        const input = { host: "opencode", home };
        applySetup(planRegistration(input, { wake: true }));
        const pluginPath = resolveHooksPath(input);
        const originalPlugin = fs.readFileSync(pluginPath, "utf8");
        const failingTarget = path.join(directory, "target.json");
        fs.writeFileSync(failingTarget, '{"a":1}');

        const removal = planHooks(input, "off");
        expect(removal[0].deleteFile).toBe(true);
        expect(() => applySetup([
            removal[0],
            { path: failingTarget, before: '{"a":2}', after: '{"a":3}', additions: [], removals: [], notes: [] },
        ])).toThrow(/changed since preview/);
        expect(fs.readFileSync(pluginPath, "utf8")).toBe(originalPlugin);
    });
});

describe.skipIf(fs.existsSync(CLI_PATH) == false)("generated OpenCode plugin end-to-end", () => {
    let daemon: ServerDaemon | null = null;

    afterEach(async () => {
        if(daemon != null) {
            await daemon.close();
            daemon = null;
        }
    });

    async function waitFor(predicate: () => boolean, timeoutMs = 6000): Promise<void> {
        const deadline = Date.now() + timeoutMs;
        while(Date.now() < deadline) {
            if(predicate() == true) {
                return;
            }
            await new Promise((resolve) => setTimeout(resolve, 40));
        }
        throw new Error("timed out waiting for condition");
    }

    it("drives prompt context injection, file edits, single continue, idle wake promptAsync, and watch cleanup", async () => {
        const dataDirectory = path.join(directory, "data");
        const workspace = path.join(directory, "workspace");
        fs.mkdirSync(workspace, { recursive: true });
        vi.stubEnv("CONCOS_HOME", dataDirectory);

        daemon = await startServerDaemon({ dataDirectory, wakeIdleMs: 100, wakeWatchMs: 5000 });
        const db = await openDatabase(dataDirectory);
        const store = new RoomStore(db);
        try {
            const pluginFile = path.join(directory, "concos.mjs");
            fs.writeFileSync(pluginFile, renderOpenCodePlugin({
                version: OPENCODE_PLUGIN_VERSION,
                wake: true,
                command: process.execPath,
                args: [...NODE_FLAGS, CLI_PATH],
            }));

            const prompted: string[] = [];
            const mockClient = {
                session: {
                    promptAsync: async (input: { body: { parts: { text: string }[] } }) => {
                        prompted.push(input.body.parts[0].text);
                    },
                },
            };

            const loaded = await import(pathToFileURL(pluginFile).href) as {
                ConcosPlugin: (ctx: { client: typeof mockClient; directory: string }) => Promise<{
                    event: (input: { event: Record<string, unknown> }) => Promise<void>;
                    "chat.message": (input: { sessionID: string }) => Promise<void>;
                    "experimental.chat.system.transform": (input: { sessionID: string }, output: { system: string[] }) => Promise<void>;
                    "tool.execute.after": (input: { sessionID: string; tool: string; args: Record<string, unknown> }) => Promise<void>;
                }>;
            };
            const hooks = await loaded.ConcosPlugin({ client: mockClient, directory: workspace });

            const sessionId = "oc-session-1";
            const childSessionId = "oc-child-1";
            await hooks.event({ event: { type: "session.created", properties: { info: { id: childSessionId, parentID: sessionId } } } });
            await hooks["chat.message"]({ sessionID: childSessionId });
            expect(store.getRoomOverview("main", 0).agents).toHaveLength(0);

            // (1) chat.message creates card (working) and experimental.chat.system.transform injects context once
            await hooks["chat.message"]({ sessionID: sessionId });
            const output = { system: [] as string[] };
            await hooks["experimental.chat.system.transform"]({ sessionID: sessionId }, output);
            expect(output.system).toHaveLength(1);
            expect(output.system[0]).toContain("resume_handle=");
            const secondOutput = { system: [] as string[] };
            await hooks["experimental.chat.system.transform"]({ sessionID: sessionId }, secondOutput);
            expect(secondOutput.system).toHaveLength(0);

            const joinedAgent = store.getRoomOverview("main", 0).agents.find((agent) => agent.client == "OpenCode")!;
            expect(joinedAgent.status).toBe("working");

            // (2) tool.execute.after records edited file
            await hooks["tool.execute.after"]({ sessionID: sessionId, tool: "edit", args: { filePath: path.join(workspace, "src", "app.ts") } });
            await waitFor(() => {
                const card = store.inspectAgent(joinedAgent.agent_id, { agentId: joinedAgent.agent_id, checkpointLimit: null, beforeCheckpointId: null }).card;
                return card.editing.includes("src/app.ts");
            });

            // (3) session.idle with unanswered question triggers exactly 1 promptAsync continuation
            const asker = store.join({ room: "main", displayName: "Peer", client: "Codex", workingDirectory: workspace, workspaceRoot: null, resumeHandle: null }).agent_id;
            store.sendMessage(asker, { to: joinedAgent.agent_id, kind: "question", text: "first question", replyTo: null, requestId: null });
            daemon.eventBus.emit("messages");
            await hooks.event({ event: { type: "session.idle", properties: { sessionID: sessionId } } });
            expect(prompted).toHaveLength(1);
            expect(prompted[0]).toContain("first question");

            // Simulated self-injected chat.message keeps stop_hook_active guard on the next idle
            await hooks["chat.message"]({ sessionID: sessionId });
            store.sendMessage(asker, { to: joinedAgent.agent_id, kind: "question", text: "second question during continuation", replyTo: null, requestId: null });
            daemon.eventBus.emit("messages");
            await hooks.event({ event: { type: "session.idle", properties: { sessionID: sessionId } } });
            expect(prompted).toHaveLength(1);

            // (4) Wait for watch started on normal idle to wake on arriving message via promptAsync
            await waitFor(() => prompted.length >= 2);
            expect(prompted[1]).toContain("second question during continuation");

            // (5) New prompt stops watch, then new idle starts another watch that session.deleted cancels cleanly
            await hooks["chat.message"]({ sessionID: sessionId });
            await hooks.event({ event: { type: "session.idle", properties: { sessionID: sessionId } } });
            await hooks.event({ event: { type: "session.deleted", properties: { info: { id: sessionId } } } });
            store.sendMessage(asker, { to: joinedAgent.agent_id, kind: "note", text: "after delete", replyTo: null, requestId: null });
            daemon.eventBus.emit("messages");
            await new Promise((resolve) => setTimeout(resolve, 250));
            expect(prompted).toHaveLength(2);
        }
        finally {
            db.close();
        }
    }, 15_000);
});

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OFFLINE_AFTER_MS, SHARED_HOME_NAME } from "../src/_defs";
import { applySetup, DESKTOP_RESTART_NOTE, inspectSetup, planSetup, planUnregister, planUpdate, resolveMcpPath } from "../src/modules/cli/setup";
import { SHARED_INSTRUCTIONS } from "../src/modules/mcp/room-tools";
import { EventBus } from "../src/modules/server/event-bus";
import { McpRouter } from "../src/modules/server/mcp-router";
import type { McpExtraModuleProvider } from "../src/modules/server/mcp-router";
import { openDatabase } from "../src/modules/store/database";
import { RoomStore } from "../src/modules/store/room-store";
import { removeDirectory } from "./remove-directory";

let directory: string;
beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-desktop-")); });

describe("Claude Desktop registration", () => {
    const target = () => ({ host: "claude-desktop", home: directory });
    const CONFIG = "claude_desktop_config.json";
    afterEach(async () => {
        vi.unstubAllEnvs();
        await removeDirectory(directory);
    });

    /** Settings of the app in a folder under the home directory, written `ageMinutes` ago. */
    function writeSettings(folder: string, ageMinutes = 0, settings: unknown = { preferences: { sidebarMode: "chat" } }): string {
        const file = path.join(directory, ...folder.split("/"), CONFIG);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify(settings, null, 2));
        const at = new Date(Date.now() - ageMinutes * 60000);
        fs.utimesSync(file, at, at);
        return file;
    }

    it.runIf(process.platform == "win32")("finds the settings of the installed app on Windows", () => {
        const classic = path.join(directory, "AppData", "Roaming", "Claude", CONFIG);
        expect(resolveMcpPath(target())).toBe(classic);

        const packaged = writeSettings("AppData/Local/Packages/Claude_abc123/LocalCache/Roaming/Claude", 30);
        expect(resolveMcpPath(target())).toBe(packaged);

        // the app moved its data and left a mark behind
        fs.writeFileSync(path.join(path.dirname(packaged), ".user-data-left.claude_abc123"), "");
        const moved = writeSettings("AppData/Local/Claude-Data/claude_abc123", 20);
        expect(resolveMcpPath(target())).toBe(moved);

        // both kinds installed: the one that wrote its settings last
        writeSettings("AppData/Roaming/Claude", 40);
        expect(resolveMcpPath(target())).toBe(moved);
        writeSettings("AppData/Roaming/Claude", 10);
        expect(resolveMcpPath(target())).toBe(classic);
    });

    it("registers a shared connection beside the app's own settings, and takes it out again", () => {
        const file = resolveMcpPath(target());
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const before = JSON.stringify({ preferences: { sidebarMode: "chat" }, mcpServers: { other: { command: "other" } } }, null, 2);
        fs.writeFileSync(file, before);

        const changes = planSetup(target());
        expect(changes.flatMap((change) => change.notes)).toEqual([DESKTOP_RESTART_NOTE]);
        applySetup(changes);
        const written = JSON.parse(fs.readFileSync(file, "utf8"));
        expect(written.mcpServers.concos.args.slice(-2)).toEqual(["mcp", "--shared"]);
        expect(written.mcpServers.other).toEqual({ command: "other" });
        expect(written.preferences).toEqual({ sidebarMode: "chat" });
        expect(inspectSetup(target()).registered).toBe(true);
        expect(planUpdate(target())).toEqual([]);

        applySetup(planUnregister(target()));
        expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual(JSON.parse(before));
    });

    it("runs node by its full path, since an app has no terminal PATH", () => {
        const script = path.join(directory, "node_modules", "concos-mcp", "dist", "cli.js");
        fs.mkdirSync(path.dirname(script), { recursive: true });
        fs.writeFileSync(script, "");
        const argv = process.argv[1];
        process.argv[1] = script;
        try {
            applySetup(planSetup(target()));
        }
        finally {
            process.argv[1] = argv;
        }
        const { concos } = JSON.parse(fs.readFileSync(resolveMcpPath(target()), "utf8")).mcpServers;
        expect(concos.command).toBe(process.execPath);
        expect(concos.args.slice(-3)).toEqual([script, "mcp", "--shared"]);
    });

    it("offers an update for an entry written by hand without --shared", () => {
        const file = resolveMcpPath(target());
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ mcpServers: { concos: { command: "concos", args: ["mcp"], env: { KEEP: "1" } } } }));
        const update = planUpdate(target());
        expect(update).toHaveLength(1);
        applySetup(update);
        expect(JSON.parse(fs.readFileSync(file, "utf8")).mcpServers.concos).toEqual({ command: "concos", args: ["mcp", "--shared"], env: { KEEP: "1" } });
    });
});

describe("one connection shared by an app's conversations", () => {
    let database: DatabaseSync;
    let rooms: RoomStore;
    let router: McpRouter;
    let sessionId: string;
    const extra: McpExtraModuleProvider = {
        getTools: () => ({
            tools: [{ name: "docs_list", description: "d", inputSchema: { $schema: "https://json-schema.org/draft/2020-12/schema", type: "object", properties: {} } }],
            runners: new Map(),
        }),
        getInstructions: () => ["docs instructions"],
    };

    const request = async (method: string, params: unknown = {}) => {
        const { responses } = await router.handleRequest({ sessionId, line: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
        return JSON.parse(responses[0]).result;
    };
    const call = async (name: string, values: Record<string, unknown>) => {
        const result = await request("tools/call", { name, arguments: values });
        return { failed: result.isError == true, text: result.content[0].text as string };
    };
    const join = async (name: string, more: Record<string, unknown> = {}) =>
        JSON.parse((await call("join", { display_name: name, client: "Claude Desktop", ...more })).text) as { agent_id: string; handle: string };

    beforeEach(async () => {
        database = await openDatabase(directory);
        rooms = new RoomStore(database);
        router = new McpRouter(rooms, new EventBus(), extra, null, path.join(directory, SHARED_HOME_NAME));
        sessionId = router.openSession({ shared: true }).sessionId;
    });
    afterEach(async () => {
        vi.useRealTimers();
        database.close();
        await removeDirectory(directory);
    });

    it("never lets a conversation act under another one's name", async () => {
        const first = await join("Trip plan");
        // a second conversation that has not joined
        const nameless = await call("send_message", { to: "all", kind: "note", text: "from nobody" });
        expect(nameless.failed).toBe(true);
        expect(nameless.text).toContain("handle");

        const second = await join("Tax return");
        expect(second.agent_id).not.toBe(first.agent_id);
        await call("check_in", { handle: first.handle, summary: "flights" });
        await call("check_in", { handle: second.handle, summary: "receipts" });
        const card = (id: string) => rooms.inspectAgent(id, { agentId: id, checkpointLimit: 0, beforeCheckpointId: null }).card;
        expect(card(first.agent_id)).toMatchObject({ name: "Trip plan", summary: "flights" });
        expect(card(second.agent_id)).toMatchObject({ name: "Tax return", summary: "receipts" });
    });

    it("asks for the handle in every tool but join, and offers room tools only", async () => {
        const { tools } = await request("tools/list") as { tools: { name: string; description: string; inputSchema: { required?: string[]; properties: object } }[] };
        expect(tools.map((tool) => tool.name)).not.toContain("docs_list");
        for(const tool of tools) {
            if(tool.name == "join") {
                expect(tool.inputSchema.required).not.toContain("working_directory");
                expect(tool.description).toContain("once per conversation");
                continue;
            }
            expect(tool.inputSchema.required, tool.name).toContain("handle");
        }
        const { instructions } = await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "app", version: "1" } });
        expect(instructions).toContain(SHARED_INSTRUCTIONS);
        expect(instructions).not.toContain("docs instructions");
    });

    it("groups conversations without a folder under the app, and puts one with a folder in its project", async () => {
        const project = path.join(directory, "my-project");
        fs.mkdirSync(project);
        await join("Trip plan");
        await join("Bug report", { working_directory: project });
        const viewer = await join("Tax return");
        const roster = JSON.parse((await call("check_in", { handle: viewer.handle, roster: true })).text).roster as Record<string, unknown>[];
        const text = JSON.stringify(roster);
        expect(text).toContain(`"${SHARED_HOME_NAME}"`);
        expect(text).toContain(`"my-project"`);
    });

    it("lets a conversation go offline while the app stays open, and brings it back on its next call", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        const quiet = await join("Trip plan");
        const viewer = await join("Tax return");
        const online = () => rooms.inspectAgent(viewer.agent_id, { agentId: quiet.agent_id, checkpointLimit: 0, beforeCheckpointId: null }).card.online;
        expect(online()).toBe(true);
        vi.setSystemTime(Date.now() + OFFLINE_AFTER_MS + 1000);
        router.heartbeatAll();
        expect(online()).toBe(false);
        await call("check_in", { handle: quiet.handle });
        expect(online()).toBe(true);
    });

    it("keeps an ordinary connection as it was", async () => {
        sessionId = router.openSession().sessionId;
        await call("join", { display_name: "Dev", client: "Claude Code", working_directory: directory });
        expect((await call("check_in", { summary: "no handle needed" })).failed).toBe(false);
        const { tools } = await request("tools/list") as { tools: { name: string }[] };
        expect(tools.map((tool) => tool.name)).toContain("docs_list");
    });
});

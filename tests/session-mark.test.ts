import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CONCOS_VERSION } from "../src/_libs/version";
import { EventBus } from "../src/modules/server/event-bus";
import { McpRouter } from "../src/modules/server/mcp-router";
import type { McpOpenInput } from "../src/modules/server/mcp-router";
import { openDatabase } from "../src/modules/store/database";
import { RoomStore } from "../src/modules/store/room-store";
import { removeDirectory } from "./remove-directory";

let directory: string;
let database: DatabaseSync;
let rooms: RoomStore;

// a router of its own is a server that was started again
const startServer = () => new McpRouter(rooms, new EventBus());
const CLIENT = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } };
const reopen = (sessionId: string, more: McpOpenInput = {}): McpOpenInput => ({ resumeSessionId: sessionId, initializeParams: CLIENT, ...more });
/** One request the way concos-shim sends it; the answer first, then what came with it. */
const request = async (router: McpRouter, sessionId: string, method: string, params: unknown = {}) => {
    const { responses } = await router.handleRequest({ sessionId, line: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    return responses.map((line) => JSON.parse(line) as { id?: number; method?: string; result?: any });
};
const join = { name: "join", arguments: { display_name: "Agent", client: "Claude Code", working_directory: os.tmpdir() } };

beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-session-mark-"));
    database = await openDatabase(directory);
    rooms = new RoomStore(database);
});
afterEach(async () => {
    database.close();
    await removeDirectory(directory);
});

describe("an open session after a server update", () => {
    it("tells a session from an older server once that the tools and the instructions changed", async () => {
        const router = startServer();
        // 1.9.0 and before gave out bare ids
        const { sessionId } = router.openSession(reopen("mcp_0123456789abcdef"));
        expect(sessionId).toMatch(/^mcp_0123456789abcdef~/);
        const [answer, notice, ...rest] = await request(router, sessionId, "tools/call", join);
        expect(answer.id).toBe(1);
        expect(answer.result.content[0].text).toContain(`concos updated to ${CONCOS_VERSION}`);
        expect(notice).toEqual({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
        expect(rest).toEqual([]);
        expect(await request(router, sessionId, "ping")).toHaveLength(1);

        // the new id says what the client holds now
        const next = startServer();
        expect(next.openSession(reopen(sessionId)).sessionId).toBe(sessionId);
        expect(await request(next, sessionId, "ping")).toHaveLength(1);
    });

    it("leaves the instructions out when only the version changed", async () => {
        const { sessionId } = startServer().openSession();
        const older = sessionId.replace(`~${CONCOS_VERSION}~`, "~1.0.0~");
        const router = startServer();
        const opened = router.openSession(reopen(older));
        expect(opened.sessionId).toBe(sessionId);
        const [answer, notice] = await request(router, sessionId, "tools/call", join);
        expect(answer.result.content[0].text).not.toContain("concos updated");
        expect(notice.method).toBe("notifications/tools/list_changed");
    });

    it("says nothing to a new client, or to a bridge that announces the change itself", async () => {
        const router = startServer();
        const fresh = router.openSession();
        expect(await request(router, fresh.sessionId, "initialize", CLIENT)).toHaveLength(1);
        expect(await request(router, fresh.sessionId, "tools/list")).toHaveLength(1);

        const bridge = router.openSession(reopen("mcp_0123456789abcdef", { seenInstructions: fresh.instructions }));
        expect(bridge.sessionId).toBe("mcp_0123456789abcdef");
        expect(await request(router, bridge.sessionId, "ping")).toHaveLength(1);

        // asked to start over, the client asks for the tools itself
        const again = router.openSession(reopen("mcp_00000000000000aa"));
        expect(await request(router, again.sessionId, "initialize", CLIENT)).toHaveLength(1);
        const [answer, ...rest] = await request(router, again.sessionId, "tools/call", join);
        expect(answer.result.content[0].text).not.toContain("concos updated");
        expect(rest).toEqual([]);
    });
});

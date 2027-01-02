import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RoomError } from "../src/modules/store/room-error";
import { createWebUiServer } from "../src/modules/web";
import type { WebBoardBackend, WebUiServer } from "../src/modules/web";

function createSpyBackend() {
    const backend: WebBoardBackend = {
        getServerInfo: vi.fn(() => ({
            version: "0.5.0",
            pid: 12345,
            startedAt: "2026-12-19T00:00:00.000Z",
            dataDirectory: "C:\\data\\concos",
            ipcEndpoint: "\\\\.\\pipe\\concos-1234",
            webUi: { enabled: true, url: "http://127.0.0.1:4321" },
        })),
        getOverview: vi.fn((messageLimit?: number) => ({
            agents: [],
            messages: [],
            message_count: messageLimit ?? 50,
            tasks: [],
            done_task_counts: [],
            activity: { events_per_minute: [1, 2, 3], active_agent_count: 2 },
            unread_for_person: 1,
        })),
        getAgentDetail: vi.fn((agentId: string) => {
            if(agentId === "missing") {
                return null;
            }
            return {
                agent: {
                    agent_id: agentId,
                    name: "AK:A 개발02",
                    client: "Antigravity",
                    human: false,
                    status: "working" as const,
                    role: "개발, 구현",
                    task: "#122 웹 UI",
                    next_step: "테스트",
                    blocker: "",
                    blocker_since: null,
                    editing: [],
                    recent_folders: [],
                    workspace_path: "C:\\projects\\me\\npm.concos",
                    working_directory: "C:\\projects\\me\\npm.concos-wt-webui",
                    current_directory: null,
                    updated_at: "2026-12-19T00:00:00.000Z",
                    online: true,
                    stale: false,
                    left: false,
                    ended: false,
                    pending_count: 0,
                    concos_version: "0.5.0",
                    context: { tokens: 42_000, window: 200_000, at: "2026-12-19T00:00:00.000Z" },
                    issues: [],
                },
                summary: "",
                current_task: null,
                pending: [],
                checkpoints: [],
            };
        }),
        getMessageDetail: vi.fn((messageId: number) => {
            if(messageId === 999) {
                return null;
            }
            return {
                id: messageId,
                at: "2026-12-19T00:00:00.000Z",
                from_name: "AK:A 마스터",
                from_client: "Antigravity",
                from_human: false,
                to_name: "AK:A 개발02",
                recipients: [],
                to_agent_id: "agt_1",
                to_human: false,
                topics: ["task_122"],
                posted: false,
                edited_at: null,
                resolved: false,
                waiting_on: ["AK:A 개발02"],
                waiting_on_participants: [],
                kind: "note" as const,
                reply_to: null,
                text: "Hello from test",
            };
        }),
        searchMessages: vi.fn(() => ({ messages: [] })),
        doneTasks: vi.fn(() => ({ tasks: [], has_more: false })),
        finishedTasks: vi.fn(() => ({ tasks: [] })),
        getTaskDetail: vi.fn((taskId: number) => {
            if(taskId === 404) {
                throw new RoomError("Task #404 not found.");
            }
            return {
                id: taskId,
                status: "open" as const,
                title: "Opt-in Web UI",
                created_at: "2026-12-19T00:00:00.000Z",
                updated_at: "2026-12-19T00:00:00.000Z",
                instructions: [],
                progress: [],
                work_done: [],
            };
        }),
        editAgentName: vi.fn(() => ({ changed: true })),
        editAgentRole: vi.fn(() => ({ updated: true as const })),
        sendMessage: vi.fn(() => ({ id: 42 })),
        deleteMessage: vi.fn((id: number) => ({ removed: [id] })),
        deleteReadMessages: vi.fn(() => ({ removed: 3 })),
        askTidyNotices: vi.fn(() => ({ sent: 2 })),
        retireAgent: vi.fn(() => ({ moved_to: null })),
        retireFlagged: vi.fn(() => ({ retired: 1 })),
        deleteEndedAgent: vi.fn(() => ({ removed: 1, kept: 0 })),
        clearEndedAgents: vi.fn(() => ({ removed: 4, kept: 1 })),
        updateTaskStatus: vi.fn((id, status) => ({
            id,
            status,
            title: "Opt-in Web UI",
            updated_at: "2026-12-19T00:00:00.000Z",
        })),
        listProposals: vi.fn(() => ({ proposals: [], decided_count: 0 })),
        getProposal: vi.fn((id: number) => ({ id, kind: "mockup" as const, title: "Settings", state: "pending" as const, version: 1, pending: 1, decided: 0, opinions: 0, chosen: [], questions: [], unanswered: 0, new_answers: 0, agent_id: "agt_1", by: "Designer", task: null, workspace_path: null, created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", versions: [{ id: 7, number: 1, page: "home/index.html", source_path: "C:\\home\\index.html", created_at: "2026-12-26T00:00:00.000Z", decisions: [] }] })),
        answerProposal: vi.fn((id: number) => ({ delivery: "sent" as const, to: "Designer", proposal: { id, kind: "mockup" as const, title: "Settings", state: "pending" as const, version: 1, pending: 1, decided: 0, opinions: 0, chosen: [], questions: [], unanswered: 0, new_answers: 0, agent_id: "agt_1", by: "Designer", task: null, workspace_path: null, created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", versions: [{ id: 7, number: 1, page: "home/index.html", source_path: "C:\\home\\index.html", created_at: "2026-12-26T00:00:00.000Z", decisions: [] }] } })),
        messageAgent: vi.fn(() => ({ id: 900, delivery: "sent" as const, to: "Designer" })),
        askProposal: vi.fn((id: number) => ({ delivery: "sent" as const, to: "Designer", proposal: { id, kind: "mockup" as const, title: "Settings", state: "pending" as const, version: 1, pending: 1, decided: 0, opinions: 0, chosen: [], questions: [], unanswered: 0, new_answers: 0, agent_id: "agt_1", by: "Designer", task: null, workspace_path: null, created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", versions: [{ id: 7, number: 1, page: "home/index.html", source_path: "C:\\home\\index.html", created_at: "2026-12-26T00:00:00.000Z", decisions: [] }] } })),
        confirmProposal: vi.fn((id: number) => ({ id, kind: "mockup" as const, title: "Settings", state: "pending" as const, version: 1, pending: 1, decided: 0, opinions: 0, chosen: [], questions: [], unanswered: 0, new_answers: 0, agent_id: "agt_1", by: "Designer", task: null, workspace_path: null, created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", versions: [{ id: 7, number: 1, page: "home/index.html", source_path: "C:\\home\\index.html", created_at: "2026-12-26T00:00:00.000Z", decisions: [] }] })),
        deleteProposal: vi.fn((id: number) => ({ deleted: id, title: "Settings" })),
        proposalFile: vi.fn((): { type: string; sha256: string; isPage: boolean; read: () => Buffer | null } | null => null),
        deleteTask: vi.fn((id) => ({ deleted: id, title: "Opt-in Web UI" })),
        createTask: vi.fn((input) => ({
            id: 99,
            status: input.waitingOn ? ("waiting" as const) : ("open" as const),
            title: input.title,
            updated_at: "2026-12-19T00:00:00.000Z",
        })),
        wakeAll: vi.fn(() => ({ queued: 2, noted: 1, failed: 0 })),
        listClients: vi.fn(() => []),
        previewClientSetup: vi.fn((host, action) => ({ host, action, empty: true, files: [], notes: [] })),
        applyClientSetup: vi.fn((host, action) => ({
            host,
            action,
            applied: 0,
            client: {
                id: host,
                label: host,
                state: "registered" as const,
                registered: true,
                updateAvailable: false,
                supportsHooks: false,
                hooksState: null,
                supportsWake: false,
                wakeOn: false,
                problems: [],
                mcpPath: "/tmp/mcp.json",
                hooksPath: null,
            },
        })),
        getRuntimeInfo: vi.fn(() => ({
            server: backend.getServerInfo(),
            settings: {
                webUi: { enabled: true, port: 0 },
                modules: { docs: { enabled: true }, secrets: { enabled: true } },
                workspaces: [],
                sharedDocs: [],
            },
            nativeShim: { active: false, path: null },
            data: { folder: "/tmp/concos-api", database: null, newestBackup: null, failedWakes: 0, sessions: [] },
        })),
        updateWebUiSettings: vi.fn(() => ({
            settings: {
                webUi: { enabled: true, port: 0 },
                modules: { docs: { enabled: true }, secrets: { enabled: true } },
                workspaces: [],
                sharedDocs: [],
            },
            closing: false,
            url: null,
        })),
        updateModuleSettings: vi.fn(() => ({
            settings: {
                webUi: { enabled: true, port: 0 },
                modules: { docs: { enabled: true }, secrets: { enabled: true } },
                workspaces: [],
                sharedDocs: [],
            },
        })),
        listPendingSecrets: vi.fn(() => []),
        submitSecret: vi.fn((id: string) => ({ saved: true as const, id, file: ".env", key: "API_KEY", wokeAgentId: null })),
        dismissSecret: vi.fn((id: string) => ({ dismissed: true, id })),
        listWorkspaces: vi.fn(() => ({ workspaces: [], sharedDocs: [] })),
        listSecretFiles: async (workspacePath) => ({ workspacePath, files: [], otherConfigCount: 0 }),
        upsertWorkspaceDocs: vi.fn(() => ({
            settings: {
                webUi: { enabled: true, port: 0 },
                modules: { docs: { enabled: true }, secrets: { enabled: true } },
                workspaces: [],
                sharedDocs: [],
            },
        })),
        removeWorkspaceDocs: vi.fn(() => ({
            settings: {
                webUi: { enabled: true, port: 0 },
                modules: { docs: { enabled: true }, secrets: { enabled: true } },
                workspaces: [],
                sharedDocs: [],
            },
        })),
        checkDocsFolder: vi.fn(() => ({ ok: true as const, files: 0, truncated: false, totalBytes: 0, largest: [] })),
        pickFolder: vi.fn(async () => ({ path: "D:\\문서" })),
        requestServerRestart: vi.fn(() => ({ restarting: true as const })),
        requestServerStop: vi.fn(() => ({ stopping: true as const })),
        subscribe: vi.fn(() => () => {}),
    };
    return backend;
}

function requestJson(
    server: WebUiServer,
    cookie: string,
    method: string,
    requestPath: string,
    body?: unknown
): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string; json: unknown }> {
    return new Promise((resolve, reject) => {
        const headers: Record<string, string> = {
            Host: `127.0.0.1:${server.port}`,
            Cookie: cookie,
        };
        if(method !== "GET" && method !== "HEAD") {
            headers.Origin = server.url;
            headers["X-Concos-UI"] = "1";
        }
        let serialized: string | undefined;
        if(body !== undefined) {
            headers["Content-Type"] = "application/json";
            serialized = JSON.stringify(body);
            // node sends a DELETE body without its length, which a browser does not
            headers["Content-Length"] = String(Buffer.byteLength(serialized));
        }
        const request = http.request(
            { host: "127.0.0.1", port: server.port, method, path: requestPath, headers },
            (response) => {
                const chunks: Buffer[] = [];
                response.on("data", (chunk: Buffer) => chunks.push(chunk));
                response.on("end", () => {
                    const text = Buffer.concat(chunks).toString("utf8");
                    let parsed: unknown = null;
                    try {
                        parsed = JSON.parse(text);
                    }
                    catch {
                        parsed = null;
                    }
                    resolve({ statusCode: response.statusCode ?? 0, headers: response.headers, body: text, json: parsed });
                });
            }
        );
        request.on("error", reject);
        if(serialized != null) {
            request.write(serialized);
        }
        request.end();
    });
}

async function login(server: WebUiServer): Promise<string> {
    const ticket = server.issueTicket();
    const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
        const req = http.request(
            {
                host: "127.0.0.1",
                port: server.port,
                method: "GET",
                path: `/auth?ticket=${ticket.ticket}`,
                headers: { Host: `127.0.0.1:${server.port}` },
            },
            resolve
        );
        req.on("error", reject);
        req.end();
    });
    response.resume();
    return (response.headers["set-cookie"]?.[0] ?? "").split(";")[0];
}

describe("web UI HTTP API and static asset serving", () => {
    const servers: WebUiServer[] = [];
    let builtDirectory = "";

    // a folder of its own: a build empties the folder first, and other test files read dist/web meanwhile
    beforeAll(() => {
        builtDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-web-build-"));
        execFileSync(process.execPath, [path.resolve("scripts/build-web.mjs"), builtDirectory], { stdio: "pipe" });
    }, 60_000);

    afterAll(() => {
        fs.rmSync(builtDirectory, { recursive: true, force: true });
    });

    afterEach(async () => {
        for(const server of servers.splice(0)) {
            await server.close();
        }
    });

    it("serves all 20 API endpoints and forwards arguments to WebBoardBackend", async () => {
        const backend = createSpyBackend();
        const server = await createWebUiServer({ backend, port: 0, staticDirectory: builtDirectory });
        servers.push(server);
        const cookie = await login(server);

        expect((await requestJson(server, cookie, "GET", "/api/server")).statusCode).toBe(200);
        expect((await requestJson(server, cookie, "GET", "/api/overview?messageLimit=25")).json).toMatchObject({ message_count: 25 });
        expect(backend.getOverview).toHaveBeenCalledWith(25);

        expect((await requestJson(server, cookie, "GET", "/api/agents/agt_1")).statusCode).toBe(200);
        expect((await requestJson(server, cookie, "GET", "/api/agents/missing")).statusCode).toBe(404);

        expect((await requestJson(server, cookie, "PATCH", "/api/agents/agt_1/name", { displayName: "새이름" })).json).toEqual({ changed: true });
        expect(backend.editAgentName).toHaveBeenCalledWith("agt_1", "새이름");

        expect((await requestJson(server, cookie, "PATCH", "/api/agents/agt_1/role", { role: "검토" })).json).toEqual({ updated: true });
        expect(backend.editAgentRole).toHaveBeenCalledWith("agt_1", "검토");

        expect((await requestJson(server, cookie, "POST", "/api/agents/agt_1/takedown")).json).toEqual({ moved_to: null });
        expect((await requestJson(server, cookie, "POST", "/api/agents/takedown-flagged")).json).toEqual({ retired: 1 });
        expect((await requestJson(server, cookie, "DELETE", "/api/agents/agt_1/ended")).json).toEqual({ removed: 1, kept: 0 });
        expect((await requestJson(server, cookie, "DELETE", "/api/agents/ended")).json).toEqual({ removed: 4, kept: 1 });

        expect((await requestJson(server, cookie, "POST", "/api/agents/takedown-flagged", { agentIds: ["agt_1"] })).statusCode).toBe(200);
        expect(backend.retireFlagged).toHaveBeenLastCalledWith(["agt_1"]);
        expect((await requestJson(server, cookie, "DELETE", "/api/agents/ended", { agentIds: ["agt_2"] })).statusCode).toBe(200);
        expect(backend.clearEndedAgents).toHaveBeenLastCalledWith(["agt_2"]);
        expect((await requestJson(server, cookie, "POST", "/api/agents/takedown-flagged", { agentIds: "agt_1" })).statusCode).toBe(400);

        expect((await requestJson(server, cookie, "GET", "/api/messages/search?query=hello&topic=task_122&sender=master&limit=10")).statusCode).toBe(200);
        expect(backend.searchMessages).toHaveBeenCalledWith({ query: "hello", topic: "task_122", sender: "master", limit: 10 });

        expect((await requestJson(server, cookie, "GET", "/api/messages/7")).json).toMatchObject({ id: 7 });
        expect((await requestJson(server, cookie, "GET", "/api/messages/999")).statusCode).toBe(404);

        expect((await requestJson(server, cookie, "POST", "/api/messages", {
            to: ["agt_1"],
            text: "작업 확인",
            kind: "question",
            topics: ["task_122"],
            replyTo: 7,
        })).statusCode).toBe(403);
        expect(backend.sendMessage).not.toHaveBeenCalled();

        expect((await requestJson(server, cookie, "POST", "/api/agents/agt_1/messages", { text: "지금 어디까지 했나요?", to: "all" })).json)
            .toEqual({ id: 900, delivery: "sent", to: "Designer" });
        expect(backend.messageAgent).toHaveBeenCalledWith("agt_1", "지금 어디까지 했나요?");
        expect((await requestJson(server, cookie, "POST", "/api/agents/agt_1/messages", { text: "  " })).statusCode).toBe(400);
        expect((await requestJson(server, cookie, "POST", "/api/agents/agt_1/messages", { to: "all" })).statusCode).toBe(400);
        expect(backend.messageAgent).toHaveBeenCalledTimes(1);

        expect((await requestJson(server, cookie, "DELETE", "/api/messages/7")).json).toEqual({ removed: [7] });
        expect((await requestJson(server, cookie, "POST", "/api/messages/delete-read")).json).toEqual({ removed: 3 });
        expect((await requestJson(server, cookie, "POST", "/api/messages/tidy-notices")).statusCode).toBe(403);
        expect(backend.askTidyNotices).not.toHaveBeenCalled();

        expect((await requestJson(server, cookie, "GET", "/api/tasks/122?progressLimit=15&beforeEntryId=9&workLimit=40&beforeWorkId=3")).statusCode).toBe(200);
        expect(backend.getTaskDetail).toHaveBeenCalledWith(122, { progressLimit: 15, beforeEntryId: 9, workLimit: 40, beforeWorkId: 3 });
        expect((await requestJson(server, cookie, "GET", "/api/tasks/done?project=akms&query=usb&beforeTaskId=9")).json).toEqual({ tasks: [], has_more: false });
        expect(backend.doneTasks).toHaveBeenCalledWith({ project: "akms", query: "usb", beforeTaskId: 9 });
        expect((await requestJson(server, cookie, "GET", "/api/tasks/finished?since=2026-12-19T09:00:00%2B09:00")).json).toEqual({ tasks: [] });
        expect(backend.finishedTasks).toHaveBeenCalledWith("2026-12-19T00:00:00.000Z");
        expect((await requestJson(server, cookie, "GET", "/api/tasks/finished")).statusCode).toBe(400);
        expect((await requestJson(server, cookie, "GET", "/api/tasks/404")).statusCode).toBe(400);

        expect((await requestJson(server, cookie, "PATCH", "/api/tasks/122/status", { status: "waiting", waitingOn: "사용자 확인" })).json).toMatchObject({ id: 122, status: "waiting" });
        expect(backend.updateTaskStatus).toHaveBeenCalledWith(122, "waiting", "사용자 확인");

        expect((await requestJson(server, cookie, "DELETE", "/api/tasks/122")).json).toEqual({ deleted: 122, title: "Opt-in Web UI" });
        expect((await requestJson(server, cookie, "POST", "/api/wake/all")).json).toEqual({ queued: 2, noted: 1, failed: 0 });

        expect((await requestJson(server, cookie, "POST", "/api/folder-picker", { startPath: "D:\\projects" })).json).toEqual({ path: "D:\\문서" });
        expect(backend.pickFolder).toHaveBeenCalledWith("D:\\projects", expect.any(AbortSignal));
        expect((await requestJson(server, cookie, "POST", "/api/folder-picker", { startPath: 1 })).statusCode).toBe(400);
    });

    it("returns 400 on invalid payloads and serves the built static assets", async () => {
        const backend = createSpyBackend();
        const server = await createWebUiServer({ backend, port: 0, staticDirectory: builtDirectory });
        servers.push(server);
        const cookie = await login(server);

        expect((await requestJson(server, cookie, "POST", "/api/messages", { to: "all", text: "   " })).statusCode).toBe(403);
        expect((await requestJson(server, cookie, "PATCH", "/api/tasks/122/status", { status: "invalid" })).statusCode).toBe(400);

        expect(fs.existsSync(path.join(builtDirectory, "index.html"))).toBe(true);
        expect(fs.existsSync(path.join(builtDirectory, "assets", "app.js"))).toBe(true);
        expect(fs.existsSync(path.join(builtDirectory, "assets", "styles.css"))).toBe(true);

        const indexResponse = await requestJson(server, cookie, "GET", "/");
        expect(indexResponse.statusCode).toBe(200);
        expect(indexResponse.headers["content-type"]).toContain("text/html");
        expect(indexResponse.headers["content-security-policy"]).toContain("script-src 'self'");
        expect(indexResponse.body).toContain('/assets/app.js');

        const jsResponse = await requestJson(server, cookie, "GET", "/assets/app.js");
        expect(jsResponse.statusCode).toBe(200);
        expect(jsResponse.headers["content-type"]).toContain("application/javascript");
        expect(jsResponse.body).toContain("X-Concos-UI");

        const cssResponse = await requestJson(server, cookie, "GET", "/assets/styles.css");
        expect(cssResponse.statusCode).toBe(200);
        expect(cssResponse.headers["content-type"]).toContain("text/css");

        const traversal = await requestJson(server, cookie, "GET", "/assets/../package.json");
        expect(traversal.statusCode).toBe(404);
    });
});

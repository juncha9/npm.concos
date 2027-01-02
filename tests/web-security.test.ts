import http from "node:http";
import net from "node:net";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createWebUiServer } from "../src/modules/web";
import type { BoardChangeEvent, WebBoardBackend, WebUiServer } from "../src/modules/web";

function createFakeBackend(): WebBoardBackend {
    return {
        getServerInfo: () => ({
            version: "0.5.0",
            pid: process.pid,
            startedAt: "2026-12-19T00:00:00.000Z",
            dataDirectory: "/tmp/concos-test",
            ipcEndpoint: "\\\\.\\pipe\\concos-test",
            webUi: { enabled: true, url: null },
        }),
        getOverview: () => ({
            agents: [],
            messages: [],
            message_count: 0,
            tasks: [],
            done_task_counts: [],
            activity: { events_per_minute: [0, 1, 2], active_agent_count: 1 },
            unread_for_person: 0,
        }),
        getAgentDetail: () => null,
        getMessageDetail: () => null,
        searchMessages: () => ({ messages: [] }),
        doneTasks: () => ({ tasks: [], has_more: false }),
        finishedTasks: () => ({ tasks: [] }),
        getTaskDetail: (taskId) => ({
            id: taskId,
            status: "open",
            title: "Secret task",
            created_at: "2026-12-19T00:00:00.000Z",
            updated_at: "2026-12-19T00:00:00.000Z",
            instructions: [],
            progress: [],
                work_done: [],
        }),
        editAgentName: () => ({ changed: true }),
        editAgentRole: () => ({ updated: true }),
        sendMessage: () => ({ id: 1 }),
        deleteMessage: (id) => ({ removed: [id] }),
        deleteReadMessages: () => ({ removed: 0 }),
        askTidyNotices: () => ({ sent: 0 }),
        retireAgent: () => ({ moved_to: null }),
        retireFlagged: () => ({ retired: 0 }),
        deleteEndedAgent: () => ({ removed: 1, kept: 0 }),
        clearEndedAgents: () => ({ removed: 0, kept: 0 }),
        updateTaskStatus: (id, status) => ({
            id,
            status,
            title: "Task",
            updated_at: "2026-12-19T00:00:00.000Z",
        }),
        listProposals: () => ({ proposals: [], decided_count: 0 }),
        getProposal: (id: number) => ({ id, kind: "mockup" as const, title: "Settings", state: "pending" as const, version: 1, pending: 1, decided: 0, opinions: 0, chosen: [], questions: [], unanswered: 0, new_answers: 0, agent_id: "agt_1", by: "Designer", task: null, workspace_path: null, created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", versions: [{ id: 7, number: 1, page: "home/index.html", source_path: "C:\\home\\index.html", created_at: "2026-12-26T00:00:00.000Z", decisions: [] }] }),
        answerProposal: (id: number) => ({ delivery: "sent" as const, to: "Designer", proposal: { id, kind: "mockup" as const, title: "Settings", state: "pending" as const, version: 1, pending: 1, decided: 0, opinions: 0, chosen: [], questions: [], unanswered: 0, new_answers: 0, agent_id: "agt_1", by: "Designer", task: null, workspace_path: null, created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", versions: [{ id: 7, number: 1, page: "home/index.html", source_path: "C:\\home\\index.html", created_at: "2026-12-26T00:00:00.000Z", decisions: [] }] } }),
        messageAgent: () => ({ id: 900, delivery: "sent" as const, to: "Designer" }),
        askProposal: (id: number) => ({ delivery: "sent" as const, to: "Designer", proposal: { id, kind: "mockup" as const, title: "Settings", state: "pending" as const, version: 1, pending: 1, decided: 0, opinions: 0, chosen: [], questions: [], unanswered: 0, new_answers: 0, agent_id: "agt_1", by: "Designer", task: null, workspace_path: null, created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", versions: [{ id: 7, number: 1, page: "home/index.html", source_path: "C:\\home\\index.html", created_at: "2026-12-26T00:00:00.000Z", decisions: [] }] } }),
        confirmProposal: (id: number) => ({ id, kind: "mockup" as const, title: "Settings", state: "pending" as const, version: 1, pending: 1, decided: 0, opinions: 0, chosen: [], questions: [], unanswered: 0, new_answers: 0, agent_id: "agt_1", by: "Designer", task: null, workspace_path: null, created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", versions: [{ id: 7, number: 1, page: "home/index.html", source_path: "C:\\home\\index.html", created_at: "2026-12-26T00:00:00.000Z", decisions: [] }] }),
        deleteProposal: (id: number) => ({ deleted: id, title: "Settings" }),
        proposalFile: (): { type: string; sha256: string; isPage: boolean; read: () => Buffer | null } | null => null,
        deleteTask: (id) => ({ deleted: id, title: "Task" }),
        createTask: (input) => ({
            id: 99,
            status: input.waitingOn ? "waiting" : "open",
            title: input.title,
            updated_at: "2026-12-19T00:00:00.000Z",
        }),
        wakeAll: () => ({ queued: 1, noted: 0, failed: 0 }),
        listClients: () => [],
        previewClientSetup: (host, action) => ({ host, action, empty: true, files: [], notes: [] }),
        applyClientSetup: (host, action) => ({
            host,
            action,
            applied: 0,
            client: {
                id: host,
                label: host,
                state: "registered",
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
        }),
        getRuntimeInfo: () => ({
            server: {
                version: "0.5.0",
                pid: process.pid,
                startedAt: "2026-12-19T00:00:00.000Z",
                dataDirectory: "/tmp/concos-test",
                ipcEndpoint: "\\\\.\\pipe\\concos-test",
                webUi: { enabled: true, url: null },
            },
            settings: {
                webUi: { enabled: true, port: 0 },
                modules: { docs: { enabled: true }, secrets: { enabled: true } },
                workspaces: [],
                sharedDocs: [],
            },
            nativeShim: { active: false, path: null },
            data: { folder: "/tmp/concos-test", database: null, newestBackup: null, failedWakes: 0, sessions: [] },
        }),
        updateWebUiSettings: () => ({
            settings: {
                webUi: { enabled: true, port: 0 },
                modules: { docs: { enabled: true }, secrets: { enabled: true } },
                workspaces: [],
                sharedDocs: [],
            },
            closing: false,
            url: null,
        }),
        updateModuleSettings: () => ({
            settings: {
                webUi: { enabled: true, port: 0 },
                modules: { docs: { enabled: true }, secrets: { enabled: true } },
                workspaces: [],
                sharedDocs: [],
            },
        }),
        listPendingSecrets: () => [],
        submitSecret: (id: string) => ({ saved: true as const, id, file: ".env", key: "API_KEY", wokeAgentId: null }),
        dismissSecret: (id: string) => ({ dismissed: true, id }),
        listWorkspaces: () => ({ workspaces: [], sharedDocs: [] }),
        listSecretFiles: async (workspacePath) => ({ workspacePath, files: [], otherConfigCount: 0 }),
        upsertWorkspaceDocs: () => ({
            settings: {
                webUi: { enabled: true, port: 0 },
                modules: { docs: { enabled: true }, secrets: { enabled: true } },
                workspaces: [],
                sharedDocs: [],
            },
        }),
        removeWorkspaceDocs: () => ({
            settings: {
                webUi: { enabled: true, port: 0 },
                modules: { docs: { enabled: true }, secrets: { enabled: true } },
                workspaces: [],
                sharedDocs: [],
            },
        }),
        checkDocsFolder: () => ({ ok: true as const, files: 0, truncated: false, totalBytes: 0, largest: [] }),
        pickFolder: async () => ({ path: null }),
        requestServerRestart: () => ({ restarting: true }),
        requestServerStop: () => ({ stopping: true }),
        subscribe: (_listener: (event: BoardChangeEvent) => void) => () => {},
    };
}

function rawHttpRequest(options: {
    port: number;
    method?: string;
    path: string;
    headers?: Record<string, string>;
    body?: string;
}): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string }> {
    return new Promise((resolve, reject) => {
        const request = http.request(
            {
                host: "127.0.0.1",
                port: options.port,
                method: options.method ?? "GET",
                path: options.path,
                headers: options.headers,
            },
            (response) => {
                const chunks: Buffer[] = [];
                response.on("data", (chunk: Buffer) => chunks.push(chunk));
                response.on("end", () => {
                    resolve({
                        statusCode: response.statusCode ?? 0,
                        headers: response.headers,
                        body: Buffer.concat(chunks).toString("utf8"),
                    });
                });
            }
        );
        request.on("error", reject);
        if(options.body != null) {
            request.write(options.body);
        }
        request.end();
    });
}

function rawWsUpgrade(options: {
    port: number;
    path?: string;
    hostHeader?: string;
    originHeader?: string;
    cookieHeader?: string;
}): Promise<string> {
    return new Promise((resolve, reject) => {
        const socket = net.createConnection({ host: "127.0.0.1", port: options.port }, () => {
            const key = randomBytes(16).toString("base64");
            const lines = [
                `GET ${options.path ?? "/ws"} HTTP/1.1`,
                `Host: ${options.hostHeader ?? `127.0.0.1:${options.port}`}`,
                "Upgrade: websocket",
                "Connection: Upgrade",
                `Sec-WebSocket-Key: ${key}`,
                "Sec-WebSocket-Version: 13",
            ];
            if(options.originHeader != null) {
                lines.push(`Origin: ${options.originHeader}`);
            }
            if(options.cookieHeader != null) {
                lines.push(`Cookie: ${options.cookieHeader}`);
            }
            socket.write(`${lines.join("\r\n")}\r\n\r\n`);
        });
        let data = "";
        socket.on("data", (chunk) => {
            data += chunk.toString("utf8");
            if(data.includes("\r\n\r\n") == true) {
                socket.destroy();
                resolve(data);
            }
        });
        socket.on("close", () => resolve(data));
        socket.on("error", reject);
    });
}

async function authenticate(server: WebUiServer): Promise<string> {
    const issued = server.issueTicket();
    const authResponse = await rawHttpRequest({
        port: server.port,
        path: `/auth?ticket=${issued.ticket}`,
        headers: { Host: `127.0.0.1:${server.port}` },
    });
    expect(authResponse.statusCode).toBe(302);
    const setCookie = authResponse.headers["set-cookie"]?.[0] ?? "";
    const pair = setCookie.split(";")[0];
    return pair;
}

describe("web UI 4-layer security", () => {
    const servers: WebUiServer[] = [];

    afterEach(async () => {
        for(const server of servers.splice(0)) {
            await server.close();
        }
    });

    it("(a) binds strictly to 127.0.0.1 loopback", async () => {
        const server = await createWebUiServer({ backend: createFakeBackend(), port: 0 });
        servers.push(server);
        expect(server.host).toBe("127.0.0.1");
        expect(server.port).toBeGreaterThan(0);
        expect(server.url).toBe(`http://127.0.0.1:${server.port}`);
    });

    it("(b) enforces one-time 256-bit tickets, rejects reuse and 30s expiration", async () => {
        let currentTime = 1_700_000_000_000;
        const server = await createWebUiServer({
            backend: createFakeBackend(),
            port: 0,
            ticketTtlMs: 30_000,
            now: () => currentTime,
        });
        servers.push(server);

        const issued = server.issueTicket();
        expect(issued.ticket).toMatch(/^[0-9a-f]{64}$/);
        expect(issued.url).toBe(`${server.url}/auth?ticket=${issued.ticket}`);

        const first = await rawHttpRequest({
            port: server.port,
            path: `/auth?ticket=${issued.ticket}`,
            headers: { Host: `127.0.0.1:${server.port}` },
        });
        expect(first.statusCode).toBe(302);
        expect(first.headers.location).toBe("/");

        // Reuse of the exact same ticket must fail with 401.
        const second = await rawHttpRequest({
            port: server.port,
            path: `/auth?ticket=${issued.ticket}`,
            headers: { Host: `127.0.0.1:${server.port}` },
        });
        expect(second.statusCode).toBe(401);

        // Ticket expired after 30 seconds must fail with 401.
        const expiring = server.issueTicket();
        currentTime += 30_001;
        const expiredResponse = await rawHttpRequest({
            port: server.port,
            path: `/auth?ticket=${expiring.ticket}`,
            headers: { Host: `127.0.0.1:${server.port}` },
        });
        expect(expiredResponse.statusCode).toBe(401);
    });

    it("(c) issues HttpOnly + SameSite=Strict cookie and blocks unauthenticated API and root data", async () => {
        const server = await createWebUiServer({ backend: createFakeBackend(), port: 0 });
        servers.push(server);

        const unauthApi = await rawHttpRequest({
            port: server.port,
            path: "/api/overview",
            headers: { Host: `127.0.0.1:${server.port}` },
        });
        expect(unauthApi.statusCode).toBe(401);

        const unauthRoot = await rawHttpRequest({
            port: server.port,
            path: "/",
            headers: { Host: `127.0.0.1:${server.port}` },
        });
        expect(unauthRoot.statusCode).toBe(401);
        expect(unauthRoot.headers["content-type"]).toContain("text/html");
        expect(unauthRoot.body).toContain("concos web");
        expect(unauthRoot.body).not.toContain("Secret task");

        const issued = server.issueTicket();
        const authResponse = await rawHttpRequest({
            port: server.port,
            path: `/auth?ticket=${issued.ticket}`,
            headers: { Host: `127.0.0.1:${server.port}` },
        });
        const setCookie = authResponse.headers["set-cookie"]?.[0] ?? "";
        expect(setCookie).toContain("concos_sid=");
        expect(setCookie).toContain("HttpOnly");
        expect(setCookie).toContain("SameSite=Strict");
        expect(setCookie).toContain("Path=/");

        const authApi = await rawHttpRequest({
            port: server.port,
            path: "/api/overview",
            headers: {
                Host: `127.0.0.1:${server.port}`,
                Cookie: setCookie.split(";")[0],
            },
        });
        expect(authApi.statusCode).toBe(200);
    });

    it("(d) rejects DNS Rebinding via invalid Host header on HTTP and WebSocket with 403", async () => {
        const server = await createWebUiServer({ backend: createFakeBackend(), port: 0 });
        servers.push(server);
        const cookie = await authenticate(server);

        const evilHost = await rawHttpRequest({
            port: server.port,
            path: "/api/overview",
            headers: { Host: `evil.attacker.com:${server.port}`, Cookie: cookie },
        });
        expect(evilHost.statusCode).toBe(403);

        const wrongPort = await rawHttpRequest({
            port: server.port,
            path: "/api/overview",
            headers: { Host: `127.0.0.1:${server.port + 1}`, Cookie: cookie },
        });
        expect(wrongPort.statusCode).toBe(403);

        const wsBadHost = await rawWsUpgrade({
            port: server.port,
            hostHeader: `evil.attacker.com:${server.port}`,
            originHeader: `http://127.0.0.1:${server.port}`,
            cookieHeader: cookie,
        });
        expect(wsBadHost).toMatch(/^HTTP\/1\.1 403 /);
    });

    it("(e) rejects CSRF and CSWSH via invalid or missing Origin header with 403", async () => {
        const server = await createWebUiServer({ backend: createFakeBackend(), port: 0 });
        servers.push(server);
        const cookie = await authenticate(server);

        const badOriginPost = await rawHttpRequest({
            port: server.port,
            method: "POST",
            path: "/api/wake/all",
            headers: {
                Host: `127.0.0.1:${server.port}`,
                Origin: "https://evil.example",
                "X-Concos-UI": "1",
                Cookie: cookie,
            },
        });
        expect(badOriginPost.statusCode).toBe(403);

        const missingOriginDelete = await rawHttpRequest({
            port: server.port,
            method: "DELETE",
            path: "/api/agents/ended",
            headers: {
                Host: `127.0.0.1:${server.port}`,
                "X-Concos-UI": "1",
                Cookie: cookie,
            },
        });
        expect(missingOriginDelete.statusCode).toBe(403);

        const wsBadOrigin = await rawWsUpgrade({
            port: server.port,
            hostHeader: `127.0.0.1:${server.port}`,
            originHeader: "https://evil.example",
            cookieHeader: cookie,
        });
        expect(wsBadOrigin).toMatch(/^HTTP\/1\.1 403 /);
    });

    it("(f) rejects state-changing requests missing X-Concos-UI: 1 header with 403", async () => {
        const server = await createWebUiServer({ backend: createFakeBackend(), port: 0 });
        servers.push(server);
        const cookie = await authenticate(server);

        for(const requestSpec of [
            { method: "POST", path: "/api/wake/all" },
            { method: "PATCH", path: "/api/tasks/1/status", body: JSON.stringify({ status: "done" }) },
            { method: "DELETE", path: "/api/messages/1" },
        ]) {
            const response = await rawHttpRequest({
                port: server.port,
                method: requestSpec.method,
                path: requestSpec.path,
                body: requestSpec.body,
                headers: {
                    Host: `127.0.0.1:${server.port}`,
                    Origin: `http://127.0.0.1:${server.port}`,
                    Cookie: cookie,
                    "Content-Type": "application/json",
                },
            });
            expect(response.statusCode).toBe(403);
        }
    });

    it("(g) sets CSP, nosniff, no-referrer, and X-Frame-Options headers and blocks unexposed routes", async () => {
        const server = await createWebUiServer({ backend: createFakeBackend(), port: 0 });
        servers.push(server);
        const cookie = await authenticate(server);

        const apiResponse = await rawHttpRequest({
            port: server.port,
            path: "/api/server",
            headers: { Host: `127.0.0.1:${server.port}`, Cookie: cookie },
        });
        expect(apiResponse.statusCode).toBe(200);
        expect(apiResponse.headers["x-content-type-options"]).toBe("nosniff");
        expect(apiResponse.headers["referrer-policy"]).toBe("no-referrer");
        expect(apiResponse.headers["x-frame-options"]).toBe("DENY");

        const htmlResponse = await rawHttpRequest({
            port: server.port,
            path: "/",
            headers: { Host: `127.0.0.1:${server.port}` },
        });
        const csp = String(htmlResponse.headers["content-security-policy"] ?? "");
        expect(csp).toContain("default-src 'self'");
        expect(csp).toContain("script-src 'self'");
        expect(csp).toContain(`ws://127.0.0.1:${server.port}`);
        expect(csp).toContain(`ws://localhost:${server.port}`);
        expect(csp).toContain("frame-ancestors 'none'");
        expect(htmlResponse.headers["x-content-type-options"]).toBe("nosniff");
        expect(htmlResponse.headers["referrer-policy"]).toBe("no-referrer");

        // Ensure MCP/hook/ticket-issue endpoints are never exposed on HTTP.
        const mcpProbe = await rawHttpRequest({
            port: server.port,
            method: "POST",
            path: "/api/mcp",
            headers: {
                Host: `127.0.0.1:${server.port}`,
                Origin: `http://127.0.0.1:${server.port}`,
                "X-Concos-UI": "1",
                Cookie: cookie,
            },
        });
        expect(mcpProbe.statusCode).toBe(404);
    });
});

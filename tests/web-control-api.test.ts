import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { BoardChangeEvent } from "../src/modules/server/contracts";
import { startServerDaemon } from "../src/modules/server/daemon";
import type { ServerDaemon } from "../src/modules/server/daemon";
import { loadSettings, saveSettings } from "../src/modules/server/settings";
import { createWebUiServer } from "../src/modules/web/http-server";
import type { WebUiServer } from "../src/modules/web/types";
import { removeDirectory } from "./remove-directory";

interface HttpResult {
    status: number;
    headers: http.IncomingHttpHeaders;
    body: string;
}

function sendHttp(
    server: WebUiServer,
    method: string,
    requestPath: string,
    headers: Record<string, string> = {},
    body?: string,
): Promise<HttpResult> {
    return new Promise((resolve, reject) => {
        const request = http.request({
            host: "127.0.0.1",
            port: server.port,
            method: method,
            path: requestPath,
            headers: {
                Host: `127.0.0.1:${server.port}`,
                ...headers,
            },
        }, (response) => {
            const chunks: Buffer[] = [];
            response.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
            response.on("end", () => {
                resolve({
                    status: response.statusCode ?? 0,
                    headers: response.headers,
                    body: Buffer.concat(chunks).toString("utf8"),
                });
            });
        });
        request.on("error", reject);
        if(body != null) {
            request.write(body);
        }
        request.end();
    });
}

async function authenticate(server: WebUiServer): Promise<string> {
    const issued = server.issueTicket();
    const authRes = await sendHttp(server, "GET", `/auth?ticket=${encodeURIComponent(issued.ticket)}`);
    expect(authRes.status).toBe(302);
    const cookie = authRes.headers["set-cookie"]?.[0];
    expect(cookie).toBeDefined();
    return cookie!.split(";")[0];
}

function authMutationHeaders(server: WebUiServer, cookie: string): Record<string, string> {
    return {
        Cookie: cookie,
        Origin: server.url,
        "X-Concos-UI": "1",
        "Content-Type": "application/json",
    };
}

let tempRoot: string;
let dataDirectory: string;
let homeDirectory: string;
let daemon: ServerDaemon | null = null;
let webServer: WebUiServer | null = null;

beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "concos-ctrl-api-"));
    dataDirectory = path.join(tempRoot, "data");
    homeDirectory = path.join(tempRoot, "home");
    fs.mkdirSync(dataDirectory, { recursive: true });
    fs.mkdirSync(homeDirectory, { recursive: true });
});

afterEach(async () => {
    if(webServer != null) {
        await webServer.close().catch(() => undefined);
        webServer = null;
    }
    if(daemon != null) {
        await daemon.close().catch(() => undefined);
        daemon = null;
    }
    await removeDirectory(tempRoot);
});

describe("web control APIs (Task #123 2A)", () => {
    it("lists every client, masks secrets in preview without writing, and applies setup to temp home", async () => {
        // Seed a Cursor MCP config with another server holding a secret token
        const cursorDir = path.join(homeDirectory, ".cursor");
        fs.mkdirSync(cursorDir, { recursive: true });
        const cursorConfigPath = path.join(cursorDir, "mcp.json");
        const initialConfig = JSON.stringify({
            mcpServers: {
                other: {
                    command: "node",
                    args: ["other.js"],
                    env: { API_TOKEN: "super-secret-value-12345" },
                },
            },
        });
        fs.writeFileSync(cursorConfigPath, initialConfig, "utf8");

        daemon = await startServerDaemon({ dataDirectory, homeDirectory });
        const events: BoardChangeEvent[] = [];
        daemon.eventBus.subscribe((event) => events.push(event));

        webServer = await createWebUiServer({ backend: daemon.boardService, port: 0 });
        const cookie = await authenticate(webServer);

        // 1. GET /api/clients
        const clientsRes = await sendHttp(webServer, "GET", "/api/clients", { Cookie: cookie });
        expect(clientsRes.status, clientsRes.body).toBe(200);
        const clientsJson = JSON.parse(clientsRes.body) as { clients: { id: string; registered: boolean }[] };
        expect(clientsJson.clients.map((c) => c.id)).toEqual(["claude", "claude-desktop", "codex", "antigravity", "cursor", "copilot", "opencode"]);
        expect(clientsJson.clients.find((c) => c.id == "cursor")?.registered).toBe(false);

        // 2. POST /api/clients/cursor/preview -> must mask secret and NOT modify disk
        const previewRes = await sendHttp(
            webServer,
            "POST",
            "/api/clients/cursor/preview",
            authMutationHeaders(webServer, cookie),
            JSON.stringify({ action: "register" }),
        );
        expect(previewRes.status).toBe(200);
        const preview = JSON.parse(previewRes.body) as {
            host: string;
            action: string;
            empty: boolean;
            files: { path: string; hunks: { header: string; lines: { kind: string; text: string }[] }[]; keys: string[] }[];
        };
        expect(preview.host).toBe("cursor");
        expect(preview.action).toBe("register");
        expect(preview.empty).toBe(false);
        expect(preview.files.length).toBeGreaterThan(0);
        expect(previewRes.body).not.toContain("super-secret-value-12345");
        // Disk file untouched by preview
        expect(fs.readFileSync(cursorConfigPath, "utf8")).toBe(initialConfig);

        // 3. POST /api/clients/cursor/apply -> writes config and emits "settings" event
        const applyRes = await sendHttp(
            webServer,
            "POST",
            "/api/clients/cursor/apply",
            authMutationHeaders(webServer, cookie),
            JSON.stringify({ action: "register" }),
        );
        expect(applyRes.status).toBe(200);
        const applied = JSON.parse(applyRes.body) as {
            applied: number;
            client: { id: string; registered: boolean; state: string };
        };
        expect(applied.applied).toBeGreaterThan(0);
        expect(applied.client.registered).toBe(true);
        expect(applied.client.state).toBe("registered");
        expect(events.some((event) => event.kind == "settings")).toBe(true);

        const afterDisk = JSON.parse(fs.readFileSync(cursorConfigPath, "utf8")) as { mcpServers: Record<string, unknown> };
        expect(afterDisk.mcpServers.concos).toBeDefined();
        expect(afterDisk.mcpServers.other).toBeDefined();
    });

    it("serves GET /api/runtime, updates PATCH /api/settings/web-ui, creates tasks via POST /api/tasks, and handles server stop/restart", async () => {
        let restartTriggered = false;
        saveSettings(dataDirectory, { webUi: { enabled: true, port: 0 } });
        daemon = await startServerDaemon({
            dataDirectory,
            homeDirectory,
            onRestart: async () => {
                restartTriggered = true;
            },
        });
        const events: BoardChangeEvent[] = [];
        daemon.eventBus.subscribe((event) => events.push(event));

        webServer = await createWebUiServer({ backend: daemon.boardService, port: 0 });
        const cookie = await authenticate(webServer);

        // 1. GET /api/runtime
        const runtimeRes = await sendHttp(webServer, "GET", "/api/runtime", { Cookie: cookie });
        expect(runtimeRes.status).toBe(200);
        const runtime = JSON.parse(runtimeRes.body) as {
            server: { pid: number; dataDirectory: string };
            settings: { webUi: { enabled: boolean; port: number } };
            nativeShim: { active: boolean; path: string | null };
            data: { folder: string };
        };
        expect(runtime.server.pid).toBe(process.pid);
        expect(runtime.settings.webUi.enabled).toBe(true);
        expect(typeof runtime.nativeShim.active).toBe("boolean");
        expect(runtime.data.folder).toBe(dataDirectory);

        // 2. POST /api/tasks
        const taskRes = await sendHttp(
            webServer,
            "POST",
            "/api/tasks",
            authMutationHeaders(webServer, cookie),
            JSON.stringify({ title: "Web UI Control Task", instruction: "Verify task creation from GUI" }),
        );
        expect(taskRes.status).toBe(200);
        const task = JSON.parse(taskRes.body) as { id: number; title: string; status: string };
        expect(task.id).toBeGreaterThan(0);
        expect(task.title).toBe("Web UI Control Task");
        expect(task.status).toBe("open");
        expect(events.some((event) => event.kind == "tasks")).toBe(true);

        // 3. PATCH /api/settings/web-ui (enabled: false returns HTTP 200 cleanly before closing)
        const patchRes = await sendHttp(
            webServer,
            "PATCH",
            "/api/settings/web-ui",
            authMutationHeaders(webServer, cookie),
            JSON.stringify({ enabled: false, port: 0 }),
        );
        expect(patchRes.status).toBe(200);
        const patched = JSON.parse(patchRes.body) as { settings: { webUi: { enabled: boolean; port: number } }; closing: boolean };
        expect(patched.settings.webUi).toEqual({ enabled: false, port: 0 });
        expect(patched.closing).toBe(true);
        expect(loadSettings(dataDirectory).webUi).toEqual({ enabled: false, port: 0 });

        // 4. POST /api/server/restart responds 200 before invoking restart handler
        const restartRes = await sendHttp(
            webServer,
            "POST",
            "/api/server/restart",
            authMutationHeaders(webServer, cookie),
        );
        expect(restartRes.status).toBe(200);
        expect(JSON.parse(restartRes.body)).toEqual({ restarting: true });
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(restartTriggered).toBe(true);
    });

    it("blocks unauthenticated requests with 401 and missing CSRF/Origin headers with 403", async () => {
        daemon = await startServerDaemon({ dataDirectory, homeDirectory });
        webServer = await createWebUiServer({ backend: daemon.boardService, port: 0 });
        const cookie = await authenticate(webServer);

        // Unauthenticated GET /api/clients and GET /api/runtime -> 401
        expect((await sendHttp(webServer, "GET", "/api/clients")).status).toBe(401);
        expect((await sendHttp(webServer, "GET", "/api/runtime")).status).toBe(401);
        expect((await sendHttp(webServer, "POST", "/api/tasks", {}, JSON.stringify({ title: "x", instruction: "y" }))).status).toBe(401);

        // Authenticated POST without X-Concos-UI header -> 403
        const noUiHeader = await sendHttp(
            webServer,
            "POST",
            "/api/tasks",
            { Cookie: cookie, Origin: webServer.url, "Content-Type": "application/json" },
            JSON.stringify({ title: "No header", instruction: "Should fail" }),
        );
        expect(noUiHeader.status).toBe(403);

        // Authenticated PATCH with foreign Origin -> 403
        const foreignOrigin = await sendHttp(
            webServer,
            "PATCH",
            "/api/settings/web-ui",
            { Cookie: cookie, Origin: "https://evil.example", "X-Concos-UI": "1", "Content-Type": "application/json" },
            JSON.stringify({ enabled: false }),
        );
        expect(foreignOrigin.status).toBe(403);
    });
});

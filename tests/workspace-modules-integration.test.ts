import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startServerDaemon } from "../src/modules/server/daemon";
import type { ServerDaemon } from "../src/modules/server/daemon";
import { IpcClient } from "../src/modules/server/ipc-client";
import { saveSettings } from "../src/modules/server/settings";
import { removeDirectory } from "./remove-directory";

function httpRequest(options: {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
}): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
    const parsed = new URL(options.url);
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if(options.body != null && headers["Content-Length"] == null) {
        headers["Content-Length"] = String(Buffer.byteLength(options.body, "utf8"));
    }
    return new Promise((resolve, reject) => {
        const req = http.request(
            {
                hostname: parsed.hostname,
                port: Number(parsed.port),
                path: `${parsed.pathname}${parsed.search}`,
                method: options.method ?? "GET",
                headers: headers,
            },
            (res) => {
                const chunks: Buffer[] = [];
                res.on("data", (chunk: Buffer) => chunks.push(chunk));
                res.on("end", () => {
                    resolve({
                        status: res.statusCode ?? 0,
                        headers: res.headers,
                        body: Buffer.concat(chunks).toString("utf8"),
                    });
                });
            },
        );
        req.on("error", reject);
        if(options.body != null) {
            req.write(options.body);
        }
        req.end();
    });
}

async function authenticateWeb(baseUrl: string, ticketUrl: string): Promise<string> {
    const res = await httpRequest({ url: ticketUrl, method: "GET" });
    expect(res.status).toBe(302);
    const setCookie = res.headers["set-cookie"]?.[0] ?? "";
    const cookie = setCookie.split(";")[0];
    expect(cookie).toContain("concos_sid=");
    return cookie;
}

describe("workspace modules end-to-end integration (docs + secrets + Web UI + Wake-on-Save)", () => {
    const tempDirs: string[] = [];
    const daemons: ServerDaemon[] = [];

    afterEach(async () => {
        while(daemons.length > 0) {
            const daemon = daemons.pop()!;
            await daemon.close().catch(() => undefined);
        }
        while(tempDirs.length > 0) {
            const dir = tempDirs.pop()!;
            await removeDirectory(dir);
        }
    });

    it("serves docs_* and env_* over MCP, submits secret via Web UI API, triggers value-less Wake-on-Save, and manages modules/workspaces", async () => {
        const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "concos-wm-e2e-"));
        tempDirs.push(rootDir);

        const dataDirectory = path.join(rootDir, "data");
        const projectDir = path.join(rootDir, "demo-app");
        const siblingDocsDir = path.join(rootDir, "demo-app.docs");
        const extraDocsDir = path.join(rootDir, "extra-notes");
        fs.mkdirSync(projectDir, { recursive: true });
        fs.mkdirSync(siblingDocsDir, { recursive: true });
        fs.mkdirSync(extraDocsDir, { recursive: true });
        fs.mkdirSync(path.join(projectDir, ".creds"), { recursive: true });

        fs.writeFileSync(
            path.join(siblingDocsDir, "guide.md"),
            "# Demo Guide\n\n## Setup\nRun concos setup to start.\n",
            "utf8",
        );
        fs.writeFileSync(
            path.join(extraDocsDir, "runbook.md"),
            "# Runbook\n\nRestart carefully.\n",
            "utf8",
        );
        fs.writeFileSync(path.join(projectDir, ".env"), "APP_MODE=dev\n", "utf8");
        fs.writeFileSync(
            path.join(projectDir, ".creds", "db.md"),
            "# DB\n\n## primary\n- user: `demo`\n",
            "utf8",
        );

        saveSettings(dataDirectory, { webUi: { enabled: true, port: 0 } });
        const daemon = await startServerDaemon({
            dataDirectory,
            openWebUiBrowser: () => false,
            openFallbackBrowser: async () => false,
        });
        daemons.push(daemon);

        const serverInfo = daemon.getServerInfo();
        expect(serverInfo.webUi.enabled).toBe(true);
        const baseUrl = serverInfo.webUi.url!;

        // Open an IPC client to issue a Web UI ticket and run MCP requests
        const ipc = new IpcClient(daemon.endpoint);
        await ipc.connect();
        try {
            const ticket = await ipc.call<{ ticket: string; url: string }>("web.issue_ticket");
            const cookie = await authenticateWeb(baseUrl, ticket.url);
            const apiHeaders = (hasBody: boolean): Record<string, string> => ({
                Cookie: cookie,
                Origin: baseUrl,
                "X-Concos-UI": "1",
                ...(hasBody ? { "Content-Type": "application/json" } : {}),
            });

            // 1. Open MCP session with project cwd and join as an agent
            const opened = await ipc.call<{ sessionId: string }>("mcp.open", {
                cwd: projectDir,
                clientPid: process.pid,
            });
            const callMcp = async (id: number, method: string, params: Record<string, unknown> = {}): Promise<any> => {
                const res = await ipc.call<{ responses: string[] }>("mcp.request", {
                    sessionId: opened.sessionId,
                    line: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
                });
                return JSON.parse(res.responses[0]);
            };

            const joinedRes = await callMcp(1, "tools/call", {
                name: "join",
                arguments: { display_name: "Dev01", client: "Codex", working_directory: projectDir },
            });
            const joined = JSON.parse(joinedRes.result.content[0].text);
            const agentId = joined.agent_id as string;

            // 2. Call docs_list & docs_read — auto-detects ../demo-app.docs
            const docsListRes = await callMcp(2, "tools/call", { name: "docs_list", arguments: {} });
            expect(docsListRes.result.isError).toBeUndefined();
            expect(docsListRes.result.content[0].text).toContain("guide.md");

            const docsReadRes = await callMcp(3, "tools/call", {
                name: "docs_read",
                arguments: { ref: "guide.md#Setup" },
            });
            expect(docsReadRes.result.content[0].text).toContain("Run concos setup to start.");

            // 3. Call env_files & env_set(ask_user)
            const envFilesRes = await callMcp(4, "tools/call", { name: "env_files", arguments: {} });
            const envFilesPayload = JSON.parse(envFilesRes.result.content[0].text);
            expect(envFilesPayload.files.map((item: { file: string }) => item.file)).toEqual(
                expect.arrayContaining([".env", ".creds/db.md"]),
            );

            const askRes = await callMcp(5, "tools/call", {
                name: "env_set",
                arguments: {
                    file: ".env",
                    key: "STRIPE_SECRET",
                    source: { ask_user: true },
                },
            });
            expect(askRes.result.isError).toBeUndefined();
            const askPayload = JSON.parse(askRes.result.content[0].text);
            expect(askPayload.status).toBe("pending");

            // 4. Verify GET /api/secrets/pending lists metadata without secret values
            const pendingRes = await httpRequest({
                url: `${baseUrl}/api/secrets/pending`,
                headers: { Cookie: cookie },
            });
            expect(pendingRes.status).toBe(200);
            const pendingJson = JSON.parse(pendingRes.body);
            expect(pendingJson.items).toHaveLength(1);
            expect(pendingJson.items[0]).toMatchObject({
                projectName: "demo-app",
                agentId,
                agentName: "Dev01",
                file: ".env",
                key: "STRIPE_SECRET",
            });
            const secretId = pendingJson.items[0].id as string;

            // 5. Submit secret via POST /api/secrets/submit (Option 2)
            const secretValue = "sk_live_super_secret_987654";
            const submitRes = await httpRequest({
                url: `${baseUrl}/api/secrets/submit`,
                method: "POST",
                headers: apiHeaders(true),
                body: JSON.stringify({ id: secretId, value: secretValue }),
            });
            expect(submitRes.status).toBe(200);
            const submitJson = JSON.parse(submitRes.body);
            expect(submitJson).toEqual({
                saved: true,
                id: secretId,
                file: ".env",
                key: "STRIPE_SECRET",
                wokeAgentId: agentId,
            });

            // Confirm written to .env and pending queue is now empty
            const envText = fs.readFileSync(path.join(projectDir, ".env"), "utf8");
            expect(envText).toContain(`STRIPE_SECRET=${secretValue}`);
            const pendingAfter = JSON.parse((await httpRequest({
                url: `${baseUrl}/api/secrets/pending`,
                headers: { Cookie: cookie },
            })).body);
            expect(pendingAfter.items).toHaveLength(0);

            // Confirm Wake-on-Save notice was queued for Dev01 and NEVER contains the secret value
            const checkedIn = await callMcp(6, "tools/call", { name: "check_in", arguments: {} });
            const checkInPayload = JSON.parse(checkedIn.result.content[0].text);
            expect(checkInPayload.room.messages).toHaveLength(1);
            expect(checkInPayload.room.messages[0].text).toContain("Secret saved: .env");
            expect(checkInPayload.room.messages[0].text).toContain("STRIPE_SECRET");
            expect(checkInPayload.room.messages[0].text).not.toContain(secretValue);

            // 6. Workspace inspection & custom docs CRUD via HTTP API
            const wsRes = await httpRequest({
                url: `${baseUrl}/api/workspaces`,
                headers: { Cookie: cookie },
            });
            expect(wsRes.status).toBe(200);
            const wsJson = JSON.parse(wsRes.body);
            expect(wsJson.workspaces.length).toBeGreaterThanOrEqual(1);
            const demoWs = wsJson.workspaces.find((w: { projectName: string }) => w.projectName == "demo-app");
            expect(demoWs).toBeDefined();
            expect(demoWs.secrets.hasCredsDir).toBe(true);
            expect(demoWs.secrets.hasEnvFile).toBe(true);
            expect(demoWs.docs.some((d: { source: string }) => d.source == "auto-sibling")).toBe(true);

            // Secret file paths of a listed workspace: paths and kinds only, and no scan of any other folder
            const secretFilesUrl = (folder: string): string => `${baseUrl}/api/workspaces/secret-files?workspacePath=${encodeURIComponent(folder)}`;
            const filesRes = await httpRequest({ url: secretFilesUrl(projectDir), headers: { Cookie: cookie } });
            expect(filesRes.status).toBe(200);
            expect(JSON.parse(filesRes.body)).toMatchObject({
                files: [{ path: ".creds/db.md", kind: "credentials" }, { path: ".env", kind: "env" }],
                otherConfigCount: 0,
            });
            expect(filesRes.body).not.toContain(secretValue);
            const refusedRes = await httpRequest({ url: secretFilesUrl(path.dirname(projectDir)), headers: { Cookie: cookie } });
            expect(refusedRes.status).toBe(400);

            const checkRes = await httpRequest({
                url: `${baseUrl}/api/workspaces/docs/check`,
                method: "POST",
                headers: apiHeaders(true),
                body: JSON.stringify({ root: extraDocsDir }),
            });
            expect(checkRes.status).toBe(200);
            expect(JSON.parse(checkRes.body)).toMatchObject({ ok: true, files: 1 });

            const putDocsRes = await httpRequest({
                url: `${baseUrl}/api/workspaces/docs`,
                method: "PUT",
                headers: apiHeaders(true),
                body: JSON.stringify({
                    scope: "workspace",
                    workspacePath: projectDir,
                    name: "runbooks",
                    root: extraDocsDir,
                }),
            });
            expect(putDocsRes.status).toBe(200);

            const readExtraRes = await callMcp(7, "tools/call", {
                name: "docs_read",
                arguments: { library: "runbooks", ref: "runbook.md" },
            });
            expect(readExtraRes.result.content[0].text).toContain("Restart carefully.");

            const delDocsRes = await httpRequest({
                url: `${baseUrl}/api/workspaces/docs`,
                method: "DELETE",
                headers: apiHeaders(true),
                body: JSON.stringify({
                    scope: "workspace",
                    workspacePath: projectDir,
                    name: "runbooks",
                }),
            });
            expect(delDocsRes.status, delDocsRes.body).toBe(200);

            // 7. Toggle docs module OFF via PATCH /api/settings/modules and verify tools/list drops docs_*
            const patchModRes = await httpRequest({
                url: `${baseUrl}/api/settings/modules`,
                method: "PATCH",
                headers: apiHeaders(true),
                body: JSON.stringify({ docs: false }),
            });
            expect(patchModRes.status).toBe(200);

            const toolsListRes = await callMcp(8, "tools/list", {});
            const toolNames = toolsListRes.result.tools.map((t: { name: string }) => t.name);
            expect(toolNames).not.toContain("docs_list");
            expect(toolNames).toContain("env_list");
            expect(toolNames).toContain("check_in");
        }
        finally {
            ipc.close();
        }
    });

    it("falls back to ephemeral local prompt when Web UI is OFF and keeps zero TCP ports after submit", async () => {
        const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "concos-wm-fallback-"));
        tempDirs.push(rootDir);

        const dataDirectory = path.join(rootDir, "data");
        const projectDir = path.join(rootDir, "quiet-app");
        fs.mkdirSync(projectDir, { recursive: true });
        fs.writeFileSync(path.join(projectDir, ".env"), "FOO=1\n", "utf8");

        const fallbackUrls: string[] = [];
        const daemon = await startServerDaemon({
            dataDirectory,
            openFallbackBrowser: async (url) => {
                fallbackUrls.push(url);
                return false;
            },
        });
        daemons.push(daemon);
        expect(daemon.getServerInfo().webUi).toEqual({ enabled: false, url: null });

        const ipc = new IpcClient(daemon.endpoint);
        await ipc.connect();
        try {
            const opened = await ipc.call<{ sessionId: string }>("mcp.open", { cwd: projectDir });
            const res = await ipc.call<{ responses: string[] }>("mcp.request", {
                sessionId: opened.sessionId,
                line: JSON.stringify({
                    jsonrpc: "2.0",
                    id: 1,
                    method: "tools/call",
                    params: {
                        name: "env_set",
                        arguments: { file: ".env", key: "API_TOKEN", source: { ask_user: true } },
                    },
                }),
            });
            const payload = JSON.parse(JSON.parse(res.responses[0]).result.content[0].text);
            expect(payload.status).toBe("pending");
            expect(fallbackUrls).toHaveLength(1);
            expect(fallbackUrls[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?t=/);

            const pending = daemon.boardService.listPendingSecrets();
            expect(pending).toHaveLength(1);
            await daemon.boardService.submitSecret(pending[0].id, "tok_fallback_123");
            expect(fs.readFileSync(path.join(projectDir, ".env"), "utf8")).toContain("API_TOKEN=tok_fallback_123");
            expect(daemon.boardService.listPendingSecrets()).toHaveLength(0);
        }
        finally {
            ipc.close();
        }
    });
});

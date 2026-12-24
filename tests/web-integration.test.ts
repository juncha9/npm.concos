import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isWebUiEnabled, runWebCommand } from "../src/modules/cli/web-command";
import { startServerDaemon } from "../src/modules/server/daemon";
import type { ServerDaemon } from "../src/modules/server/daemon";
import { IpcClient } from "../src/modules/server/ipc-client";
import { resolveIpcEndpoint } from "../src/modules/server/ipc-protocol";
import { requestOnce } from "../src/modules/server/lifecycle";
import { saveSettings } from "../src/modules/server/settings";
import type { ServerInfo } from "../src/modules/server/contracts";
import { removeDirectory } from "./remove-directory";

function httpRequest(options: {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
}): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string }> {
    return new Promise((resolve, reject) => {
        const parsed = new URL(options.url);
        const request = http.request({
            hostname: parsed.hostname,
            port: parsed.port,
            path: `${parsed.pathname}${parsed.search}`,
            method: options.method ?? "GET",
            headers: options.headers,
            agent: false,
            timeout: 2000,
        }, (response) => {
            const chunks: Buffer[] = [];
            response.on("data", (chunk: Buffer) => chunks.push(chunk));
            response.on("end", () => {
                resolve({
                    statusCode: response.statusCode ?? 0,
                    headers: response.headers,
                    body: Buffer.concat(chunks).toString("utf8"),
                });
            });
        });
        request.on("timeout", () => {
            request.destroy(new Error(`HTTP timeout for ${options.url}`));
        });
        request.on("error", reject);
        if(options.body != null) {
            request.write(options.body);
        }
        request.end();
    });
}

function connectWebSocket(baseUrl: string, cookie: string): Promise<{
    socket: net.Socket;
    nextJsonMessage: () => Promise<Record<string, unknown>>;
}> {
    return new Promise((resolve, reject) => {
        const parsed = new URL(baseUrl);
        const key = crypto.randomBytes(16).toString("base64");
        const socket = net.createConnection({ host: parsed.hostname, port: Number(parsed.port) });
        let headerDone = false;
        let buffer = Buffer.alloc(0);
        const queued: Record<string, unknown>[] = [];
        let waiter: ((value: Record<string, unknown>) => void) | null = null;

        const drainFrames = (): void => {
            while(buffer.length >= 2) {
                const second = buffer[1];
                let length = second & 0x7f;
                let offset = 2;
                if(length == 126) {
                    if(buffer.length < 4) {
                        return;
                    }
                    length = buffer.readUInt16BE(2);
                    offset = 4;
                }
                else if(length == 127) {
                    if(buffer.length < 10) {
                        return;
                    }
                    length = Number(buffer.readBigUInt64BE(2));
                    offset = 10;
                }
                if(buffer.length < offset + length) {
                    return;
                }
                const payload = buffer.subarray(offset, offset + length).toString("utf8");
                buffer = buffer.subarray(offset + length);
                const parsedPayload = JSON.parse(payload) as Record<string, unknown>;
                if(waiter != null) {
                    const deliver = waiter;
                    waiter = null;
                    deliver(parsedPayload);
                }
                else {
                    queued.push(parsedPayload);
                }
            }
        };

        const connectTimer = setTimeout(() => {
            socket.destroy();
            reject(new Error("Timed out connecting WebSocket"));
        }, 1500);
        socket.on("error", (err) => {
            clearTimeout(connectTimer);
            reject(err);
        });
        socket.on("connect", () => {
            socket.write([
                "GET /ws HTTP/1.1",
                `Host: ${parsed.host}`,
                `Origin: ${parsed.origin}`,
                `Cookie: ${cookie}`,
                "Upgrade: websocket",
                "Connection: Upgrade",
                `Sec-WebSocket-Key: ${key}`,
                "Sec-WebSocket-Version: 13",
                "",
                "",
            ].join("\r\n"));
        });
        socket.on("data", (chunk: Buffer) => {
            buffer = Buffer.concat([buffer, chunk]);
            if(headerDone == false) {
                const endIndex = buffer.indexOf("\r\n\r\n");
                if(endIndex < 0) {
                    return;
                }
                const head = buffer.subarray(0, endIndex).toString("utf8");
                buffer = buffer.subarray(endIndex + 4);
                if(head.startsWith("HTTP/1.1 101") == false) {
                    socket.destroy();
                    reject(new Error(`WebSocket upgrade failed: ${head.split("\r\n")[0]}`));
                    return;
                }
                headerDone = true;
                clearTimeout(connectTimer);
                resolve({
                    socket: socket,
                    nextJsonMessage: () => {
                        if(queued.length > 0) {
                            return Promise.resolve(queued.shift()!);
                        }
                        return new Promise((done, fail) => {
                            const timer = setTimeout(() => {
                                fail(new Error("Timed out waiting for WebSocket message"));
                            }, 1500);
                            waiter = (value) => {
                                clearTimeout(timer);
                                done(value);
                            };
                        });
                    },
                });
            }
            drainFrames();
        });
    });
}

describe("single server + opt-in Web UI integration", () => {
    const tempDirs: string[] = [];
    const daemons: ServerDaemon[] = [];

    afterEach(async () => {
        while(daemons.length > 0) {
            const running = daemons.pop()!;
            await running.close();
        }
        while(tempDirs.length > 0) {
            const folder = tempDirs.pop()!;
            await removeDirectory(folder);
        }
    });

    it("keeps TCP ports closed by default, starts authenticated loopback Web UI when enabled, pushes live events, and closes on disable", async () => {
        const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-web-e2e-"));
        tempDirs.push(dataDirectory);

        const daemon = await startServerDaemon({ dataDirectory });
        daemons.push(daemon);

        // 1. Default: Web UI is disabled (zero TCP ports)
        const initialInfo = await requestOnce<ServerInfo>("server.ping", undefined, { dataDirectory });
        expect(initialInfo.webUi.enabled).toBe(false);
        expect(initialInfo.webUi.url).toBeNull();
        await expect(requestOnce("web.issue_ticket", undefined, { dataDirectory })).rejects.toThrow(/disabled/i);

        // 2. Enable Web UI via settings.json + server.reload_settings
        saveSettings(dataDirectory, { webUi: { enabled: true, port: 0 } });
        const enabledInfo = await requestOnce<ServerInfo>("server.reload_settings", undefined, { dataDirectory, timeoutMs: 1400 });
        expect(enabledInfo.webUi.enabled).toBe(true);
        expect(enabledInfo.webUi.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
        const baseUrl = enabledInfo.webUi.url!;

        // 3. Unauthenticated API call is blocked
        const blocked = await httpRequest({ url: `${baseUrl}/api/overview` });
        expect(blocked.statusCode).toBe(401);

        // 4. Issue one-time ticket over IPC pipe -> exchange for HttpOnly; SameSite=Strict cookie
        const issued = await requestOnce<{ ticket: string; url: string; expiresAt: string }>("web.issue_ticket", undefined, { dataDirectory });
        expect(issued.url).toBe(`${baseUrl}/auth?ticket=${issued.ticket}`);

        const authResponse = await httpRequest({ url: issued.url });
        expect(authResponse.statusCode).toBe(302);
        const setCookie = String(authResponse.headers["set-cookie"]?.[0] ?? "");
        expect(setCookie).toContain("HttpOnly");
        expect(setCookie).toContain("SameSite=Strict");
        const sessionCookie = setCookie.split(";")[0];

        // Ticket is single-use
        const replay = await httpRequest({ url: issued.url });
        expect(replay.statusCode).toBe(401);

        // 5. Connect WS and verify real-time push when an agent joins over IPC MCP
        const ws = await connectWebSocket(baseUrl, sessionCookie);
        const mcpClient = new IpcClient(resolveIpcEndpoint(dataDirectory));
        try {
            await mcpClient.connect();
            const eventPromise = ws.nextJsonMessage();
            const opened = await mcpClient.call<{ sessionId: string }>("mcp.open", {});
            const mcpResult = await mcpClient.call<{ responses: string[] }>("mcp.request", {
                sessionId: opened.sessionId,
                line: JSON.stringify({
                    jsonrpc: "2.0",
                    id: 1,
                    method: "tools/call",
                    params: {
                        name: "join",
                        arguments: {
                            display_name: "WebE2E Agent",
                            client: "TestClient",
                            working_directory: dataDirectory,
                        },
                    },
                }),
            });
            expect(mcpResult.responses.length).toBe(1);
            expect(mcpResult.responses[0]).not.toContain('"isError":true');

            const pushed = await eventPromise;
            expect(pushed.kind).toBe("agents");

            const overviewResponse = await httpRequest({
                url: `${baseUrl}/api/overview`,
                headers: { Cookie: sessionCookie },
            });
            expect(overviewResponse.statusCode).toBe(200);
            const overview = JSON.parse(overviewResponse.body) as { agents: { name: string }[] };
            expect(overview.agents.some((agent) => agent.name == "WebE2E Agent")).toBe(true);
        }
        finally {
            mcpClient.close();
            ws.socket.destroy();
        }

        // 6. Disable Web UI -> HTTP server shuts down cleanly
        saveSettings(dataDirectory, { webUi: { enabled: false, port: 0 } });
        const disabledInfo = await requestOnce<ServerInfo>("server.reload_settings", undefined, { dataDirectory, timeoutMs: 1600 });
        expect(disabledInfo.webUi.enabled).toBe(false);
        expect(disabledInfo.webUi.url).toBeNull();
        await expect(httpRequest({ url: `${baseUrl}/api/overview`, headers: { Cookie: sessionCookie } })).rejects.toThrow();
    });

    it("enables and opens Web UI in one step with `concos web`, and turns it off cleanly with `--off`", async () => {
        const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-web-oneshot-"));
        tempDirs.push(dataDirectory);

        const daemon = await startServerDaemon({ dataDirectory });
        daemons.push(daemon);

        expect(isWebUiEnabled(dataDirectory)).toBe(false);

        const openedUrls: string[] = [];
        const openOutput = await runWebCommand([], {
            dataDirectory: dataDirectory,
            openBrowser: (url) => {
                openedUrls.push(url);
                return true;
            },
        });
        expect(openOutput).toContain("Opened Web UI in browser");
        expect(isWebUiEnabled(dataDirectory)).toBe(true);
        expect(openedUrls).toHaveLength(1);
        expect(openedUrls[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\?ticket=[0-9a-f]{64}$/);

        const authResponse = await httpRequest({ url: openedUrls[0] });
        expect(authResponse.statusCode).toBe(302);

        const offOutput = await runWebCommand(["--off"], { dataDirectory });
        expect(offOutput).toContain("no TCP port is open");
        expect(isWebUiEnabled(dataDirectory)).toBe(false);
        const info = await requestOnce<ServerInfo>("server.ping", undefined, { dataDirectory });
        expect(info.webUi.enabled).toBe(false);
        expect(info.webUi.url).toBeNull();
    });
});

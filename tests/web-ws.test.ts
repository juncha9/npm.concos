import http from "node:http";
import net from "node:net";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { computeWebSocketAccept, createWebUiServer } from "../src/modules/web";
import type { BoardChangeEvent, WebBoardBackend, WebUiServer } from "../src/modules/web";

function createSubscribableBackend() {
    const listeners = new Set<(event: BoardChangeEvent) => void>();
    const backend: WebBoardBackend = {
        getServerInfo: () => ({
            version: "0.5.0",
            pid: process.pid,
            startedAt: "2026-12-19T00:00:00.000Z",
            dataDirectory: "/tmp/concos-ws",
            ipcEndpoint: "\\\\.\\pipe\\concos-ws",
            webUi: { enabled: true, url: null },
        }),
        getOverview: () => ({
            agents: [],
            messages: [],
            message_count: 0,
            tasks: [],
            done_task_counts: [],
            activity: { events_per_minute: [], active_agent_count: 0 },
            unread_for_person: 0,
        }),
        getAgentDetail: () => null,
        getMessageDetail: () => null,
        searchMessages: () => ({ messages: [] }),
        doneTasks: () => ({ tasks: [], has_more: false }),
        finishedTasks: () => ({ tasks: [] }),
        getTaskDetail: (id) => ({
            id,
            status: "open",
            title: "Task",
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
        deleteEndedAgent: () => ({ removed: 0, kept: 0 }),
        clearEndedAgents: () => ({ removed: 0, kept: 0 }),
        updateTaskStatus: (id, status) => ({ id, status, title: "Task", updated_at: "2026-12-19T00:00:00.000Z" }),
        listProposals: () => ({ proposals: [], decided_count: 0 }),
        getProposal: (id: number) => ({ id, kind: "mockup" as const, title: "Settings", state: "pending" as const, version: 1, pending: 1, decided: 0, opinions: 0, chosen: [], questions: [], unanswered: 0, new_answers: 0, agent_id: "agt_1", by: "Designer", task: null, workspace_path: null, created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", versions: [{ id: 7, number: 1, page: "home/index.html", source_path: "C:\\home\\index.html", created_at: "2026-12-26T00:00:00.000Z", decisions: [] }] }),
        answerProposal: (id: number) => ({ delivery: "sent" as const, to: "Designer", proposal: { id, kind: "mockup" as const, title: "Settings", state: "pending" as const, version: 1, pending: 1, decided: 0, opinions: 0, chosen: [], questions: [], unanswered: 0, new_answers: 0, agent_id: "agt_1", by: "Designer", task: null, workspace_path: null, created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", versions: [{ id: 7, number: 1, page: "home/index.html", source_path: "C:\\home\\index.html", created_at: "2026-12-26T00:00:00.000Z", decisions: [] }] } }),
        messageAgent: () => ({ id: 900, delivery: "sent" as const, to: "Designer" }),
        askProposal: (id: number) => ({ delivery: "sent" as const, to: "Designer", proposal: { id, kind: "mockup" as const, title: "Settings", state: "pending" as const, version: 1, pending: 1, decided: 0, opinions: 0, chosen: [], questions: [], unanswered: 0, new_answers: 0, agent_id: "agt_1", by: "Designer", task: null, workspace_path: null, created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", versions: [{ id: 7, number: 1, page: "home/index.html", source_path: "C:\\home\\index.html", created_at: "2026-12-26T00:00:00.000Z", decisions: [] }] } }),
        confirmProposal: (id: number) => ({ id, kind: "mockup" as const, title: "Settings", state: "pending" as const, version: 1, pending: 1, decided: 0, opinions: 0, chosen: [], questions: [], unanswered: 0, new_answers: 0, agent_id: "agt_1", by: "Designer", task: null, workspace_path: null, created_at: "2026-12-26T00:00:00.000Z", updated_at: "2026-12-26T00:00:00.000Z", versions: [{ id: 7, number: 1, page: "home/index.html", source_path: "C:\\home\\index.html", created_at: "2026-12-26T00:00:00.000Z", decisions: [] }] }),
        deleteProposal: (id: number) => ({ deleted: id, title: "Settings" }),
        proposalFile: (): { type: string; sha256: string; isPage: boolean; read: () => Buffer | null } | null => null,
        deleteTask: (id) => ({ deleted: id, title: "Task" }),
        createTask: (input) => ({ id: 99, status: input.waitingOn ? "waiting" : "open", title: input.title, updated_at: "2026-12-19T00:00:00.000Z" }),
        wakeAll: () => ({ queued: 0, noted: 0, failed: 0 }),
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
                dataDirectory: "/tmp/concos-ws",
                ipcEndpoint: "\\\\.\\pipe\\concos-ws",
                webUi: { enabled: true, url: null },
            },
            settings: {
                webUi: { enabled: true, port: 0 },
                modules: { docs: { enabled: true }, secrets: { enabled: true } },
                workspaces: [],
                sharedDocs: [],
            },
            nativeShim: { active: false, path: null },
            data: { folder: "/tmp/concos-ws", database: null, newestBackup: null, failedWakes: 0, sessions: [] },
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
        subscribe: (listener) => {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
    };
    return {
        backend,
        emit(event: BoardChangeEvent) {
            for(const listener of listeners) {
                listener(event);
            }
        },
    };
}

function encodeMaskedClientFrame(opcode: number, payload: Buffer): Buffer {
    const mask = randomBytes(4);
    const header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 0x80 | payload.length;
    const masked = Buffer.allocUnsafe(payload.length);
    for(let index = 0; index < payload.length; index += 1) {
        masked[index] = payload[index] ^ mask[index % 4];
    }
    return Buffer.concat([header, mask, masked]);
}

function decodeServerFrame(buffer: Buffer): { opcode: number; payload: Buffer; consumed: number } | null {
    if(buffer.length < 2) {
        return null;
    }
    const opcode = buffer[0] & 0x0f;
    let length = buffer[1] & 0x7f;
    let offset = 2;
    if(length === 126) {
        if(buffer.length < 4) {
            return null;
        }
        length = buffer.readUInt16BE(2);
        offset = 4;
    }
    if(buffer.length < offset + length) {
        return null;
    }
    return { opcode, payload: buffer.subarray(offset, offset + length), consumed: offset + length };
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

function connectWs(server: WebUiServer, cookie: string): Promise<{
    socket: net.Socket;
    headersText: string;
    nextFrame: () => Promise<{ opcode: number; payload: Buffer }>;
}> {
    return new Promise((resolve, reject) => {
        const key = randomBytes(16).toString("base64");
        const socket = net.createConnection({ host: "127.0.0.1", port: server.port }, () => {
            const handshake = [
                "GET /ws HTTP/1.1",
                `Host: 127.0.0.1:${server.port}`,
                `Origin: ${server.url}`,
                `Cookie: ${cookie}`,
                "Upgrade: websocket",
                "Connection: Upgrade",
                `Sec-WebSocket-Key: ${key}`,
                "Sec-WebSocket-Version: 13",
                "\r\n",
            ].join("\r\n");
            socket.write(handshake);
        });

        let handshakeDone = false;
        let buffer = Buffer.alloc(0);
        const queuedFrames: { opcode: number; payload: Buffer }[] = [];
        const waiters: Array<(frame: { opcode: number; payload: Buffer }) => void> = [];

        const drainFrames = (): void => {
            for(;;) {
                const decoded = decodeServerFrame(buffer);
                if(decoded == null) {
                    return;
                }
                buffer = buffer.subarray(decoded.consumed);
                const waiter = waiters.shift();
                if(waiter != null) {
                    waiter({ opcode: decoded.opcode, payload: decoded.payload });
                }
                else {
                    queuedFrames.push({ opcode: decoded.opcode, payload: decoded.payload });
                }
            }
        };

        socket.on("data", (chunk: Buffer) => {
            buffer = Buffer.concat([buffer, chunk]);
            if(handshakeDone == false) {
                const boundary = buffer.indexOf("\r\n\r\n");
                if(boundary < 0) {
                    return;
                }
                const headersText = buffer.subarray(0, boundary).toString("utf8");
                buffer = buffer.subarray(boundary + 4);
                handshakeDone = true;
                const expectedAccept = computeWebSocketAccept(key);
                if(headersText.includes("101 Switching Protocols") == false || headersText.includes(expectedAccept) == false) {
                    socket.destroy();
                    reject(new Error(`Unexpected handshake response: ${headersText}`));
                    return;
                }
                resolve({
                    socket,
                    headersText,
                    nextFrame: () => {
                        const existing = queuedFrames.shift();
                        if(existing != null) {
                            return Promise.resolve(existing);
                        }
                        return new Promise((frameResolve) => {
                            waiters.push(frameResolve);
                        });
                    },
                });
                drainFrames();
                return;
            }
            drainFrames();
        });
        socket.on("error", reject);
    });
}

describe("web UI RFC 6455 WebSocket hub", () => {
    const servers: WebUiServer[] = [];

    afterEach(async () => {
        for(const server of servers.splice(0)) {
            await server.close();
        }
    });

    it("upgrades authenticated loopback clients, broadcasts BoardChangeEvent, and replies to Ping/Close", async () => {
        const { backend, emit } = createSubscribableBackend();
        const server = await createWebUiServer({ backend, port: 0 });
        servers.push(server);
        const cookie = await login(server);

        const client = await connectWs(server, cookie);
        expect(client.headersText).toContain("HTTP/1.1 101 Switching Protocols");

        // Broadcast BoardChangeEvent
        const event: BoardChangeEvent = { seq: 11, kind: "messages", at: "2026-12-19T08:00:00.000Z" };
        emit(event);
        const pushed = await client.nextFrame();
        expect(pushed.opcode).toBe(0x1);
        expect(JSON.parse(pushed.payload.toString("utf8"))).toEqual(event);

        // Ping -> Pong
        client.socket.write(encodeMaskedClientFrame(0x9, Buffer.from("ping-check", "utf8")));
        const pong = await client.nextFrame();
        expect(pong.opcode).toBe(0xa);
        expect(pong.payload.toString("utf8")).toBe("ping-check");

        // Close handshake
        client.socket.write(encodeMaskedClientFrame(0x8, Buffer.alloc(0)));
        const closeFrame = await client.nextFrame();
        expect(closeFrame.opcode).toBe(0x8);
        client.socket.destroy();
    });

    it("rejects unauthenticated WebSocket upgrade with 401", async () => {
        const { backend } = createSubscribableBackend();
        const server = await createWebUiServer({ backend, port: 0 });
        servers.push(server);

        const response = await new Promise<string>((resolve, reject) => {
            const socket = net.createConnection({ host: "127.0.0.1", port: server.port }, () => {
                socket.write([
                    "GET /ws HTTP/1.1",
                    `Host: 127.0.0.1:${server.port}`,
                    `Origin: ${server.url}`,
                    "Upgrade: websocket",
                    "Connection: Upgrade",
                    `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}`,
                    "Sec-WebSocket-Version: 13",
                    "\r\n",
                ].join("\r\n"));
            });
            let data = "";
            socket.on("data", (chunk) => {
                data += chunk.toString("utf8");
            });
            socket.on("close", () => resolve(data));
            socket.on("error", reject);
        });
        expect(response).toMatch(/^HTTP\/1\.1 401 /);
    });

    it("computes the RFC 6455 section 1.3 Sec-WebSocket-Accept test vector", () => {
        expect(computeWebSocketAccept("dGhlIHNhbXBsZSBub25jZQ==")).toBe("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
    });
});

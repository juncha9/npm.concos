import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { $logger } from "../../_libs/logger";
import type { BoardChangeEvent, IpcPush, IpcRequest, IpcResponse } from "./contracts";
import { encodeFrame, NdjsonFrameReader } from "./ipc-protocol";

export class ServerAlreadyRunningError extends Error {
    constructor(endpoint: string) {
        super(`concos server is already listening on ${endpoint}`);
        this.name = "ServerAlreadyRunningError";
    }
}

export interface IpcConnectionContext {
    readonly id: string;
    boardSubscribed: boolean;
    readonly abortSignal: AbortSignal;
    sendPush(push: IpcPush): void;
    onClose(callback: () => void): void;
}

export type IpcRequestHandler = (
    request: IpcRequest,
    context: IpcConnectionContext,
) => Promise<unknown> | unknown;

interface ActiveClient {
    socket: net.Socket;
    context: IpcConnectionContext;
    abortController: AbortController;
    closeCallbacks: Set<() => void>;
}

function probeExistingSocket(socketPath: string): Promise<boolean> {
    return new Promise((resolve) => {
        const socket = net.createConnection(socketPath);
        const done = (alive: boolean): void => {
            socket.removeAllListeners();
            socket.destroy();
            resolve(alive);
        };
        socket.setTimeout(500);
        socket.once("connect", () => done(true));
        socket.once("timeout", () => done(false));
        socket.once("error", () => done(false));
    });
}

/** How long a closing server waits for the answers it has written to go out. */
const CLOSE_FLUSH_MS = 500;

/**
 * Local IPC server over Named Pipe (Windows) or Unix Domain Socket (POSIX).
 * Never opens a TCP port.
 */
export class IpcServer {
    private server: net.Server | null = null;
    private readonly clients = new Set<ActiveClient>();
    private nextClientId = 0;
    private closed = false;
    private unanswered = 0;

    constructor(
        readonly endpoint: string,
        private readonly handler: IpcRequestHandler,
    ) {}

    async listen(): Promise<void> {
        const isPosixSocket = process.platform != "win32";
        if(isPosixSocket == true) {
            const directory = path.dirname(this.endpoint);
            fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
            try {
                fs.chmodSync(directory, 0o700);
            }
            catch {
                // ignore when directory is owned externally (e.g. temp dir)
            }
            if(fs.existsSync(this.endpoint) == true) {
                const alive = await probeExistingSocket(this.endpoint);
                if(alive == true) {
                    throw new ServerAlreadyRunningError(this.endpoint);
                }
                fs.rmSync(this.endpoint, { force: true });
            }
        }

        const server = net.createServer((socket) => {
            this.handleSocket(socket);
        });
        this.server = server;

        await new Promise<void>((resolve, reject) => {
            const onError = (error: NodeJS.ErrnoException): void => {
                server.off("listening", onListening);
                if(error.code == "EADDRINUSE") {
                    reject(new ServerAlreadyRunningError(this.endpoint));
                    return;
                }
                reject(error);
            };
            const onListening = (): void => {
                server.off("error", onError);
                resolve();
            };
            server.once("error", onError);
            server.once("listening", onListening);
            server.listen(this.endpoint);
        });

        if(isPosixSocket == true) {
            fs.chmodSync(this.endpoint, 0o600);
        }
    }

    broadcastBoardEvent(event: BoardChangeEvent): void {
        const push: IpcPush = { type: "push", channel: "board", event: event };
        const encoded = encodeFrame(push);
        for(const client of this.clients) {
            if(client.context.boardSubscribed == false) {
                continue;
            }
            if(client.socket.destroyed == true || client.socket.writable == false) {
                continue;
            }
            try {
                client.socket.write(encoded);
            }
            catch {
                // client disconnected mid-broadcast; socket close cleans it up
            }
        }
    }

    async close(): Promise<void> {
        if(this.closed == true) {
            return;
        }
        this.closed = true;
        const server = this.server;
        this.server = null;
        const serverClosed = new Promise<void>((resolve) => {
            if(server == null) {
                resolve();
                return;
            }
            server.close(() => resolve());
        });

        // Takes no more requests, then closes each connection once its last answers are out: a wait
        // whose answer was lost would look dropped by a restart, and its caller would wait again.
        const closing = [...this.clients];
        for(const client of closing) {
            client.socket.pause();
            client.abortController.abort();
        }
        await new Promise((resolve) => setImmediate(resolve));
        for(const client of closing) {
            client.socket.destroySoon();
        }
        const cutOff = setTimeout(() => {
            for(const client of closing) {
                client.socket.destroy();
            }
        }, CLOSE_FLUSH_MS);
        await serverClosed;
        clearTimeout(cutOff);
        this.clients.clear();

        if(process.platform != "win32") {
            fs.rmSync(this.endpoint, { force: true });
        }
    }

    get connectionCount(): number {
        return this.clients.size;
    }

    /** Requests received and not answered yet, open waits included. */
    get unansweredCount(): number {
        return this.unanswered;
    }

    /** Whether an answer is still on its way out. */
    get isSending(): boolean {
        return [...this.clients].some((client) => client.socket.writableLength > 0);
    }

    private handleSocket(socket: net.Socket): void {
        this.nextClientId += 1;
        const clientId = `ipc_${this.nextClientId}`;
        const abortController = new AbortController();
        const closeCallbacks = new Set<() => void>();

        const safeWrite = (frame: IpcResponse | IpcPush): void => {
            if(socket.destroyed == true || socket.writable == false) {
                return;
            }
            try {
                socket.write(encodeFrame(frame));
            }
            catch {
                // ignore broken pipe; close handler cleans up
            }
        };

        const context: IpcConnectionContext = {
            id: clientId,
            boardSubscribed: false,
            abortSignal: abortController.signal,
            sendPush: (push) => safeWrite(push),
            onClose: (callback) => {
                closeCallbacks.add(callback);
            },
        };

        const activeClient: ActiveClient = {
            socket: socket,
            context: context,
            abortController: abortController,
            closeCallbacks: closeCallbacks,
        };
        this.clients.add(activeClient);

        const reader = new NdjsonFrameReader();
        let cleanedUp = false;
        const cleanup = (): void => {
            if(cleanedUp == true) {
                return;
            }
            cleanedUp = true;
            this.clients.delete(activeClient);
            abortController.abort();
            for(const callback of closeCallbacks) {
                try {
                    callback();
                }
                catch(ex) {
                    $logger.error(ex, `ipc client close callback failed (${clientId})`);
                }
            }
            closeCallbacks.clear();
        };

        socket.on("data", (chunk: Buffer) => {
            try {
                reader.push(chunk, (frame) => {
                    this.dispatchFrame(frame, context, safeWrite);
                });
            }
            catch(ex) {
                $logger.warn(`closing ipc client ${clientId} after frame error: ${ex instanceof Error ? ex.message : String(ex)}`);
                socket.destroy();
            }
        });
        socket.on("error", () => {
            cleanup();
        });
        socket.on("close", () => {
            cleanup();
        });
    }

    private dispatchFrame(
        frame: unknown,
        context: IpcConnectionContext,
        safeWrite: (response: IpcResponse) => void,
    ): void {
        const record = frame as Record<string, unknown>;
        if(typeof record.id != "string" || typeof record.type != "string") {
            return;
        }
        const request: IpcRequest = {
            id: record.id,
            type: record.type as IpcRequest["type"],
            payload: record.payload,
        };
        this.unanswered += 1;
        Promise.resolve()
            .then(() => this.handler(request, context))
            .then((result) => {
                safeWrite({ id: request.id, ok: true, result: result });
            })
            .catch((ex: unknown) => {
                const code = (ex as { code?: unknown })?.code;
                const name = ex instanceof Error ? ex.name : "";
                let errorCode = "INTERNAL_ERROR";
                if(typeof code == "string" && code != "") {
                    errorCode = code;
                }
                else if(name == "RoomError") {
                    errorCode = "ROOM_ERROR";
                }
                const message = ex instanceof Error ? ex.message : String(ex);
                safeWrite({ id: request.id, ok: false, error: { code: errorCode, message: message } });
            })
            .finally(() => {
                this.unanswered -= 1;
            });
    }
}

import net from "node:net";
import type { IpcPush, IpcRequest, IpcRequestType, IpcResponse } from "./contracts";
import { encodeFrame, NdjsonFrameReader } from "./ipc-protocol";

export class IpcRemoteError extends Error {
    constructor(readonly code: string, message: string) {
        super(message);
        this.name = "IpcRemoteError";
    }
}

export class IpcDisconnectedError extends Error {
    constructor(message = "IPC connection closed") {
        super(message);
        this.name = "IpcDisconnectedError";
    }
}

interface PendingCall {
    resolve: (value: unknown) => void;
    reject: (reason: unknown) => void;
    timer: NodeJS.Timeout | null;
}

/**
 * Persistent NDJSON IPC client over Named Pipe / Unix Domain Socket.
 */
export class IpcClient {
    private socket: net.Socket | null = null;
    private readonly pending = new Map<string, PendingCall>();
    private readonly pushListeners = new Set<(push: IpcPush) => void>();
    private readonly disconnectListeners = new Set<() => void>();
    private nextRequestId = 0;

    constructor(readonly endpoint: string) {}

    isConnected(): boolean {
        return this.socket != null && this.socket.destroyed == false && this.socket.writable == true;
    }

    connect(timeoutMs = 2000): Promise<void> {
        if(this.isConnected() == true) {
            return Promise.resolve();
        }
        return new Promise<void>((resolve, reject) => {
            const socket = net.createConnection(this.endpoint);
            let settled = false;
            const timer = setTimeout(() => {
                if(settled == true) {
                    return;
                }
                settled = true;
                socket.destroy();
                reject(new Error(`timed out connecting to concos server at ${this.endpoint}`));
            }, timeoutMs);
            timer.unref();

            const onError = (error: Error): void => {
                if(settled == true) {
                    return;
                }
                settled = true;
                clearTimeout(timer);
                socket.destroy();
                reject(error);
            };

            const onConnect = (): void => {
                if(settled == true) {
                    return;
                }
                settled = true;
                clearTimeout(timer);
                socket.off("error", onError);
                this.attachSocket(socket);
                resolve();
            };

            socket.once("error", onError);
            socket.once("connect", onConnect);
        });
    }

    call<T = unknown>(
        type: IpcRequestType,
        payload?: unknown,
        options: { timeoutMs?: number } = {},
    ): Promise<T> {
        if(this.isConnected() == false || this.socket == null) {
            return Promise.reject(new IpcDisconnectedError("IPC client is not connected"));
        }

        this.nextRequestId += 1;
        const id = `req_${this.nextRequestId}`;
        const request: IpcRequest = { id: id, type: type, payload: payload };
        const encoded = encodeFrame(request);

        return new Promise<T>((resolve, reject) => {
            let timer: NodeJS.Timeout | null = null;
            if(options.timeoutMs != null && options.timeoutMs > 0) {
                timer = setTimeout(() => {
                    this.pending.delete(id);
                    reject(new Error(`IPC request ${type} timed out after ${options.timeoutMs}ms`));
                }, options.timeoutMs);
                timer.unref();
            }

            this.pending.set(id, {
                resolve: (value) => resolve(value as T),
                reject: reject,
                timer: timer,
            });

            try {
                this.socket?.write(encoded);
            }
            catch(ex) {
                const entry = this.pending.get(id);
                if(entry != null) {
                    if(entry.timer != null) {
                        clearTimeout(entry.timer);
                    }
                    this.pending.delete(id);
                }
                reject(ex);
            }
        });
    }

    onPush(listener: (push: IpcPush) => void): () => void {
        this.pushListeners.add(listener);
        return () => {
            this.pushListeners.delete(listener);
        };
    }

    onDisconnect(listener: () => void): () => void {
        this.disconnectListeners.add(listener);
        return () => {
            this.disconnectListeners.delete(listener);
        };
    }

    close(): void {
        const socket = this.socket;
        this.socket = null;
        this.rejectAllPending(new IpcDisconnectedError("IPC client closed"));
        if(socket != null) {
            socket.removeAllListeners();
            socket.destroy();
        }
    }

    private attachSocket(socket: net.Socket): void {
        this.socket = socket;
        const reader = new NdjsonFrameReader();
        let closed = false;

        const handleClose = (): void => {
            if(closed == true) {
                return;
            }
            closed = true;
            if(this.socket == socket) {
                this.socket = null;
            }
            this.rejectAllPending(new IpcDisconnectedError());
            for(const listener of [...this.disconnectListeners]) {
                try {
                    listener();
                }
                catch {
                    // ignore listener error
                }
            }
        };

        socket.on("data", (chunk: Buffer) => {
            try {
                reader.push(chunk, (frame) => {
                    this.handleFrame(frame);
                });
            }
            catch {
                socket.destroy();
            }
        });
        socket.on("error", handleClose);
        socket.on("close", handleClose);
    }

    private handleFrame(frame: unknown): void {
        const record = frame as Record<string, unknown>;
        if(record.type == "push" && (record.channel === "board" || record.channel === "mcp")) {
            const push: IpcPush = {
                type: "push",
                channel: record.channel,
                event: record.event,
            };
            for(const listener of [...this.pushListeners]) {
                try {
                    listener(push);
                }
                catch {
                    // ignore push listener error
                }
            }
            return;
        }

        if(typeof record.id != "string") {
            return;
        }
        const entry = this.pending.get(record.id);
        if(entry == null) {
            return;
        }
        this.pending.delete(record.id);
        if(entry.timer != null) {
            clearTimeout(entry.timer);
        }

        const response = record as unknown as IpcResponse;
        if(response.ok == true) {
            entry.resolve(response.result);
            return;
        }
        const code = response.error?.code ?? "INTERNAL_ERROR";
        const message = response.error?.message ?? "IPC request failed";
        entry.reject(new IpcRemoteError(code, message));
    }

    private rejectAllPending(error: Error): void {
        for(const [id, entry] of this.pending) {
            this.pending.delete(id);
            if(entry.timer != null) {
                clearTimeout(entry.timer);
            }
            entry.reject(error);
        }
    }
}

import { createHash } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import type { BoardChangeEvent } from "./types";

const WEBSOCKET_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const OPCODE_TEXT = 0x1;
const OPCODE_CLOSE = 0x8;
const OPCODE_PING = 0x9;
const OPCODE_PONG = 0xa;
const MAX_CLIENT_FRAME_BYTES = 64 * 1024;

export function computeWebSocketAccept(key: string): string {
    return createHash("sha1").update(`${key.trim()}${WEBSOCKET_GUID}`).digest("base64");
}

export function encodeWebSocketFrame(opcode: number, payload: Buffer): Buffer {
    const length = payload.length;
    let header: Buffer;
    if(length < 126) {
        header = Buffer.alloc(2);
        header[0] = 0x80 | (opcode & 0x0f);
        header[1] = length;
    }
    else if(length <= 0xffff) {
        header = Buffer.alloc(4);
        header[0] = 0x80 | (opcode & 0x0f);
        header[1] = 126;
        header.writeUInt16BE(length, 2);
    }
    else {
        header = Buffer.alloc(10);
        header[0] = 0x80 | (opcode & 0x0f);
        header[1] = 127;
        header.writeBigUInt64BE(BigInt(length), 2);
    }
    return Buffer.concat([header, payload]);
}

interface DecodedFrame {
    opcode: number;
    payload: Buffer;
    bytesConsumed: number;
}

function tryDecodeClientFrame(buffer: Buffer): DecodedFrame | "incomplete" | "invalid" {
    if(buffer.length < 2) {
        return "incomplete";
    }
    const firstByte = buffer[0];
    const secondByte = buffer[1];
    const opcode = firstByte & 0x0f;
    const masked = (secondByte & 0x80) !== 0;
    if(masked == false) {
        return "invalid";
    }
    let payloadLength = secondByte & 0x7f;
    let offset = 2;
    if(payloadLength === 126) {
        if(buffer.length < 4) {
            return "incomplete";
        }
        payloadLength = buffer.readUInt16BE(2);
        offset = 4;
    }
    else if(payloadLength === 127) {
        if(buffer.length < 10) {
            return "incomplete";
        }
        const bigLength = buffer.readBigUInt64BE(2);
        if(bigLength > BigInt(MAX_CLIENT_FRAME_BYTES)) {
            return "invalid";
        }
        payloadLength = Number(bigLength);
        offset = 10;
    }
    if(payloadLength > MAX_CLIENT_FRAME_BYTES) {
        return "invalid";
    }
    const frameLength = offset + 4 + payloadLength;
    if(buffer.length < frameLength) {
        return "incomplete";
    }
    const maskKey = buffer.subarray(offset, offset + 4);
    const maskedPayload = buffer.subarray(offset + 4, frameLength);
    const payload = Buffer.allocUnsafe(payloadLength);
    for(let index = 0; index < payloadLength; index += 1) {
        payload[index] = maskedPayload[index] ^ maskKey[index % 4];
    }
    return { opcode, payload, bytesConsumed: frameLength };
}

export class WebSocketHub {
    private readonly clients = new Set<Duplex>();

    get clientCount(): number {
        return this.clients.size;
    }

    handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
        const upgradeHeader = String(request.headers.upgrade ?? "").toLowerCase();
        const versionHeader = String(request.headers["sec-websocket-version"] ?? "").trim();
        const keyHeader = request.headers["sec-websocket-key"];
        if(upgradeHeader !== "websocket" || versionHeader !== "13" || typeof keyHeader !== "string" || keyHeader.trim() === "") {
            socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
            socket.destroy();
            return false;
        }

        const acceptKey = computeWebSocketAccept(keyHeader);
        const responseHeaders = [
            "HTTP/1.1 101 Switching Protocols",
            "Upgrade: websocket",
            "Connection: Upgrade",
            `Sec-WebSocket-Accept: ${acceptKey}`,
            "",
            "",
        ].join("\r\n");
        socket.write(responseHeaders);
        this.clients.add(socket);

        let pending = Buffer.alloc(0);
        const removeClient = (): void => {
            this.clients.delete(socket);
        };

        const processBuffer = (): void => {
            while(pending.length > 0) {
                const decoded = tryDecodeClientFrame(pending);
                if(decoded === "incomplete") {
                    return;
                }
                if(decoded === "invalid") {
                    this.sendFrame(socket, OPCODE_CLOSE, Buffer.alloc(0));
                    socket.destroy();
                    removeClient();
                    return;
                }
                pending = pending.subarray(decoded.bytesConsumed);
                if(decoded.opcode === OPCODE_PING) {
                    this.sendFrame(socket, OPCODE_PONG, decoded.payload);
                }
                else if(decoded.opcode === OPCODE_CLOSE) {
                    this.sendFrame(socket, OPCODE_CLOSE, Buffer.alloc(0));
                    socket.end();
                    removeClient();
                    return;
                }
            }
        };

        socket.on("data", (chunk: Buffer) => {
            pending = Buffer.concat([pending, chunk]);
            if(pending.length > MAX_CLIENT_FRAME_BYTES * 2) {
                socket.destroy();
                removeClient();
                return;
            }
            processBuffer();
        });
        socket.once("close", removeClient);
        socket.once("end", () => {
            removeClient();
            socket.destroy();
        });
        socket.once("error", () => {
            removeClient();
            socket.destroy();
        });

        if(head.length > 0) {
            pending = Buffer.concat([pending, head]);
            processBuffer();
        }
        return true;
    }

    broadcast(event: BoardChangeEvent): void {
        if(this.clients.size === 0) {
            return;
        }
        const payload = Buffer.from(JSON.stringify(event), "utf8");
        const frame = encodeWebSocketFrame(OPCODE_TEXT, payload);
        for(const socket of [...this.clients]) {
            if(socket.destroyed == true || socket.writableEnded == true) {
                this.clients.delete(socket);
                continue;
            }
            try {
                socket.write(frame);
            }
            catch {
                this.clients.delete(socket);
                socket.destroy();
            }
        }
    }

    close(): void {
        const closeFrame = encodeWebSocketFrame(OPCODE_CLOSE, Buffer.alloc(0));
        for(const socket of [...this.clients]) {
            try {
                if(socket.destroyed == false && socket.writableEnded == false) {
                    socket.write(closeFrame);
                }
            }
            catch {
                // ignore write errors during shutdown
            }
            socket.destroy();
        }
        this.clients.clear();
    }

    private sendFrame(socket: Duplex, opcode: number, payload: Buffer): void {
        if(socket.destroyed == true || socket.writableEnded == true) {
            return;
        }
        try {
            socket.write(encodeWebSocketFrame(opcode, payload));
        }
        catch {
            this.clients.delete(socket);
            socket.destroy();
        }
    }
}

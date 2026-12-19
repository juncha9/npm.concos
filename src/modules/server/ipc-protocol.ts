import crypto from "node:crypto";
import path from "node:path";
import type { IpcFrame } from "./contracts";

export const MAX_IPC_FRAME_BYTES = 2 * 1024 * 1024;

export class FrameTooLargeError extends Error {
    constructor(bytes: number) {
        super(`IPC frame exceeds maximum size of ${MAX_IPC_FRAME_BYTES} bytes (received ${bytes})`);
        this.name = "FrameTooLargeError";
    }
}

export class InvalidFrameError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "InvalidFrameError";
    }
}

/**
 * Derives the per-data-directory IPC endpoint so isolated CONCOS_HOME instances never collide.
 * Windows uses a Named Pipe hashed from the normalized path; POSIX uses `<dataDir>/concos.sock`.
 */
export function resolveIpcEndpoint(dataDirectory: string): string {
    if(process.platform == "win32") {
        const normalized = path.resolve(dataDirectory).toLowerCase();
        const digest = crypto.createHash("sha256").update(normalized).digest("hex").slice(0, 16);
        return `\\\\.\\pipe\\concos-${digest}`;
    }
    return path.join(path.resolve(dataDirectory), "concos.sock");
}

export function encodeFrame(frame: IpcFrame): string {
    return `${JSON.stringify(frame)}\n`;
}

/**
 * Incremental NDJSON frame reader enforcing MAX_IPC_FRAME_BYTES per frame.
 */
export class NdjsonFrameReader {
    private chunks: Buffer[] = [];
    private bufferedBytes = 0;

    push(chunk: Buffer | string, onFrame: (frame: unknown) => void): void {
        const buffer = typeof chunk == "string" ? Buffer.from(chunk, "utf8") : chunk;
        let offset = 0;

        while(offset < buffer.length) {
            const newlineIndex = buffer.indexOf(0x0a, offset);
            if(newlineIndex < 0) {
                const rest = buffer.subarray(offset);
                this.bufferedBytes += rest.length;
                if(this.bufferedBytes > MAX_IPC_FRAME_BYTES) {
                    const size = this.bufferedBytes;
                    this.reset();
                    throw new FrameTooLargeError(size);
                }
                this.chunks.push(rest);
                return;
            }

            const slice = buffer.subarray(offset, newlineIndex);
            const totalBytes = this.bufferedBytes + slice.length;
            if(totalBytes > MAX_IPC_FRAME_BYTES) {
                this.reset();
                throw new FrameTooLargeError(totalBytes);
            }

            let lineBuffer: Buffer;
            if(this.chunks.length == 0) {
                lineBuffer = slice;
            }
            else {
                this.chunks.push(slice);
                lineBuffer = Buffer.concat(this.chunks, totalBytes);
                this.chunks = [];
                this.bufferedBytes = 0;
            }
            offset = newlineIndex + 1;

            const line = lineBuffer.toString("utf8").replace(/\r$/, "");
            if(line.trim() == "") {
                continue;
            }
            let parsed: unknown;
            try {
                parsed = JSON.parse(line);
            }
            catch {
                throw new InvalidFrameError("IPC frame is not valid JSON");
            }
            if(typeof parsed != "object" || parsed == null || Array.isArray(parsed) == true) {
                throw new InvalidFrameError("IPC frame must be a JSON object");
            }
            onFrame(parsed);
        }
    }

    reset(): void {
        this.chunks = [];
        this.bufferedBytes = 0;
    }
}

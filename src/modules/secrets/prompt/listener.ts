import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { openInDefaultBrowser } from "./browser";
import type { PendingInput, RequestResult, UserInputPrompt, UserInputPromptOptions } from "./index";
import { renderPage, VALUE_FIELD_PREFIX } from "./page";

const HOST = "127.0.0.1";
const MAX_BODY_BYTES = 64 * 1024;
const FORM_CONTENT_TYPE = "application/x-www-form-urlencoded";

const SECURITY_HEADERS = {
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    // not no-referrer: under it browsers send "Origin: null" with the page's own form POST, which the Origin check
    // below rejects. same-origin keeps the page URL (it carries the page token) away from every other origin.
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
};

interface Entry {
    file: string;
    key: string;
    token: string;
    multiline: boolean;
    onSubmit: (value: string) => Promise<void>;
    busy: boolean;
    failed: boolean;
}

interface Listener {
    server: Server;
    port: number;
    pageToken: string;
}

class HttpError extends Error {
    constructor(readonly status: number, message: string) {
        super(message);
    }
}

function log(message: string): void {
    process.stderr.write(`[env-tweezers prompt] ${message}\n`);
}

function newToken(): string {
    return randomBytes(32).toString("base64url");
}

function tokenEquals(a: string, b: string): boolean {
    const left = Buffer.from(a);
    const right = Buffer.from(b);
    return left.length === right.length && timingSafeEqual(left, right);
}

function entryKey(item: PendingInput): string {
    return `${item.file}\u0000${item.key}`;
}

function readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;

        req.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_BODY_BYTES) {
                reject(new HttpError(413, "body too large"));
                req.destroy();
                return;
            }
            chunks.push(chunk);
        });
        req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        req.on("error", reject);
    });
}

function sendText(res: ServerResponse, status: number, text: string): void {
    res.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": "text/plain; charset=utf-8" });
    res.end(text);
}

function sendHtml(res: ServerResponse, html: string): void {
    res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
}

export class LocalUserInputPrompt implements UserInputPrompt {
    private readonly entries = new Map<string, Entry>();
    private readonly openBrowser: (url: string) => Promise<boolean>;
    private listener: Listener | null = null;
    private starting: Promise<Listener> | null = null;
    private stopping: Promise<void> | null = null;

    constructor(options: UserInputPromptOptions) {
        this.openBrowser = options.openBrowser ?? openInDefaultBrowser;
    }

    async request(item: PendingInput, onSubmit: (value: string) => Promise<void>): Promise<RequestResult> {
        this.entries.set(entryKey(item), {
            file: item.file,
            key: item.key,
            token: newToken(),
            multiline: item.multiline === true,
            onSubmit,
            busy: false,
            failed: false,
        });

        const listener = await this.ensureListener();
        const url = `http://${HOST}:${listener.port}/?t=${listener.pageToken}`;
        const opened = await this.openBrowser(url).catch(() => false);
        log(`waiting for ${item.file} ${item.key} on port ${listener.port}`);

        return opened ? { opened: true } : { opened: false, url };
    }

    async close(): Promise<void> {
        this.entries.clear();
        if (this.starting) {
            await this.starting.catch(() => undefined);
        }
        await this.stopListener();
    }

    private async ensureListener(): Promise<Listener> {
        if (this.stopping) {
            await this.stopping;
        }
        if (this.listener) {
            return this.listener;
        }
        if (!this.starting) {
            this.starting = this.startListener().finally(() => {
                this.starting = null;
            });
        }
        return this.starting;
    }

    private startListener(): Promise<Listener> {
        const server = createServer((req, res) => {
            this.handle(req, res).catch((error: unknown) => {
                const status = error instanceof HttpError ? error.status : 500;
                if (!(error instanceof HttpError)) {
                    log(`request failed: ${error instanceof Error ? error.name : "unknown error"}`);
                }
                if (!res.headersSent) {
                    sendText(res, status, status === 500 ? "internal error" : error instanceof Error ? error.message : "error");
                }
            });
        });

        return new Promise((resolve, reject) => {
            server.once("error", reject);
            server.listen(0, HOST, () => {
                server.off("error", reject);
                const listener: Listener = {
                    server,
                    port: (server.address() as AddressInfo).port,
                    pageToken: newToken(),
                };
                this.listener = listener;
                log(`listener started on ${HOST}:${listener.port}`);
                resolve(listener);
            });
        });
    }

    private stopListener(): Promise<void> {
        if (this.stopping) {
            return this.stopping;
        }
        const listener = this.listener;
        if (!listener) {
            return Promise.resolve();
        }
        this.listener = null;

        this.stopping = new Promise<void>((resolve) => {
            listener.server.close(() => resolve());
            listener.server.closeAllConnections();
        }).finally(() => {
            this.stopping = null;
            log(`listener on port ${listener.port} closed`);
        });
        return this.stopping;
    }

    private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
        const listener = this.listener;
        if (!listener) {
            throw new HttpError(503, "closed");
        }

        const origin = `http://${HOST}:${listener.port}`;
        if (req.headers.host !== `${HOST}:${listener.port}`) {
            log("rejected request with unexpected Host header");
            throw new HttpError(403, "forbidden: unexpected Host header");
        }

        const url = new URL(req.url ?? "/", origin);

        if (req.method === "GET" && url.pathname === "/") {
            if (!tokenEquals(url.searchParams.get("t") ?? "", listener.pageToken)) {
                throw new HttpError(403, "forbidden: invalid page token");
            }
            sendHtml(res, this.render(listener));
            return;
        }

        if (req.method === "POST" && url.pathname === "/submit") {
            await this.handleSubmit(req, res, listener, origin);
            return;
        }

        throw new HttpError(404, "not found");
    }

    private async handleSubmit(req: IncomingMessage, res: ServerResponse, listener: Listener, origin: string): Promise<void> {
        if (req.headers.origin !== undefined && req.headers.origin !== origin) {
            log("rejected submit with unexpected Origin header");
            throw new HttpError(403, "forbidden: unexpected Origin header");
        }
        const contentType = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
        if (contentType !== FORM_CONTENT_TYPE) {
            throw new HttpError(415, "unsupported content type");
        }

        const form = new URLSearchParams(await readBody(req));
        if (!tokenEquals(form.get("t") ?? "", listener.pageToken)) {
            log("rejected submit with invalid page token");
            throw new HttpError(403, "forbidden: invalid page token");
        }

        const submitted = [...form.entries()].filter(([name, value]) => name.startsWith(VALUE_FIELD_PREFIX) && value !== "");
        if (submitted.length === 0) {
            sendHtml(res, this.render(listener, "No value was entered."));
            return;
        }

        const saved: string[] = [];
        const failed: string[] = [];
        const busy: string[] = [];
        let stale = false;

        // one at a time: several keys of one page usually belong to the same file
        for (const [name, rawValue] of submitted) {
            const token = name.slice(VALUE_FIELD_PREFIX.length);
            const found = [...this.entries.entries()].find(([, entry]) => tokenEquals(token, entry.token));
            if (!found) {
                log("skipped a value with an unknown or expired item token");
                stale = true;
                continue;
            }

            const [mapKey, entry] = found;
            if (entry.busy) {
                busy.push(entry.key);
                continue;
            }

            // browsers send textarea line breaks as CRLF
            const value = entry.multiline ? rawValue.replace(/\r\n?/g, "\n") : rawValue;
            entry.busy = true;
            try {
                await entry.onSubmit(value);
            } catch (error) {
                entry.busy = false;
                entry.failed = true;
                failed.push(entry.key);
                log(`saving ${entry.file} ${entry.key} failed: ${error instanceof Error ? error.name : "unknown error"}`);
                continue;
            }

            if (this.entries.get(mapKey) === entry) {
                this.entries.delete(mapKey);
            }
            saved.push(entry.key);
            log(`saved ${entry.file} ${entry.key}`);
        }

        const notice = [
            saved.length > 0 ? `Saved ${saved.join(", ")}.` : "",
            failed.length > 0 ? `Could not save ${failed.join(", ")}.` : "",
            busy.length > 0 ? `Still saving ${busy.join(", ")}.` : "",
            stale ? "A key on this page was already saved or replaced by a newer request." : "",
        ].filter((part) => part !== "").join(" ");

        if (this.entries.size === 0) {
            res.once("finish", () => {
                if (this.entries.size === 0 && this.listener === listener) {
                    void this.stopListener();
                }
            });
        }
        sendHtml(res, this.render(listener, notice));
    }

    private render(listener: Listener, notice?: string): string {
        return renderPage({
            pageToken: listener.pageToken,
            entries: [...this.entries.values()].map((entry) => ({
                file: entry.file,
                key: entry.key,
                token: entry.token,
                multiline: entry.multiline,
                failed: entry.failed,
            })),
            notice,
        });
    }
}

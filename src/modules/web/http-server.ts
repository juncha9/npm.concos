import http from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { buildSessionCookieHeader, parseSessionCookie, WebAuthStore } from "./auth";
import { handleApiRequest } from "./api-routes";
import { ProposalPages } from "./proposal-pages";
import {
    applySecurityHeaders,
    hasUiHeader,
    isAllowedHost,
    isAllowedOrigin,
    isStateChangingMethod,
    LOOPBACK_HOST,
    UI_HEADER_NAME,
} from "./security";
import { readStaticAsset, renderAuthRequiredHtml, resolveDefaultStaticDirectory } from "./static-assets";
import type { WebUiServer, WebUiServerOptions } from "./types";
import { WebSocketHub } from "./ws-hub";

function writeSocketRejection(socket: Duplex, statusCode: number, reason: string): void {
    const response = [
        `HTTP/1.1 ${statusCode} ${reason}`,
        "Connection: close",
        "X-Content-Type-Options: nosniff",
        "Referrer-Policy: no-referrer",
        "X-Frame-Options: DENY",
        "",
        "",
    ].join("\r\n");
    socket.write(response);
    socket.destroy();
}

function sendPlainError(response: ServerResponse, statusCode: number, message: string): void {
    response.statusCode = statusCode;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(JSON.stringify({ error: message }));
}

export async function createWebUiServer(options: WebUiServerOptions): Promise<WebUiServer> {
    const requestedPort = options.port ?? 0;
    if(Number.isInteger(requestedPort) == false || requestedPort < 0 || requestedPort > 65535) {
        throw new Error(`Invalid web UI port: ${String(requestedPort)}`);
    }

    const staticDirectory = options.staticDirectory ?? resolveDefaultStaticDirectory();
    const auth = new WebAuthStore({
        ticketTtlMs: options.ticketTtlMs,
        maxTickets: options.maxTickets,
        now: options.now,
        sessionHashes: options.sessionHashes,
    });
    const wsHub = new WebSocketHub();
    const proposalPages = new ProposalPages(staticDirectory);
    const activeSockets = new Set<Duplex>();
    let boundPort = requestedPort;
    let baseUrl = `http://${LOOPBACK_HOST}:${boundPort}`;

    const handleRequest = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
        const method = (request.method ?? "GET").toUpperCase();
        applySecurityHeaders(response, boundPort, { noStore: true });

        // Layer 3a: DNS Rebinding guard — Host must match loopback + actual bound port.
        if(isAllowedHost(request.headers.host, boundPort) == false) {
            sendPlainError(response, 403, "Forbidden Host header.");
            return;
        }

        let url: URL;
        try {
            url = new URL(request.url ?? "/", baseUrl);
        }
        catch {
            sendPlainError(response, 400, "Invalid request URL.");
            return;
        }

        // Layer 2a: One-time ticket bootstrap -> HttpOnly SameSite=Strict session cookie.
        if(method === "GET" && url.pathname === "/auth") {
            const ticket = url.searchParams.get("ticket");
            const sessionId = auth.consumeTicket(ticket);
            if(sessionId == null) {
                sendPlainError(response, 401, "Invalid or expired ticket.");
                return;
            }
            response.statusCode = 302;
            response.setHeader("Set-Cookie", buildSessionCookieHeader(sessionId));
            response.setHeader("Location", "/");
            response.end();
            return;
        }

        // Proposal pages open by a key in their address: a sandboxed page sends no session cookie.
        if(proposalPages.handle(request, response, url, options.backend) == true) {
            return;
        }

        // Layer 2b: Session cookie gate for all routes other than /auth.
        const sessionId = parseSessionCookie(request.headers.cookie);
        const authenticated = auth.hasValidSession(sessionId);
        if(authenticated == false) {
            if(method === "GET" && url.pathname === "/") {
                applySecurityHeaders(response, boundPort, { isHtml: true, noStore: true });
                response.statusCode = 401;
                response.setHeader("Content-Type", "text/html; charset=utf-8");
                response.end(renderAuthRequiredHtml());
                return;
            }
            sendPlainError(response, 401, "Authentication required.");
            return;
        }

        // Layer 3b: CSRF guard on all state-changing requests.
        if(isStateChangingMethod(method) == true) {
            if(isAllowedOrigin(request.headers.origin, boundPort) == false) {
                sendPlainError(response, 403, "Forbidden Origin header.");
                return;
            }
            if(hasUiHeader(request.headers[UI_HEADER_NAME]) == false) {
                sendPlainError(response, 403, "Missing required X-Concos-UI header.");
                return;
            }
        }

        if(method === "GET" && (url.pathname === "/favicon.ico" || url.pathname === "/favicon.svg")) {
            response.statusCode = 200;
            response.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
            response.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#18181b"/><text x="16" y="22" text-anchor="middle" font-family="system-ui,sans-serif" font-size="18" font-weight="700" fill="#ffffff">C</text></svg>');
            return;
        }

        if(url.pathname.startsWith("/api/") == true) {
            await handleApiRequest(request, response, url, options.backend, proposalPages);
            return;
        }

        if(method === "GET") {
            const asset = readStaticAsset(staticDirectory, url.pathname);
            if(asset != null) {
                applySecurityHeaders(response, boundPort, { isHtml: asset.isHtml, noStore: asset.isHtml });
                response.statusCode = 200;
                response.setHeader("Content-Type", asset.contentType);
                response.end(asset.body);
                return;
            }
        }

        sendPlainError(response, 404, "Not found.");
    };

    const server = http.createServer((request, response) => {
        handleRequest(request, response).catch(() => {
            if(response.headersSent == false) {
                applySecurityHeaders(response, boundPort, { noStore: true });
                sendPlainError(response, 500, "Internal server error.");
            }
            else if(response.writableEnded == false) {
                response.end();
            }
        });
    });

    server.on("connection", (socket) => {
        activeSockets.add(socket);
        socket.once("close", () => {
            activeSockets.delete(socket);
        });
    });

    server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
        if(isAllowedHost(request.headers.host, boundPort) == false) {
            writeSocketRejection(socket, 403, "Forbidden");
            return;
        }

        let url: URL;
        try {
            url = new URL(request.url ?? "/", baseUrl);
        }
        catch {
            writeSocketRejection(socket, 400, "Bad Request");
            return;
        }

        if(url.pathname !== "/ws") {
            writeSocketRejection(socket, 404, "Not Found");
            return;
        }

        // Layer 3c: CSWSH guard — Origin must exactly match loopback origin.
        if(isAllowedOrigin(request.headers.origin, boundPort) == false) {
            writeSocketRejection(socket, 403, "Forbidden");
            return;
        }

        const sessionId = parseSessionCookie(request.headers.cookie);
        if(auth.hasValidSession(sessionId) == false) {
            writeSocketRejection(socket, 401, "Unauthorized");
            return;
        }

        wsHub.handleUpgrade(request, socket, head);
    });

    await new Promise<void>((resolve, reject) => {
        const onError = (error: Error): void => {
            server.off("listening", onListening);
            reject(error);
        };
        const onListening = (): void => {
            server.off("error", onError);
            resolve();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        // Layer 1: Always bind strictly to 127.0.0.1 — never 0.0.0.0 or ::.
        server.listen(requestedPort, LOOPBACK_HOST);
    });

    const address = server.address() as AddressInfo | null;
    if(address == null || typeof address === "string") {
        server.close();
        throw new Error("Could not determine bound web UI address.");
    }
    boundPort = address.port;
    baseUrl = `http://${LOOPBACK_HOST}:${boundPort}`;

    const unsubscribe = options.backend.subscribe((event) => {
        wsHub.broadcast(event);
    });

    let closed = false;
    return {
        host: LOOPBACK_HOST,
        port: boundPort,
        url: baseUrl,
        connectedClientCount: () => wsHub.clientCount,
        issueTicket() {
            return auth.issueTicket(baseUrl);
        },
        sessionHashes: () => auth.sessionHashes(),
        async close(): Promise<void> {
            if(closed == true) {
                return;
            }
            closed = true;
            unsubscribe();
            wsHub.close();
            auth.clear();
            await new Promise<void>((resolve) => {
                server.close(() => {
                    resolve();
                });
                server.closeAllConnections();
                for(const socket of [...activeSockets]) {
                    socket.destroy();
                }
            });
        },
    };
}

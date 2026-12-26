import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { WebBoardBackend } from "./types";

const ROUTE = "/proposals/";

/**
 * Serves the copied files of proposal pages. A page runs scripts an agent wrote, so it is shown
 * without the console's origin: its frame and this route's CSP both sandbox it, and it can reach
 * neither the console's API nor any other host. A document without an origin sends no
 * SameSite=Strict cookie with its images, so these addresses carry a key of their own, made only
 * for signed-in browsers and gone when the server stops.
 */
export class ProposalPages {
    private readonly secret = randomBytes(32);

    private keyFor(versionId: number): string {
        return createHmac("sha256", this.secret).update(String(versionId)).digest("base64url");
    }

    urlFor(versionId: number, page: string): string {
        return `${ROUTE}${versionId}/${this.keyFor(versionId)}/${page.split("/").map(encodeURIComponent).join("/")}`;
    }

    /** Answers a request under the route; false when the address is not one of these. */
    handle(request: IncomingMessage, response: ServerResponse, url: URL, backend: WebBoardBackend): boolean {
        if(url.pathname.startsWith(ROUTE) == false) {
            return false;
        }
        const match = /^\/proposals\/(\d{1,15})\/([\w-]{43})\/(.+)$/.exec(url.pathname);
        let filePath: string | null = null;
        if(match != null && request.method == "GET" && timingSafeEqual(Buffer.from(match[2]), Buffer.from(this.keyFor(Number(match[1])))) == true) {
            try {
                filePath = decodeURIComponent(match[3]);
            }
            catch {
                filePath = null;
            }
        }
        const file = filePath == null ? null : backend.proposalFile(Number(match![1]), filePath);
        if(file == null) {
            response.statusCode = 404;
            response.setHeader("Content-Type", "text/plain; charset=utf-8");
            response.end("Not found.");
            return true;
        }

        const origin = `http://${request.headers.host}`;
        response.setHeader("X-Frame-Options", "SAMEORIGIN");
        response.setHeader("Content-Security-Policy", [
            "sandbox allow-scripts",
            "default-src 'none'",
            `script-src 'unsafe-inline' ${origin}${ROUTE}`,
            `style-src 'unsafe-inline' ${origin}${ROUTE}`,
            `img-src data: blob: ${origin}${ROUTE}`,
            `font-src data: ${origin}${ROUTE}`,
            `media-src data: blob: ${origin}${ROUTE}`,
            `frame-src data: blob: ${origin}${ROUTE}`,
            "base-uri 'none'",
            "form-action 'none'",
            `frame-ancestors ${origin}`,
        ].join("; "));
        // fonts and module scripts are asked for across origins, and this page's origin is none
        response.setHeader("Access-Control-Allow-Origin", "*");
        const tag = `"${file.sha256}"`;
        response.setHeader("Cache-Control", "private, no-cache");
        response.setHeader("ETag", tag);
        if(request.headers["if-none-match"] == tag) {
            response.statusCode = 304;
            response.end();
            return true;
        }
        const content = file.read();
        if(content == null) {
            response.statusCode = 404;
            response.setHeader("Content-Type", "text/plain; charset=utf-8");
            response.end("This file's copy is gone from the concos data folder.");
            return true;
        }
        response.statusCode = 200;
        response.setHeader("Content-Type", file.type);
        response.end(content);
        return true;
    }
}

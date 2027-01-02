import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { DOCUMENT_CSS, DOCUMENT_STYLES, withDocumentStyles } from "./document-styles";
import { readStaticAsset } from "./static-assets";
import type { WebBoardBackend } from "./types";

const ROUTE = "/proposals/";
/** The console's own typeface, under this route since a proposal page may load from nowhere else. */
const FONT_ROUTE = "/proposals/fonts/";

/**
 * Ends every posted page as it is served: marks the place the console asks for with
 * { concosShow: <id> }. The console cannot reach into the page, and a :target style would also mark
 * what the page's own links go to and not start again for the same place. The mark is an outline drawn
 * inward, by an animation that stays, so it moves nothing and changes neither the page's elements nor its styles.
 */
const SHOW_PLACE_SCRIPT = `<script>(() => {
document.currentScript.remove();
const line = (width, alpha, offset) => ({ outline: width + "px solid rgb(232 89 12 / " + alpha + ")", outlineOffset: -width + "px", offset });
// a screen laid over the whole place would hide its outline, so it gets one too
const coversOf = (place) => {
    const box = place.getBoundingClientRect();
    return [...place.querySelectorAll("*")].filter((inner) => {
        const over = inner.getBoundingClientRect();
        return ["left", "top", "right", "bottom"].every((side) => Math.abs(over[side] - box[side]) < 6);
    });
};
let marks = [];
const show = (id) => {
    const place = document.getElementById(id) || document.getElementsByName(id)[0];
    marks.forEach((mark) => mark.cancel());
    marks = [];
    if(!place) {
        return null;
    }
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const lines = [line(6, 0, 0), line(6, 1, 0.1), line(6, 0.2, 0.28), line(6, 1, 0.45), line(6, 1, 0.75), line(2, 0.65, 1)];
    marks = [place, ...coversOf(place)].map((one) => one.animate(still ? [line(2, 0.65, 0), line(2, 0.65, 1)] : lines, { duration: still ? 1 : 2200, fill: "forwards" }));
    return place;
};
addEventListener("message", (event) => {
    const id = event.data?.concosShow;
    if(event.source !== parent || typeof id !== "string") {
        return;
    }
    const place = show(id);
    // a page that draws itself by its address may put the place there only now
    setTimeout(() => place?.isConnected || show(id), 300);
});
})()</script>`;

/**
 * Serves the copied files of proposal pages. A page runs scripts an agent wrote, so it is shown
 * without the console's origin: its frame and this route's CSP both sandbox it, and it can reach
 * neither the console's API nor any other host. A document without an origin sends no
 * SameSite=Strict cookie with its images, so these addresses carry a key of their own, made only
 * for signed-in browsers and gone when the server stops.
 */
export class ProposalPages {
    private readonly secret = randomBytes(32);
    private documentCss: string | null = null;

    constructor(private readonly staticDirectory: string) {}

    /** Answers with the document look or a file of its typeface: the same for everyone, so without a key. */
    private handleDocumentAsset(request: IncomingMessage, response: ServerResponse, url: URL): boolean {
        let content: { type: string; body: string | Buffer } | null = null;
        if(url.pathname == DOCUMENT_STYLES) {
            if(this.documentCss == null) {
                // the build names the font files by content; its style sheet is where the names are
                const built = readStaticAsset(this.staticDirectory, "/assets/styles.css")?.body.toString("utf8") ?? "";
                const faces = (built.match(/@font-face\s*\{[^}]*\}/g) ?? []).join("").replaceAll("url(/assets/", `url(${FONT_ROUTE}`);
                this.documentCss = `${faces}${DOCUMENT_CSS}`;
            }
            content = { type: "text/css; charset=utf-8", body: this.documentCss };
        }
        else if(/^\/proposals\/fonts\/[\w.-]+\.woff2$/.test(url.pathname) == true) {
            const font = readStaticAsset(this.staticDirectory, url.pathname.replace(FONT_ROUTE, "/assets/"));
            content = font == null ? null : { type: font.contentType, body: font.body };
        }
        if(content == null || request.method != "GET") {
            return false;
        }
        response.statusCode = 200;
        response.setHeader("Content-Type", content.type);
        response.setHeader("Access-Control-Allow-Origin", "*");
        response.setHeader("Cache-Control", url.pathname == DOCUMENT_STYLES ? "no-cache" : "public, max-age=31536000, immutable");
        response.end(content.body);
        return true;
    }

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
        if(this.handleDocumentAsset(request, response, url) == true) {
            return true;
        }
        const match = /^\/proposals\/(\d{1,15})\/([\w-]{43})\/(.+)$/.exec(url.pathname);
        let filePath: string | null = null;
        // the console asks with HEAD whether a page opens, since it cannot look into the frame
        if(match != null && (request.method == "GET" || request.method == "HEAD") && timingSafeEqual(Buffer.from(match[2]), Buffer.from(this.keyFor(Number(match[1])))) == true) {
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
        const policy = [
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
        ];
        // A file the page frames has the page above it, which has no origin and so matches no
        // address: any limit on who frames it, also the DENY every answer of this server starts
        // with, leaves its frame broken. The key still guards it.
        response.removeHeader("X-Frame-Options");
        if(file.isPage == true) {
            policy.push(`frame-ancestors ${origin}`);
            response.setHeader("X-Frame-Options", "SAMEORIGIN");
        }
        response.setHeader("Content-Security-Policy", policy.join("; "));
        // fonts and module scripts are asked for across origins, and this page's origin is none
        response.setHeader("Access-Control-Allow-Origin", "*");
        // the look is put on here and not in the copy, so pages posted earlier get it too
        const page = file.isPage == true ? file.read() : null;
        const styled = page == null ? null : withDocumentStyles(page.toString("utf8"));
        let tag = `"${file.sha256}"`;
        if(page != null) {
            tag = styled == null ? `"${file.sha256}-page"` : `"${file.sha256}-document-page"`;
        }
        response.setHeader("Cache-Control", "private, no-cache");
        response.setHeader("ETag", tag);
        if(request.headers["if-none-match"] == tag) {
            response.statusCode = 304;
            response.end();
            return true;
        }
        // as bytes, since a page need not be UTF-8
        const content = page == null ? file.read() : Buffer.concat([styled == null ? page : Buffer.from(styled), Buffer.from(SHOW_PLACE_SCRIPT)]);
        if(content == null) {
            response.statusCode = 410;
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

import type { ServerResponse } from "node:http";

export const LOOPBACK_HOST = "127.0.0.1";
export const UI_HEADER_NAME = "x-concos-ui";
export const UI_HEADER_VALUE = "1";

const STATE_CHANGING_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

export function isStateChangingMethod(method: string | undefined): boolean {
    if(method == null) {
        return false;
    }
    return STATE_CHANGING_METHODS.has(method.toUpperCase());
}

export function isAllowedHost(hostHeader: string | undefined, port: number): boolean {
    if(hostHeader == null) {
        return false;
    }
    const normalized = hostHeader.trim().toLowerCase();
    return normalized === `127.0.0.1:${port}` || normalized === `localhost:${port}`;
}

export function isAllowedOrigin(originHeader: string | undefined, port: number): boolean {
    if(originHeader == null) {
        return false;
    }
    const normalized = originHeader.trim().toLowerCase();
    return normalized === `http://127.0.0.1:${port}` || normalized === `http://localhost:${port}`;
}

export function hasUiHeader(headerValue: string | string[] | undefined): boolean {
    if(typeof headerValue === "string") {
        return headerValue.trim() === UI_HEADER_VALUE;
    }
    return false;
}

export function buildContentSecurityPolicy(port: number): string {
    return [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        `connect-src 'self' ws://127.0.0.1:${port} ws://localhost:${port}`,
        "frame-ancestors 'none'",
    ].join("; ");
}

export function applySecurityHeaders(response: ServerResponse, port: number, options: { isHtml?: boolean; noStore?: boolean } = {}): void {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Frame-Options", "DENY");
    if(options.noStore == true) {
        response.setHeader("Cache-Control", "no-store");
    }
    if(options.isHtml == true) {
        response.setHeader("Content-Security-Policy", buildContentSecurityPolicy(port));
    }
}

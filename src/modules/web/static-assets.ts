import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MIME_TYPES: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
};

export interface StaticAssetResult {
    contentType: string;
    body: Buffer;
    isHtml: boolean;
}

export function resolveDefaultStaticDirectory(): string {
    const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
    const candidates = [
        path.resolve(currentDirectory, "web"),
        path.resolve(currentDirectory, "..", "..", "..", "dist", "web"),
        path.resolve(process.cwd(), "dist", "web"),
    ];
    for(const candidate of candidates) {
        if(fs.existsSync(path.join(candidate, "index.html")) == true) {
            return candidate;
        }
    }
    return candidates[1];
}

export function readStaticAsset(staticDirectory: string, requestPathname: string): StaticAssetResult | null {
    if(requestPathname.includes("\0") == true) {
        return null;
    }
    let relativePath: string;
    if(requestPathname === "/") {
        relativePath = "index.html";
    }
    else if(requestPathname.startsWith("/assets/") == true) {
        relativePath = requestPathname.slice(1);
    }
    else {
        return null;
    }

    const rootDirectory = path.resolve(staticDirectory);
    const resolvedFile = path.resolve(rootDirectory, relativePath);
    const relativeToRoot = path.relative(rootDirectory, resolvedFile);
    if(relativeToRoot.startsWith("..") == true || path.isAbsolute(relativeToRoot) == true) {
        return null;
    }

    try {
        const stat = fs.statSync(resolvedFile);
        if(stat.isFile() == false) {
            return null;
        }
        const extension = path.extname(resolvedFile).toLowerCase();
        const contentType = MIME_TYPES[extension] ?? "application/octet-stream";
        const body = fs.readFileSync(resolvedFile);
        return {
            contentType,
            body,
            isHtml: extension === ".html",
        };
    }
    catch {
        return null;
    }
}

export function renderAuthRequiredHtml(): string {
    return [
        "<!doctype html>",
        '<html lang="ko">',
        "<head>",
        '  <meta charset="utf-8">',
        '  <meta name="viewport" content="width=device-width, initial-scale=1">',
        "  <title>Concos Web UI — 인증 필요</title>",
        "  <style>",
        "    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #e2e8f0; display: grid; place-items: center; min-height: 100vh; }",
        "    main { max-width: 460px; padding: 28px; border-radius: 12px; background: #1e293b; border: 1px solid #334155; }",
        "    h1 { margin: 0 0 12px; font-size: 18px; }",
        "    p { margin: 0 0 10px; line-height: 1.55; color: #cbd5e1; font-size: 14px; }",
        "    code { background: #0f172a; padding: 2px 6px; border-radius: 4px; color: #38bdf8; }",
        "  </style>",
        "</head>",
        "<body>",
        "  <main>",
        "    <h1>Concos Web UI 인증이 필요합니다</h1>",
        "    <p>이 페이지는 일회용 티켓으로 인증된 브라우저 세션에서만 방 데이터를 표시합니다.</p>",
        "    <p>터미널에서 <code>concos web</code> 또는 <code>concos</code> 메뉴를 통해 열어 주세요.</p>",
        "  </main>",
        "</body>",
        "</html>",
    ].join("\n");
}

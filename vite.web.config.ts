import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type ProxyOptions } from "vite";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(rootDir, "src", "web");
const outDir = path.resolve(rootDir, "dist", "web");

const DEV_PORT = 41271;
const DEV_ORIGIN = `http://127.0.0.1:${DEV_PORT}`;

// npm run dev:web serves the page itself and passes data requests to the concos already running here.
// 127.0.0.1 on both sides: the browser then sends the session cookie of the running console too.
const runningConcos: ProxyOptions = {
    target: "http://127.0.0.1:41270",
    changeOrigin: true,
    ws: true,
    configure: (proxy, options) => {
        // concos accepts only its own origin. Requests from any other page keep theirs and stay refused.
        proxy.on("proxyReq", (proxyRequest, request) => {
            if(request.headers.origin === DEV_ORIGIN) {
                proxyRequest.setHeader("Origin", String(options.target));
            }
        });
        proxy.on("proxyReqWs", (proxyRequest, request) => {
            if(request.headers.origin === DEV_ORIGIN) {
                proxyRequest.setHeader("Origin", String(options.target));
            }
        });
    },
};

export default defineConfig({
    root: webRoot,
    base: "/",
    plugins: [react(), tailwindcss()],
    resolve: {
        alias: {
            "@": webRoot,
        },
    },
    css: {
        preprocessorOptions: {
            scss: {
                api: "modern-compiler",
            },
        },
    },
    server: {
        host: "127.0.0.1",
        port: DEV_PORT,
        strictPort: true,
        cors: false,
        proxy: {
            "/api": runningConcos,
            "/ws": runningConcos,
            "/proposals": runningConcos,
            "/favicon.svg": runningConcos,
        },
    },
    build: {
        outDir,
        emptyOutDir: true,
        cssCodeSplit: false,
        sourcemap: false,
        rollupOptions: {
            output: {
                entryFileNames: "assets/app.js",
                chunkFileNames: "assets/[name]-[hash].js",
                assetFileNames: (assetInfo) => {
                    const names = assetInfo.names ?? [];
                    if(names.some((name) => name.endsWith(".css"))) {
                        return "assets/styles.css";
                    }
                    return "assets/[name]-[hash][extname]";
                },
            },
        },
    },
});

import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(rootDir, "src", "web");
const outDir = path.resolve(rootDir, "dist", "web");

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

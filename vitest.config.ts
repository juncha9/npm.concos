import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        setupFiles: ["tests/setup.ts"],
        // many tests start real processes and wait for them; one worker per core starves them
        maxWorkers: "40%",
        testTimeout: 15000,
    },
});

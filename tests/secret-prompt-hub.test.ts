import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventBus } from "../src/modules/server/event-bus";
import { SecretPromptHub } from "../src/modules/secrets";
import { removeDirectory } from "./remove-directory";

const tempDirs: string[] = [];

function makeWorkspace(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "concos-prompt-hub-"));
    tempDirs.push(dir);
    return dir;
}

afterEach(async () => {
    for(const dir of tempDirs.splice(0)) {
        await removeDirectory(dir);
    }
});

describe("SecretPromptHub", () => {
    it("uses web_ui mode without extra port, opens browser only when no WS client is connected, and triggers onSaved", async () => {
        const root = makeWorkspace();
        const eventBus = new EventBus();
        const events: string[] = [];
        eventBus.subscribe((event) => events.push(event.kind));

        let connectedClients = false;
        const openWebUi = vi.fn(async () => ({ opened: true, url: "http://127.0.0.1:4321/#secrets" }));
        const onSaved = vi.fn();
        const writtenValues: string[] = [];

        const hub = new SecretPromptHub({
            eventBus,
            isWebUiActive: () => true,
            hasConnectedWebClients: () => connectedClients,
            openWebUi,
            onSaved,
        });

        // No WS clients -> openWebUi called once
        const first = await hub.request({
            workspacePath: root,
            agentId: "agt_1",
            agentName: "AK:A 개발02",
            file: ".env",
            key: "API_KEY",
            onSubmit: async (value) => {
                writtenValues.push(value);
            },
        });
        expect(first.mode).toBe("web_ui");
        expect(first.opened).toBe(true);
        expect(openWebUi).toHaveBeenCalledTimes(1);

        // Deduplicates by (workspacePath, file, key); with WS client connected, does not reopen browser
        connectedClients = true;
        const replaced = await hub.request({
            workspacePath: root,
            agentId: "agt_1",
            agentName: "AK:A 개발02",
            file: ".env",
            key: "API_KEY",
            onSubmit: async (value) => {
                writtenValues.push(`v2:${value}`);
            },
        });
        expect(replaced.id).not.toBe(first.id);
        expect(openWebUi).toHaveBeenCalledTimes(1);
        expect(hub.listPending()).toHaveLength(1);
        expect(hub.listPending()[0].id).toBe(replaced.id);

        // Submit saves through replaced callback, clears pending, emits secrets event, calls onSaved
        const result = await hub.submit(replaced.id, "my-real-secret-value");
        expect(result).toEqual({
            saved: true,
            id: replaced.id,
            file: ".env",
            key: "API_KEY",
            agentId: "agt_1",
        });
        expect(writtenValues).toEqual(["v2:my-real-secret-value"]);
        expect(hub.listPending()).toEqual([]);
        expect(onSaved).toHaveBeenCalledTimes(1);
        expect(onSaved.mock.calls[0][0]).toMatchObject({
            id: replaced.id,
            agentId: "agt_1",
            file: ".env",
            key: "API_KEY",
        });
        expect(events.filter((kind) => kind === "secrets").length).toBeGreaterThanOrEqual(3);

        await hub.close();
    });

    it("never leaks secret values on submit failure in thrown error, listPending, or EventBus", async () => {
        const root = makeWorkspace();
        const eventBus = new EventBus();
        const emittedPayloads: unknown[] = [];
        eventBus.subscribe((event) => emittedPayloads.push(event));

        const hub = new SecretPromptHub({
            eventBus,
            isWebUiActive: () => true,
            hasConnectedWebClients: () => true,
        });

        const secretValue = "ULTRA-SECRET-DO-NOT-LEAK-999";
        const req = await hub.request({
            workspacePath: root,
            agentId: "agt_2",
            agentName: "worker",
            file: ".env",
            key: "PRIVATE_TOKEN",
            onSubmit: async (value) => {
                throw new Error(`disk write error with ${value}`);
            },
        });

        let caughtMessage = "";
        try {
            await hub.submit(req.id, secretValue);
        }
        catch(error) {
            caughtMessage = error instanceof Error ? error.message : String(error);
        }

        expect(caughtMessage).not.toBe("");
        expect(caughtMessage).not.toContain(secretValue);
        const pending = hub.listPending();
        expect(pending).toHaveLength(1);
        expect(pending[0].failed).toBe(true);
        expect(pending[0].error).not.toContain(secretValue);
        expect(JSON.stringify(pending)).not.toContain(secretValue);
        expect(JSON.stringify(emittedPayloads)).not.toContain(secretValue);

        expect(await hub.dismiss(req.id)).toBe(true);
        expect(hub.listPending()).toEqual([]);
        await hub.close();
    });

    it("starts ephemeral_fallback listener when Web UI is OFF and shuts it down once queue empties", async () => {
        const root = makeWorkspace();
        const onSaved = vi.fn();
        const saved: string[] = [];

        const hub = new SecretPromptHub({
            isWebUiActive: () => false,
            openFallbackBrowser: async () => false,
            onSaved,
        });

        const req = await hub.request({
            workspacePath: root,
            agentId: "agt_3",
            agentName: "worker-3",
            file: ".env",
            key: "FALLBACK_KEY",
            onSubmit: async (value) => {
                saved.push(value);
            },
        });
        expect(req.mode).toBe("ephemeral_fallback");
        expect(req.opened).toBe(false);
        expect(req.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?t=/);

        // Listener is live right now
        const pageResponse = await fetch(req.url!);
        expect(pageResponse.status).toBe(200);
        const html = await pageResponse.text();
        expect(html).toContain("FALLBACK_KEY");

        // Submitting via hub.submit saves value, triggers onSaved, and closes the ephemeral listener
        await hub.submit(req.id, "ephemeral-secret");
        expect(saved).toEqual(["ephemeral-secret"]);
        expect(onSaved).toHaveBeenCalledTimes(1);
        expect(hub.listPending()).toEqual([]);

        // Ephemeral listener should now be closed
        await expect(fetch(req.url!)).rejects.toThrow();

        await hub.close();
    });
});

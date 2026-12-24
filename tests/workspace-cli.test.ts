import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runMenu } from "../src/modules/cli/menu";
import { Prompter } from "../src/modules/cli/prompter";
import { showWorkspaceSettings, workspaceMenuHint } from "../src/modules/cli/workspace-screen";
import { startServerDaemon } from "../src/modules/server/daemon";
import type { ServerDaemon } from "../src/modules/server/daemon";
import { loadSettings, saveSettings } from "../src/modules/server/settings";
import { DEFAULT_SETTINGS } from "../src/modules/server/contracts";
import { removeDirectory } from "./remove-directory";

let rootTemp: string;
let dataDir: string;
let workspaceDir: string;
let daemon: ServerDaemon | null = null;

beforeEach(() => {
    rootTemp = fs.mkdtempSync(path.join(os.tmpdir(), "concos-ws-cli-"));
    dataDir = path.join(rootTemp, "data");
    workspaceDir = path.join(rootTemp, "demo-app");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(workspaceDir, { recursive: true });
    vi.stubEnv("CONCOS_HOME", dataDir);
    vi.stubEnv("CODEX_HOME", path.join(rootTemp, "user", ".codex"));
});

afterEach(async () => {
    if(daemon != null) {
        await daemon.close().catch(() => undefined);
        daemon = null;
    }
    vi.unstubAllEnvs();
    await removeDirectory(rootTemp);
});

async function runWorkspaceScreen(answers: string): Promise<string> {
    const input = Readable.from([answers]);
    const output = new PassThrough();
    let written = "";
    output.on("data", (chunk) => { written += chunk.toString("utf8"); });
    const prompter = new Prompter(input, output);
    try {
        await showWorkspaceSettings(prompter, {
            dataDirectory: dataDir,
            workspacePath: workspaceDir,
            input: input,
            output: output,
        });
    }
    finally {
        prompter.close();
    }
    return written;
}

describe("CLI Workspaces & Modules screen", () => {
    it("formats workspaceMenuHint from settings and pending secret count", () => {
        expect(workspaceMenuHint(dataDir)).toEqual({ hint: "Docs On · Secrets On" });
        saveSettings(dataDir, {
            ...DEFAULT_SETTINGS,
            modules: { docs: { enabled: false }, secrets: { enabled: true } },
        });
        expect(workspaceMenuHint(dataDir, 2)).toEqual({
            hint: "Docs Off · Secrets On",
            hintWarning: "2 pending secrets",
        });
    });

    it("diagnoses workspace conventions, toggles modules, and adds/removes a docs folder with check preview", async () => {
        const siblingDocs = path.join(rootTemp, "demo-app.docs");
        const extraDocs = path.join(rootTemp, "extra-guides");
        fs.mkdirSync(siblingDocs, { recursive: true });
        fs.mkdirSync(extraDocs, { recursive: true });
        fs.writeFileSync(path.join(extraDocs, "spec.md"), "# Spec\n\nHello.\n", "utf8");
        fs.mkdirSync(path.join(workspaceDir, ".git"), { recursive: true });
        fs.mkdirSync(path.join(workspaceDir, ".creds"), { recursive: true });
        fs.writeFileSync(path.join(workspaceDir, ".env"), "TOKEN=abc\n", "utf8");

        // Toggle docs off, add extraDocs as workspace docs, then back
        const addOutput = await runWorkspaceScreen(`docs\nadd\nworkspace\n${extraDocs}\nextra_guides\ny\nback\n`);
        expect(addOutput).toContain("demo-app");
        expect(addOutput).toContain(".creds");
        expect(addOutput).toContain(".env");
        expect(addOutput).toContain("Warning:");
        expect(addOutput).toContain("1 file");

        const afterAdd = loadSettings(dataDir);
        expect(afterAdd.modules.docs.enabled).toBe(false);
        expect(afterAdd.workspaces.some((ws) => ws.docs?.some((doc) => doc.name == "extra_guides"))).toBe(true);

        // Remove the configured docs folder
        await runWorkspaceScreen("remove\n1\ny\nback\n");
        const afterRemove = loadSettings(dataDir);
        expect(afterRemove.workspaces.every((ws) => (ws.docs ?? []).length == 0)).toBe(true);
    });

    it("handles pending secrets via IPC without ever echoing the plaintext secret to terminal output", async () => {
        daemon = await startServerDaemon({ dataDirectory: dataDir, openFallbackBrowser: async () => false });
        let savedSecret: string | null = null;
        await daemon.secretPromptHub.request({
            workspacePath: workspaceDir,
            agentId: null,
            agentName: "Dev01",
            file: ".env",
            key: "STRIPE_SECRET_KEY",
            onSubmit: async (value) => {
                savedSecret = value;
            },
        });

        const secretPlaintext = "sk_live_never_echo_99887766";
        const output = await runWorkspaceScreen(`pending\n1\nenter\n${secretPlaintext}\n\nback\n`);

        expect(savedSecret).toBe(secretPlaintext);
        expect(output).toContain("Saved secret to .env (STRIPE_SECRET_KEY).");
        // Hard security invariant: secret value must NEVER appear in terminal output!
        expect(output).not.toContain(secretPlaintext);
        expect(daemon.secretPromptHub.listPending()).toHaveLength(0);
    });

    it("keeps Workspaces & Modules after Runtime in the main menu without shifting existing shortcuts", async () => {
        const input = Readable.from(["quit\n"]);
        const output = new PassThrough();
        let written = "";
        output.on("data", (chunk) => { written += chunk.toString("utf8"); });
        await runMenu({ input, output, home: path.join(rootTemp, "user"), selfUpdate: false });

        const runtimeIndex = written.indexOf("Runtime");
        const workspacesIndex = written.indexOf("Workspaces & Modules");
        const quitIndex = written.indexOf("Quit");
        expect(runtimeIndex).toBeGreaterThan(-1);
        expect(workspacesIndex).toBeGreaterThan(runtimeIndex);
        expect(quitIndex).toBeGreaterThan(workspacesIndex);
    });
});

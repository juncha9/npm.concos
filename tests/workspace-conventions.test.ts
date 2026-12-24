import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../src/modules/server/contracts";
import type { ConcosSettings } from "../src/modules/server/contracts";
import {
    checkEntryName,
    defaultEntryName,
    discoverWorkspaceDocs,
    inspectWorkspace,
    isForbiddenDocsFolder,
    readConcosJson,
} from "../src/modules/workspace/conventions";
import { removeDirectory } from "./remove-directory";

let rootTemp: string;
let workspaceDir: string;

beforeEach(() => {
    rootTemp = fs.mkdtempSync(path.join(os.tmpdir(), "concos-ws-conv-"));
    workspaceDir = path.join(rootTemp, "my-app");
    fs.mkdirSync(workspaceDir, { recursive: true });
});

afterEach(async () => {
    await removeDirectory(rootTemp);
});

function makeSettings(overrides: Partial<ConcosSettings> = {}): ConcosSettings {
    return {
        ...DEFAULT_SETTINGS,
        ...overrides,
    };
}

describe("workspace conventions", () => {
    it("discovers docs in priority order (auto-sibling -> auto-child -> concos-json -> workspace -> shared) and deduplicates by realpath", () => {
        const siblingDocs = path.join(rootTemp, "my-app.docs");
        const childBeta = path.join(workspaceDir, "beta.docs");
        const childAlpha = path.join(workspaceDir, "alpha.docs");
        const concosExtra = path.join(workspaceDir, "guides", "spec");
        const workspaceExtra = path.join(rootTemp, "ws-extra");
        const sharedDocs = path.join(rootTemp, "shared-kb");
        for(const dir of [siblingDocs, childBeta, childAlpha, concosExtra, workspaceExtra, sharedDocs]) {
            fs.mkdirSync(dir, { recursive: true });
        }

        // .concos.json includes both a new folder and a duplicate of siblingDocs
        fs.writeFileSync(
            path.join(workspaceDir, ".concos.json"),
            JSON.stringify({
                docs: {
                    folders: [
                        { name: "spec", path: "./guides/spec", exclude: ["drafts"], maxBytes: 12000 },
                        { name: "dup_sibling", path: "../my-app.docs" },
                    ],
                    exclude: ["tmp"],
                },
            }),
            "utf8",
        );

        const settings = makeSettings({
            workspaces: [{
                workspacePath: workspaceDir,
                docs: [
                    { name: "ws_extra", root: workspaceExtra },
                    { name: "dup_alpha", root: childAlpha },
                ],
            }],
            sharedDocs: [
                { name: "company_kb", root: sharedDocs },
            ],
        });

        const discovered = discoverWorkspaceDocs(workspaceDir, settings);
        expect(discovered.map((d) => ({ name: d.name, source: d.source }))).toEqual([
            { name: "my_app", source: "auto-sibling" },
            { name: "alpha", source: "auto-child" },
            { name: "beta", source: "auto-child" },
            { name: "spec", source: "concos-json" },
            { name: "ws_extra", source: "workspace" },
            { name: "company_kb", source: "shared" },
        ]);
        expect(discovered.find((d) => d.name == "spec")?.maxBytes).toBe(12000);
        expect(discovered.find((d) => d.name == "spec")?.exclude).toEqual(["tmp", "drafts"]);
    });

    it("enforces security invariants: rejects home dir, drive root, dot folders (.creds/.credentials/.git), and symlinks to dot folders", () => {
        const credsDir = path.join(workspaceDir, ".creds");
        const credentialsDir = path.join(workspaceDir, ".credentials");
        const gitDir = path.join(workspaceDir, ".git");
        const hiddenDocs = path.join(workspaceDir, ".hidden.docs");
        for(const dir of [credsDir, credentialsDir, gitDir, hiddenDocs]) {
            fs.mkdirSync(dir, { recursive: true });
        }

        expect(isForbiddenDocsFolder(os.homedir())).toBe(true);
        expect(isForbiddenDocsFolder(path.parse(workspaceDir).root)).toBe(true);
        expect(isForbiddenDocsFolder(credsDir)).toBe(true);
        expect(isForbiddenDocsFolder(credentialsDir)).toBe(true);
        expect(isForbiddenDocsFolder(gitDir)).toBe(true);
        expect(isForbiddenDocsFolder(hiddenDocs)).toBe(true);

        // Symlink / junction pointing to .creds must also be rejected
        const symlinkToCreds = path.join(workspaceDir, "innocent.docs");
        fs.symlinkSync(credsDir, symlinkToCreds, process.platform == "win32" ? "junction" : "dir");
        expect(isForbiddenDocsFolder(symlinkToCreds)).toBe(true);

        // Even if explicitly listed in .concos.json and settings.sharedDocs, none are allowed
        fs.writeFileSync(
            path.join(workspaceDir, ".concos.json"),
            JSON.stringify({
                docs: {
                    folders: [
                        { name: "leak1", path: "./.creds" },
                        { name: "leak2", path: "./innocent.docs" },
                    ],
                },
            }),
            "utf8",
        );

        const settings = makeSettings({
            sharedDocs: [
                { name: "home_dir", root: os.homedir() },
                { name: "drive_root", root: path.parse(workspaceDir).root },
                { name: "creds_root", root: credsDir },
            ],
        });

        expect(discoverWorkspaceDocs(workspaceDir, settings)).toEqual([]);
    });

    it("inspects .creds and .env presence and reports .gitignore coverage warnings", () => {
        fs.mkdirSync(path.join(workspaceDir, ".creds"), { recursive: true });
        fs.writeFileSync(path.join(workspaceDir, ".env"), "SECRET=abc\n", "utf8");

        // Not in a git repository (a folder that only holds projects) -> nothing can be committed
        expect(inspectWorkspace(workspaceDir, makeSettings()).secrets.gitignoreWarnings).toEqual([]);
        fs.mkdirSync(path.join(workspaceDir, ".git"));

        // No .gitignore at all -> warns for both
        const withoutIgnore = inspectWorkspace(workspaceDir, makeSettings());
        expect(withoutIgnore.secrets.hasCredsDir).toBe(true);
        expect(withoutIgnore.secrets.hasEnvFile).toBe(true);
        expect(withoutIgnore.secrets.gitignoreWarnings).toHaveLength(2);

        // .gitignore covers .creds/ only -> warns only for .env
        fs.writeFileSync(path.join(workspaceDir, ".gitignore"), "node_modules/\n.creds/\n", "utf8");
        const partialIgnore = inspectWorkspace(workspaceDir, makeSettings());
        expect(partialIgnore.secrets.gitignoreWarnings).toHaveLength(1);
        expect(partialIgnore.secrets.gitignoreWarnings[0]).toContain(".env");

        // .gitignore covers both -> 0 warnings
        fs.writeFileSync(path.join(workspaceDir, ".gitignore"), "node_modules/\n.creds/\n.env\n.env.*\n", "utf8");
        const fullIgnore = inspectWorkspace(workspaceDir, makeSettings());
        expect(fullIgnore.secrets.gitignoreWarnings).toEqual([]);

        // A folder inside the repository -> the .gitignore at its root counts
        const inner = path.join(workspaceDir, "packages", "api");
        fs.mkdirSync(inner, { recursive: true });
        fs.writeFileSync(path.join(inner, ".env"), "SECRET=abc\n", "utf8");
        expect(inspectWorkspace(inner, makeSettings()).secrets.gitignoreWarnings).toEqual([]);
    });

    it("validates and normalizes entry names and reports invalid .concos.json cleanly", () => {
        expect(checkEntryName("valid_name_1")).toBeNull();
        expect(checkEntryName("1starts_with_digit")).not.toBeNull();
        expect(checkEntryName("UpperCase")).not.toBeNull();
        expect(defaultEntryName(path.join(rootTemp, "My-Project.docs"), [])).toBe("my_project");
        expect(defaultEntryName(path.join(rootTemp, "My-Project.docs"), ["my_project"])).toBe("my_project_2");

        fs.writeFileSync(path.join(workspaceDir, ".concos.json"), "{ invalid json", "utf8");
        const bad = readConcosJson(workspaceDir);
        expect(bad.exists).toBe(true);
        expect(bad.config).toBeNull();
        expect(bad.error).toContain("Invalid .concos.json");
    });
});

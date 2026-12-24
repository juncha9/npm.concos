import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDocsTools, DOCS_INSTRUCTIONS } from "../src/modules/docs/docs-tools";
import { WorkspaceDocsManager } from "../src/modules/docs/workspace-docs";
import { checkArguments } from "../src/modules/mcp/tool-schema";
import { DEFAULT_SETTINGS } from "../src/modules/server/contracts";
import type { ConcosSettings } from "../src/modules/server/contracts";
import { removeDirectory } from "./remove-directory";

let rootTemp: string;
let dataDir: string;
let workspaceDir: string;
let manager: WorkspaceDocsManager;

beforeEach(() => {
    rootTemp = fs.mkdtempSync(path.join(os.tmpdir(), "concos-docs-mod-"));
    dataDir = path.join(rootTemp, "data");
    workspaceDir = path.join(rootTemp, "demo-proj");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(workspaceDir, { recursive: true });
    manager = new WorkspaceDocsManager(dataDir);
});

afterEach(async () => {
    manager.close();
    await removeDirectory(rootTemp);
});

function writeDoc(baseDir: string, relPath: string, content: string): void {
    const full = path.join(baseDir, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
}

function makeSettings(overrides: Partial<ConcosSettings> = {}): ConcosSettings {
    return {
        ...DEFAULT_SETTINGS,
        ...overrides,
    };
}

describe("docs module (WorkspaceDocsManager + 5 fixed MCP tools)", () => {
    it("supports single-library auto-selection for docs_list, docs_outline, docs_read, docs_search, docs_changes", () => {
        const siblingDocs = path.join(rootTemp, "demo-proj.docs");
        writeDoc(siblingDocs, "guide/intro.md", [
            "# Architecture Overview",
            "",
            "This document explains the portless IPC single-server design.",
            "",
            "## Endpoints",
            "",
            "| Name | Target |",
            "| --- | --- |",
            "| win32 | Named Pipe |",
            "| posix | Unix Socket |",
            "",
        ].join("\n"));

        const bundle = createDocsTools({
            manager: manager,
            resolveWorkspace: () => workspaceDir,
            getSettings: () => makeSettings(),
        });

        expect(bundle.tools.map((t) => t.name)).toEqual([
            "docs_list",
            "docs_outline",
            "docs_read",
            "docs_search",
            "docs_changes",
        ]);
        expect(DOCS_INSTRUCTIONS).toContain("docs_list");

        // Validate schema with concos's built-in checkArguments (no zod!)
        const listSchema = bundle.tools.find((t) => t.name == "docs_list")!.inputSchema;
        expect(checkArguments(listSchema, {}).ok).toBe(true);

        // 1. docs_list auto-selects the single library
        const listRes = bundle.runners.get("docs_list")!({});
        expect(listRes.isError).not.toBe(true);
        expect(listRes.content[0].text).toContain("guide/");
        expect(listRes.content[0].text).toContain("intro.md");

        // 2. docs_outline supports path alias
        const outlineRes = bundle.runners.get("docs_outline")!({ path: "guide/intro.md" });
        expect(outlineRes.isError).not.toBe(true);
        expect(outlineRes.content[0].text).toContain("Endpoints");

        // 3. docs_read reads section and table row
        const readSection = bundle.runners.get("docs_read")!({ ref: "guide/intro.md#Endpoints" });
        expect(readSection.isError).not.toBe(true);
        expect(readSection.content[0].text).toContain("Named Pipe");

        const readRow = bundle.runners.get("docs_read")!({ ref: "guide/intro.md#Endpoints?row=posix" });
        expect(readRow.isError).not.toBe(true);
        expect(readRow.content[0].text).toContain("Unix Socket");

        // 4. docs_search finds matching block (supports q alias)
        const searchRes = bundle.runners.get("docs_search")!({ q: "portless IPC" });
        expect(searchRes.isError).not.toBe(true);
        expect(searchRes.content[0].text).toContain("guide/intro.md");

        // 5. docs_changes detects edits made after initial index
        const beforeEdit = new Date(Date.now() - 1000).toISOString();
        writeDoc(siblingDocs, "guide/intro.md", [
            "# Architecture Overview",
            "",
            "Updated portless IPC single-server design with Rust shim.",
            "",
            "## Endpoints",
            "",
            "| Name | Target |",
            "| --- | --- |",
            "| win32 | Named Pipe |",
            "| posix | Unix Socket |",
            "",
        ].join("\n"));
        // Bump mtime slightly so filesystem cache detects change within the same ms
        const future = new Date(Date.now() + 2000);
        fs.utimesSync(path.join(siblingDocs, "guide/intro.md"), future, future);

        const changesRes = bundle.runners.get("docs_changes")!({ since: beforeEdit });
        expect(changesRes.isError).not.toBe(true);
        expect(changesRes.content[0].text).toContain("guide/intro.md");

        // Manager caches Library + HistoryStore across calls
        expect(manager.cachedCount).toBe(1);
    });

    it("handles multiple libraries: library index on docs_list, cross-library docs_search, unique file auto-resolve, and ambiguity error", () => {
        const siblingDocs = path.join(rootTemp, "demo-proj.docs");
        const childDocs = path.join(workspaceDir, "api.docs");
        writeDoc(siblingDocs, "unique-sibling.md", "# Sibling Only\n\nAlpha keyword here.\n");
        writeDoc(siblingDocs, "shared-name.md", "# Shared Sibling\n\nFrom sibling.\n");
        writeDoc(childDocs, "unique-api.md", "# API Only\n\nAlpha keyword in API.\n");
        writeDoc(childDocs, "shared-name.md", "# Shared API\n\nFrom API.\n");

        const bundle = createDocsTools({
            manager: manager,
            resolveWorkspace: () => workspaceDir,
            getSettings: () => makeSettings(),
        });

        // docs_list without library lists both libraries
        const indexRes = bundle.runners.get("docs_list")!({});
        expect(indexRes.isError).not.toBe(true);
        expect(indexRes.content[0].text).toContain("demo_proj");
        expect(indexRes.content[0].text).toContain("api");

        // docs_search without library searches across BOTH libraries
        const searchRes = bundle.runners.get("docs_search")!({ query: "Alpha keyword" });
        expect(searchRes.isError).not.toBe(true);
        expect(searchRes.content[0].text).toContain("[demo_proj]");
        expect(searchRes.content[0].text).toContain("[api]");

        // docs_read without library auto-resolves unique file
        const uniqueRead = bundle.runners.get("docs_read")!({ ref: "unique-api.md" });
        expect(uniqueRead.isError).not.toBe(true);
        expect(uniqueRead.content[0].text).toContain("API Only");

        // docs_read without library on ambiguous file asks user to specify library
        const ambiguousRead = bundle.runners.get("docs_read")!({ ref: "shared-name.md" });
        expect(ambiguousRead.isError).toBe(true);
        expect(ambiguousRead.content[0].text).toContain("Pass library");

        // Passing library explicitly resolves ambiguity cleanly
        const explicitRead = bundle.runners.get("docs_read")!({ ref: "shared-name.md", library: "api" });
        expect(explicitRead.isError).not.toBe(true);
        expect(explicitRead.content[0].text).toContain("From API.");
    });

    it("checks folder stats via WorkspaceDocsManager.checkFolder and excludes dot-folders inside docs", () => {
        const docsDir = path.join(rootTemp, "demo-proj.docs");
        writeDoc(docsDir, "a.md", "# A\n\nHello.\n");
        writeDoc(docsDir, ".creds/secret.md", "# Secret\n\nTOP_SECRET=123\n");
        writeDoc(docsDir, "node_modules/pkg/readme.md", "# Ignored\n");

        const checked = manager.checkFolder(docsDir);
        expect(checked.ok).toBe(true);
        if(checked.ok == true) {
            expect(checked.files).toBe(1);
            expect(checked.largest[0].path).toBe("a.md");
        }
    });
});

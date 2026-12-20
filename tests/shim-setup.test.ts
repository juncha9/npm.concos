import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
    applySetup,
    inspectSetup,
    planHooks,
    planSetup,
    planUnregister,
    planUpdate,
    resolveHooksPath,
    resolveMcpPath,
} from "../src/modules/cli/setup";
import {
    isConcosShimBinary,
    resolveNativeShim,
    SHIM_TARGETS,
} from "../src/modules/cli/shim-resolver";
import {
    readRuntimeInfo,
    writeRuntimeInfo,
    writeServerPid,
} from "../src/modules/server/lifecycle";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

function touchFile(filePath: string, content = "shim-binary"): string {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, "utf8");
    return filePath;
}

afterEach(() => {
    vi.unstubAllEnvs();
    for(const dir of tempDirs.splice(0)) {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

describe("shim-resolver priority and fallback", () => {
    it("follows exact priority: NO_NATIVE_SHIM > CONCOS_SHIM_BIN > optionalDependencies > local release > dist/bin > null", () => {
        const root = makeTempDir("concos-shim-resolver-");
        const binaryName = "concos-shim.exe";
        const explicitBin = touchFile(path.join(root, "explicit", binaryName));
        const optionalBin = touchFile(path.join(root, "node_modules", "concos-mcp-shim-win32-x64", "bin", binaryName));
        const releaseBin = touchFile(path.join(root, "shim", "target", "release", binaryName));
        const distBin = touchFile(path.join(root, "dist", "bin", binaryName));

        // (1) CONCOS_NO_NATIVE_SHIM=1 forces Node fallback even when all binaries exist.
        expect(resolveNativeShim({
            env: { CONCOS_NO_NATIVE_SHIM: "1", CONCOS_SHIM_BIN: explicitBin },
            platform: "win32",
            arch: "x64",
            packageRoot: root,
        })).toBeNull();

        // (2) CONCOS_SHIM_BIN overrides optionalDependencies and local builds.
        expect(resolveNativeShim({
            env: { CONCOS_SHIM_BIN: explicitBin },
            platform: "win32",
            arch: "x64",
            packageRoot: root,
        })).toBe(path.resolve(explicitBin));

        // (3) optionalDependencies package wins over local builds.
        expect(resolveNativeShim({
            env: {},
            platform: "win32",
            arch: "x64",
            packageRoot: root,
        })).toBe(path.resolve(optionalBin));

        // (4) shim/target/release wins over dist/bin once optional package is absent.
        fs.rmSync(optionalBin);
        expect(resolveNativeShim({
            env: {},
            platform: "win32",
            arch: "x64",
            packageRoot: root,
        })).toBe(path.resolve(releaseBin));

        // (5) dist/bin is used when shim/target/release is absent.
        fs.rmSync(releaseBin);
        expect(resolveNativeShim({
            env: {},
            platform: "win32",
            arch: "x64",
            packageRoot: root,
        })).toBe(path.resolve(distBin));

        // (6) Returns null when no shim binary exists.
        fs.rmSync(distBin);
        expect(resolveNativeShim({
            env: {},
            platform: "win32",
            arch: "x64",
            packageRoot: root,
        })).toBeNull();
    });

    it("recognizes concos-shim and concos-shim.exe binary names", () => {
        expect(isConcosShimBinary("/usr/local/bin/concos-shim")).toBe(true);
        expect(isConcosShimBinary("C:\\Users\\dev\\bin\\concos-shim.exe")).toBe(true);
        expect(isConcosShimBinary("C:\\nvm4w\\nodejs\\node.exe")).toBe(false);
    });
});

describe("setup.ts native shim registration, upgrade detection, and safe unregister", () => {
    it("registers native shim for MCP and Claude hooks, upgrades Node registration, and unregisters safely", () => {
        const root = makeTempDir("concos-shim-setup-");
        const home = path.join(root, "home");
        const dataDir = path.join(root, "data");
        const binaryName = process.platform === "win32" ? "concos-shim.exe" : "concos-shim";
        const shimPath = touchFile(path.join(root, "bin", binaryName));
        const fakeCliPath = touchFile(path.join(root, "concos-mcp", "dist", "cli.js"), "// cli");
        fs.mkdirSync(home, { recursive: true });

        vi.stubEnv("CONCOS_HOME", dataDir);
        vi.stubEnv("CONCOS_NO_NATIVE_SHIM", "");
        vi.stubEnv("CONCOS_SHIM_BIN", shimPath);

        // Seed an existing Node-based concos registration alongside another MCP server.
        const mcpPath = resolveMcpPath({ host: "claude", home });
        const hooksPath = resolveHooksPath({ host: "claude", home });
        fs.mkdirSync(path.dirname(mcpPath), { recursive: true });
        fs.mkdirSync(path.dirname(hooksPath), { recursive: true });
        fs.writeFileSync(mcpPath, JSON.stringify({
            mcpServers: {
                other: { command: "other-mcp", args: ["--flag"] },
                concos: { command: process.execPath, args: ["--max-semi-space-size=1", fakeCliPath, "mcp"] },
            },
        }, null, 2));
        fs.writeFileSync(hooksPath, JSON.stringify({
            hooks: {
                SessionStart: [
                    { hooks: [{ type: "command", command: "other-hook" }] },
                    { hooks: [{ type: "command", command: process.execPath, args: ["--max-semi-space-size=1", fakeCliPath, "hook", "session-start", "--host", "claude"] }] },
                ],
            },
        }, null, 2));

        // Recognizes existing Node registration and reports Update available toward native shim.
        expect(inspectSetup({ host: "claude", home }).registered).toBe(true);
        const updateChanges = planUpdate({ host: "claude", home });
        expect(updateChanges.length).toBeGreaterThan(0);

        applySetup(updateChanges);

        const updatedMcp = JSON.parse(fs.readFileSync(mcpPath, "utf8"));
        expect(updatedMcp.mcpServers.other).toEqual({ command: "other-mcp", args: ["--flag"] });
        expect(updatedMcp.mcpServers.concos).toEqual({ command: shimPath, args: ["mcp"] });

        const updatedHooks = JSON.parse(fs.readFileSync(hooksPath, "utf8"));
        const sessionStartCommands = updatedHooks.hooks.SessionStart.flatMap((group: { hooks: { command: string; args?: string[] }[] }) => group.hooks);
        expect(sessionStartCommands.some((item: { command: string }) => item.command === "other-hook")).toBe(true);
        expect(sessionStartCommands.some((item: { command: string; args?: string[] }) =>
            item.command === shimPath && JSON.stringify(item.args) === JSON.stringify(["hook", "session-start", "--host", "claude"])
        )).toBe(true);

        // runtime.json was written atomically by applySetup.
        const runtime = readRuntimeInfo(dataDir);
        expect(runtime).not.toBeNull();
        expect(runtime?.nodePath).toBe(path.resolve(process.execPath));
        expect(runtime?.cliPath.endsWith(path.join("dist", "cli.js"))).toBe(true);

        // No further updates once switched to native shim.
        expect(planUpdate({ host: "claude", home })).toEqual([]);

        // Unregister removes concos native shim MCP + hooks while preserving other servers/hooks.
        const removalChanges = planUnregister({ host: "claude", home });
        expect(removalChanges.length).toBeGreaterThan(0);
        applySetup(removalChanges);

        const afterRemoveMcp = JSON.parse(fs.readFileSync(mcpPath, "utf8"));
        expect(afterRemoveMcp.mcpServers.concos).toBeUndefined();
        expect(afterRemoveMcp.mcpServers.other).toEqual({ command: "other-mcp", args: ["--flag"] });

        const afterRemoveHooks = JSON.parse(fs.readFileSync(hooksPath, "utf8"));
        const remainingCommands = afterRemoveHooks.hooks.SessionStart.flatMap((group: { hooks: { command: string }[] }) => group.hooks.map((h) => h.command));
        expect(remainingCommands).toEqual(["other-hook"]);
    });

    it("writes native shim on fresh planSetup + planHooks when CONCOS_SHIM_BIN is set", () => {
        const root = makeTempDir("concos-shim-fresh-");
        const home = path.join(root, "home");
        const dataDir = path.join(root, "data");
        const binaryName = process.platform === "win32" ? "concos-shim.exe" : "concos-shim";
        const shimPath = touchFile(path.join(root, "bin", binaryName));
        fs.mkdirSync(home, { recursive: true });

        vi.stubEnv("CONCOS_HOME", dataDir);
        vi.stubEnv("CONCOS_NO_NATIVE_SHIM", "");
        vi.stubEnv("CONCOS_SHIM_BIN", shimPath);

        const mcpChanges = planSetup({ host: "claude", home });
        applySetup(mcpChanges);
        const hookChanges = planHooks({ host: "claude", home }, "on");
        applySetup(hookChanges);

        const mcpJson = JSON.parse(fs.readFileSync(resolveMcpPath({ host: "claude", home }), "utf8"));
        expect(mcpJson.mcpServers.concos).toEqual({ command: shimPath, args: ["mcp"] });
    });
});

describe("lifecycle runtime.json and shim package staging", () => {
    it("atomically writes and reads runtime.json via writeRuntimeInfo and writeServerPid", () => {
        const dataDir = makeTempDir("concos-runtime-json-");
        const written = writeRuntimeInfo(dataDir, { nodePath: process.execPath, cliPath: path.resolve("dist/cli.js") });
        expect(written).toEqual({ nodePath: path.resolve(process.execPath), cliPath: path.resolve("dist/cli.js") });
        expect(readRuntimeInfo(dataDir)).toEqual(written);

        const dataDir2 = makeTempDir("concos-runtime-pid-");
        writeServerPid(dataDir2, {
            pid: process.pid,
            version: "0.5.0",
            startedAt: "2026-12-19T00:00:00.000Z",
            endpoint: "\\\\.\\pipe\\concos-test",
        });
        const fromPid = readRuntimeInfo(dataDir2);
        expect(fromPid?.nodePath).toBe(path.resolve(process.execPath));
        expect(fromPid?.cliPath).toBe(path.resolve("dist/cli.js"));
    });

    it("keeps all 6 optionalDependencies package manifests on the shim's own version (shim/Cargo.toml) and stages artifacts", () => {
        const rootManifest = JSON.parse(fs.readFileSync(path.resolve("package.json"), "utf8"));
        const shimVersion = /^version\s*=\s*"([^"]+)"/m.exec(fs.readFileSync(path.resolve("shim/Cargo.toml"), "utf8"))?.[1];
        expect(shimVersion).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
        for(const target of SHIM_TARGETS) {
            expect(rootManifest.optionalDependencies[target.packageName]).toBe(shimVersion);
            const pkgPath = path.resolve("packages", `shim-${target.id}`, "package.json");
            const pkgManifest = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
            expect(pkgManifest.version).toBe(shimVersion);
            expect(pkgManifest.name).toBe(target.packageName);
            expect(pkgManifest.os).toEqual([target.platform]);
            expect(pkgManifest.cpu).toEqual([target.arch]);
            expect(pkgManifest.files).toEqual(["bin"]);
            expect(pkgManifest.license).toBe("AGPL-3.0-or-later");
        }

        // Test stage-shim-packages.mjs in an isolated temp workspace copy.
        const stageRoot = makeTempDir("concos-stage-test-");
        fs.copyFileSync(path.resolve("package.json"), path.join(stageRoot, "package.json"));
        const artifactsDir = path.join(stageRoot, "artifacts");
        for(const target of SHIM_TARGETS) {
            const pkgDir = path.join(stageRoot, "packages", `shim-${target.id}`);
            fs.mkdirSync(pkgDir, { recursive: true });
            fs.copyFileSync(path.resolve("packages", `shim-${target.id}`, "package.json"), path.join(pkgDir, "package.json"));
            touchFile(path.join(artifactsDir, `concos-shim-${target.id}`, target.binaryName), `binary-${target.id}`);
        }

        const output = execFileSync(
            process.execPath,
            [path.resolve("scripts/stage-shim-packages.mjs"), "--root", stageRoot, "--artifacts", artifactsDir],
            { encoding: "utf8" },
        );
        expect(output).toContain("concos-mcp-shim-win32-x64");
        expect(output).toContain("concos-mcp-shim-linux-arm64");
        for(const target of SHIM_TARGETS) {
            const stagedBinary = path.join(stageRoot, "packages", `shim-${target.id}`, "bin", target.binaryName);
            expect(fs.readFileSync(stagedBinary, "utf8")).toBe(`binary-${target.id}`);
        }
    });
});

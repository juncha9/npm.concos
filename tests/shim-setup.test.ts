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
    installedShimPath,
    isConcosShimBinary,
    pruneStaleShimCopies,
    resolveNativeShim,
    SHIM_PACKAGE_NAME,
    SHIM_TARGETS,
    syncInstalledShim,
} from "../src/modules/cli/shim-resolver";
import {
    readRuntimeInfo,
    writeRuntimeInfo,
    writeServerPid,
} from "../src/modules/server/lifecycle";
import { runPostinstall } from "../src/postinstall";
import { removeDirectory } from "./remove-directory";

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

afterEach(async () => {
    vi.unstubAllEnvs();
    for(const dir of tempDirs.splice(0)) {
        await removeDirectory(dir);
    }
});

describe("shim-resolver priority and fallback", () => {
    it("follows exact priority: NO_NATIVE_SHIM > CONCOS_SHIM_BIN > optionalDependencies > local release > dist/bin > null", () => {
        const root = makeTempDir("concos-shim-resolver-");
        const binaryName = "concos-shim.exe";
        const explicitBin = touchFile(path.join(root, "explicit", binaryName));
        const optionalBin = touchFile(path.join(root, "node_modules", "concos-mcp-shim", "bin", "win32-x64", binaryName));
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

    it("copies native shim into <CONCOS_HOME>/bin, skips identical bytes, replaces updated binaries, and prunes stale .old copies", () => {
        const root = makeTempDir("concos-shim-sync-");
        const dataDir = path.join(root, "data");
        const platform = process.platform;
        const arch = process.arch;
        const targetSpec = SHIM_TARGETS.find((item) => item.platform === platform && item.arch === arch);
        if(targetSpec == null) {
            return;
        }
        const sourceBinary = touchFile(
            path.join(root, "node_modules", SHIM_PACKAGE_NAME, "bin", targetSpec.id, targetSpec.binaryName),
            "shim-v1-bytes",
        );

        // 1) Initial sync copies binary into <dataDir>/bin/concos-shim(.exe)
        const first = syncInstalledShim(dataDir, { env: {}, packageRoot: root, platform, arch });
        expect(first).toEqual({
            path: installedShimPath(dataDir, platform),
            source: path.resolve(sourceBinary),
            updated: true,
        });
        expect(fs.readFileSync(first!.path, "utf8")).toBe("shim-v1-bytes");

        // 2) Identical bytes are a no-op
        const second = syncInstalledShim(dataDir, { env: {}, packageRoot: root, platform, arch });
        expect(second?.updated).toBe(false);

        // 3) Updated binary replaces target cleanly (renaming old on Windows and removing if unlocked)
        fs.writeFileSync(sourceBinary, "shim-v2-bytes-longer", "utf8");
        const third = syncInstalledShim(dataDir, { env: {}, packageRoot: root, platform, arch });
        expect(third?.updated).toBe(true);
        expect(fs.readFileSync(third!.path, "utf8")).toBe("shim-v2-bytes-longer");

        // 4) Stale .old-* / .tmp-* copies left behind by previously running sessions are pruned
        const ext = platform === "win32" ? ".exe" : "";
        const staleOld = touchFile(path.join(dataDir, "bin", `concos-shim.old-2026-01-01${ext}`), "old");
        const staleTmp = touchFile(path.join(dataDir, "bin", `concos-shim.tmp-1234${ext}`), "tmp");
        expect(pruneStaleShimCopies(dataDir)).toBe(2);
        expect(fs.existsSync(staleOld)).toBe(false);
        expect(fs.existsSync(staleTmp)).toBe(false);
        expect(fs.existsSync(third!.path)).toBe(true);
    });

    it("detects an old node_modules shim path as updateAvailable and migrates it to <CONCOS_HOME>/bin on applySetup", () => {
        const root = makeTempDir("concos-shim-migrate-");
        const home = path.join(root, "home");
        const dataDir = path.join(root, "data");
        const cliScript = touchFile(path.join(root, "concos-mcp", "dist", "cli.js"), "// cli");
        const targetSpec = SHIM_TARGETS.find((item) => item.platform === process.platform && item.arch === process.arch);
        if(targetSpec == null) {
            return;
        }
        const pkgShim = touchFile(
            path.join(root, "concos-mcp", "node_modules", SHIM_PACKAGE_NAME, "bin", targetSpec.id, targetSpec.binaryName),
            "packaged-shim-bytes",
        );
        const mcpPath = resolveMcpPath({ host: "claude", home });
        fs.mkdirSync(path.dirname(mcpPath), { recursive: true });
        fs.writeFileSync(mcpPath, JSON.stringify({
            mcpServers: { concos: { command: pkgShim, args: ["mcp"] } },
        }, null, 2), "utf8");

        const originalArgv1 = process.argv[1];
        process.argv[1] = cliScript;
        vi.stubEnv("CONCOS_HOME", dataDir);
        vi.stubEnv("CONCOS_NO_NATIVE_SHIM", "");
        vi.stubEnv("CONCOS_SHIM_BIN", "");
        try {
            const expectedStaged = installedShimPath(dataDir);
            // Preview must NOT write the staged binary yet
            expect(inspectSetup({ host: "claude", home }).registered).toBe(true);
            const changes = planUpdate({ host: "claude", home });
            expect(changes).toHaveLength(1);
            expect(fs.existsSync(expectedStaged)).toBe(false);

            // applySetup stages the binary and rewrites client config to <CONCOS_HOME>/bin
            applySetup(changes);
            expect(fs.existsSync(expectedStaged)).toBe(true);
            expect(fs.readFileSync(expectedStaged, "utf8")).toBe("packaged-shim-bytes");
            const updatedMcp = JSON.parse(fs.readFileSync(mcpPath, "utf8"));
            expect(updatedMcp.mcpServers.concos).toEqual({ command: expectedStaged, args: ["mcp"] });
            expect(planUpdate({ host: "claude", home })).toEqual([]);
        }
        finally {
            process.argv[1] = originalArgv1;
        }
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

    it("keeps the shim package on the shim's own version (shim/Cargo.toml) and stages artifacts", () => {
        const rootManifest = JSON.parse(fs.readFileSync(path.resolve("package.json"), "utf8"));
        const shimVersion = /^version\s*=\s*"([^"]+)"/m.exec(fs.readFileSync(path.resolve("shim/Cargo.toml"), "utf8"))?.[1];
        expect(shimVersion).toMatch(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
        const pkgManifest = JSON.parse(fs.readFileSync(path.resolve("packages/shim/package.json"), "utf8"));
        expect(pkgManifest.name).toBe(SHIM_PACKAGE_NAME);
        expect(pkgManifest.version).toBe(shimVersion);
        expect(rootManifest.optionalDependencies[SHIM_PACKAGE_NAME]).toBe(shimVersion);
        expect(pkgManifest.files).toEqual(["bin"]);
        expect(pkgManifest.license).toBe("AGPL-3.0-or-later");

        // Test stage-shim-packages.mjs in an isolated temp workspace copy.
        const stageRoot = makeTempDir("concos-stage-test-");
        fs.copyFileSync(path.resolve("package.json"), path.join(stageRoot, "package.json"));
        fs.mkdirSync(path.join(stageRoot, "packages/shim"), { recursive: true });
        fs.copyFileSync(path.resolve("packages/shim/package.json"), path.join(stageRoot, "packages/shim/package.json"));
        const artifactsDir = path.join(stageRoot, "artifacts");
        for(const target of SHIM_TARGETS) {
            touchFile(path.join(artifactsDir, `concos-shim-${target.id}`, target.binaryName), `binary-${target.id}`);
        }

        const output = execFileSync(
            process.execPath,
            [path.resolve("scripts/stage-shim-packages.mjs"), "--root", stageRoot, "--artifacts", artifactsDir],
            { encoding: "utf8" },
        );
        expect(output).toContain("win32-x64");
        expect(output).toContain("linux-arm64");
        for(const target of SHIM_TARGETS) {
            const stagedBinary = path.join(stageRoot, "packages/shim/bin", target.id, target.binaryName);
            expect(fs.readFileSync(stagedBinary, "utf8")).toBe(`binary-${target.id}`);
        }
    });

    it("syncs staged shim and runtime.json during global postinstall and skips dev/local/_npx installs", () => {
        const targetSpec = SHIM_TARGETS.find((item) => item.platform === process.platform && item.arch === process.arch);
        if(targetSpec == null) {
            return;
        }

        // 1) Global install layout: <prefix>/node_modules/concos-mcp + <prefix>/concos(.cmd)
        const globalRoot = makeTempDir("concos-postinstall-global-");
        const dataDir = path.join(globalRoot, "data");
        const globalPkgRoot = path.join(globalRoot, "prefix", "node_modules", "concos-mcp");
        const globalCli = touchFile(path.join(globalPkgRoot, "dist", "cli.js"), "// global cli");
        touchFile(path.join(globalRoot, "prefix", "concos.cmd"), "@echo off");
        touchFile(path.join(globalRoot, "prefix", "concos"), "#!/bin/sh");
        const globalShim = touchFile(
            path.join(globalPkgRoot, "node_modules", SHIM_PACKAGE_NAME, "bin", targetSpec.id, targetSpec.binaryName),
            "global-shim-v1",
        );

        const first = runPostinstall({
            packageRoot: globalPkgRoot,
            dataDirectory: dataDir,
            env: { CONCOS_HOME: dataDir },
        });
        expect(first).toEqual({
            ran: true,
            reason: "synced",
            shimPath: installedShimPath(dataDir),
            shimUpdated: true,
        });
        expect(fs.readFileSync(installedShimPath(dataDir), "utf8")).toBe("global-shim-v1");
        expect(readRuntimeInfo(dataDir)?.cliPath).toBe(path.resolve(globalCli));

        // 2) Upgrade with a new shim binary replaces staged shim in place
        fs.writeFileSync(globalShim, "global-shim-v2", "utf8");
        const second = runPostinstall({
            packageRoot: globalPkgRoot,
            dataDirectory: dataDir,
            env: { CONCOS_HOME: dataDir },
        });
        expect(second.ran).toBe(true);
        expect(second.shimUpdated).toBe(true);
        expect(fs.readFileSync(installedShimPath(dataDir), "utf8")).toBe("global-shim-v2");

        // 3) Dev checkout, project-local install, and _npx cache are skipped without touching dataDir
        const skippedDataDir = path.join(globalRoot, "skipped-data");
        const devPkgRoot = path.join(globalRoot, "npm.concos");
        touchFile(path.join(devPkgRoot, "dist", "cli.js"), "// dev cli");
        expect(runPostinstall({ packageRoot: devPkgRoot, dataDirectory: skippedDataDir, env: {} }).reason).toBe("skipped_non_global");

        const localPkgRoot = path.join(globalRoot, "project", "node_modules", "concos-mcp");
        touchFile(path.join(localPkgRoot, "dist", "cli.js"), "// local cli");
        touchFile(path.join(globalRoot, "project", "node_modules", ".bin", "concos"), "#!/bin/sh");
        expect(runPostinstall({ packageRoot: localPkgRoot, dataDirectory: skippedDataDir, env: {} }).reason).toBe("skipped_non_global");

        const npxPkgRoot = path.join(globalRoot, "_npx", "abc", "node_modules", "concos-mcp");
        touchFile(path.join(npxPkgRoot, "dist", "cli.js"), "// npx cli");
        expect(runPostinstall({ packageRoot: npxPkgRoot, dataDirectory: skippedDataDir, env: { npm_config_global: "true" } }).reason).toBe("skipped_non_global");

        expect(fs.existsSync(skippedDataDir)).toBe(false);
    });
});

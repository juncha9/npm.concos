import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SHIM_TARGETS } from "../src/modules/cli/shim-resolver";
// @ts-expect-error ESM helper script without .d.ts
import { findShimBinary, packShimTarballs, readTarEntryMode } from "../scripts/publish-release.mjs";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
}

function writeFakeRepo(rootDir: string): void {
    fs.copyFileSync(path.resolve("package.json"), path.join(rootDir, "package.json"));
    for(const target of SHIM_TARGETS) {
        const packageDir = path.join(rootDir, "packages", `shim-${target.id}`);
        fs.mkdirSync(packageDir, { recursive: true });
        fs.copyFileSync(
            path.resolve("packages", `shim-${target.id}`, "package.json"),
            path.join(packageDir, "package.json"),
        );
    }
}

afterEach(() => {
    while(tempDirs.length > 0) {
        const dir = tempDirs.pop();
        if(dir != null) {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
});

describe("publish-release shim packing and POSIX 0755 mode patching", () => {
    it("packs all 6 shims from staged-shim-packages layout and guarantees 0755 on POSIX binaries", () => {
        const repoDir = makeTempDir("concos-pub-repo-");
        const shimsDir = makeTempDir("concos-pub-shims-");
        const workDir = makeTempDir("concos-pub-work-");

        writeFakeRepo(repoDir);

        for(const target of SHIM_TARGETS) {
            const binaryPath = path.join(shimsDir, `shim-${target.id}`, "bin", target.binaryName);
            fs.mkdirSync(path.dirname(binaryPath), { recursive: true });
            fs.writeFileSync(binaryPath, `fake-binary-${target.id}`, "utf8");
        }

        const prepared = packShimTarballs({
            rootDirectory: repoDir,
            shimsDirectory: shimsDir,
            workDirectory: workDir,
        });

        expect(prepared.shims).toHaveLength(SHIM_TARGETS.length);
        for(const item of prepared.shims) {
            expect(fs.existsSync(item.tarballPath)).toBe(true);
            expect(item.bytes).toBeGreaterThan(0);
            if(item.posixExecutable == true) {
                expect(item.binaryModeOctal).toBe("0755");
                const verifiedMode = readTarEntryMode(item.tarballPath, "package/bin/concos-shim");
                expect(verifiedMode).toBe(0o755);
            }
            // Repo packages/ directory must remain untouched (no binaries written inside repo)
            const repoBinDir = path.join(repoDir, "packages", `shim-${item.id}`, "bin");
            expect(fs.existsSync(repoBinDir)).toBe(false);
        }
    });

    it("fails clearly when any required shim binary is missing", () => {
        const repoDir = makeTempDir("concos-pub-missing-repo-");
        const shimsDir = makeTempDir("concos-pub-missing-shims-");
        const workDir = makeTempDir("concos-pub-missing-work-");

        writeFakeRepo(repoDir);

        // Provide only win32-x64 and omit the other 5 targets
        const onlyBinary = path.join(shimsDir, "shim-win32-x64", "bin", "concos-shim.exe");
        fs.mkdirSync(path.dirname(onlyBinary), { recursive: true });
        fs.writeFileSync(onlyBinary, "fake-win32-x64", "utf8");

        expect(() => {
            packShimTarballs({
                rootDirectory: repoDir,
                shimsDirectory: shimsDir,
                workDirectory: workDir,
            });
        }).toThrow(/Missing shim binaries.*darwin-arm64/);
    });

    it("resolves both staged-shim-packages and raw concos-shim-<id> artifact layouts", () => {
        const rawDir = makeTempDir("concos-pub-raw-");
        const rawBinary = path.join(rawDir, "concos-shim-linux-x64", "concos-shim");
        fs.mkdirSync(path.dirname(rawBinary), { recursive: true });
        fs.writeFileSync(rawBinary, "elf-bytes", "utf8");

        const found = findShimBinary(rawDir, {
            id: "linux-x64",
            packageDir: "shim-linux-x64",
            rustTarget: "x86_64-unknown-linux-gnu",
            binaryName: "concos-shim",
        });
        expect(found).toBe(rawBinary);
    });
});

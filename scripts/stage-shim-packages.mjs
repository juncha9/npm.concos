import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SHIM_PACKAGES = [
    { id: "win32-x64", packageDir: "shim-win32-x64", packageName: "concos-mcp-shim-win32-x64", rustTarget: "x86_64-pc-windows-msvc", binaryName: "concos-shim.exe", posixExecutable: false },
    { id: "win32-arm64", packageDir: "shim-win32-arm64", packageName: "concos-mcp-shim-win32-arm64", rustTarget: "aarch64-pc-windows-msvc", binaryName: "concos-shim.exe", posixExecutable: false },
    { id: "darwin-arm64", packageDir: "shim-darwin-arm64", packageName: "concos-mcp-shim-darwin-arm64", rustTarget: "aarch64-apple-darwin", binaryName: "concos-shim", posixExecutable: true },
    { id: "darwin-x64", packageDir: "shim-darwin-x64", packageName: "concos-mcp-shim-darwin-x64", rustTarget: "x86_64-apple-darwin", binaryName: "concos-shim", posixExecutable: true },
    { id: "linux-x64", packageDir: "shim-linux-x64", packageName: "concos-mcp-shim-linux-x64", rustTarget: "x86_64-unknown-linux-gnu", binaryName: "concos-shim", posixExecutable: true },
    { id: "linux-arm64", packageDir: "shim-linux-arm64", packageName: "concos-mcp-shim-linux-arm64", rustTarget: "aarch64-unknown-linux-gnu", binaryName: "concos-shim", posixExecutable: true },
];

function findArtifactBinary(artifactsDir, spec) {
    const extension = spec.binaryName.endsWith(".exe") ? ".exe" : "";
    const candidates = [
        path.join(artifactsDir, spec.id, spec.binaryName),
        path.join(artifactsDir, `concos-shim-${spec.id}`, spec.binaryName),
        path.join(artifactsDir, spec.rustTarget, "release", spec.binaryName),
        path.join(artifactsDir, spec.rustTarget, spec.binaryName),
        path.join(artifactsDir, `concos-shim-${spec.id}${extension}`),
    ];
    for(const candidate of candidates) {
        try {
            const stat = fs.statSync(candidate);
            if(stat.isFile() == true && stat.size > 0) {
                return candidate;
            }
        }
        catch {
            // try next layout
        }
    }
    return null;
}

export function stageShimPackages(options) {
    const rootDir = path.resolve(options.rootDir ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
    const artifactsDir = path.resolve(options.artifactsDir);
    const requestedIds = options.targets != null && options.targets.length > 0 ? new Set(options.targets) : null;
    const selected = requestedIds == null
        ? SHIM_PACKAGES
        : SHIM_PACKAGES.filter((spec) => requestedIds.has(spec.id) == true);

    if(selected.length === 0) {
        throw new Error(`No matching shim targets requested: ${[...(requestedIds ?? [])].join(", ")}`);
    }

    const rootManifestPath = path.join(rootDir, "package.json");
    const rootManifest = JSON.parse(fs.readFileSync(rootManifestPath, "utf8"));
    // The shim's own version (shim/Cargo.toml), separate from the root package's version.
    let targetVersion = null;
    if(options.syncVersion == true) {
        const cargoManifest = fs.readFileSync(path.join(rootDir, "shim", "Cargo.toml"), "utf8");
        targetVersion = /^version\s*=\s*"([^"]+)"/m.exec(cargoManifest)?.[1] ?? null;
        if(targetVersion == null) {
            throw new Error("shim/Cargo.toml has no version to sync the shim packages to.");
        }
    }

    const staged = [];
    const missing = [];

    for(const spec of selected) {
        const packageRoot = path.join(rootDir, "packages", spec.packageDir);
        const manifestPath = path.join(packageRoot, "package.json");
        if(fs.existsSync(manifestPath) == false) {
            throw new Error(`Missing shim package manifest: ${manifestPath}`);
        }
        const sourceBinary = findArtifactBinary(artifactsDir, spec);
        if(sourceBinary == null) {
            missing.push(spec.id);
            continue;
        }
        const destinationDir = path.join(packageRoot, "bin");
        const destinationBinary = path.join(destinationDir, spec.binaryName);
        fs.mkdirSync(destinationDir, { recursive: true });
        fs.copyFileSync(sourceBinary, destinationBinary);
        if(spec.posixExecutable == true && process.platform !== "win32") {
            fs.chmodSync(destinationBinary, 0o755);
        }

        const stat = fs.statSync(destinationBinary);
        if(stat.size <= 0) {
            throw new Error(`Staged shim binary is empty: ${destinationBinary}`);
        }

        if(targetVersion != null) {
            const pkgManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
            if(pkgManifest.version !== targetVersion) {
                pkgManifest.version = targetVersion;
                fs.writeFileSync(manifestPath, `${JSON.stringify(pkgManifest, null, 2)}\n`, "utf8");
            }
        }

        staged.push({
            id: spec.id,
            packageName: spec.packageName,
            source: sourceBinary,
            destination: destinationBinary,
            bytes: stat.size,
        });
    }

    if(targetVersion != null && rootManifest.optionalDependencies != null) {
        let changed = false;
        for(const spec of selected) {
            if(rootManifest.optionalDependencies[spec.packageName] !== targetVersion) {
                rootManifest.optionalDependencies[spec.packageName] = targetVersion;
                changed = true;
            }
        }
        if(changed == true) {
            fs.writeFileSync(rootManifestPath, `${JSON.stringify(rootManifest, null, 2)}\n`, "utf8");
        }
    }

    return { staged, missing };
}

function parseCliArguments(argv) {
    let artifactsDir = null;
    let rootDir = null;
    const targets = [];
    let syncVersion = false;

    for(let index = 0; index < argv.length; index += 1) {
        const arg = argv[index];
        if(arg === "--artifacts") {
            index += 1;
            artifactsDir = argv[index] ?? null;
        }
        else if(arg === "--root") {
            index += 1;
            rootDir = argv[index] ?? null;
        }
        else if(arg === "--target") {
            index += 1;
            if(argv[index] != null) {
                targets.push(argv[index]);
            }
        }
        else if(arg === "--sync-version") {
            syncVersion = true;
        }
        else {
            throw new Error(`Unknown argument: ${arg}`);
        }
    }

    if(artifactsDir == null || artifactsDir.trim() === "") {
        throw new Error("Usage: node scripts/stage-shim-packages.mjs --artifacts <dir> [--target <os-arch>] [--root <dir>] [--sync-version]");
    }

    return { artifactsDir, rootDir, targets, syncVersion };
}

if(process.argv[1] != null && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const parsed = parseCliArguments(process.argv.slice(2));
        const result = stageShimPackages(parsed);
        for(const item of result.staged) {
            process.stdout.write(`Staged ${item.packageName} (${item.bytes} bytes) -> ${item.destination}\n`);
        }
        if(result.missing.length > 0) {
            process.stderr.write(`Missing shim artifacts for targets: ${result.missing.join(", ")}\n`);
            process.exitCode = 1;
        }
    }
    catch(error) {
        process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
        process.exitCode = 1;
    }
}

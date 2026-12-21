import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface ShimTargetSpec {
    readonly id: string;
    readonly platform: NodeJS.Platform;
    readonly arch: string;
    readonly rustTarget: string;
    readonly binaryName: "concos-shim.exe" | "concos-shim";
}

/** One npm package holds every platform's binary, at `bin/<target id>/<binaryName>`. */
export const SHIM_PACKAGE_NAME = "concos-mcp-shim";

export const SHIM_TARGETS: readonly ShimTargetSpec[] = [
    { id: "win32-x64", platform: "win32", arch: "x64", rustTarget: "x86_64-pc-windows-msvc", binaryName: "concos-shim.exe" },
    { id: "win32-arm64", platform: "win32", arch: "arm64", rustTarget: "aarch64-pc-windows-msvc", binaryName: "concos-shim.exe" },
    { id: "darwin-arm64", platform: "darwin", arch: "arm64", rustTarget: "aarch64-apple-darwin", binaryName: "concos-shim" },
    { id: "darwin-x64", platform: "darwin", arch: "x64", rustTarget: "x86_64-apple-darwin", binaryName: "concos-shim" },
    { id: "linux-x64", platform: "linux", arch: "x64", rustTarget: "x86_64-unknown-linux-gnu", binaryName: "concos-shim" },
    { id: "linux-arm64", platform: "linux", arch: "arm64", rustTarget: "aarch64-unknown-linux-gnu", binaryName: "concos-shim" },
] as const;

export const NO_NATIVE_SHIM_ENV = "CONCOS_NO_NATIVE_SHIM";
export const SHIM_BIN_ENV = "CONCOS_SHIM_BIN";
const STALE_SHIM_PREFIX = "concos-shim.old-";
const TEMP_SHIM_PREFIX = "concos-shim.tmp-";
const SHIM_RENAME_RETRY_LIMIT_MS = 2000;
const SHIM_RENAME_RETRY_DELAY_MS = 25;

function renameWithRetry(fromPath: string, toPath: string): void {
    const deadline = performance.now() + SHIM_RENAME_RETRY_LIMIT_MS;
    const waitBuffer = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    let delay = SHIM_RENAME_RETRY_DELAY_MS;
    for(;;) {
        try {
            fs.renameSync(fromPath, toPath);
            return;
        }
        catch(error) {
            const remaining = deadline - performance.now();
            const code = (error as NodeJS.ErrnoException).code ?? "";
            if(["EPERM", "EACCES", "EBUSY"].includes(code) == false || remaining <= 0) {
                throw error;
            }
            Atomics.wait(waitBuffer, 0, 0, Math.min(delay, remaining));
            delay *= 2;
        }
    }
}

export function isConcosShimBinary(command: string): boolean {
    return /^concos-shim(\.exe)?$/i.test(path.basename(command));
}

function shimBinaryName(platform: NodeJS.Platform): "concos-shim.exe" | "concos-shim" {
    if(platform === "win32") {
        return "concos-shim.exe";
    }
    return "concos-shim";
}

/** Stable path under `<dataDirectory>/bin/` where clients run the copied native shim outside `node_modules`. */
export function installedShimPath(dataDirectory: string, platform: NodeJS.Platform = process.platform): string {
    return path.resolve(dataDirectory, "bin", shimBinaryName(platform));
}

function sha256File(filePath: string): string {
    const content = fs.readFileSync(filePath);
    return createHash("sha256").update(content).digest("hex");
}

function sameBinaryContent(leftPath: string, rightPath: string): boolean {
    try {
        const leftStat = fs.statSync(leftPath);
        const rightStat = fs.statSync(rightPath);
        if(leftStat.isFile() == false || rightStat.isFile() == false || leftStat.size !== rightStat.size) {
            return false;
        }
        return sha256File(leftPath) === sha256File(rightPath);
    }
    catch {
        return false;
    }
}

/** Removes unlocked `concos-shim.old-*` and orphaned `concos-shim.tmp-*` files in `<dataDirectory>/bin/`. */
export function pruneStaleShimCopies(dataDirectory: string): number {
    const binDirectory = path.resolve(dataDirectory, "bin");
    let entries: string[];
    try {
        entries = fs.readdirSync(binDirectory);
    }
    catch {
        return 0;
    }
    let removed = 0;
    for(const entry of entries) {
        if(entry.startsWith(STALE_SHIM_PREFIX) == false && entry.startsWith(TEMP_SHIM_PREFIX) == false) {
            continue;
        }
        try {
            fs.rmSync(path.join(binDirectory, entry), { force: true });
            removed += 1;
        }
        catch {
            // Still locked by a running session on Windows; a later pass cleans it up.
        }
    }
    return removed;
}

export interface SyncInstalledShimResult {
    path: string;
    source: string;
    updated: boolean;
}

/**
 * Copies the packaged native shim binary into `<dataDirectory>/bin/concos-shim(.exe)` so running
 * sessions never hold Windows `.exe` locks inside `node_modules`. When the binary changes while
 * older sessions are still running on Windows, renames the active file to `concos-shim.old-*`
 * before moving the new binary into place.
 */
export function syncInstalledShim(
    dataDirectory: string,
    options: ResolveNativeShimOptions = {},
): SyncInstalledShimResult | null {
    const source = resolveNativeShim(options);
    if(source == null) {
        return null;
    }
    const platform = options.platform ?? process.platform;
    const target = installedShimPath(dataDirectory, platform);
    const binDirectory = path.dirname(target);
    pruneStaleShimCopies(dataDirectory);

    if(path.resolve(source) === target) {
        return { path: target, source: source, updated: false };
    }
    if(isRegularFile(target) == true && sameBinaryContent(source, target) == true) {
        if(platform !== "win32") {
            try {
                fs.chmodSync(target, 0o755);
            }
            catch {
                // ignore permission tweak failure on read-only fs
            }
        }
        return { path: target, source: source, updated: false };
    }

    fs.mkdirSync(binDirectory, { recursive: true });
    let extension = "";
    if(platform === "win32") {
        extension = ".exe";
    }
    const tempPath = path.join(binDirectory, `${TEMP_SHIM_PREFIX}${randomUUID()}${extension}`);
    fs.copyFileSync(source, tempPath);
    if(platform !== "win32") {
        fs.chmodSync(tempPath, 0o755);
    }

    let movedOldPath: string | null = null;
    try {
        if(platform === "win32" && isRegularFile(target) == true) {
            const stamp = new Date().toISOString().replace(/[:.]/g, "-");
            const suffix = randomUUID().slice(0, 8);
            movedOldPath = path.join(binDirectory, `${STALE_SHIM_PREFIX}${stamp}-${suffix}${extension}`);
            renameWithRetry(target, movedOldPath);
        }
        renameWithRetry(tempPath, target);
    }
    catch(error) {
        try {
            fs.rmSync(tempPath, { force: true });
        }
        catch {
            // best-effort temp cleanup
        }
        if(movedOldPath != null && isRegularFile(target) == false) {
            try {
                fs.renameSync(movedOldPath, target);
            }
            catch {
                // leave movedOldPath in place if rollback fails
            }
        }
        throw error;
    }

    if(movedOldPath != null) {
        try {
            fs.rmSync(movedOldPath, { force: true });
        }
        catch {
            // Still in use by an existing session; pruneStaleShimCopies cleans it later.
        }
    }

    return { path: target, source: source, updated: true };
}

export function findShimTarget(platform: NodeJS.Platform = process.platform, arch: string = process.arch): ShimTargetSpec | null {
    for(const target of SHIM_TARGETS) {
        if(target.platform === platform && target.arch === arch) {
            return target;
        }
    }
    return null;
}

function isRegularFile(filePath: string): boolean {
    try {
        return fs.statSync(filePath).isFile() == true;
    }
    catch {
        return false;
    }
}

function resolveDefaultPackageRoot(): string {
    const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
    let candidate = currentDirectory;
    for(let depth = 0; depth < 6; depth += 1) {
        if(isRegularFile(path.join(candidate, "package.json")) == true) {
            return candidate;
        }
        const parent = path.dirname(candidate);
        if(parent === candidate) {
            break;
        }
        candidate = parent;
    }
    return process.cwd();
}

function resolveOptionalPackageBinary(target: ShimTargetSpec, packageRoot: string): string | null {
    const directCandidate = path.join(packageRoot, "node_modules", SHIM_PACKAGE_NAME, "bin", target.id, target.binaryName);
    if(isRegularFile(directCandidate) == true) {
        return path.resolve(directCandidate);
    }

    try {
        const requireFromRoot = createRequire(path.join(packageRoot, "package.json"));
        const manifestPath = requireFromRoot.resolve(`${SHIM_PACKAGE_NAME}/package.json`);
        const binaryPath = path.join(path.dirname(manifestPath), "bin", target.id, target.binaryName);
        if(isRegularFile(binaryPath) == true) {
            return path.resolve(binaryPath);
        }
    }
    catch {
        // optional dependency is not installed
    }
    return null;
}

export interface ResolveNativeShimOptions {
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    arch?: string;
    packageRoot?: string;
    optionalPackageDir?: string | null;
}

/**
 * Resolves the native `concos-shim` binary path following design §8.4:
 *  1) `CONCOS_NO_NATIVE_SHIM=1` -> null (Node fallback)
 *  2) `CONCOS_SHIM_BIN` when pointing to an existing file
 *  3) `optionalDependencies` package `concos-mcp-shim/bin/<platform>-<arch>/concos-shim(.exe)`
 *  4) Local build `shim/target/release/concos-shim(.exe)` or `dist/bin/concos-shim(.exe)`
 *  5) null (Node fallback)
 */
export function resolveNativeShim(options: ResolveNativeShimOptions = {}): string | null {
    const env = options.env ?? process.env;
    if(env[NO_NATIVE_SHIM_ENV] === "1") {
        return null;
    }

    const explicitPath = env[SHIM_BIN_ENV]?.trim();
    if(explicitPath != null && explicitPath !== "") {
        const resolvedExplicit = path.resolve(explicitPath);
        if(isRegularFile(resolvedExplicit) == true) {
            return resolvedExplicit;
        }
    }

    const platform = options.platform ?? process.platform;
    const arch = options.arch ?? process.arch;
    const target = findShimTarget(platform, arch);
    const binaryName = shimBinaryName(platform);
    const packageRoot = path.resolve(options.packageRoot ?? resolveDefaultPackageRoot());

    if(options.optionalPackageDir != null) {
        const injectedBinary = path.join(path.resolve(options.optionalPackageDir), "bin", binaryName);
        if(isRegularFile(injectedBinary) == true) {
            return injectedBinary;
        }
    }
    else if(target != null) {
        const optionalBinary = resolveOptionalPackageBinary(target, packageRoot);
        if(optionalBinary != null) {
            return optionalBinary;
        }
    }

    const localCandidates = [
        path.join(packageRoot, "shim", "target", "release", binaryName),
        path.join(packageRoot, "dist", "bin", binaryName),
    ];
    for(const candidate of localCandidates) {
        if(isRegularFile(candidate) == true) {
            return path.resolve(candidate);
        }
    }

    return null;
}

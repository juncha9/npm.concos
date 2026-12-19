import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

export interface ShimTargetSpec {
    readonly id: string;
    readonly platform: NodeJS.Platform;
    readonly arch: string;
    readonly packageName: string;
    readonly rustTarget: string;
    readonly binaryName: "concos-shim.exe" | "concos-shim";
}

export const SHIM_TARGETS: readonly ShimTargetSpec[] = [
    { id: "win32-x64", platform: "win32", arch: "x64", packageName: "concos-mcp-shim-win32-x64", rustTarget: "x86_64-pc-windows-msvc", binaryName: "concos-shim.exe" },
    { id: "win32-arm64", platform: "win32", arch: "arm64", packageName: "concos-mcp-shim-win32-arm64", rustTarget: "aarch64-pc-windows-msvc", binaryName: "concos-shim.exe" },
    { id: "darwin-arm64", platform: "darwin", arch: "arm64", packageName: "concos-mcp-shim-darwin-arm64", rustTarget: "aarch64-apple-darwin", binaryName: "concos-shim" },
    { id: "darwin-x64", platform: "darwin", arch: "x64", packageName: "concos-mcp-shim-darwin-x64", rustTarget: "x86_64-apple-darwin", binaryName: "concos-shim" },
    { id: "linux-x64", platform: "linux", arch: "x64", packageName: "concos-mcp-shim-linux-x64", rustTarget: "x86_64-unknown-linux-gnu", binaryName: "concos-shim" },
    { id: "linux-arm64", platform: "linux", arch: "arm64", packageName: "concos-mcp-shim-linux-arm64", rustTarget: "aarch64-unknown-linux-gnu", binaryName: "concos-shim" },
] as const;

export const NO_NATIVE_SHIM_ENV = "CONCOS_NO_NATIVE_SHIM";
export const SHIM_BIN_ENV = "CONCOS_SHIM_BIN";

export function isConcosShimBinary(command: string): boolean {
    return /^concos-shim(\.exe)?$/i.test(path.basename(command));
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
    const directCandidate = path.join(packageRoot, "node_modules", target.packageName, "bin", target.binaryName);
    if(isRegularFile(directCandidate) == true) {
        return path.resolve(directCandidate);
    }

    try {
        const requireFromRoot = createRequire(path.join(packageRoot, "package.json"));
        const manifestPath = requireFromRoot.resolve(`${target.packageName}/package.json`);
        const binaryPath = path.join(path.dirname(manifestPath), "bin", target.binaryName);
        if(isRegularFile(binaryPath) == true) {
            return path.resolve(binaryPath);
        }
    }
    catch {
        // optional dependency is not installed for this platform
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
 *  3) `optionalDependencies` package `concos-mcp-shim-<platform>-<arch>/bin/concos-shim(.exe)`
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
    const binaryName = platform === "win32" ? "concos-shim.exe" : "concos-shim";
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

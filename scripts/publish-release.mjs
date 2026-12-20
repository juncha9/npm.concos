import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { SHIM_PACKAGES } from "./stage-shim-packages.mjs";

const TAR_BLOCK_SIZE = 512;
const TAR_NAME_OFFSET = 0;
const TAR_NAME_LENGTH = 100;
const TAR_MODE_OFFSET = 100;
const TAR_MODE_LENGTH = 8;
const TAR_SIZE_OFFSET = 124;
const TAR_SIZE_LENGTH = 12;
const TAR_CHECKSUM_OFFSET = 148;
const TAR_CHECKSUM_LENGTH = 8;
const TAR_TYPEFLAG_OFFSET = 156;
const TAR_MAGIC_OFFSET = 257;
const TAR_MAGIC_LENGTH = 5;
const TAR_PREFIX_OFFSET = 345;
const TAR_PREFIX_LENGTH = 155;
const TAR_EXECUTABLE_MODE = 0o755;
const TAR_EXECUTABLE_MODE_OCTAL = "0000755\0";

function isZeroBlock(buffer, offset) {
    const end = offset + TAR_BLOCK_SIZE;
    for(let index = offset; index < end; index += 1) {
        if(buffer[index] !== 0) {
            return false;
        }
    }
    return true;
}

function readNullTerminatedAscii(buffer, offset, length) {
    let end = offset;
    const limit = offset + length;
    while(end < limit && buffer[end] !== 0) {
        end += 1;
    }
    return buffer.subarray(offset, end).toString("utf8");
}

function readTarEntryName(buffer, offset) {
    const rawName = readNullTerminatedAscii(buffer, offset + TAR_NAME_OFFSET, TAR_NAME_LENGTH);
    const magic = buffer.subarray(offset + TAR_MAGIC_OFFSET, offset + TAR_MAGIC_OFFSET + TAR_MAGIC_LENGTH).toString("ascii");
    let combined = rawName;
    if(magic === "ustar") {
        const prefix = readNullTerminatedAscii(buffer, offset + TAR_PREFIX_OFFSET, TAR_PREFIX_LENGTH);
        if(prefix.length > 0) {
            combined = `${prefix}/${rawName}`;
        }
    }
    if(combined.startsWith("./") == true) {
        return combined.slice(2);
    }
    return combined;
}

function readTarEntrySize(buffer, offset) {
    const firstByte = buffer[offset + TAR_SIZE_OFFSET];
    if((firstByte & 0x80) !== 0) {
        let size = firstByte & 0x7f;
        for(let index = 1; index < TAR_SIZE_LENGTH; index += 1) {
            size = size * 256 + buffer[offset + TAR_SIZE_OFFSET + index];
        }
        return size;
    }
    const octalText = readNullTerminatedAscii(buffer, offset + TAR_SIZE_OFFSET, TAR_SIZE_LENGTH).trim();
    if(octalText === "") {
        return 0;
    }
    const parsed = Number.parseInt(octalText, 8);
    if(Number.isNaN(parsed) == true) {
        throw new Error(`Invalid tar entry size field: ${octalText}`);
    }
    return parsed;
}

function computeTarHeaderChecksum(buffer, offset) {
    let sum = 0;
    const checksumEnd = TAR_CHECKSUM_OFFSET + TAR_CHECKSUM_LENGTH;
    for(let index = 0; index < TAR_BLOCK_SIZE; index += 1) {
        if(index >= TAR_CHECKSUM_OFFSET && index < checksumEnd) {
            sum += 0x20;
        }
        else {
            sum += buffer[offset + index];
        }
    }
    return sum;
}

export function readTarEntryMode(tarballPath, targetEntryPath) {
    const compressed = fs.readFileSync(tarballPath);
    const tarBuffer = zlib.gunzipSync(compressed);
    let offset = 0;

    while(offset + TAR_BLOCK_SIZE <= tarBuffer.length) {
        if(isZeroBlock(tarBuffer, offset) == true) {
            break;
        }
        const entryName = readTarEntryName(tarBuffer, offset);
        const entrySize = readTarEntrySize(tarBuffer, offset);
        const typeFlag = String.fromCharCode(tarBuffer[offset + TAR_TYPEFLAG_OFFSET]);
        const isRegularFile = typeFlag === "0" || typeFlag === "\0";

        if(isRegularFile == true && entryName === targetEntryPath) {
            const modeText = readNullTerminatedAscii(tarBuffer, offset + TAR_MODE_OFFSET, TAR_MODE_LENGTH).trim();
            return Number.parseInt(modeText, 8);
        }

        const dataBlocks = Math.ceil(entrySize / TAR_BLOCK_SIZE);
        offset += TAR_BLOCK_SIZE + dataBlocks * TAR_BLOCK_SIZE;
    }

    return null;
}

export function patchTarballExecutableMode(tarballPath, targetEntryPath) {
    const compressed = fs.readFileSync(tarballPath);
    const tarBuffer = Buffer.from(zlib.gunzipSync(compressed));
    let offset = 0;
    let patchedCount = 0;

    while(offset + TAR_BLOCK_SIZE <= tarBuffer.length) {
        if(isZeroBlock(tarBuffer, offset) == true) {
            break;
        }
        const entryName = readTarEntryName(tarBuffer, offset);
        const entrySize = readTarEntrySize(tarBuffer, offset);
        const typeFlag = String.fromCharCode(tarBuffer[offset + TAR_TYPEFLAG_OFFSET]);
        const isRegularFile = typeFlag === "0" || typeFlag === "\0";

        if(isRegularFile == true && entryName === targetEntryPath) {
            tarBuffer.write(TAR_EXECUTABLE_MODE_OCTAL, offset + TAR_MODE_OFFSET, TAR_MODE_LENGTH, "ascii");
            const checksum = computeTarHeaderChecksum(tarBuffer, offset);
            const checksumField = `${checksum.toString(8).padStart(6, "0")}\0 `;
            tarBuffer.write(checksumField, offset + TAR_CHECKSUM_OFFSET, TAR_CHECKSUM_LENGTH, "ascii");
            patchedCount += 1;
        }

        const dataBlocks = Math.ceil(entrySize / TAR_BLOCK_SIZE);
        offset += TAR_BLOCK_SIZE + dataBlocks * TAR_BLOCK_SIZE;
    }

    if(patchedCount === 0) {
        throw new Error(`Executable entry not found in tarball: ${targetEntryPath} (${tarballPath})`);
    }

    const repacked = zlib.gzipSync(tarBuffer, { level: 9 });
    fs.writeFileSync(tarballPath, repacked);

    const verifiedMode = readTarEntryMode(tarballPath, targetEntryPath);
    if(verifiedMode !== TAR_EXECUTABLE_MODE) {
        throw new Error(`Tarball mode verification failed for ${targetEntryPath}: expected 0755, got ${verifiedMode}`);
    }
    return verifiedMode;
}

export function findShimBinary(shimsDirectory, spec) {
    let extension = "";
    if(spec.binaryName.endsWith(".exe") == true) {
        extension = ".exe";
    }
    const candidates = [
        path.join(shimsDirectory, spec.packageDir, "bin", spec.binaryName),
        path.join(shimsDirectory, "packages", spec.packageDir, "bin", spec.binaryName),
        path.join(shimsDirectory, spec.id, spec.binaryName),
        path.join(shimsDirectory, `concos-shim-${spec.id}`, spec.binaryName),
        path.join(shimsDirectory, spec.rustTarget, "release", spec.binaryName),
        path.join(shimsDirectory, spec.rustTarget, spec.binaryName),
        path.join(shimsDirectory, `concos-shim-${spec.id}${extension}`),
    ];

    for(const candidate of candidates) {
        try {
            const stat = fs.statSync(candidate);
            if(stat.isFile() == true && stat.size > 0) {
                return candidate;
            }
        }
        catch {
            // Candidate path absent; continue to next layout
        }
    }
    return null;
}

function resolveWindowsNpmCliPath() {
    const nodeDirectory = path.dirname(process.execPath);
    const bundledNpmCli = path.join(nodeDirectory, "node_modules", "npm", "bin", "npm-cli.js");
    if(fs.existsSync(bundledNpmCli) == true) {
        return bundledNpmCli;
    }
    return null;
}

function runNpm(npmArguments, options) {
    const stdio = options.stdio ?? "pipe";
    const cwd = options.cwd;

    if(process.platform === "win32") {
        const npmCliPath = resolveWindowsNpmCliPath();
        if(npmCliPath != null) {
            // Invoke npm-cli.js through node directly to avoid cmd.exe quoting issues and EINVAL on Node 22+
            const result = spawnSync(process.execPath, [npmCliPath, ...npmArguments], {
                cwd,
                stdio,
                encoding: "utf8",
            });
            return result;
        }
        const quotedArguments = npmArguments.map((argument) => {
            if(argument.includes(" ") == true) {
                return `"${argument}"`;
            }
            return argument;
        });
        const result = spawnSync("npm.cmd", quotedArguments, {
            cwd,
            stdio,
            encoding: "utf8",
            shell: true,
        });
        return result;
    }

    const result = spawnSync("npm", npmArguments, {
        cwd,
        stdio,
        encoding: "utf8",
    });
    return result;
}

function packDirectoryToTarball(packageDirectory, destinationDirectory) {
    fs.mkdirSync(destinationDirectory, { recursive: true });
    const result = runNpm(["pack", "--pack-destination", destinationDirectory], {
        cwd: packageDirectory,
        stdio: "pipe",
    });
    if(result.status !== 0) {
        const detail = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.trim();
        throw new Error(`npm pack failed in ${packageDirectory}: ${detail}`);
    }

    const tarballs = fs.readdirSync(destinationDirectory).filter((entry) => entry.endsWith(".tgz") == true);
    if(tarballs.length !== 1) {
        throw new Error(`Expected exactly 1 tarball in ${destinationDirectory}, found ${tarballs.length}`);
    }
    return path.join(destinationDirectory, tarballs[0]);
}

function isVersionAlreadyPublished(packageName, version, cwd) {
    const result = runNpm(["view", `${packageName}@${version}`, "version"], {
        cwd,
        stdio: "pipe",
    });
    if(result.status !== 0) {
        return false;
    }
    const publishedVersion = (result.stdout ?? "").trim();
    return publishedVersion === version;
}

/**
 * The shim packages carry their own version, separate from the root package's.
 * All six manifests share it and the root pins exactly that version in optionalDependencies,
 * so a root release republishes the shims only when this version has changed.
 */
export function readShimVersion(rootDirectory) {
    const rootManifest = JSON.parse(fs.readFileSync(path.join(rootDirectory, "package.json"), "utf8"));
    const optionalDependencies = rootManifest.optionalDependencies ?? {};
    let shimVersion = null;

    for(const spec of SHIM_PACKAGES) {
        const manifestPath = path.join(rootDirectory, "packages", spec.packageDir, "package.json");
        if(fs.existsSync(manifestPath) == false) {
            throw new Error(`Missing shim manifest: ${manifestPath}`);
        }
        const shimManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        if(shimManifest.name !== spec.packageName) {
            throw new Error(`Shim manifest name mismatch in ${manifestPath}: expected ${spec.packageName}, got ${shimManifest.name}`);
        }
        if(shimVersion == null) {
            shimVersion = shimManifest.version;
        }
        if(shimManifest.version !== shimVersion) {
            throw new Error(`Shim version mismatch in ${manifestPath}: expected ${shimVersion}, got ${shimManifest.version}`);
        }
        if(optionalDependencies[spec.packageName] !== shimVersion) {
            throw new Error(`Root optionalDependencies mismatch for ${spec.packageName}: expected ${shimVersion}, got ${optionalDependencies[spec.packageName]}`);
        }
    }

    return shimVersion;
}

export function packShimTarballs(options) {
    const rootDirectory = path.resolve(options.rootDirectory);
    const shimsDirectory = path.resolve(options.shimsDirectory);
    const workDirectory = path.resolve(options.workDirectory);

    const targetVersion = readShimVersion(rootDirectory);

    const missingTargets = [];
    const resolvedBinaries = new Map();

    for(const spec of SHIM_PACKAGES) {
        const sourceBinary = findShimBinary(shimsDirectory, spec);
        if(sourceBinary == null) {
            missingTargets.push(spec.id);
        }
        else {
            resolvedBinaries.set(spec.id, sourceBinary);
        }
    }

    if(missingTargets.length > 0) {
        throw new Error(
            `Missing shim binaries in ${shimsDirectory}: ${missingTargets.join(", ")}. ` +
            "Download the 'staged-shim-packages' artifact from GitHub Actions (Build concos-shim) and pass its extracted folder with --shims <dir>.",
        );
    }

    const packedShims = [];
    for(const spec of SHIM_PACKAGES) {
        const stageDirectory = path.join(workDirectory, "stage", spec.packageDir);
        const stageBinDirectory = path.join(stageDirectory, "bin");
        fs.mkdirSync(stageBinDirectory, { recursive: true });

        const sourceManifestPath = path.join(rootDirectory, "packages", spec.packageDir, "package.json");
        fs.copyFileSync(sourceManifestPath, path.join(stageDirectory, "package.json"));

        const sourceBinary = resolvedBinaries.get(spec.id);
        const destinationBinary = path.join(stageBinDirectory, spec.binaryName);
        fs.copyFileSync(sourceBinary, destinationBinary);
        if(spec.posixExecutable == true && process.platform !== "win32") {
            fs.chmodSync(destinationBinary, TAR_EXECUTABLE_MODE);
        }

        const tarballDestination = path.join(workDirectory, "tarballs", spec.packageDir);
        const tarballPath = packDirectoryToTarball(stageDirectory, tarballDestination);

        let entryMode = null;
        if(spec.posixExecutable == true) {
            entryMode = patchTarballExecutableMode(tarballPath, `package/bin/${spec.binaryName}`);
        }
        else {
            entryMode = readTarEntryMode(tarballPath, `package/bin/${spec.binaryName}`);
        }

        let binaryModeOctal = null;
        if(entryMode != null) {
            binaryModeOctal = entryMode.toString(8).padStart(4, "0");
        }

        const tarballStat = fs.statSync(tarballPath);
        packedShims.push({
            id: spec.id,
            packageName: spec.packageName,
            version: targetVersion,
            tarballPath,
            bytes: tarballStat.size,
            binaryModeOctal,
            posixExecutable: spec.posixExecutable,
        });
    }

    return {
        shimVersion: targetVersion,
        shims: packedShims,
    };
}

function publishTarball(packageName, version, tarballPath, options) {
    if(options.dryRun == false) {
        const alreadyPublished = isVersionAlreadyPublished(packageName, version, options.rootDirectory);
        if(alreadyPublished == true) {
            process.stdout.write(`Skipping ${packageName}@${version} (already published on npm)\n`);
            return "skipped";
        }
    }

    const publishArguments = ["publish", tarballPath, "--access", "public"];
    if(options.dryRun == true) {
        publishArguments.push("--dry-run");
    }
    if(options.otp != null && options.otp !== "") {
        publishArguments.push(`--otp=${options.otp}`);
    }

    process.stdout.write(`\nPublishing ${packageName}@${version} (${path.basename(tarballPath)})...\n`);
    const result = runNpm(publishArguments, {
        cwd: options.rootDirectory,
        stdio: "inherit",
    });
    if(result.status !== 0) {
        throw new Error(`npm publish failed for ${packageName}@${version} (exit code ${result.status})`);
    }
    return "published";
}

function runTool(command, toolArguments, cwd, stdio = "pipe") {
    const result = spawnSync(command, toolArguments, { cwd, stdio, encoding: "utf8" });
    if(result.error != null) {
        throw new Error(`${command} could not be started: ${result.error.message}`);
    }
    return { status: result.status, stdout: (result.stdout ?? "").trim(), stderr: (result.stderr ?? "").trim() };
}

function runToolOrThrow(command, toolArguments, cwd, stdio = "pipe") {
    const result = runTool(command, toolArguments, cwd, stdio);
    if(result.status !== 0) {
        throw new Error(`${command} ${toolArguments.join(" ")} failed (exit code ${result.status}): ${result.stderr}`);
    }
    return result.stdout;
}

function sleepSeconds(seconds) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000);
}

/**
 * Gets the six shim binaries for `shimVersion` from GitHub Actions without a browser:
 * tags HEAD as `shim/ver/<version>` and pushes the tag when it does not exist yet (the tag starts
 * the Build concos-shim workflow), waits for that run, and downloads its staged-shim-packages artifact.
 * A dry run changes nothing: it uses a finished run for the tag or stops.
 */
export function fetchShimsFromGitHub(options) {
    const rootDirectory = options.rootDirectory;
    const tag = `shim/ver/${options.shimVersion}`;

    const hasLocalTag = runTool("git", ["rev-parse", "-q", "--verify", `refs/tags/${tag}^{commit}`], rootDirectory).status === 0;
    if(hasLocalTag == false) {
        if(options.dryRun == true) {
            throw new Error(`Tag ${tag} does not exist yet. A real run creates it at HEAD, pushes it and waits for the GitHub build.`);
        }
        if(runToolOrThrow("git", ["status", "--porcelain"], rootDirectory) !== "") {
            throw new Error(`Commit your changes before the shim build: ${tag} is created at HEAD.`);
        }
        runToolOrThrow("git", ["tag", tag], rootDirectory);
        process.stdout.write(`Created tag ${tag} at HEAD.\n`);
    }
    const hasRemoteTag = runToolOrThrow("git", ["ls-remote", "--tags", "origin", `refs/tags/${tag}`], rootDirectory) !== "";
    if(hasRemoteTag == false) {
        if(options.dryRun == true) {
            throw new Error(`Tag ${tag} is not pushed yet. A real run pushes it and waits for the GitHub build.`);
        }
        runToolOrThrow("git", ["push", "origin", `refs/tags/${tag}`], rootDirectory, "inherit");
    }
    const commit = runToolOrThrow("git", ["rev-list", "-n", "1", tag], rootDirectory);
    // An existing tag may predate a shim edit made without a version bump: its build would ship old code under this version.
    if(runTool("git", ["diff", "--quiet", tag, "HEAD", "--", "shim"], rootDirectory).status !== 0) {
        throw new Error(`shim/ changed after ${tag} was tagged. Raise the shim version (shim/Cargo.toml, packages/shim-*, root optionalDependencies) and release that.`);
    }

    let run = null;
    for(let attempt = 0; attempt < 12 && run == null; attempt += 1) {
        const runs = JSON.parse(runToolOrThrow("gh", ["run", "list", "--workflow", "build-shim.yml", "--commit", commit,
            "--json", "databaseId,status,conclusion", "--limit", "10"], rootDirectory));
        run = runs.find((item) => item.conclusion === "success") ?? runs.find((item) => item.status !== "completed") ?? null;
        if(run == null) {
            sleepSeconds(5);
        }
    }
    if(run == null) {
        throw new Error(`No running or successful Build concos-shim run for ${tag} (${commit.slice(0, 7)}). Start one with: gh workflow run build-shim.yml --ref ${tag}`);
    }
    if(run.status !== "completed") {
        process.stdout.write(`Waiting for the GitHub shim build (run ${run.databaseId})...\n`);
        runToolOrThrow("gh", ["run", "watch", String(run.databaseId), "--exit-status"], rootDirectory, "inherit");
    }

    const shimsDirectory = path.join(options.workDirectory, "github-shims");
    runToolOrThrow("gh", ["run", "download", String(run.databaseId), "--name", "staged-shim-packages", "--dir", shimsDirectory], rootDirectory);
    process.stdout.write(`Downloaded shim binaries ${options.shimVersion} from GitHub run ${run.databaseId}.\n`);
    return shimsDirectory;
}

function areShimsOnNpm(shimVersion, rootDirectory) {
    return SHIM_PACKAGES.every((spec) => isVersionAlreadyPublished(spec.packageName, shimVersion, rootDirectory) == true);
}

/** Releases the six shim packages only (scripts/publish-shim.mjs). The root package is not built or published. */
export function publishShims(options) {
    const rootDirectory = path.resolve(options.rootDirectory);
    let shimsDirectory = options.shimsDirectory == null ? null : path.resolve(options.shimsDirectory);
    const dryRun = options.dryRun == true;
    const otp = options.otp ?? null;

    const shimVersion = readShimVersion(rootDirectory);
    if(areShimsOnNpm(shimVersion, rootDirectory) == true) {
        process.stdout.write(`Shim packages ${shimVersion} are already on npm; nothing to publish.\n`);
        return { shimVersion, shims: [] };
    }

    const workDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-publish-"));
    try {
        if(shimsDirectory == null) {
            shimsDirectory = fetchShimsFromGitHub({ rootDirectory, shimVersion, workDirectory, dryRun });
        }
        process.stdout.write(`Preparing shim tarballs ${shimVersion} (shims: ${shimsDirectory})...\n`);
        const shims = packShimTarballs({ rootDirectory, shimsDirectory, workDirectory }).shims;
        for(const item of shims) {
            process.stdout.write(
                `  [shim] ${item.packageName}@${item.version}  mode=${item.binaryModeOctal}  size=${item.bytes} bytes\n`,
            );
        }
        for(const item of shims) {
            publishTarball(item.packageName, item.version, item.tarballPath, { rootDirectory, dryRun, otp });
        }

        if(dryRun == true) {
            process.stdout.write(`\nDry-run complete: ${shims.length} shim packages ${shimVersion} (POSIX 0755 verified) ready to publish.\n`);
        }
        else {
            process.stdout.write(`\nShims published: ${shims.length} packages ${shimVersion}.\n`);
        }
        return { shimVersion, shims };
    }
    finally {
        fs.rmSync(workDirectory, { recursive: true, force: true });
    }
}

/** Releases the root package only. The shim version it pins must already be on npm (scripts/publish-shim.mjs). */
export function publishRelease(options) {
    const rootDirectory = path.resolve(options.rootDirectory);
    const dryRun = options.dryRun == true;
    const otp = options.otp ?? null;

    const rootManifest = JSON.parse(fs.readFileSync(path.join(rootDirectory, "package.json"), "utf8"));
    const shimVersion = readShimVersion(rootDirectory);
    if(areShimsOnNpm(shimVersion, rootDirectory) == false) {
        const message = `Shim packages ${shimVersion} are not on npm yet. Run: node scripts/publish-shim.mjs`;
        if(dryRun == false) {
            throw new Error(message);
        }
        process.stdout.write(`${message}\n`);
    }

    const workDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-publish-"));
    try {
        const rootTarballDirectory = path.join(workDirectory, "tarballs", "root");
        process.stdout.write(`Packing ${rootManifest.name}@${rootManifest.version} (runs prepack: typecheck + build)...\n`);
        const rootTarballPath = packDirectoryToTarball(rootDirectory, rootTarballDirectory);
        const rootTarballStat = fs.statSync(rootTarballPath);
        process.stdout.write(`  [root] ${rootManifest.name}@${rootManifest.version}  size=${rootTarballStat.size} bytes  (shims ${shimVersion})\n`);

        publishTarball(rootManifest.name, rootManifest.version, rootTarballPath, { rootDirectory, dryRun, otp });

        if(dryRun == true) {
            process.stdout.write(`\nDry-run complete: ${rootManifest.name}@${rootManifest.version} ready to publish.\n`);
        }
        else {
            process.stdout.write(`\nRelease published: ${rootManifest.name}@${rootManifest.version}.\n`);
        }
        return { rootName: rootManifest.name, version: rootManifest.version, shimVersion, rootBytes: rootTarballStat.size };
    }
    finally {
        fs.rmSync(workDirectory, { recursive: true, force: true });
    }
}

export function parseCliArguments(argv, usage) {
    const defaultRootDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    let rootDirectory = defaultRootDirectory;
    let shimsDirectory = null;
    let dryRun = false;
    let otp = null;

    for(let index = 0; index < argv.length; index += 1) {
        const argument = argv[index];
        if(argument === "--shims") {
            index += 1;
            shimsDirectory = argv[index] ?? null;
        }
        else if(argument === "--root") {
            index += 1;
            if(argv[index] != null) {
                rootDirectory = argv[index];
            }
        }
        else if(argument === "--dry-run") {
            dryRun = true;
        }
        else if(argument === "--otp") {
            index += 1;
            otp = argv[index] ?? null;
        }
        else if(argument === "--help" || argument === "-h") {
            process.stdout.write(usage);
            process.exit(0);
        }
        else {
            throw new Error(`Unknown argument: ${argument}`);
        }
    }

    if(shimsDirectory != null && shimsDirectory.trim() === "") {
        shimsDirectory = null;
    }

    return { rootDirectory, shimsDirectory, dryRun, otp };
}

if(process.argv[1] != null && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const parsed = parseCliArguments(process.argv.slice(2),
            "Usage: node scripts/publish-release.mjs [--dry-run] [--otp <code>] [--root <dir>]\n" +
            "Publishes the root package only. The shim packages are released separately: node scripts/publish-shim.mjs\n");
        if(parsed.shimsDirectory != null) {
            throw new Error("--shims belongs to scripts/publish-shim.mjs; this script publishes the root package only.");
        }
        publishRelease(parsed);
    }
    catch(error) {
        let message = String(error);
        if(error instanceof Error) {
            message = error.message;
        }
        process.stderr.write(`${message}\n`);
        process.exitCode = 1;
    }
}

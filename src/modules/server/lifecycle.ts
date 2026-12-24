import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NODE_FLAGS } from "../../_defs";
import { resolveDataDirectory } from "../../_libs/paths";
import { syncInstalledShim } from "../cli/shim-resolver";
import { isRunning } from "../hooks/watch";
import type { IpcRequestType, ServerInfo, ServerPidRecord } from "./contracts";
import { IpcClient } from "./ipc-client";
import { resolveIpcEndpoint } from "./ipc-protocol";

const START_TIMEOUT_MS = 5000;
const STOP_TIMEOUT_MS = 5000;
const STALE_LOCK_MS = 15000;
const BACKOFF_STEPS_MS = [30, 50, 100, 200];

export interface RuntimeInfo {
    nodePath: string;
    cliPath: string;
}

export function serverPidPath(dataDirectory: string): string {
    return path.join(dataDirectory, "server.pid");
}

export function serverLockPath(dataDirectory: string): string {
    return path.join(dataDirectory, "server.lock");
}

export function runtimeInfoPath(dataDirectory: string): string {
    return path.join(dataDirectory, "runtime.json");
}

function isBuiltCliPath(filePath: string | undefined): filePath is string {
    if(filePath == null || filePath.trim() === "") {
        return false;
    }
    return path.basename(filePath) === "cli.js" && path.basename(path.dirname(filePath)) === "dist";
}

function resolveDefaultCliPath(): string | null {
    const argvEntry = process.argv[1];
    if(isBuiltCliPath(argvEntry) == true && fs.existsSync(argvEntry) == true) {
        return path.resolve(argvEntry);
    }
    const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
    const candidates = [
        path.resolve(currentDirectory, "cli.js"),
        path.resolve(currentDirectory, "..", "..", "..", "dist", "cli.js"),
        path.resolve(process.cwd(), "dist", "cli.js"),
    ];
    for(const candidate of candidates) {
        if(isBuiltCliPath(candidate) == true && fs.existsSync(candidate) == true) {
            return candidate;
        }
    }
    return null;
}

export function readRuntimeInfo(dataDirectory: string): RuntimeInfo | null {
    const filePath = runtimeInfoPath(dataDirectory);
    if(fs.existsSync(filePath) == false) {
        return null;
    }
    try {
        const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, unknown>;
        if(typeof parsed.nodePath !== "string" || typeof parsed.cliPath !== "string") {
            return null;
        }
        if(parsed.nodePath.trim() === "" || parsed.cliPath.trim() === "") {
            return null;
        }
        return {
            nodePath: parsed.nodePath,
            cliPath: parsed.cliPath,
        };
    }
    catch {
        return null;
    }
}

/**
 * Atomically writes `<dataDirectory>/runtime.json` so native `concos-shim` can spawn
 * `node --max-semi-space-size=1 <cliPath> server run` when the daemon is not running yet.
 */
export function writeRuntimeInfo(
    dataDirectory: string,
    info: { nodePath?: string; cliPath?: string } = {},
): RuntimeInfo | null {
    const nodePath = info.nodePath ?? process.execPath;
    const cliPath = info.cliPath ?? resolveDefaultCliPath();
    if(nodePath == null || nodePath.trim() === "" || cliPath == null || cliPath.trim() === "") {
        return null;
    }
    const record: RuntimeInfo = {
        nodePath: path.resolve(nodePath),
        cliPath: path.resolve(cliPath),
    };
    fs.mkdirSync(dataDirectory, { recursive: true });
    const filePath = runtimeInfoPath(dataDirectory);
    const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(temporaryPath, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    fs.renameSync(temporaryPath, filePath);
    return record;
}

export function readServerPid(dataDirectory: string): ServerPidRecord | null {
    const filePath = serverPidPath(dataDirectory);
    if(fs.existsSync(filePath) == false) {
        return null;
    }
    try {
        const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, unknown>;
        if(typeof parsed.pid != "number" || typeof parsed.endpoint != "string") {
            return null;
        }
        return {
            pid: parsed.pid,
            version: typeof parsed.version == "string" ? parsed.version : "",
            startedAt: typeof parsed.startedAt == "string" ? parsed.startedAt : "",
            endpoint: parsed.endpoint,
        };
    }
    catch {
        return null;
    }
}

export function writeServerPid(dataDirectory: string, record: ServerPidRecord): void {
    fs.mkdirSync(dataDirectory, { recursive: true });
    const filePath = serverPidPath(dataDirectory);
    const temporaryPath = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(temporaryPath, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    fs.renameSync(temporaryPath, filePath);
    try {
        writeRuntimeInfo(dataDirectory);
    }
    catch {
        // best-effort runtime metadata refresh
    }
}

export function removeServerPid(dataDirectory: string, expectedPid?: number): void {
    const filePath = serverPidPath(dataDirectory);
    if(expectedPid != null) {
        const current = readServerPid(dataDirectory);
        if(current != null && current.pid != expectedPid) {
            return;
        }
    }
    fs.rmSync(filePath, { force: true });
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function pingServer(dataDirectory: string = resolveDataDirectory(), timeoutMs = 1500): Promise<ServerInfo | null> {
    const endpoint = resolveIpcEndpoint(dataDirectory);
    const client = new IpcClient(endpoint);
    try {
        await client.connect(timeoutMs);
        return await client.call<ServerInfo>("server.ping", undefined, { timeoutMs });
    }
    catch {
        return null;
    }
    finally {
        client.close();
    }
}

export async function requestOnce<T = unknown>(
    type: IpcRequestType,
    payload: unknown,
    options: { dataDirectory?: string; timeoutMs?: number } = {},
): Promise<T> {
    const dataDirectory = options.dataDirectory ?? resolveDataDirectory();
    const timeoutMs = options.timeoutMs ?? 5000;
    const client = new IpcClient(resolveIpcEndpoint(dataDirectory));
    try {
        await client.connect(timeoutMs);
        return await client.call<T>(type, payload, { timeoutMs });
    }
    finally {
        client.close();
    }
}

function isLockStale(lockPath: string): boolean {
    try {
        const stat = fs.statSync(lockPath);
        if(Date.now() - stat.mtimeMs > STALE_LOCK_MS) {
            return true;
        }
        const parsed = JSON.parse(fs.readFileSync(lockPath, "utf8")) as { pid?: unknown };
        if(typeof parsed.pid == "number" && isRunning(parsed.pid) == false) {
            return true;
        }
        return false;
    }
    catch {
        return true;
    }
}

function defaultSpawnServer(dataDirectory: string, cliEntry: string): void {
    fs.mkdirSync(dataDirectory, { recursive: true });
    const child = spawn(
        process.execPath,
        [...NODE_FLAGS, cliEntry, "server", "run"],
        {
            cwd: dataDirectory,
            detached: true,
            stdio: "ignore",
            windowsHide: true,
            env: {
                ...process.env,
                CONCOS_HOME: dataDirectory,
            },
        },
    );
    child.unref();
}

export interface EnsureServerOptions {
    dataDirectory?: string;
    cliEntry?: string;
    timeoutMs?: number;
    spawnServer?: (dataDirectory: string, cliEntry: string) => void;
}

/**
 * Ensures the single concos server is running for `dataDirectory`, spawning it detached if needed.
 * Uses `server.lock` so concurrent hook/MCP/CLI callers do not spawn duplicate daemons.
 */
export async function ensureServerRunning(options: EnsureServerOptions = {}): Promise<ServerInfo> {
    const dataDirectory = options.dataDirectory ?? resolveDataDirectory();
    const timeoutMs = options.timeoutMs ?? START_TIMEOUT_MS;
    const cliEntry = options.cliEntry ?? process.argv[1];
    const spawnServer = options.spawnServer ?? defaultSpawnServer;

    if(isBuiltCliPath(cliEntry) == true) {
        try {
            writeRuntimeInfo(dataDirectory, { nodePath: process.execPath, cliPath: cliEntry });
        }
        catch {
            // best-effort runtime metadata refresh
        }
        try {
            const packageRoot = path.resolve(path.dirname(path.resolve(cliEntry)), "..");
            syncInstalledShim(dataDirectory, { packageRoot });
        }
        catch {
            // best-effort staged shim refresh
        }
    }

    const existing = await pingServer(dataDirectory, 400);
    if(existing != null) {
        return existing;
    }

    fs.mkdirSync(dataDirectory, { recursive: true });
    const lockPath = serverLockPath(dataDirectory);
    const deadline = Date.now() + timeoutMs;
    let lockAcquired = false;
    let attempt = 0;

    try {
        while(Date.now() < deadline) {
            const alive = await pingServer(dataDirectory, 400);
            if(alive != null) {
                return alive;
            }

            if(lockAcquired == false) {
                try {
                    const fd = fs.openSync(lockPath, "wx");
                    try {
                        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), "utf8");
                    }
                    finally {
                        fs.closeSync(fd);
                    }
                    lockAcquired = true;

                    const recheck = await pingServer(dataDirectory, 300);
                    if(recheck != null) {
                        return recheck;
                    }
                    spawnServer(dataDirectory, cliEntry);
                }
                catch(ex) {
                    const code = (ex as NodeJS.ErrnoException).code;
                    if(code == "EEXIST") {
                        if(isLockStale(lockPath) == true) {
                            fs.rmSync(lockPath, { force: true });
                            continue;
                        }
                    }
                    else {
                        throw ex;
                    }
                }
            }

            const delay = BACKOFF_STEPS_MS[Math.min(attempt, BACKOFF_STEPS_MS.length - 1)];
            attempt += 1;
            await sleep(delay);
        }

        const finalCheck = await pingServer(dataDirectory, 400);
        if(finalCheck != null) {
            return finalCheck;
        }
        throw new Error(`concos server did not become ready within ${timeoutMs}ms`);
    }
    finally {
        if(lockAcquired == true) {
            fs.rmSync(lockPath, { force: true });
        }
    }
}

export async function getServerStatus(dataDirectory: string = resolveDataDirectory()): Promise<{
    running: boolean;
    info: ServerInfo | null;
    pidRecord: ServerPidRecord | null;
}> {
    const pidRecord = readServerPid(dataDirectory);
    const info = await pingServer(dataDirectory, 1000);
    return {
        running: info != null,
        info: info,
        pidRecord: pidRecord,
    };
}

export async function stopServer(
    dataDirectory: string = resolveDataDirectory(),
    timeoutMs: number = STOP_TIMEOUT_MS,
    options: { restarting?: boolean } = {},
): Promise<{ stopped: boolean; pid: number | null }> {
    const info = await pingServer(dataDirectory, 1000);
    const pidRecord = readServerPid(dataDirectory);
    const targetPid = info?.pid ?? pidRecord?.pid ?? null;

    if(info == null) {
        if(pidRecord != null && isRunning(pidRecord.pid) == false) {
            removeServerPid(dataDirectory, pidRecord.pid);
        }
        return { stopped: false, pid: null };
    }

    try {
        await requestOnce("server.shutdown", { restarting: options.restarting == true }, { dataDirectory, timeoutMs: 2000 });
    }
    catch {
        // server may close the socket as it shuts down
    }

    const deadline = Date.now() + timeoutMs;
    while(Date.now() < deadline) {
        const stillAlive = await pingServer(dataDirectory, 300);
        // a client that came back first may have started the next server already
        if(stillAlive == null || stillAlive.pid != targetPid) {
            if(targetPid == null || targetPid == process.pid || isRunning(targetPid) == false) {
                return { stopped: true, pid: targetPid };
            }
        }
        await sleep(50);
    }

    return { stopped: false, pid: targetPid };
}

export async function restartServer(options: EnsureServerOptions = {}): Promise<ServerInfo> {
    const dataDirectory = options.dataDirectory ?? resolveDataDirectory();
    await stopServer(dataDirectory, STOP_TIMEOUT_MS, { restarting: true });
    return ensureServerRunning(options);
}

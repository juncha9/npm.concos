import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";

/**
 * Runs one command without a shell and collects the tail of its output.
 * On Windows, .cmd/.bat files can only run through cmd.exe; their arguments are quoted for it,
 * and arguments that cmd.exe would still interpret inside quotes are refused.
 */

export class CommandError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "CommandError";
    }
}

export interface RunRequest {
    command: string;
    args: string[];
    // added to the server's own environment
    env: Record<string, string>;
    stdin?: string;
    cwd: string;
    timeoutMs: number;
    // bytes of each stream to keep from the end
    keepBytes: number;
}

export interface RunOutcome {
    exitCode: number | null;
    timedOut: boolean;
    stdout: string;
    stderr: string;
    // total bytes each stream produced
    stdoutBytes: number;
    stderrBytes: number;
}

// after the process exits, how long to wait for pipes held open by its descendants
const PIPE_CLOSE_GRACE_MS = 2000;

class TailBuffer {
    private chunks: Buffer[] = [];
    private size = 0;
    total = 0;

    constructor(private readonly keep: number) {
    }

    push(chunk: Buffer): void {
        this.chunks.push(chunk);
        this.size += chunk.length;
        this.total += chunk.length;
        if(this.size > this.keep * 2) {
            const joined = Buffer.concat(this.chunks);
            const tail = Buffer.from(joined.subarray(joined.length - this.keep));
            this.chunks = [tail];
            this.size = tail.length;
        }
    }

    text(): string {
        const joined = Buffer.concat(this.chunks);
        const start = Math.max(0, joined.length - this.keep);
        return joined.subarray(start).toString("utf8");
    }
}

/** Finds a Windows executable the way cmd.exe would, using PATH and PATHEXT. Returns null when not found. */
function findWindowsExecutable(command: string, cwd: string): string | null {
    const extensions = (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter((extension) => extension != "");
    const hasExtension = path.extname(command) != "";
    const candidatesFor = (base: string): string[] => {
        const candidates = extensions.map((extension) => base + extension);
        if(hasExtension == true) {
            candidates.unshift(base);
        }
        return candidates;
    };

    const isFile = (candidate: string): boolean => existsSync(candidate) == true && statSync(candidate).isFile() == true;
    if(command.includes("/") == true || command.includes("\\") == true) {
        const base = path.resolve(cwd, command);
        return candidatesFor(base).find(isFile) ?? null;
    }
    const directories = (process.env.PATH ?? "").split(";").filter((directory) => directory != "");
    for(const directory of directories) {
        const found = candidatesFor(path.join(directory, command)).find(isFile);
        if(found != null) {
            return found;
        }
    }
    return null;
}

// characters cmd.exe interprets even inside double quotes, or that end the command line
const CMD_UNSAFE_PATTERN = /["%!\r\n\0]/;

/** Quotes one argument for cmd.exe running a batch file; throws when it cannot be done safely. */
function quoteForCmd(argument: string, position: number): string {
    if(CMD_UNSAFE_PATTERN.test(argument) == true) {
        throw new CommandError(`argument ${position} cannot be passed safely to a .cmd/.bat file (contains " % ! or a line break)`);
    }
    // backslashes before the closing quote would escape it for the program's own argument parser
    const escaped = argument.replace(/(\\+)$/, "$1$1");
    return `"${escaped}"`;
}

interface SpawnPlan {
    file: string;
    args: string[];
    verbatim: boolean;
}

function planSpawn(command: string, args: string[], cwd: string): SpawnPlan {
    if(process.platform != "win32") {
        return { file: command, args, verbatim: false };
    }
    const resolved = findWindowsExecutable(command, cwd);
    if(resolved == null) {
        throw new CommandError(`command not found: ${command}`);
    }
    const extension = path.extname(resolved).toLowerCase();
    if(extension != ".cmd" && extension != ".bat") {
        return { file: resolved, args, verbatim: false };
    }
    const quoted = [quoteForCmd(resolved, 0), ...args.map((argument, index) => quoteForCmd(argument, index + 1))];
    const commandLine = `"${quoted.join(" ")}"`;
    return { file: process.env.ComSpec ?? "cmd.exe", args: ["/d", "/s", "/c", commandLine], verbatim: true };
}

function killTree(pid: number): void {
    if(process.platform == "win32") {
        const killer = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
        killer.on("error", () => {});
        return;
    }
    try {
        // the child leads its own process group (detached), so this reaches its descendants
        process.kill(-pid, "SIGKILL");
    }
    catch {
        // already gone
    }
}

/**
 * Runs the command and resolves when it has exited and its output is collected.
 * Throws CommandError when it cannot be started.
 */
export function runCommand(request: RunRequest): Promise<RunOutcome> {
    const plan = planSpawn(request.command, request.args, request.cwd);

    return new Promise<RunOutcome>((resolve, reject) => {
        const child = spawn(plan.file, plan.args, {
            cwd: request.cwd,
            env: { ...process.env, ...request.env },
            stdio: ["pipe", "pipe", "pipe"],
            shell: false,
            windowsHide: true,
            windowsVerbatimArguments: plan.verbatim,
            detached: process.platform != "win32",
        });

        const stdout = new TailBuffer(request.keepBytes);
        const stderr = new TailBuffer(request.keepBytes);
        child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
        child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));

        let timedOut = false;
        let settled = false;
        let exitCode: number | null = null;
        const timer = setTimeout(() => {
            timedOut = true;
            if(child.pid != null) {
                killTree(child.pid);
            }
        }, request.timeoutMs);

        const finish = (): void => {
            if(settled == true) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            child.stdout.destroy();
            child.stderr.destroy();
            resolve({
                exitCode,
                timedOut,
                stdout: stdout.text(),
                stderr: stderr.text(),
                stdoutBytes: stdout.total,
                stderrBytes: stderr.total,
            });
        };

        child.on("error", (error: any) => {
            if(settled == true) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            if(error?.code == "ENOENT") {
                reject(new CommandError(`command not found: ${request.command}`));
                return;
            }
            let code = "UNKNOWN";
            if(typeof error?.code === "string") {
                code = error.code;
            }
            reject(new CommandError(`command could not be started (${code})`));
        });
        child.on("exit", (code) => {
            exitCode = code;
            setTimeout(finish, PIPE_CLOSE_GRACE_MS).unref();
        });
        child.on("close", finish);

        // the child must never wait for input that will not come
        child.stdin.on("error", () => {});
        if(request.stdin != null) {
            child.stdin.end(request.stdin);
        }
        else {
            child.stdin.end();
        }
    });
}

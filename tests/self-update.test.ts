import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runMenu } from "../src/modules/cli/menu";
import { checkForSelfUpdate, findNpmCli, isGlobalInstallation } from "../src/modules/cli/self-update";
import type { SelfUpdateOptions } from "../src/modules/cli/self-update";
import { removeDirectory } from "./remove-directory";

let directory: string;
let cli: string;
let record: string;

function write(file: string, text = ""): string {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
}

function globalCli(prefix: string, unix = false): string {
    const root = path.join(prefix, ...(unix ? ["lib", "node_modules"] : ["node_modules"]), "concos-mcp");
    write(path.join(root, "package.json"), JSON.stringify({ name: "concos-mcp", version: "0.1.10" }));
    write(unix ? path.join(prefix, "bin", "concos") : path.join(prefix, "concos.cmd"));
    return write(path.join(root, "dist", "cli.js"));
}

beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-update-"));
    cli = globalCli(path.join(directory, "prefix with spaces & [test]"));
    record = path.join(directory, "npm-arguments.json");
    vi.stubEnv("CONCOS_HOME", path.join(directory, "data"));
    vi.stubEnv("CODEX_HOME", path.join(directory, "user", ".codex"));
});
afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    await removeDirectory(directory);
});

const metadata = (version = "0.1.11") => vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ version })));
const options = (overrides: SelfUpdateOptions = {}): SelfUpdateOptions => ({ cliPath: cli, currentVersion: "0.1.10", fetch: metadata(), npmCli: () => null, ...overrides });

async function menu(answers: string, updateOptions: SelfUpdateOptions | false): Promise<string> {
    const input = Readable.from([answers]);
    const output = new PassThrough();
    let text = "";
    output.on("data", (chunk) => { text += chunk.toString(); });
    await runMenu({ input, output, home: path.join(directory, "user"), selfUpdate: updateOptions });
    expect(input.listenerCount("data")).toBe(0);
    return text;
}

function fakeNpm(code = 0): string {
    // Only this small script is executed, never an installed npm or a registry installation.
    return write(path.join(directory, "npm with spaces & [test]", "bin", "npm-cli.js"),
        `require("node:fs").writeFileSync(${JSON.stringify(record)}, JSON.stringify({ execPath: process.execPath, args: process.argv.slice(2) }));\n`
        + `process.stdout.write("npm output\\n"); process.stderr.write("npm diagnostics\\n"); process.exitCode = ${code};\n`);
}

describe("self-update availability", () => {
    it("accepts both global installation layouts and checks the registry only once across menu returns", async () => {
        expect(isGlobalInstallation(cli)).toBe(true);
        expect(isGlobalInstallation(globalCli(path.join(directory, "unix"), true))).toBe(true);
        const fetch = metadata();
        const output = await menu("runtime\nupdate\nn\nback\nquit\n", options({ fetch, npmCli: () => fakeNpm() }));
        expect(output).toContain("Runtime");
        expect(output).toContain("Update available 0.1.11");
        expect(output).toContain("Update to 0.1.11");
        expect(fetch).toHaveBeenCalledOnce();
        expect(fetch.mock.calls[0][0]).toBe("https://registry.npmjs.org/concos-mcp/latest");
        expect(fs.existsSync(record)).toBe(false);
    });

    it("skips checkouts, local dependencies, npx and npm links before contacting the registry", async () => {
        const checkout = write(path.join(directory, "checkout", "dist", "cli.js"));
        const local = write(path.join(directory, "project", "node_modules", "concos-mcp", "dist", "cli.js"));
        const cached = globalCli(path.join(directory, "npm-cache", "_npx", "abc"));
        const linkedRoot = path.join(directory, "linked", "node_modules", "concos-mcp");
        fs.mkdirSync(path.dirname(linkedRoot), { recursive: true });
        fs.symlinkSync(path.dirname(path.dirname(checkout)), linkedRoot, "junction");
        write(path.join(directory, "linked", "concos.cmd"));
        for(const cliPath of [checkout, local, cached, path.join(linkedRoot, "dist", "cli.js"), path.join(directory, "missing.js")]) {
            const fetch = metadata();
            expect(await checkForSelfUpdate(options({ cliPath, fetch }))).toBeNull();
            expect(fetch).not.toHaveBeenCalled();
        }
    });

    it.each([
        ["0.1.9", "0.1.10", true], ["0.1.10", "0.1.10", false], ["0.1.11", "0.1.10", false],
        ["0.1.10", "0.2.0", true], ["0.1.11-rc.1", "0.1.11", true],
        ["0.1.10", "0.1.11-rc.1", false], ["0.1.10", "0.1.11; echo surprise", false],
        ["0.1.10", "01.2.3", false], ["invalid", "0.1.11", false],
    ])("compares installed %s with release %s without offering a downgrade or an invalid version", async (currentVersion, latest, available) => {
        const result = await checkForSelfUpdate(options({ currentVersion: currentVersion as string, fetch: metadata(latest as string) }));
        expect(result != null).toBe(available);
    });

    it("quietly leaves the menu usable when offline or registry metadata is unusable", async () => {
        const responses = [
            vi.fn<typeof fetch>().mockRejectedValue(new Error("offline")),
            vi.fn<typeof fetch>().mockResolvedValue(new Response("unavailable", { status: 503 })),
            vi.fn<typeof fetch>().mockResolvedValue(new Response("invalid JSON")),
            vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ version: 123 }))),
        ];
        for(const fetch of responses) {
            const output = await menu("quit\n", options({ fetch }));
            expect(output).toContain("Enter concos");
            expect(output).not.toContain("Update available");
            expect(output).not.toContain("offline");
            expect(output).not.toContain("unavailable");
        }
    });

    it.each(["request", "body"])("stops after 1.5 seconds even when the %s ignores cancellation", async (stage) => {
        vi.useFakeTimers();
        const pending = new Promise<never>(() => {});
        const fetch = stage == "request"
            ? vi.fn<typeof globalThis.fetch>().mockImplementation(() => pending)
            : vi.fn<typeof globalThis.fetch>().mockResolvedValue(Object.assign(new Response(), { json: () => pending }));
        const checking = checkForSelfUpdate(options({ fetch }));
        await vi.advanceTimersByTimeAsync(1500);
        expect(await checking).toBeNull();
        expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("can disable checks and keeps registration screens ahead of the main menu check", async () => {
        const output = await menu("quit\n", false);
        expect(output).not.toContain("Update available");
        const fetch = metadata();
        const input = Readable.from(["back\nquit\n"]);
        const stream = new PassThrough();
        let text = "";
        stream.on("data", (chunk) => { text += chunk.toString(); });
        fetch.mockImplementation(async () => {
            expect(text).toContain("MCP · Registration");
            return new Response(JSON.stringify({ version: "0.1.11" }));
        });
        await runMenu({ input, output: stream, home: path.join(directory, "user"), startWithSetup: true, selfUpdate: options({ fetch }) });
        expect(fetch).toHaveBeenCalledOnce();
    });
});

describe("npm CLI discovery", () => {
    it("finds npm beside node, under a Unix prefix, or through npm's own executable link on PATH", () => {
        const windowsNpm = write(path.join(directory, "windows", "node_modules", "npm", "bin", "npm-cli.js"));
        expect(findNpmCli({ execPath: path.join(directory, "windows", "node.exe"), env: {} })).toBe(fs.realpathSync(windowsNpm));
        const unixNpm = write(path.join(directory, "unix", "lib", "node_modules", "npm", "bin", "npm-cli.js"));
        expect(findNpmCli({ execPath: path.join(directory, "unix", "bin", "node"), env: {} })).toBe(fs.realpathSync(unixNpm));
        expect(findNpmCli({ execPath: path.join(directory, "unknown", "node"), env: { npm_execpath: unixNpm } })).toBe(fs.realpathSync(unixNpm));
        const bin = path.join(directory, "path-bin");
        fs.mkdirSync(bin);
        if(process.platform == "win32") {
            const pathNpm = write(path.join(bin, "node_modules", "npm", "bin", "npm-cli.js"));
            expect(findNpmCli({ execPath: path.join(directory, "unknown", "node.exe"), env: { Path: bin } })).toBe(fs.realpathSync(pathNpm));
        }
        else {
            fs.symlinkSync(unixNpm, path.join(bin, "npm"));
            expect(findNpmCli({ execPath: path.join(directory, "unknown", "node"), env: { PATH: bin } })).toBe(fs.realpathSync(unixNpm));
        }
    });

    it("does not execute a shim or an arbitrary npm_execpath when npm-cli.js cannot be found", () => {
        const other = write(path.join(directory, "other.js"));
        expect(findNpmCli({ execPath: path.join(directory, "unknown", "node.exe"), env: { npm_execpath: other } })).toBeNull();
    });
});

describe("updating from the Runtime screen", () => {
    it("previews the exact Node command, installs only after default-yes confirmation, and exits after success", async () => {
        const npmCli = fakeNpm();
        const output = await menu("runtime\nupdate\n\n", options({ npmCli: () => npmCli }));
        const installed = JSON.parse(fs.readFileSync(record, "utf8"));
        expect(installed).toEqual({ execPath: process.execPath, args: ["install", "-g", "concos-mcp@0.1.11"] });
        expect(output.indexOf("Command:")).toBeLessThan(output.indexOf("Install this update?"));
        expect(output).toContain(npmCli);
        expect(output).toContain("(Y/n)");
        expect(output).toContain("npm output");
        expect(output).toContain("npm diagnostics");
        expect(output).toContain("Agent sessions switch on their own");
        expect(output.match(/concos · Shared waiting room/g)).toHaveLength(1);
    });

    it("shows the manual command without executing or confirming when npm is missing", async () => {
        const output = await menu("runtime\nupdate\n\nback\nquit\n", options());
        expect(output).toContain("Could not find npm's CLI");
        expect(output).toContain("npm install -g concos-mcp@0.1.11");
        expect(output).not.toContain("Install this update?");
        expect(fs.existsSync(record)).toBe(false);
    });

    it("shows installation failures and returns to the Runtime screen", async () => {
        const output = await menu("runtime\nupdate\ny\n\nback\nquit\n", options({ npmCli: () => fakeNpm(17) }));
        expect(output).toContain("npm diagnostics");
        expect(output).toContain("Update failed (exit code 17)");
        expect(output.match(/concos · Runtime/g)!.length).toBeGreaterThanOrEqual(2);
        expect(output).not.toContain("Agent sessions switch on their own");
    });
});

describe("Runtime screen", () => {
    it("shows the install, asks npm only when told to, and says whether it is up to date or unreachable", async () => {
        const fetch = vi.fn<typeof globalThis.fetch>()
            .mockResolvedValueOnce(new Response(JSON.stringify({ version: "0.1.10" })))
            .mockResolvedValueOnce(new Response(JSON.stringify({ version: "0.1.10" })))
            .mockRejectedValueOnce(new Error("offline"));
        const output = await menu("runtime\ncheck\ncheck\nback\nquit\n", options({ fetch }));
        expect(output).toContain("global npm install");
        expect(output).toContain(path.dirname(path.dirname(fs.realpathSync(cli))));
        expect(output).toContain(process.version);
        expect(output).toContain("0.1.10 · up to date");
        expect(output).toContain("could not reach npm");
        // the menu's quiet check, then the two asked for
        expect(fetch).toHaveBeenCalledTimes(3);
    });

    it("offers no update for an install the menu cannot update", async () => {
        const checkout = write(path.join(directory, "checkout", "dist", "cli.js"));
        const fetch = metadata();
        const output = await menu("runtime\nback\nquit\n", options({ cliPath: checkout, fetch }));
        expect(output).toContain("update it where it came from (checkout)");
        expect(output).not.toContain("Check for updates");
        expect(fetch).not.toHaveBeenCalled();
    });
});

describe("runtime data", () => {
    it("reads the database, the newest daily backup, recent failed wakes and live sessions by version without writing", async () => {
        const { openDatabase } = await import("../src/modules/store/database");
        const { RoomStore } = await import("../src/modules/store/room-store");
        const { readRuntimeData } = await import("../src/modules/cli/runtime-screen");
        const data = path.join(directory, "runtime-data");
        const database = await openDatabase(data);
        const store = new RoomStore(database);
        const join = (name: string) => store.join({ room: "main", displayName: name, client: "Codex", workingDirectory: directory, workspaceRoot: null, resumeHandle: null }).agent_id;
        const [one, two, old, gone] = [join("One"), join("Two"), join("Old"), join("Gone")];
        store.heartbeat([one, two], "0.1.27");
        store.heartbeat([old], "0.1.9");
        store.heartbeat([gone], "0.1.27");
        store.disconnect([gone]);
        database.close();
        write(path.join(data, "concos.db.bak-daily-2098-12-31"));
        write(path.join(data, "concos.db.bak-daily-2099-01-01"));
        const nowMs = Date.now();
        write(path.join(data, "wake-failures.log"), [
            JSON.stringify({ at: new Date(nowMs - 2 * 60 * 60 * 1000).toISOString(), reason: "x" }),
            JSON.stringify({ at: new Date(nowMs - 30 * 60 * 60 * 1000).toISOString(), reason: "y" }),
        ].join("\n") + "\n");
        const before = fs.statSync(path.join(data, "concos.db")).mtimeMs;

        const read = readRuntimeData(data, nowMs);
        expect(read.database).toMatchObject({ schema: expect.any(Number) });
        expect(read.database!.bytes).toBeGreaterThan(0);
        // opening the database made today's backup too; the newest by name wins
        expect(read.newestBackup).toBe("2099-01-01");
        expect(read.failedWakes).toBe(1);
        expect(read.sessions).toEqual([{ version: "0.1.27", count: 2 }, { version: "0.1.9", count: 1 }]);
        expect(fs.statSync(path.join(data, "concos.db")).mtimeMs).toBe(before);
        expect(readRuntimeData(path.join(directory, "nothing-here"), nowMs)).toMatchObject({ database: null, newestBackup: null, failedWakes: 0, sessions: [] });
    });
});

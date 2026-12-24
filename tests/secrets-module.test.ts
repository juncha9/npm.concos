import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkArguments } from "../src/modules/mcp/tool-schema";
import { createSecretsTools, SecretPromptHub } from "../src/modules/secrets";
import { removeDirectory } from "./remove-directory";

const tempDirs: string[] = [];

function makeWorkspace(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "concos-secrets-test-"));
    tempDirs.push(dir);
    return dir;
}

function writeFile(root: string, rel: string, content: string): void {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content, "utf8");
}

function parseJsonResult(result: { content: { type: "text"; text: string }[]; isError?: boolean }): Record<string, unknown> {
    expect(result.isError).not.toBe(true);
    return JSON.parse(result.content[0].text) as Record<string, unknown>;
}

afterEach(async () => {
    for(const dir of tempDirs.splice(0)) {
        await removeDirectory(dir);
    }
});

describe("secrets module tools and format adapters", () => {
    it("supports dotenv, credstore, jsonc, yaml, ini, and opaque formats across env_files/list/set/get/rename/comment/diff/unset", async () => {
        const root = makeWorkspace();
        writeFile(root, ".env", "# database password\nDB_PASSWORD=super-secret-db-pass\nPORT=3000\n");
        writeFile(root, ".env.example", "# database password\nDB_PASSWORD=\nPORT=3000\nEXTRA_KEY=hello\n");
        writeFile(root, ".creds/db.md", "## prod\n- password: `cred-secret-val`\n");
        writeFile(root, "appsettings.jsonc", "{\n  // comment\n  \"Jwt\": { \"SigningKey\": \"json-secret\" }\n}\n");
        writeFile(root, "config.yaml", "database:\n  password: yaml-secret\n");
        writeFile(root, "app.ini", "[auth]\ntoken = ini-secret\n");
        writeFile(root, "keys/server.pem", "-----BEGIN PRIVATE KEY-----\nLINE1\n-----END PRIVATE KEY-----\n");

        const hub = new SecretPromptHub({ isWebUiActive: () => true });
        const { tools } = createSecretsTools({
            promptHub: hub,
            resolveWorkspaceRoot: () => root,
            resolveRequester: () => ({ agentId: "agt_1", agentName: "AK:A 개발02" }),
        });
        const byName = new Map(tools.map((entry) => [entry.definition.name, entry]));

        const call = async (name: string, rawArgs: Record<string, unknown>) => {
            const entry = byName.get(name)!;
            const checked = checkArguments(entry.definition.inputSchema, rawArgs);
            expect(checked.ok, JSON.stringify(checked)).toBe(true);
            return await entry.runner((checked as { ok: true; values: Record<string, unknown> }).values);
        };

        // env_files discovers all 6 formats without exposing values
        const filesPayload = parseJsonResult(await call("env_files", {}));
        const listedFiles = (filesPayload.files as { file: string; format: string }[]).map((item) => [item.file, item.format]);
        expect(listedFiles).toEqual(expect.arrayContaining([
            [".env", "dotenv"],
            [".creds/db.md", "credstore"],
            ["appsettings.jsonc", "json"],
            ["config.yaml", "yaml"],
            ["app.ini", "ini"],
            ["keys/server.pem", "opaque"],
        ]));
        expect(JSON.stringify(filesPayload)).not.toContain("super-secret-db-pass");
        expect(JSON.stringify(filesPayload)).not.toContain("cred-secret-val");

        // env_list across formats never returns values
        const credList = parseJsonResult(await call("env_list", { file: ".creds/db.md" }));
        expect(credList.format).toBe("credstore");
        expect((credList.entries as { key: string; status: string }[])[0]).toMatchObject({ key: "prod/password", status: "set" });
        expect(JSON.stringify(credList)).not.toContain("cred-secret-val");

        const jsonList = parseJsonResult(await call("env_list", { file: "appsettings.jsonc" }));
        expect((jsonList.entries as { key: string }[])[0].key).toBe("Jwt.SigningKey");

        const yamlList = parseJsonResult(await call("env_list", { file: "config.yaml" }));
        expect((yamlList.entries as { key: string }[])[0].key).toBe("database.password");

        const iniList = parseJsonResult(await call("env_list", { file: "app.ini" }));
        expect((iniList.entries as { key: string }[])[0].key).toBe("auth.token");

        const opaqueList = parseJsonResult(await call("env_list", { file: "keys/server.pem" }));
        expect(opaqueList.format).toBe("opaque");

        // env_diff compares without leaking values
        const diff = parseJsonResult(await call("env_diff", { left: ".env.example", right: ".env" }));
        expect(diff.valueEqual).toContain("PORT");
        expect(diff.valueDiffers).toContain("DB_PASSWORD");
        expect((diff.onlyInLeft as { key: string }[]).map((i) => i.key)).toContain("EXTRA_KEY");

        // env_set generate, copy, literal
        const genRes = parseJsonResult(await call("env_set", {
            file: ".env",
            key: "JWT_SECRET",
            source: { generate: { bytes: 24, format: "hex" } },
            comment: "jwt signing secret",
        }));
        expect(genRes.status).toBe("added");

        const copyRes = parseJsonResult(await call("env_set", {
            file: ".env",
            key: "COPIED_CRED",
            source: { copy: { file: ".creds/db.md", key: "prod/password" } },
        }));
        expect(copyRes.status).toBe("added");

        const litRes = parseJsonResult(await call("env_set", {
            file: "config.yaml",
            key: "database.port",
            source: { literal: 5432 },
        }));
        expect(litRes.status).toBe("added");

        // env_get returns exact value + secret notice for secret-like keys
        const getRes = parseJsonResult(await call("env_get", {
            file: ".env",
            key: "COPIED_CRED",
            reason: "verify copied value in test",
        }));
        expect(getRes.value).toBe("cred-secret-val");

        const secretGetRes = parseJsonResult(await call("env_get", {
            file: ".env",
            key: "JWT_SECRET",
            reason: "verify generated secret format",
        }));
        expect(String(secretGetRes.value)).toMatch(/^[0-9a-f]{48}$/);
        expect(String(secretGetRes.notice)).toContain("conversation record");

        // env_rename, env_comment, env_unset
        expect(parseJsonResult(await call("env_rename", { file: ".env", from: "COPIED_CRED", to: "RENAMED_CRED" })).status).toBe("renamed");
        expect(parseJsonResult(await call("env_comment", { file: ".env", key: "PORT", comment: "http port" })).status).toBe("commented");
        expect(parseJsonResult(await call("env_unset", { file: ".env", key: "RENAMED_CRED" })).status).toBe("removed");

        await hub.close();
    });

    it("blocks path traversal outside the workspace root and reports missing workspace cleanly", async () => {
        const root = makeWorkspace();
        const outside = makeWorkspace();
        writeFile(outside, ".env", "OUTSIDE_SECRET=leaked\n");

        const hub = new SecretPromptHub({ isWebUiActive: () => true });
        const { tools } = createSecretsTools({
            promptHub: hub,
            resolveWorkspaceRoot: () => root,
        });
        const envList = tools.find((entry) => entry.definition.name === "env_list")!;
        const traversal = await envList.runner({ file: path.relative(root, path.join(outside, ".env")) });
        expect(traversal.isError).toBe(true);
        expect(traversal.content[0].text).toContain("inside the project root");

        const noWorkspace = createSecretsTools({
            promptHub: hub,
            resolveWorkspaceRoot: () => null,
        });
        const noWsResult = await noWorkspace.tools[0].runner({});
        expect(noWsResult.isError).toBe(true);
        expect(noWsResult.content[0].text).toContain("No workspace directory");

        await hub.close();
    });

    it("executes env_run with {{KEY}} substitution and masks secret values in stdout and stderr", async () => {
        const root = makeWorkspace();
        const secretValue = "TopSecret-Value-987654321";
        writeFile(root, ".env", `API_TOKEN=${secretValue}\n`);

        const hub = new SecretPromptHub({ isWebUiActive: () => true });
        const { tools } = createSecretsTools({
            promptHub: hub,
            resolveWorkspaceRoot: () => root,
        });
        const envRun = tools.find((entry) => entry.definition.name === "env_run")!;
        const checked = checkArguments(envRun.definition.inputSchema, {
            file: ".env",
            command: process.execPath,
            args: ["-e", "process.stdout.write('out:' + process.env.TEST_TOK); process.stderr.write('err:' + process.env.TEST_TOK);"],
            env: { TEST_TOK: "{{API_TOKEN}}" },
        });
        expect(checked.ok).toBe(true);

        const result = parseJsonResult(await envRun.runner((checked as { ok: true; values: Record<string, unknown> }).values));
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain("***API_TOKEN***");
        expect(result.stderr).toContain("***API_TOKEN***");
        expect(String(result.stdout)).not.toContain(secretValue);
        expect(String(result.stderr)).not.toContain(secretValue);

        await hub.close();
    });
});

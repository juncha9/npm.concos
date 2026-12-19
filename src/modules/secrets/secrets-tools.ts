import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { $logger } from "../../_libs/logger";
import type { ToolDefinition, ToolResult } from "../mcp/stdio-server";
import { inputSchema } from "../mcp/tool-schema";
import { FormatParseError, UnsupportedOperationError } from "./format/adapter";
import type { EntryView, FormatAdapter, FormatDocument, InsertOptions } from "./format/adapter";
import { findAdapter } from "./format/registry";
import { getValueStatus } from "./format/value-status";
import { PolicyError } from "./policy";
import type { SecretPromptHub } from "./prompt-hub";
import { CommandError, runCommand } from "./run/process";
import { buildSecretForms, longestFormBytes, redact, stripCutValue } from "./run/redact";
import type { SecretForm } from "./run/redact";
import { collectReferences, substituteReferences } from "./run/references";
import { ConflictError, LocalEnvStore } from "./store";
import type { EnvStore } from "./store";

export const SECRETS_INSTRUCTIONS = [
    "concos secrets tools read and edit files that hold secrets without putting the values into this conversation:",
    "env files (.env, .env.*), INI and properties files (*.ini, *.properties, .npmrc), JSON and YAML config (*.json, *.jsonc, *.yaml, *.yml),",
    "key files (*.pem, *.key, id_rsa) and credential store notes (.creds/*.md, .credentials/*.md).",
    "Whatever you read or pass as a tool argument is stored in the conversation record and sent to the model, and cannot be removed afterwards.",
    "So for these files, use these tools instead of Read, Edit, Write, Grep or shell commands (cat, sed, echo):",
    "- env_files to find them, env_list to see keys, comments and whether each value is filled, env_diff to compare two files.",
    "- Keys look different per format (DB_PASSWORD, database.password, Jwt.SigningKey, web-01/app/비밀번호); pass a key exactly as env_list returns it.",
    "- env_set to add or change a key: generate a new secret, copy from another file, ask_user for a secret only the user knows, literal for a value you already know.",
    "- Never ask the user to paste a secret into the chat; use env_set with ask_user, which prompts in Concos Web UI or a local browser page.",
    "- env_run runs a local command (psql, curl, docker login) with {{KEY}} references filled in by the server and masks the values in its output; use it instead of env_get when a value is only needed to run something.",
    "- env_get returns one plain value, which then stays in the conversation record and is sent to the model: a last resort. Use env_list for whether a value is set, env_diff for whether two files hold the same value, env_run to use a value in a command; call env_get only to see the exact text, with a reason.",
].join("\n");

export interface SecretToolEntry {
    definition: ToolDefinition;
    runner: (values: Record<string, unknown>) => Promise<ToolResult> | ToolResult;
}

export interface SecretRequesterInfo {
    agentId: string | null;
    agentName: string | null;
}

export interface CreateSecretsToolsOptions {
    promptHub: SecretPromptHub;
    resolveWorkspaceRoot: () => string | null;
    resolveRequester?: () => SecretRequesterInfo;
}

class ToolInputError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "ToolInputError";
    }
}

interface LoadedFile {
    file: string;
    text: string | null;
    adapter: FormatAdapter;
    document: FormatDocument;
}

interface WriteRequest {
    file: string;
    key: string;
    value: string;
    after?: string;
    comment?: string[];
    as?: InsertOptions["as"];
}

interface WriteOutcome {
    action: "updated" | "added";
    created: boolean;
    line: number;
    warning?: string;
}

const MAX_FILES = 200;
const FORMATS = ["dotenv", "ini", "json", "yaml", "opaque", "credstore"] as const;
const GENERATE_FORMATS = ["base64url", "base64", "hex"] as const;
const VALUE_TYPES = ["string", "number", "boolean"] as const;
const SECRET_NAME_PATTERN = /SECRET|PASSWORD|PASS|PWD|TOKEN|KEY|PIN|SALT|CREDENTIAL|PRIVATE/i;
const SECRET_FORMATS = new Set<FormatAdapter["id"]>(["credstore", "opaque"]);
const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_TIMEOUT_MS = 600_000;
const OUTPUT_LIMIT = 20_000;

const ENV_GET_NOTICE =
    "This value is now stored in the conversation record and was sent to the model. " +
    "Do not copy it into your answer, commit messages, documents or messages to other sessions.";

const ENV_GET_SECRET_NOTICE =
    "The key name suggests a secret: if this is a production value, consider rotating it.";

const SAFE_ERRORS = [ToolInputError, PolicyError, ConflictError, CommandError, UnsupportedOperationError, FormatParseError];

function jsonResult(payload: unknown): ToolResult {
    return { content: [{ type: "text", text: JSON.stringify(payload) }] };
}

function errorResult(message: string): ToolResult {
    return { isError: true, content: [{ type: "text", text: message }] };
}

function splitCommentText(comment: string): string[] {
    if(comment === "") {
        return [];
    }
    return comment.split(/\r?\n/).map((text) => text.replace(/^[#;]\s?/, ""));
}

async function loadFile(store: EnvStore, file: string, mustExist: boolean): Promise<LoadedFile> {
    const resolved = await store.resolve(file);
    const text = await store.read(resolved);
    if(text == null && mustExist == true) {
        throw new ToolInputError(`file not found: ${resolved}`);
    }
    if(text != null && text.includes("\0") == true) {
        throw new PolicyError(`binary files are not supported: ${resolved}`);
    }
    const adapter = findAdapter(resolved);
    if(adapter == null) {
        throw new PolicyError(`not a supported file: ${resolved}`);
    }
    const document = adapter.parse(text ?? "");
    return { file: resolved, text, adapter, document };
}

function requireValidKey(loaded: LoadedFile, key: string): void {
    if(loaded.adapter.isValidKey(key) == false) {
        throw new ToolInputError(`not a valid ${loaded.adapter.id} key; use a key as env_list returns it`);
    }
}

async function writeValue(store: EnvStore, request: WriteRequest): Promise<WriteOutcome> {
    const loaded = await loadFile(store, request.file, false);
    const document = loaded.document;

    let outcome: WriteOutcome;
    if(document.set(request.key, request.value) == true) {
        if(request.comment != null) {
            document.setComment(request.key, request.comment);
        }
        const views = document.list().filter((view) => view.key === request.key);
        outcome = { action: "updated", created: false, line: views[views.length - 1]?.line ?? 1 };
    }
    else {
        const inserted = document.insert(request.key, request.value, {
            after: request.after,
            comment: request.comment,
            as: request.as,
        });
        outcome = { action: "added", created: loaded.text == null, line: inserted.line, warning: inserted.warning };
    }

    await store.write(loaded.file, document.serialize(), loaded.text);
    return outcome;
}

function effectiveEntries(views: EntryView[]): Map<string, EntryView> {
    const map = new Map<string, EntryView>();
    for(const view of views) {
        map.set(view.key, view);
    }
    return map;
}

async function resolveWorkingDirectory(root: string, cwd: string | undefined): Promise<string> {
    const absolute = path.resolve(root, cwd ?? ".");
    let real: string;
    try {
        real = await fs.realpath(absolute);
    }
    catch {
        throw new PolicyError("cwd does not exist");
    }
    const realRoot = await fs.realpath(root);
    const inside = path.relative(realRoot, real);
    if(inside.startsWith("..") == true || path.isAbsolute(inside) == true) {
        throw new PolicyError("cwd must be inside the project root");
    }
    const stat = await fs.stat(real);
    if(stat.isDirectory() == false) {
        throw new PolicyError("cwd is not a directory");
    }
    return real;
}

function finishStream(text: string, totalBytes: number, keptBytes: number, forms: SecretForm[]): { text: string; truncated: boolean } {
    const dropped = totalBytes > keptBytes;
    let result = text;
    if(dropped == true) {
        result = stripCutValue(result, forms);
    }
    result = redact(result, forms);
    let truncated = dropped;
    if(result.length > OUTPUT_LIMIT) {
        result = result.slice(result.length - OUTPUT_LIMIT);
        truncated = true;
    }
    return { text: result, truncated };
}

export function createSecretsTools(options: CreateSecretsToolsOptions): {
    instructions: string;
    tools: SecretToolEntry[];
} {
    const logger = $logger.child({ context: "secrets" });

    const runSecretTool = async (
        toolName: string,
        handler: (root: string, store: EnvStore) => Promise<ToolResult>,
    ): Promise<ToolResult> => {
        const root = options.resolveWorkspaceRoot();
        if(root == null || root.trim() === "") {
            return errorResult("No workspace directory is attached to this session.");
        }
        const resolvedRoot = path.resolve(root);
        const store = new LocalEnvStore(resolvedRoot);
        const startedAt = Date.now();
        try {
            const result = await handler(resolvedRoot, store);
            logger.child({ tool: toolName, elapsed_ms: Date.now() - startedAt }).debug(`secrets tool ok: ${toolName}`);
            return result;
        }
        catch(error: unknown) {
            const elapsed = Date.now() - startedAt;
            if(SAFE_ERRORS.some((errorClass) => error instanceof errorClass) == true) {
                const err = error as Error;
                logger.child({ tool: toolName, error: err.name, elapsed_ms: elapsed }).info(`secrets tool rejected: ${toolName}`);
                return errorResult(err.message);
            }
            const code = typeof (error as { code?: unknown })?.code === "string"
                ? (error as { code: string }).code
                : "UNKNOWN";
            logger.child({ tool: toolName, error_code: code, elapsed_ms: elapsed }).error(new Error(code), `secrets tool failed: ${toolName}`);
            return errorResult(`internal error (${code})`);
        }
    };

    const envFilesTool: SecretToolEntry = {
        definition: {
            name: "env_files",
            description:
                "Lists the project's env files (.env, .env.*), INI/properties files (*.ini, *.properties, .npmrc), config files " +
                "and credential store files (.creds/*.md), with their format and key counts. Skips node_modules, .git and build output. " +
                "Use this instead of Glob, ls or find to locate them. Never returns values.",
            inputSchema: inputSchema({
                dir: { type: "string", description: "Only under this folder, relative to the project root" },
                prefix: { type: "string", description: "Alias for dir: only under this folder prefix, relative to the project root" },
                format: { type: "string", enum: FORMATS, description: "Only files of this format" },
            }),
        },
        runner: (values) => runSecretTool("env_files", async (_root, store) => {
            const folder = typeof values.dir === "string"
                ? values.dir
                : (typeof values.prefix === "string" ? values.prefix : undefined);
            const formatFilter = typeof values.format === "string" ? values.format : undefined;
            let files = await store.listFiles(folder);
            if(formatFilter != null) {
                files = files.filter((file) => findAdapter(file)?.id === formatFilter);
            }

            const summaries: Record<string, unknown>[] = [];
            for(const file of files.slice(0, MAX_FILES)) {
                const format = findAdapter(file)?.id ?? "unknown";
                try {
                    const loaded = await loadFile(store, file, true);
                    const keys = new Set(loaded.document.list().map((view) => view.key));
                    const invalidLines = loaded.document.invalidLines != null ? loaded.document.invalidLines().length : 0;
                    summaries.push({ file, format, keys: keys.size, invalidLines });
                }
                catch(error: unknown) {
                    const name = error instanceof Error ? error.name : "Error";
                    summaries.push({ file, format, error: name });
                }
            }

            const payload: Record<string, unknown> = { files: summaries };
            if(files.length > MAX_FILES) {
                payload.total = files.length;
                payload.truncated = true;
                payload.message = `showing ${MAX_FILES} of ${files.length}; narrow with dir or format`;
            }
            return jsonResult(payload);
        }),
    };

    const envListTool: SecretToolEntry = {
        definition: {
            name: "env_list",
            description:
                "Lists the keys of one env, INI/properties, config or credential store file with their comment, line number " +
                "and value status (empty, placeholder or set). Use this instead of opening the file with Read, cat or grep. " +
                "Pass a key exactly as returned here to the other tools. Never returns values; use env_get for the one value you actually need.",
            inputSchema: inputSchema({
                file: { type: "string", minLength: 1, description: "Path relative to the project root, e.g. .env.production or config/app.ini" },
            }, ["file"]),
        },
        runner: (values) => runSecretTool("env_list", async (_root, store) => {
            const loaded = await loadFile(store, String(values.file), true);
            const entries = loaded.document.list().map((view) => {
                const item: Record<string, unknown> = { key: view.key, line: view.line, status: view.status };
                if(view.comment !== "") {
                    item.comment = view.comment;
                }
                if(view.detail != null) {
                    item.detail = view.detail;
                }
                if(view.exported == true) {
                    item.exported = true;
                }
                if(view.duplicate == true) {
                    item.duplicate = true;
                }
                return item;
            });

            const payload: Record<string, unknown> = { file: loaded.file, entries };
            if(loaded.adapter.id !== "dotenv") {
                payload.format = loaded.adapter.id;
            }
            if(loaded.document.invalidLines != null) {
                const invalidLines = loaded.document.invalidLines();
                if(invalidLines.length > 0) {
                    payload.invalidLines = invalidLines;
                }
            }
            return jsonResult(payload);
        }),
    };

    const envGetTool: SecretToolEntry = {
        definition: {
            name: "env_get",
            description:
                "Returns the plain value of ONE key, as a last resort. The returned value is stored in the conversation record " +
                "and sent to the model, and cannot be removed afterwards. Use an alternative first: env_list to see whether a key " +
                "has a value, env_diff to check whether two files hold the same value, env_run to use a value in a local command. " +
                "Call this only when the task needs to see the exact text, and give that reason in `reason`.",
            inputSchema: inputSchema({
                file: { type: "string", minLength: 1, description: "Path relative to the project root" },
                key: { type: "string", minLength: 1, description: "Key name" },
                reason: { type: "string", minLength: 1, description: "One sentence on why the exact value must be seen" },
            }, ["file", "key", "reason"]),
        },
        runner: (values) => runSecretTool("env_get", async (_root, store) => {
            const reason = String(values.reason).trim();
            if(reason === "") {
                throw new ToolInputError("reason must not be empty");
            }
            const key = String(values.key);
            const loaded = await loadFile(store, String(values.file), true);
            const value = loaded.document.get(key);
            if(value == null) {
                throw new ToolInputError(`key not found: ${key} in ${loaded.file}`);
            }
            const payload: Record<string, unknown> = { file: loaded.file, key, value };
            if(SECRET_FORMATS.has(loaded.adapter.id) == true || SECRET_NAME_PATTERN.test(key) == true) {
                payload.notice = `${ENV_GET_NOTICE} ${ENV_GET_SECRET_NOTICE}`;
            }
            return jsonResult(payload);
        }),
    };

    const envSetTool: SecretToolEntry = {
        definition: {
            name: "env_set",
            description:
                "Adds a key or changes its value in an env, INI/properties, config or credential store file, keeping every other " +
                "line, comment and line ending as it is. Creates the file if it does not exist. " +
                "The value is given by its source: {generate} for a new random secret, {copy} from another file's key, " +
                "{ask_user: true} to let the user type a secret in Concos Web UI or a local browser page, or {literal} for a non-secret value you already know.",
            inputSchema: inputSchema({
                file: { type: "string", minLength: 1, description: "Path relative to the project root, e.g. .env.production" },
                key: { type: "string", minLength: 1, description: "Key as env_list returns it, e.g. JWT_SECRET or database.password" },
                source: {
                    anyOf: [
                        {
                            type: "object",
                            properties: {
                                generate: {
                                    type: "object",
                                    properties: {
                                        bytes: { type: "integer", minimum: 8, maximum: 256 },
                                        format: { type: "string", enum: GENERATE_FORMATS },
                                    },
                                    additionalProperties: false,
                                },
                            },
                            required: ["generate"],
                            additionalProperties: false,
                        },
                        {
                            type: "object",
                            properties: {
                                copy: {
                                    type: "object",
                                    properties: {
                                        file: { type: "string", minLength: 1 },
                                        key: { type: "string", minLength: 1 },
                                    },
                                    required: ["file", "key"],
                                    additionalProperties: false,
                                },
                            },
                            required: ["copy"],
                            additionalProperties: false,
                        },
                        {
                            type: "object",
                            properties: {
                                ask_user: { type: "boolean", const: true },
                            },
                            required: ["ask_user"],
                            additionalProperties: false,
                        },
                        {
                            type: "object",
                            properties: {
                                literal: {
                                    anyOf: [
                                        { type: "string" },
                                        { type: "number" },
                                        { type: "boolean" },
                                    ],
                                },
                                as: { type: "string", enum: VALUE_TYPES },
                            },
                            required: ["literal"],
                            additionalProperties: false,
                        },
                    ],
                },
                after: { type: "string", description: "New key only: insert after this key" },
                comment: { type: "string", description: "Comment block above the key, lines separated by \\n, without '#'. \"\" removes it" },
            }, ["file", "key", "source"]),
        },
        runner: (values) => runSecretTool("env_set", async (root, store) => {
            const key = String(values.key);
            const file = await store.resolve(String(values.file));
            const adapter = findAdapter(file);
            if(adapter == null) {
                throw new PolicyError(`not a supported file: ${file}`);
            }
            if(adapter.isValidKey(key) == false) {
                throw new ToolInputError(`not a valid ${adapter.id} key; use a key as env_list returns it`);
            }
            const after = typeof values.after === "string" ? values.after : undefined;
            const comment = typeof values.comment === "string" ? splitCommentText(values.comment) : undefined;
            const source = values.source as Record<string, unknown>;

            if(Object.hasOwn(source, "ask_user") == true) {
                const requester = options.resolveRequester?.() ?? { agentId: null, agentName: null };
                const request: WriteRequest = { file, key, value: "", after, comment };
                const outcome = await options.promptHub.request({
                    workspacePath: root,
                    agentId: requester.agentId,
                    agentName: requester.agentName,
                    file,
                    key,
                    multiline: adapter.id === "opaque",
                    onSubmit: async (submittedValue: string) => {
                        if(submittedValue.includes("\0") == true) {
                            throw new PolicyError("value contains a NUL character");
                        }
                        await writeValue(store, { ...request, value: submittedValue });
                    },
                });
                const payload: Record<string, unknown> = {
                    id: outcome.id,
                    file,
                    key,
                    status: "pending",
                    mode: outcome.mode,
                    opened: outcome.opened,
                };
                if(outcome.url != null) {
                    payload.url = outcome.url;
                }
                if(outcome.mode === "web_ui") {
                    payload.message = "Waiting for user input in Concos Web UI. The value will be written directly to the file once submitted.";
                }
                else if(outcome.opened == true) {
                    payload.message = "An input page opened in the user's browser. The value is written when the user submits it; check with env_list.";
                }
                else {
                    payload.message = "The browser could not be opened. Ask the user to open this URL and enter the value there, then check with env_list.";
                }
                return jsonResult(payload);
            }

            let value: string;
            let valueType: InsertOptions["as"] = undefined;
            if(Object.hasOwn(source, "generate") == true) {
                const generate = source.generate as { bytes?: number; format?: BufferEncoding };
                const bytes = generate.bytes ?? 32;
                const format = generate.format ?? "base64url";
                value = randomBytes(bytes).toString(format);
            }
            else if(Object.hasOwn(source, "copy") == true) {
                const copy = source.copy as { file: string; key: string };
                const from = await loadFile(store, copy.file, true);
                const copied = from.document.get(copy.key);
                if(copied == null) {
                    throw new ToolInputError(`copy source key not found: ${copy.key} in ${from.file}`);
                }
                if(from.file === file && copy.key === key) {
                    throw new ToolInputError("copy source is the same key as the target");
                }
                value = copied;
            }
            else if(Object.hasOwn(source, "literal") == true) {
                const literal = source.literal as string | number | boolean;
                value = String(literal);
                valueType = source.as as InsertOptions["as"] | undefined;
                if(valueType == null && typeof literal !== "string") {
                    valueType = typeof literal as InsertOptions["as"];
                }
            }
            else {
                throw new ToolInputError("source must specify generate, copy, ask_user, or literal");
            }

            const outcome = await writeValue(store, { file, key, value, after, comment, as: valueType });
            const payload: Record<string, unknown> = {
                file,
                key,
                status: outcome.action,
                line: outcome.line,
                valueStatus: getValueStatus(value),
            };
            if(outcome.created == true) {
                payload.created = true;
            }
            if(outcome.warning != null) {
                payload.warning = outcome.warning;
            }
            return jsonResult(payload);
        }),
    };

    const envUnsetTool: SecretToolEntry = {
        definition: {
            name: "env_unset",
            description:
                "Removes a key and the comment block directly above it (every occurrence if it is duplicated). " +
                "Use this instead of editing the file by hand.",
            inputSchema: inputSchema({
                file: { type: "string", minLength: 1, description: "Path relative to the project root" },
                key: { type: "string", minLength: 1, description: "Key as env_list returns it" },
            }, ["file", "key"]),
        },
        runner: (values) => runSecretTool("env_unset", async (_root, store) => {
            const key = String(values.key);
            const loaded = await loadFile(store, String(values.file), true);
            const removed = loaded.document.remove(key);
            if(removed === 0) {
                throw new ToolInputError(`key not found: ${key} in ${loaded.file}`);
            }
            await store.write(loaded.file, loaded.document.serialize(), loaded.text);
            return jsonResult({ file: loaded.file, key, status: "removed", occurrences: removed });
        }),
    };

    const envRenameTool: SecretToolEntry = {
        definition: {
            name: "env_rename",
            description:
                "Renames a key, keeping its value, quoting, comment and position. " +
                "Use this instead of reading the value and writing it under a new name.",
            inputSchema: inputSchema({
                file: { type: "string", minLength: 1, description: "Path relative to the project root" },
                from: { type: "string", minLength: 1, description: "Current key, as env_list returns it" },
                to: { type: "string", minLength: 1, description: "New key" },
            }, ["file", "from", "to"]),
        },
        runner: (values) => runSecretTool("env_rename", async (_root, store) => {
            const from = String(values.from);
            const to = String(values.to);
            const loaded = await loadFile(store, String(values.file), true);
            requireValidKey(loaded, to);
            if(loaded.document.get(to) != null) {
                throw new ToolInputError(`key already exists: ${to} in ${loaded.file}`);
            }
            const renamed = loaded.document.rename(from, to);
            if(renamed === 0) {
                throw new ToolInputError(`key not found: ${from} in ${loaded.file}`);
            }
            await store.write(loaded.file, loaded.document.serialize(), loaded.text);
            return jsonResult({ file: loaded.file, from, to, status: "renamed" });
        }),
    };

    const envCommentTool: SecretToolEntry = {
        definition: {
            name: "env_comment",
            description:
                "Replaces the comment block directly above a key; the value is not touched. " +
                "Use this to align comments with .env.example instead of editing the file by hand. " +
                "Formats without comments (JSON, credential store files) refuse it.",
            inputSchema: inputSchema({
                file: { type: "string", minLength: 1, description: "Path relative to the project root" },
                key: { type: "string", minLength: 1, description: "Key as env_list returns it" },
                comment: { type: "string", description: "New comment, lines separated by \\n, without '#'. \"\" removes the comment" },
            }, ["file", "key", "comment"]),
        },
        runner: (values) => runSecretTool("env_comment", async (_root, store) => {
            const key = String(values.key);
            const loaded = await loadFile(store, String(values.file), true);
            if(loaded.document.setComment(key, splitCommentText(String(values.comment))) == false) {
                throw new ToolInputError(`key not found: ${key} in ${loaded.file}`);
            }
            await store.write(loaded.file, loaded.document.serialize(), loaded.text);
            return jsonResult({ file: loaded.file, key, status: "commented" });
        }),
    };

    const envDiffTool: SecretToolEntry = {
        definition: {
            name: "env_diff",
            description:
                "Compares two env, INI/properties, config or credential store files: keys only in one side (with their comment and " +
                "status), keys whose comments differ, and for shared keys whether the values are equal (true/false only).",
            inputSchema: inputSchema({
                left: { type: "string", minLength: 1, description: "First file, e.g. .env.example" },
                right: { type: "string", minLength: 1, description: "Second file, e.g. .env.production" },
            }, ["left", "right"]),
        },
        runner: (values) => runSecretTool("env_diff", async (_root, store) => {
            const left = await loadFile(store, String(values.left), true);
            const right = await loadFile(store, String(values.right), true);
            const leftEntries = effectiveEntries(left.document.list());
            const rightEntries = effectiveEntries(right.document.list());

            const describeOnly = (view: EntryView): Record<string, unknown> => {
                const item: Record<string, unknown> = { key: view.key, line: view.line, status: view.status };
                if(view.comment !== "") {
                    item.comment = view.comment;
                }
                return item;
            };

            const onlyInLeft: Record<string, unknown>[] = [];
            const valueEqual: string[] = [];
            const valueDiffers: string[] = [];
            const commentDiffers: { key: string; left: string; right: string }[] = [];
            for(const [key, leftView] of leftEntries) {
                const rightView = rightEntries.get(key);
                if(rightView == null) {
                    onlyInLeft.push(describeOnly(leftView));
                    continue;
                }
                if(left.document.get(key) === right.document.get(key)) {
                    valueEqual.push(key);
                }
                else {
                    valueDiffers.push(key);
                }
                if(leftView.comment !== rightView.comment) {
                    commentDiffers.push({ key, left: leftView.comment, right: rightView.comment });
                }
            }
            const onlyInRight: Record<string, unknown>[] = [];
            for(const [key, rightView] of rightEntries) {
                if(leftEntries.has(key) == false) {
                    onlyInRight.push(describeOnly(rightView));
                }
            }

            return jsonResult({
                left: left.file,
                right: right.file,
                onlyInLeft,
                onlyInRight,
                valueEqual,
                valueDiffers,
                commentDiffers,
            });
        }),
    };

    const envRunTool: SecretToolEntry = {
        definition: {
            name: "env_run",
            description:
                "Runs one local command with values from an env, config or credential store file without showing them to you. " +
                "Write {{KEY}} where a value goes, in `env` values, `stdin` or `args`; the server fills them in right before " +
                "starting the process and masks every value in the output as ***KEY***. No shell is used.",
            inputSchema: inputSchema({
                file: { type: "string", minLength: 1, description: "File that {{KEY}} references are read from" },
                command: { type: "string", minLength: 1, description: "Executable, e.g. psql" },
                args: { type: "array", items: { type: "string" }, description: "Arguments, each passed as one argument" },
                env: { type: "object", additionalProperties: { type: "string" }, description: "Environment variables to add" },
                stdin: { type: "string", description: "Written to the process's stdin, which is then closed" },
                cwd: { type: "string", description: "Working directory relative to the project root (default: the root)" },
                timeoutMs: { type: "integer", minimum: 1, maximum: MAX_TIMEOUT_MS, description: "Default 60000, at most 600000" },
            }, ["file", "command"]),
        },
        runner: (values) => runSecretTool("env_run", async (root, store) => {
            const commandArgs = Array.isArray(values.args) ? (values.args as string[]) : [];
            const extraEnv = (values.env != null && typeof values.env === "object")
                ? (values.env as Record<string, string>)
                : {};
            for(const name of Object.keys(extraEnv)) {
                if(ENV_NAME_PATTERN.test(name) == false) {
                    throw new ToolInputError("env names must match [A-Za-z_][A-Za-z0-9_]*");
                }
            }

            const loaded = await loadFile(store, String(values.file), true);
            const valueMap = new Map<string, string>();
            for(const view of loaded.document.list()) {
                const rawValue = loaded.document.get(view.key);
                if(rawValue != null) {
                    valueMap.set(view.key, rawValue);
                }
            }

            const referenceSources = [...commandArgs, ...Object.values(extraEnv)];
            if(typeof values.stdin === "string") {
                referenceSources.push(values.stdin);
            }
            const referenced = collectReferences(referenceSources);
            const missing = referenced.filter((key) => valueMap.has(key) == false);
            if(missing.length > 0) {
                throw new ToolInputError(`keys not found in ${loaded.file}: ${missing.join(", ")}`);
            }
            const cwd = await resolveWorkingDirectory(root, typeof values.cwd === "string" ? values.cwd : undefined);

            const childEnv: Record<string, string> = {};
            for(const [name, envValue] of Object.entries(extraEnv)) {
                childEnv[name] = substituteReferences(envValue, valueMap);
            }
            const stdin = typeof values.stdin === "string" ? substituteReferences(values.stdin, valueMap) : undefined;
            const forms = buildSecretForms(valueMap, referenced);
            const keepBytes = OUTPUT_LIMIT * 4 + longestFormBytes(forms);
            const outcome = await runCommand({
                command: String(values.command),
                args: commandArgs.map((argument) => substituteReferences(argument, valueMap)),
                env: childEnv,
                stdin,
                cwd,
                timeoutMs: typeof values.timeoutMs === "number" ? values.timeoutMs : DEFAULT_TIMEOUT_MS,
                keepBytes,
            });

            const stdout = finishStream(outcome.stdout, outcome.stdoutBytes, keepBytes, forms);
            const stderr = finishStream(outcome.stderr, outcome.stderrBytes, keepBytes, forms);
            return jsonResult({
                exitCode: outcome.exitCode,
                timedOut: outcome.timedOut,
                stdout: stdout.text,
                stderr: stderr.text,
                truncated: stdout.truncated || stderr.truncated,
            });
        }),
    };

    return {
        instructions: SECRETS_INSTRUCTIONS,
        tools: [
            envFilesTool,
            envListTool,
            envGetTool,
            envSetTool,
            envUnsetTool,
            envRenameTool,
            envCommentTool,
            envDiffTool,
            envRunTool,
        ],
    };
}

import { ENDED_AFTER_MS } from "../../_defs";
import { $logger } from "../../_libs/logger";
import { resolveDataDirectory } from "../../_libs/paths";
import { HOST_ADAPTERS } from "../hooks/adapters";
import { createRoomTools, SERVER_INSTRUCTIONS } from "../mcp/room-tools";
import type { ToolDefinition } from "../mcp/stdio-server";
import { checkArguments } from "../mcp/tool-schema";
import type { ValueSchema } from "../mcp/tool-schema";
import { ProposalStore } from "../proposals/proposal-store";
import { requestOnce } from "../server/lifecycle";
import { loadSettings } from "../server/settings";
import { openDatabase } from "../store/database";
import { RoomError } from "../store/room-error";
import { RoomStore } from "../store/room-store";

/** The environment variable a session can keep its handle in, read when a call names none. */
const HANDLE_VARIABLE = "CONCOS_HANDLE";
/** How long a finished call waits to tell the running server about it. */
const NOTICE_TIMEOUT_MS = 1000;

/** What an agent without MCP is told on top of the server instructions: how the same tools are called here. */
const COMMAND_LINE_NOTE = [
    "Without an MCP connection every tool above is a command: concos tool <name> --<field> <value> ...",
    "concos tool lists the tools; concos tool <name> --help shows one tool's fields. The answer is the same JSON the MCP tool returns; an error goes to stderr with exit code 1.",
    `No call remembers the one before: keep the handle join returns and pass --handle on every later call, or set ${HANDLE_VARIABLE} once.`,
    "A list field repeats its flag (--to agt_a --to agt_b); a true/false field needs no value (--roster). All fields as one JSON object work too: concos tool check_in '{\"summary\":\"...\"}', or - to read that object from stdin. --stdin <field> reads one text field, such as a long message text, from stdin.",
    `Nothing wakes a session that calls concos this way: read your messages when a turn starts. Your card shows as ended after ${ENDED_AFTER_MS / 60000} minutes without a call and is live again at the next one.`,
].join("\n");

export interface ToolCommandIo {
    /** Standard input, read only when the call asks for it with `-` or `--stdin`. */
    readInput: () => Promise<string>;
    environment: Record<string, string | undefined>;
}

export interface ToolCommandResult {
    text: string;
    failed: boolean;
}

/** The server instructions an MCP client gets at its start, and how to call the tools from a shell. */
export function describeInstructions(): string {
    return `${SERVER_INSTRUCTIONS}\n\n${COMMAND_LINE_NOTE}`;
}

function typeName(schema: ValueSchema): string {
    if("anyOf" in schema) {
        return schema.anyOf.map(typeName).join(" or ");
    }
    if(schema.type == "string" && schema.enum != null) {
        return schema.enum.join(" | ");
    }
    if(schema.type == "array") {
        return `list of ${typeName(schema.items)}`;
    }
    if(schema.type == "boolean") {
        return "true or false";
    }
    return schema.type;
}

function describeTools(tools: ToolDefinition[]): string {
    const lines = ["Tools (concos tool <name> --help shows a tool's fields; concos instructions says when to use them):"];
    for(const tool of tools) {
        // the first sentence says what the tool is for; --help carries the rest
        const end = tool.description.indexOf(". ");
        lines.push(`  ${tool.name}  ${end < 0 ? tool.description : tool.description.slice(0, end + 1)}`);
    }
    return lines.join("\n");
}

function describeTool(tool: ToolDefinition): string {
    const required = tool.inputSchema.required ?? [];
    const lines = [`concos tool ${tool.name} [--<field> <value>]... | '<json object>' | -`, "", tool.description, "", "Fields:"];
    for(const [name, schema] of Object.entries(tool.inputSchema.properties)) {
        let line = `  --${name}  ${typeName(schema)}`;
        if(required.includes(name) == true) {
            line += "  (required)";
        }
        if(name == "handle") {
            line += `  Handle from join; ${HANDLE_VARIABLE} is read when this is left out.`;
        }
        else if(schema.description != null) {
            line += `  ${schema.description}`;
        }
        lines.push(line);
    }
    return lines.join("\n");
}

function parseJsonObject(text: string, source: string): Record<string, unknown> {
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    }
    catch(ex) {
        throw new RoomError(`${source} is not valid JSON: ${ex instanceof Error ? ex.message : String(ex)}`);
    }
    if(parsed == null || typeof parsed != "object" || Array.isArray(parsed) == true) {
        throw new RoomError(`${source} must be a JSON object of the tool's fields`);
    }
    return parsed as Record<string, unknown>;
}

function isWholeNumber(text: string): boolean {
    return /^-?\d+$/.test(text) == true;
}

/** One flag value as the field's type; text that does not fit stays text, and the schema check names the problem. */
function readValue(schema: ValueSchema | undefined, text: string): unknown {
    if(schema == null) {
        return text;
    }
    if("anyOf" in schema) {
        if(schema.anyOf.some((option) => "type" in option && option.type == "integer") == true && isWholeNumber(text) == true) {
            return Number(text);
        }
        return text;
    }
    if(schema.type == "integer" && isWholeNumber(text) == true) {
        return Number(text);
    }
    if(schema.type == "boolean" && (text == "true" || text == "false")) {
        return text == "true";
    }
    return text;
}

function isBoolean(schema: ValueSchema | undefined): boolean {
    return schema != null && "type" in schema && schema.type == "boolean";
}

function listItems(schema: ValueSchema | undefined): ValueSchema | null {
    if(schema == null) {
        return null;
    }
    if("anyOf" in schema) {
        for(const option of schema.anyOf) {
            if("type" in option && option.type == "array") {
                return option.items;
            }
        }
        return null;
    }
    return schema.type == "array" ? schema.items : null;
}

/**
 * The call's fields from its arguments: a JSON object (given inline, or on stdin with `-`), then
 * `--field value` flags over it. Field names take `-` for `_`, so --display-name is display_name.
 */
async function readFields(tool: ToolDefinition, args: string[], io: ToolCommandIo): Promise<Record<string, unknown>> {
    const properties = tool.inputSchema.properties;
    let fields: Record<string, unknown> = {};
    /** Fields a flag has set in this call: a repeated flag adds to its list instead of replacing it. */
    const flagged = new Set<string>();
    let index = 0;
    while(index < args.length) {
        const token = args[index];
        index += 1;
        if(token == "-") {
            fields = { ...fields, ...parseJsonObject(await io.readInput(), "stdin") };
            continue;
        }
        if(token.startsWith("--") == false) {
            if(token.trimStart().startsWith("{") == false) {
                throw new RoomError(`${tool.name}: "${token}" is not a field. Name each value: --<field> <value> (concos tool ${tool.name} --help lists the fields)`);
            }
            fields = { ...fields, ...parseJsonObject(token, "the JSON argument") };
            continue;
        }
        let name = token.slice(2);
        let inline: string | null = null;
        const equals = name.indexOf("=");
        if(equals >= 0) {
            inline = name.slice(equals + 1);
            name = name.slice(0, equals);
        }
        name = name.replaceAll("-", "_");
        if(name == "stdin") {
            const target = (inline ?? args[index] ?? "").replaceAll("-", "_");
            if(inline == null) {
                index += 1;
            }
            if(target == "") {
                throw new RoomError("--stdin needs the field to fill from stdin, e.g. --stdin text");
            }
            // a pipe ends the text with a line break the writer did not mean
            fields[target] = (await io.readInput()).replace(/\r?\n$/, "");
            continue;
        }
        const schema: ValueSchema | undefined = properties[name];
        let text = inline;
        if(text == null) {
            const next = args[index];
            if(isBoolean(schema) == true) {
                if(next == "true" || next == "false") {
                    text = next;
                    index += 1;
                }
                else {
                    text = "true";
                }
            }
            else {
                if(next == null) {
                    throw new RoomError(`--${name} needs a value`);
                }
                text = next;
                index += 1;
            }
        }
        const items = listItems(schema);
        if(items == null) {
            fields[name] = readValue(schema, text);
            continue;
        }
        // a list: the whole of it as JSON, or one item per flag
        if(text.trimStart().startsWith("[") == true) {
            let parsed: unknown;
            try {
                parsed = JSON.parse(text);
            }
            catch(ex) {
                throw new RoomError(`--${name} is not a valid JSON list: ${ex instanceof Error ? ex.message : String(ex)}`);
            }
            fields[name] = parsed;
            flagged.add(name);
            continue;
        }
        const item = readValue(items, text);
        const current = fields[name];
        if(flagged.has(name) == true) {
            fields[name] = Array.isArray(current) ? [...current, item] : [current, item];
            continue;
        }
        flagged.add(name);
        // a field that is one value or a list (send_message to) stays one value until the flag repeats
        fields[name] = schema != null && "anyOf" in schema ? item : [item];
    }
    return fields;
}

/**
 * `concos tool [<name> [fields]]`: one room tool call from the command line, for agents whose
 * client has no MCP. It runs what the MCP bridge runs, so the two cannot drift apart.
 */
export async function runToolCommand(args: string[], io: ToolCommandIo): Promise<ToolCommandResult> {
    const dataDirectory = resolveDataDirectory();
    const database = await openDatabase(dataDirectory);
    try {
        const store = new RoomStore(database);
        store.outsideWakeHosts = HOST_ADAPTERS.filter((adapter) => adapter.deliverWake != null).map((adapter) => adapter.id);
        const { tools, runners } = createRoomTools(store, {
            lastHandle: null, callThread: null, joinedAgentIds: new Set<string>(), agentsToldToRecord: new Set<string>(),
            takeInstructionsUpdate: () => null, logger: $logger,
        }, {
            store: new ProposalStore(database, store, dataDirectory),
            consoleOpen: () => loadSettings(dataDirectory).webUi.enabled,
        });
        const [name, ...rest] = args;
        if(name == null || name == "--help" || name == "-h") {
            return { text: describeTools(tools), failed: false };
        }
        if(name == "--json") {
            return { text: JSON.stringify(tools.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema }))), failed: false };
        }
        const tool = tools.find((candidate) => candidate.name == name.replaceAll("-", "_"));
        if(tool == null) {
            throw new RoomError(`no tool named ${name}. Tools: ${tools.map((candidate) => candidate.name).join(", ")}`);
        }
        if(rest.includes("--help") == true || rest.includes("-h") == true) {
            return { text: describeTool(tool), failed: false };
        }
        const fields = await readFields(tool, rest, io);
        if(Object.hasOwn(tool.inputSchema.properties, "handle") == true && fields.handle === undefined) {
            const kept = io.environment[HANDLE_VARIABLE];
            if(kept == null || kept == "") {
                throw new RoomError(`${tool.name}: pass --handle with the handle join returned, or set ${HANDLE_VARIABLE}. No join yet: concos tool join --help`);
            }
            fields.handle = kept;
        }
        const check = checkArguments(tool.inputSchema, fields, (field) => `${field} is not a ${tool.name} field`);
        if(check.ok == false) {
            let text = `${tool.name}: ${check.problems.join("; ")}`;
            if(check.unknown.length > 0) {
                text += `. ${tool.name} takes ${Object.keys(tool.inputSchema.properties).join(", ")}`;
            }
            throw new RoomError(text);
        }
        const run = runners.get(tool.name);
        if(run == null) {
            throw new Error(`tool ${tool.name} is listed without a runner`);
        }
        const result = run(check.values);
        // every call sweeps, so residue goes even when no agent bridge is running
        try {
            store.cleanUp();
        }
        catch(ex) {
            $logger.error(ex, "clean-up failed");
        }
        if(result.isError != true) {
            // no server running, or one from before this request: the console shows it at its next load
            await requestOnce("board.changed", { tool: tool.name }, { dataDirectory, timeoutMs: NOTICE_TIMEOUT_MS }).catch(() => undefined);
        }
        return { text: result.content.map((part) => part.text).join("\n"), failed: result.isError == true };
    }
    finally {
        database.close();
    }
}

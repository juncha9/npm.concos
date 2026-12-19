import type { ToolDefinition, ToolResult } from "../mcp/stdio-server";
import { inputSchema } from "../mcp/tool-schema";
import type { ConcosSettings } from "../server/contracts";
import { runChanges } from "./changes";
import { errorResult, pluralize, textResult } from "./format";
import { runList } from "./list";
import { runOutline } from "./outline";
import { runRead } from "./read";
import { ReferenceResolveError, resolveReference } from "./reference";
import { runSearch } from "./search";
import type { OpenedDocsLibrary, WorkspaceDocsManager } from "./workspace-docs";

export const DOCS_INSTRUCTIONS = [
    "Workspace docs tools (`docs_list`, `docs_outline`, `docs_read`, `docs_search`, `docs_changes`) index markdown folders attached to this workspace (`../<name>.docs`, `./*.docs`, `.concos.json`, workspace/shared settings).",
    "Start with `docs_list` or `docs_search`, inspect structure with `docs_outline`, and read only the sections you need with `docs_read` (`path#heading`, `path:start-end`, or `path#heading?row=key`).",
    "When a workspace has multiple docs libraries, omit `library` to list all libraries (`docs_list`), search across all (`docs_search`), or auto-resolve unique files (`docs_outline`/`docs_read`), or pass `library` explicitly.",
].join("\n");

export interface DocsToolsOptions {
    manager: WorkspaceDocsManager;
    resolveWorkspace: () => string | null;
    getSettings: () => ConcosSettings;
}

export interface DocsToolsBundle {
    tools: ToolDefinition[];
    runners: Map<string, (values: Record<string, unknown>) => ToolResult>;
}

function noWorkspaceError(): ToolResult {
    return errorResult(
        "No workspace directory is attached to this session. Join the room with your working_directory or start the MCP session inside a project folder.",
    );
}

function noDocsError(workspacePath: string): ToolResult {
    return errorResult(
        `No docs libraries found for workspace ${workspacePath}. Create ../<project>.docs or ./*.docs, add .concos.json, or register a docs folder in concos Settings.`,
    );
}

function pickLibraryByName(libraries: OpenedDocsLibrary[], name: string): OpenedDocsLibrary | ToolResult {
    const found = libraries.find((entry) => entry.config.name == name);
    if(found == null) {
        const available = libraries.map((entry) => entry.config.name).join(", ");
        return errorResult(`Unknown docs library "${name}". Available libraries: ${available}`);
    }
    return found;
}

function isToolResult(value: unknown): value is ToolResult {
    return typeof value == "object" && value != null && "content" in value;
}

function resolveRefLibrary(
    libraries: OpenedDocsLibrary[],
    libraryName: string | undefined,
    refs: string[],
): OpenedDocsLibrary | ToolResult {
    if(libraryName != null && libraryName.trim() != "") {
        return pickLibraryByName(libraries, libraryName.trim());
    }
    if(libraries.length == 1) {
        return libraries[0];
    }

    // Try auto-resolving when all refs uniquely belong to a single library
    const primaryRef = refs[0];
    if(primaryRef != null && primaryRef.trim() != "") {
        const matches: OpenedDocsLibrary[] = [];
        for(const entry of libraries) {
            try {
                resolveReference(entry.library, primaryRef);
                matches.push(entry);
            }
            catch(ex) {
                if(ex instanceof ReferenceResolveError) {
                    continue;
                }
                continue;
            }
        }
        if(matches.length == 1) {
            return matches[0];
        }
        if(matches.length > 1) {
            const names = matches.map((entry) => entry.config.name).join(", ");
            return errorResult(`"${primaryRef}" matches multiple docs libraries (${names}). Pass library to choose one.`);
        }
    }

    const available = libraries.map((entry) => entry.config.name).join(", ");
    return errorResult(`Multiple docs libraries are attached (${available}). Pass library to select one.`);
}

function extractRef(values: Record<string, unknown>): string | undefined {
    const candidate = values.ref ?? values.path ?? values.file;
    if(typeof candidate == "string" && candidate.trim() != "") {
        return candidate;
    }
    return undefined;
}

function formatLibraryCount(count: number): string {
    return count == 1 ? "1 library" : `${count} libraries`;
}

function formatLibraryIndex(libraries: OpenedDocsLibrary[]): ToolResult {
    const lines: string[] = [
        `Docs libraries (${formatLibraryCount(libraries.length)}):`,
    ];
    for(const entry of libraries) {
        const count = entry.library.refresh().length;
        lines.push(`- ${entry.config.name} [${entry.config.source}] · ${pluralize(count, "file")} · ${entry.config.root}`);
    }
    lines.push("", "Call docs_list with library: \"<name>\" to list files in a specific library.");
    return textResult(lines.join("\n"));
}

function runMultiLibrarySearch(
    libraries: OpenedDocsLibrary[],
    args: Record<string, unknown>,
): ToolResult {
    const sections: string[] = [];
    for(const entry of libraries) {
        const result = runSearch(entry.library, args, entry.maxBytes);
        if(result.isError == true) {
            return result;
        }
        const text = result.content[0]?.text ?? "";
        if(text.includes("0 matches") == false) {
            sections.push(`[${entry.config.name}]\n${text}`);
        }
    }
    if(sections.length == 0) {
        const query = String(args.query ?? "");
        return textResult(`0 matches across ${formatLibraryCount(libraries.length)} for "${query}".`);
    }
    return textResult(sections.join("\n\n"));
}

function runMultiLibraryChanges(
    libraries: OpenedDocsLibrary[],
    args: Record<string, unknown>,
): ToolResult {
    const sections: string[] = [];
    for(const entry of libraries) {
        const result = runChanges(entry.library, args, entry.maxBytes);
        if(result.isError == true) {
            return result;
        }
        const text = result.content[0]?.text ?? "";
        sections.push(`[${entry.config.name}]\n${text}`);
    }
    return textResult(sections.join("\n\n"));
}

/**
 * Registers the 5 fixed workspace docs MCP tools (`docs_list`, `docs_outline`, `docs_read`,
 * `docs_search`, `docs_changes`) using concos's built-in `ToolDefinition` and `inputSchema`.
 */
export function createDocsTools(options: DocsToolsOptions): DocsToolsBundle {
    const resolveLibraries = (): OpenedDocsLibrary[] | ToolResult => {
        const settings = options.getSettings();
        if(settings.modules.docs.enabled == false) {
            return errorResult("The docs module is disabled in concos settings.");
        }
        const workspace = options.resolveWorkspace();
        if(workspace == null || workspace.trim() == "") {
            return noWorkspaceError();
        }
        const opened = options.manager.resolveForWorkspace(workspace, settings);
        if(opened.libraries.length == 0) {
            return noDocsError(opened.workspacePath);
        }
        return opened.libraries;
    };

    const tools: ToolDefinition[] = [
        {
            name: "docs_list",
            description: "List markdown files in a workspace docs library, or list all docs libraries attached to this workspace when library is omitted and multiple exist.",
            inputSchema: inputSchema({
                library: { type: "string", minLength: 1, description: "Docs library name. Omit when only one library exists or to see all libraries." },
                prefix: { type: "string", description: "Optional folder path prefix to filter files (e.g. 'guide/api')." },
            }),
        },
        {
            name: "docs_outline",
            description: "Show headings of a markdown document or section with line ranges and sizes.",
            inputSchema: inputSchema({
                ref: { type: "string", minLength: 1, description: "File path or path#heading reference." },
                path: { type: "string", minLength: 1, description: "Alias for ref." },
                file: { type: "string", minLength: 1, description: "Alias for ref." },
                library: { type: "string", minLength: 1, description: "Docs library name (optional when unique)." },
            }),
        },
        {
            name: "docs_read",
            description: "Read a markdown file, section (path#heading), line range (path:start-end), or table row (path#heading?row=key).",
            inputSchema: inputSchema({
                ref: { type: "string", minLength: 1, description: "Single reference to read." },
                path: { type: "string", minLength: 1, description: "Alias for ref." },
                file: { type: "string", minLength: 1, description: "Alias for ref." },
                refs: { type: "array", items: { type: "string", minLength: 1 }, minItems: 1, description: "Multiple references to read together." },
                library: { type: "string", minLength: 1, description: "Docs library name (optional when unique)." },
            }),
        },
        {
            name: "docs_search",
            description: "Search markdown blocks matching all words or quoted phrases across a library or all workspace docs libraries.",
            inputSchema: inputSchema({
                query: { type: "string", minLength: 1, description: "Search query words or quoted phrases." },
                q: { type: "string", minLength: 1, description: "Alias for query." },
                library: { type: "string", minLength: 1, description: "Docs library name. Omit to search all workspace libraries." },
                prefix: { type: "string", description: "Optional folder path prefix." },
                limit: { type: "integer", minimum: 1, maximum: 50, description: "Maximum number of matches to return." },
                offset: { type: "integer", minimum: 0, description: "Number of matches to skip for pagination." },
            }),
        },
        {
            name: "docs_changes",
            description: "List markdown blocks added, changed, or removed since session start or an ISO 8601 timestamp.",
            inputSchema: inputSchema({
                since: { type: "string", minLength: 1, description: "Optional ISO 8601 timestamp (defaults to session start)." },
                library: { type: "string", minLength: 1, description: "Docs library name." },
                prefix: { type: "string", description: "Optional folder path prefix." },
                offset: { type: "integer", minimum: 0, description: "Pagination offset." },
            }),
        },
    ];

    const runners = new Map<string, (values: Record<string, unknown>) => ToolResult>([
        ["docs_list", (values) => {
            const libraries = resolveLibraries();
            if(isToolResult(libraries) == true) {
                return libraries;
            }
            const libraryName = typeof values.library == "string" ? values.library.trim() : undefined;
            if(libraryName != null && libraryName != "") {
                const picked = pickLibraryByName(libraries, libraryName);
                if(isToolResult(picked) == true) {
                    return picked;
                }
                return runList(picked.library, { prefix: values.prefix }, picked.maxBytes);
            }
            if(libraries.length == 1) {
                return runList(libraries[0].library, { prefix: values.prefix }, libraries[0].maxBytes);
            }
            return formatLibraryIndex(libraries);
        }],

        ["docs_outline", (values) => {
            const libraries = resolveLibraries();
            if(isToolResult(libraries) == true) {
                return libraries;
            }
            const ref = extractRef(values);
            if(ref == null) {
                return errorResult("ref is required: a file path, or path#heading. Call docs_list to see available files.");
            }
            const libraryName = typeof values.library == "string" ? values.library : undefined;
            const picked = resolveRefLibrary(libraries, libraryName, [ref]);
            if(isToolResult(picked) == true) {
                return picked;
            }
            return runOutline(picked.library, { ref: ref }, picked.maxBytes);
        }],

        ["docs_read", (values) => {
            const libraries = resolveLibraries();
            if(isToolResult(libraries) == true) {
                return libraries;
            }
            const singleRef = extractRef(values);
            const refs = Array.isArray(values.refs) ? (values.refs as string[]) : undefined;
            if(singleRef == null && refs == null) {
                return errorResult("ref or refs is required. Call docs_list to see available files.");
            }
            const libraryName = typeof values.library == "string" ? values.library : undefined;
            const probeRefs = refs != null ? refs : [singleRef!];
            const picked = resolveRefLibrary(libraries, libraryName, probeRefs);
            if(isToolResult(picked) == true) {
                return picked;
            }
            const args: Record<string, unknown> = refs != null ? { refs: refs } : { ref: singleRef };
            return runRead(picked.library, args, picked.maxBytes);
        }],

        ["docs_search", (values) => {
            const libraries = resolveLibraries();
            if(isToolResult(libraries) == true) {
                return libraries;
            }
            const query = typeof values.query == "string" ? values.query : (typeof values.q == "string" ? values.q : undefined);
            if(query == null || query.trim() == "") {
                return errorResult("query is required: words separated by spaces; wrap a phrase in double quotes.");
            }
            const searchArgs: Record<string, unknown> = {
                query: query,
                prefix: values.prefix,
                limit: values.limit,
                offset: values.offset,
            };
            const libraryName = typeof values.library == "string" ? values.library.trim() : undefined;
            if(libraryName != null && libraryName != "") {
                const picked = pickLibraryByName(libraries, libraryName);
                if(isToolResult(picked) == true) {
                    return picked;
                }
                return runSearch(picked.library, searchArgs, picked.maxBytes);
            }
            if(libraries.length == 1) {
                return runSearch(libraries[0].library, searchArgs, libraries[0].maxBytes);
            }
            return runMultiLibrarySearch(libraries, searchArgs);
        }],

        ["docs_changes", (values) => {
            const libraries = resolveLibraries();
            if(isToolResult(libraries) == true) {
                return libraries;
            }
            const changesArgs: Record<string, unknown> = {
                since: values.since,
                prefix: values.prefix,
                offset: values.offset,
            };
            const libraryName = typeof values.library == "string" ? values.library.trim() : undefined;
            if(libraryName != null && libraryName != "") {
                const picked = pickLibraryByName(libraries, libraryName);
                if(isToolResult(picked) == true) {
                    return picked;
                }
                return runChanges(picked.library, changesArgs, picked.maxBytes);
            }
            if(libraries.length == 1) {
                return runChanges(libraries[0].library, changesArgs, libraries[0].maxBytes);
            }
            return runMultiLibraryChanges(libraries, changesArgs);
        }],
    ]);

    return { tools: tools, runners: runners };
}

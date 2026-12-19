import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { resolveDataDirectory } from "../../_libs/paths";
import { checkFolder, summarizeCheck } from "../docs/folder-check";
import type { ConcosSettings, DocsFolderConfig, PendingSecretView, ServerInfo } from "../server/contracts";
import { pingServer, requestOnce } from "../server/lifecycle";
import { loadSettings, saveSettings } from "../server/settings";
import {
    canonicalPathKey,
    checkEntryName,
    defaultEntryName,
    inspectWorkspace,
    isForbiddenDocsFolder,
} from "../workspace/conventions";
import type { ResolvedDocsLibrary, WorkspaceInspection } from "../workspace/conventions";
import { PromptBackError } from "./prompter";
import type { Prompter, SelectItem } from "./prompter";

export interface WorkspaceScreenOptions {
    dataDirectory?: string;
    workspacePath?: string;
    input?: Readable;
    output?: Writable;
}

interface WorkspacesListPayload {
    workspaces: WorkspaceInspection[];
    sharedDocs: ResolvedDocsLibrary[];
}

export function workspaceMenuHint(
    dataDirectory: string = resolveDataDirectory(),
    pendingSecretCount = 0,
): { hint: string; hintWarning?: string } {
    const settings = loadSettings(dataDirectory);
    const docsState = settings.modules.docs.enabled == true ? "On" : "Off";
    const secretsState = settings.modules.secrets.enabled == true ? "On" : "Off";
    const hint = `Docs ${docsState} · Secrets ${secretsState}`;
    if(pendingSecretCount > 0) {
        return {
            hint: hint,
            hintWarning: `${pendingSecretCount} pending secret${pendingSecretCount == 1 ? "" : "s"}`,
        };
    }
    return { hint: hint };
}

async function callBoard<T>(dataDirectory: string, action: string, params: Record<string, unknown> = {}): Promise<T> {
    return requestOnce<T>("board.call", { action: action, params: params }, { dataDirectory, timeoutMs: 5000 });
}

function buildLocalWorkspaces(workspacePath: string, settings: ConcosSettings): WorkspacesListPayload {
    const seen = new Set<string>();
    const roots: string[] = [];
    for(const candidate of [workspacePath, ...(settings.workspaces ?? []).map((item) => item.workspacePath)]) {
        if(candidate.trim() == "") {
            continue;
        }
        const key = canonicalPathKey(candidate);
        if(seen.has(key) == false) {
            seen.add(key);
            roots.push(path.resolve(candidate));
        }
    }
    const workspaces = roots.map((root) => inspectWorkspace(root, settings));
    const sharedDocs: ResolvedDocsLibrary[] = (settings.sharedDocs ?? []).map((entry) => ({
        name: entry.name,
        root: path.resolve(entry.root),
        source: "shared",
        exclude: entry.exclude ?? [],
        maxBytes: entry.maxBytes ?? 24 * 1024,
        available: checkFolder(entry.root, entry.exclude ?? []).ok,
    }));
    return { workspaces: workspaces, sharedDocs: sharedDocs };
}

async function applyModuleToggle(
    dataDirectory: string,
    serverRunning: boolean,
    patch: { docs?: boolean; secrets?: boolean },
): Promise<ConcosSettings> {
    if(serverRunning == true) {
        const res = await callBoard<{ settings: ConcosSettings }>(dataDirectory, "updateModuleSettings", patch);
        return res.settings;
    }
    const current = loadSettings(dataDirectory);
    const next: ConcosSettings = {
        ...current,
        modules: {
            docs: { enabled: patch.docs !== undefined ? patch.docs : current.modules.docs.enabled },
            secrets: { enabled: patch.secrets !== undefined ? patch.secrets : current.modules.secrets.enabled },
        },
    };
    const saved = saveSettings(dataDirectory, next);
    const alive = await pingServer(dataDirectory, 300);
    if(alive != null) {
        await requestOnce<ServerInfo>("server.reload_settings", undefined, { dataDirectory, timeoutMs: 3000 }).catch(() => undefined);
    }
    return saved;
}

/**
 * Reads a secret value without ever echoing plaintext characters to the terminal or logs.
 * In non-TTY/line mode, relies on `prompter.transient = true` so the value is never echoed back.
 */
async function askSecretHidden(
    prompter: Prompter,
    promptLabel: string,
    input?: Readable,
    output?: Writable,
): Promise<string> {
    if(prompter.isInteractive == false || input == null || output == null) {
        const previousTransient = prompter.transient;
        prompter.transient = true;
        try {
            return await prompter.ask(promptLabel);
        }
        finally {
            prompter.transient = previousTransient;
        }
    }

    const ttyInput = input as Readable & { setRawMode?: (mode: boolean) => void };
    output.write(`? ${promptLabel}: `);
    return new Promise<string>((resolve, reject) => {
        let value = "";
        const previousRaw = (ttyInput as { isRaw?: boolean }).isRaw ?? false;
        ttyInput.setRawMode?.(true);

        const cleanup = (): void => {
            input.off("data", onData);
            ttyInput.setRawMode?.(previousRaw);
            output.write("\n");
        };

        const onData = (chunk: Buffer | string): void => {
            const text = typeof chunk == "string" ? chunk : chunk.toString("utf8");
            for(const ch of text) {
                if(ch == "\r" || ch == "\n") {
                    cleanup();
                    resolve(value);
                    return;
                }
                if(ch == "\u0003" || ch == "\u001b") {
                    cleanup();
                    reject(new PromptBackError());
                    return;
                }
                if(ch == "\u007f" || ch == "\b") {
                    if(value.length > 0) {
                        value = value.slice(0, -1);
                        output.write("\b \b");
                    }
                    continue;
                }
                value += ch;
                output.write("*");
            }
        };

        input.on("data", onData);
    });
}

async function handlePendingSecretsMenu(
    prompter: Prompter,
    dataDirectory: string,
    pending: PendingSecretView[],
    options: WorkspaceScreenOptions,
): Promise<void> {
    const items: SelectItem<string>[] = pending.map((item) => ({
        value: item.id,
        label: `${item.projectName} · ${item.file} · ${item.key}`,
        hint: item.agentName != null ? `requested by ${item.agentName}` : undefined,
    }));
    items.push({ separator: true }, { value: "back", label: "Back" });

    const previousTransient = prompter.transient;
    prompter.transient = true;
    let pickedId: string;
    try {
        pickedId = await prompter.select("Pending secret requests", items, { cancelValue: "back" });
    }
    finally {
        prompter.transient = previousTransient;
    }
    if(pickedId == "back") {
        return;
    }

    const entry = pending.find((item) => item.id == pickedId);
    if(entry == null) {
        return;
    }

    let action: "submit" | "dismiss" | "back";
    prompter.transient = true;
    try {
        action = await prompter.select<"submit" | "dismiss" | "back">(
            `${entry.file} · ${entry.key}`,
            [
                { value: "submit", key: "enter", label: "Enter secret value (hidden)", hint: "written directly to file; never shown or logged" },
                { value: "dismiss", key: "dismiss", label: "Dismiss request", hint: "cancel without writing" },
                { separator: true },
                { value: "back", label: "Back" },
            ],
            { cancelValue: "back" },
        );
    }
    finally {
        prompter.transient = previousTransient;
    }

    if(action == "back") {
        return;
    }
    if(action == "dismiss") {
        await callBoard(dataDirectory, "dismissSecret", { id: entry.id });
        prompter.write(`\nDismissed secret request for ${entry.file} (${entry.key}).\n\n`);
        await prompter.pause();
        return;
    }

    let secretValue: string;
    try {
        secretValue = await askSecretHidden(
            prompter,
            `Value for ${entry.file} · ${entry.key} (input hidden)`,
            options.input,
            options.output,
        );
    }
    catch(ex) {
        if(ex instanceof PromptBackError) {
            return;
        }
        throw ex;
    }
    if(secretValue == "") {
        prompter.write("\nEmpty value ignored; nothing was written.\n\n");
        await prompter.pause();
        return;
    }

    await callBoard(dataDirectory, "submitSecret", { id: entry.id, value: secretValue });
    prompter.write(`\nSaved secret to ${entry.file} (${entry.key}).\n\n`);
    await prompter.pause();
}

async function handleAddDocsFolder(
    prompter: Prompter,
    dataDirectory: string,
    workspacePath: string,
    serverRunning: boolean,
): Promise<void> {
    const previousTransient = prompter.transient;
    prompter.transient = true;
    let scope: "workspace" | "shared" | "back";
    try {
        scope = await prompter.select<"workspace" | "shared" | "back">(
            "Add docs folder scope",
            [
                { value: "workspace", key: "workspace", label: "This workspace", hint: workspacePath },
                { value: "shared", key: "shared", label: "Shared across all workspaces", hint: "settings.sharedDocs" },
                { separator: true },
                { value: "back", label: "Back" },
            ],
            { cancelValue: "back" },
        );
    }
    finally {
        prompter.transient = previousTransient;
    }
    if(scope == "back") {
        return;
    }

    let rawPath: string;
    try {
        rawPath = await prompter.askRequired("Docs folder path");
    }
    catch(ex) {
        if(ex instanceof PromptBackError) {
            return;
        }
        throw ex;
    }

    const resolvedRoot = path.isAbsolute(rawPath) ? path.resolve(rawPath) : path.resolve(workspacePath, rawPath);
    if(isForbiddenDocsFolder(resolvedRoot) == true) {
        prompter.write(`\n${prompter.paint.warning("That folder cannot be used as docs (home dir, drive root, or dot/secret folder).")}\n\n`);
        await prompter.pause();
        return;
    }

    const preview = checkFolder(resolvedRoot, []);
    prompter.write(`\n  Folder: ${resolvedRoot}\n  Check:  ${summarizeCheck(preview)}\n`);
    if(preview.ok == false) {
        prompter.write(`  ${prompter.paint.warning(preview.message)}\n`);
    }

    const currentSettings = loadSettings(dataDirectory);
    const takenNames = new Set<string>([
        ...(currentSettings.sharedDocs ?? []).map((item) => item.name),
        ...(currentSettings.workspaces ?? []).flatMap((ws) => (ws.docs ?? []).map((item) => item.name)),
    ]);
    const suggestedName = defaultEntryName(resolvedRoot, takenNames);

    let name: string;
    try {
        name = await prompter.ask("Library name", suggestedName);
    }
    catch(ex) {
        if(ex instanceof PromptBackError) {
            return;
        }
        throw ex;
    }
    const nameError = checkEntryName(name);
    if(nameError != null) {
        prompter.write(`\n${prompter.paint.warning(nameError)}\n\n`);
        await prompter.pause();
        return;
    }

    const confirmed = await prompter.askYesNo(`Add docs library "${name}" (${resolvedRoot})?`, true);
    if(confirmed == false) {
        return;
    }

    if(serverRunning == true) {
        await callBoard(dataDirectory, "upsertWorkspaceDocs", {
            scope: scope,
            workspacePath: scope == "workspace" ? workspacePath : undefined,
            name: name,
            root: resolvedRoot,
        });
        return;
    }

    const next: ConcosSettings = {
        ...currentSettings,
        workspaces: [...(currentSettings.workspaces ?? [])],
        sharedDocs: [...(currentSettings.sharedDocs ?? [])],
    };
    const newEntry: DocsFolderConfig = { name: name, root: resolvedRoot };
    if(scope == "shared") {
        next.sharedDocs = [...next.sharedDocs.filter((item) => item.name != name), newEntry];
    }
    else {
        const wsKey = canonicalPathKey(workspacePath);
        const existingIndex = next.workspaces.findIndex((item) => canonicalPathKey(item.workspacePath) == wsKey);
        if(existingIndex >= 0) {
            const existing = next.workspaces[existingIndex];
            const docs = [...(existing.docs ?? []).filter((item) => item.name != name), newEntry];
            next.workspaces[existingIndex] = { ...existing, docs: docs };
        }
        else {
            next.workspaces.push({ workspacePath: path.resolve(workspacePath), docs: [newEntry] });
        }
    }
    saveSettings(dataDirectory, next);
}

interface RemovableDocsEntry {
    id: string;
    scope: "workspace" | "shared";
    workspacePath?: string;
    name: string;
    root: string;
}

function listRemovableDocs(settings: ConcosSettings): RemovableDocsEntry[] {
    const entries: RemovableDocsEntry[] = [];
    for(const ws of settings.workspaces ?? []) {
        for(const doc of ws.docs ?? []) {
            entries.push({
                id: `ws:${ws.workspacePath}:${doc.name}`,
                scope: "workspace",
                workspacePath: ws.workspacePath,
                name: doc.name,
                root: doc.root,
            });
        }
    }
    for(const doc of settings.sharedDocs ?? []) {
        entries.push({
            id: `shared:${doc.name}`,
            scope: "shared",
            name: doc.name,
            root: doc.root,
        });
    }
    return entries;
}

async function handleRemoveDocsFolder(
    prompter: Prompter,
    dataDirectory: string,
    serverRunning: boolean,
): Promise<void> {
    const settings = loadSettings(dataDirectory);
    const removable = listRemovableDocs(settings);
    if(removable.length == 0) {
        return;
    }

    const items: SelectItem<string>[] = removable.map((entry) => ({
        value: entry.id,
        label: `${entry.name} [${entry.scope}]`,
        hint: entry.root,
    }));
    items.push({ separator: true }, { value: "back", label: "Back" });

    const previousTransient = prompter.transient;
    prompter.transient = true;
    let picked: string;
    try {
        picked = await prompter.select("Remove docs folder", items, { cancelValue: "back" });
    }
    finally {
        prompter.transient = previousTransient;
    }
    if(picked == "back") {
        return;
    }

    const target = removable.find((entry) => entry.id == picked);
    if(target == null) {
        return;
    }
    const confirmed = await prompter.askYesNo(`Remove docs library "${target.name}"?`, false);
    if(confirmed == false) {
        return;
    }

    if(serverRunning == true) {
        await callBoard(dataDirectory, "removeWorkspaceDocs", {
            scope: target.scope,
            workspacePath: target.workspacePath,
            name: target.name,
        });
        return;
    }

    const next: ConcosSettings = {
        ...settings,
        workspaces: [...(settings.workspaces ?? [])],
        sharedDocs: [...(settings.sharedDocs ?? [])],
    };
    if(target.scope == "shared") {
        next.sharedDocs = next.sharedDocs.filter((item) => item.name != target.name);
    }
    else if(target.workspacePath != null) {
        const wsKey = canonicalPathKey(target.workspacePath);
        next.workspaces = next.workspaces.map((ws) => {
            if(canonicalPathKey(ws.workspacePath) != wsKey) {
                return ws;
            }
            return { ...ws, docs: (ws.docs ?? []).filter((item) => item.name != target.name) };
        });
    }
    saveSettings(dataDirectory, next);
}

/**
 * Interactive CLI screen for built-in modules (`Docs`, `Secrets`), workspace convention
 * diagnostics (`*.docs`, `.creds`/`.env`, `.gitignore` warnings), docs folder management,
 * and hidden terminal input for pending secret requests.
 */
export async function showWorkspaceSettings(
    prompter: Prompter,
    options: WorkspaceScreenOptions = {},
): Promise<void> {
    const dataDirectory = options.dataDirectory ?? resolveDataDirectory();
    const workspacePath = path.resolve(options.workspacePath ?? process.cwd());
    const top = prompter.mark();
    let cursor = "toggle:docs";

    for(;;) {
        prompter.eraseTo(top);
        const paint = prompter.paint;
        const settings = loadSettings(dataDirectory);
        const serverInfo = await pingServer(dataDirectory, 300);
        const serverRunning = serverInfo != null;

        let payload: WorkspacesListPayload;
        let pendingSecrets: PendingSecretView[] = [];
        if(serverRunning == true) {
            try {
                payload = await callBoard<WorkspacesListPayload>(dataDirectory, "listWorkspaces");
            }
            catch {
                payload = buildLocalWorkspaces(workspacePath, settings);
            }
            try {
                pendingSecrets = await callBoard<PendingSecretView[]>(dataDirectory, "listPendingSecrets");
            }
            catch {
                pendingSecrets = [];
            }
        }
        else {
            payload = buildLocalWorkspaces(workspacePath, settings);
        }

        const row = (label: string, value: string) => prompter.write(`  ${paint.dim(label.padEnd(16))}  ${value}\n`);
        prompter.write(`\n${paint.bold("Modules")}\n`);
        row("Docs (librian)", settings.modules.docs.enabled == true ? paint.success("On") : paint.dim("Off"));
        row("Secrets", settings.modules.secrets.enabled == true ? paint.success("On") : paint.dim("Off"));

        if(pendingSecrets.length > 0) {
            prompter.write(`\n${paint.warning(`Pending secrets (${pendingSecrets.length})`)}\n`);
            for(const item of pendingSecrets) {
                const requester = item.agentName != null ? ` ${paint.dim(`(${item.agentName})`)}` : "";
                prompter.write(`  - ${item.projectName} · ${item.file} · ${paint.bold(item.key)}${requester}\n`);
            }
        }

        prompter.write(`\n${paint.bold("Workspaces")}\n`);
        if(payload.workspaces.length == 0) {
            prompter.write(`  ${paint.dim("none detected")}\n`);
        }
        for(const ws of payload.workspaces) {
            prompter.write(`  ${paint.bold(ws.projectName)} ${paint.dim(ws.workspacePath)}\n`);
            if(ws.concosJsonError != null) {
                prompter.write(`    ${paint.warning(ws.concosJsonError)}\n`);
            }
            if(ws.docs.length == 0) {
                prompter.write(`    Docs: ${paint.dim("none (*.docs not found)")}\n`);
            }
            else {
                for(const doc of ws.docs) {
                    const status = doc.available == true ? paint.success(doc.name) : paint.warning(`${doc.name} (missing)`);
                    prompter.write(`    Docs: ${status} ${paint.dim(`[${doc.source}] · ${doc.root}`)}\n`);
                }
            }
            const secretFlags: string[] = [];
            if(ws.secrets.hasCredsDir == true) secretFlags.push(".creds");
            if(ws.secrets.hasEnvFile == true) secretFlags.push(".env");
            prompter.write(`    Secrets: ${secretFlags.length > 0 ? secretFlags.join(", ") : paint.dim("none detected")}\n`);
            for(const warning of ws.secrets.gitignoreWarnings) {
                prompter.write(`    ${paint.warning(`Warning: ${warning}`)}\n`);
            }
        }

        if(payload.sharedDocs.length > 0) {
            prompter.write(`\n${paint.bold("Shared docs")}\n`);
            for(const doc of payload.sharedDocs) {
                prompter.write(`  - ${doc.name} ${paint.dim(`· ${doc.root}`)}\n`);
            }
        }
        prompter.write("\n");

        const removableCount = listRemovableDocs(settings).length;
        const items: SelectItem<string>[] = [];
        if(pendingSecrets.length > 0) {
            items.push({
                value: "secrets:pending",
                key: "pending",
                label: `Handle pending secrets (${pendingSecrets.length})`,
                hint: "enter hidden value or dismiss",
            });
        }
        items.push({
            value: "toggle:docs",
            key: "docs",
            label: settings.modules.docs.enabled == true ? "Turn off Docs (librian)" : "Turn on Docs (librian)",
        });
        items.push({
            value: "toggle:secrets",
            key: "secrets",
            label: settings.modules.secrets.enabled == true ? "Turn off Secrets (env-tweezers)" : "Turn on Secrets (env-tweezers)",
        });
        items.push({ value: "docs:add", key: "add", label: "Add docs folder", hint: "workspace or shared" });
        if(removableCount > 0) {
            items.push({ value: "docs:remove", key: "remove", label: "Remove docs folder", hint: `${removableCount} configured` });
        }
        items.push({ separator: true }, { value: "back", label: "Back" });

        const defaultValue = items.some((item) => "value" in item && item.value == cursor)
            ? cursor
            : (items.find((item) => "value" in item) as { value: string }).value;
        const previousTransient = prompter.transient;
        prompter.transient = true;
        let action: string;
        try {
            action = await prompter.select("concos · Workspaces & Modules", items, { defaultValue: defaultValue, cancelValue: "back" });
        }
        finally {
            prompter.transient = previousTransient;
        }

        if(action == "back") {
            return;
        }
        cursor = action;

        if(action == "toggle:docs") {
            await applyModuleToggle(dataDirectory, serverRunning, { docs: settings.modules.docs.enabled == false });
        }
        else if(action == "toggle:secrets") {
            await applyModuleToggle(dataDirectory, serverRunning, { secrets: settings.modules.secrets.enabled == false });
        }
        else if(action == "docs:add") {
            await handleAddDocsFolder(prompter, dataDirectory, workspacePath, serverRunning);
        }
        else if(action == "docs:remove") {
            await handleRemoveDocsFolder(prompter, dataDirectory, serverRunning);
        }
        else if(action == "secrets:pending") {
            await handlePendingSecretsMenu(prompter, dataDirectory, pendingSecrets, options);
        }
    }
}

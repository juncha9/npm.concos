import { randomBytes } from "node:crypto";
import path from "node:path";
import type { PendingSecretView } from "../server/contracts";
import type { EventBus } from "../server/event-bus";
import { FormatParseError, UnsupportedOperationError } from "./format/adapter";
import { PolicyError } from "./policy";
import { LocalUserInputPrompt } from "./prompt/listener";
import type { UserInputPrompt } from "./prompt";
import { ConflictError } from "./store";

export interface SecretRequestInput {
    workspacePath: string;
    agentId: string | null;
    agentName: string | null;
    file: string;
    key: string;
    multiline?: boolean;
    onSubmit: (value: string) => Promise<void>;
}

export interface SecretRequestOutcome {
    id: string;
    mode: "web_ui" | "ephemeral_fallback";
    opened: boolean;
    url?: string;
}

export interface SecretSavedEvent {
    id: string;
    workspacePath: string;
    projectName: string;
    agentId: string | null;
    agentName: string | null;
    file: string;
    key: string;
}

export interface SecretSubmitResult {
    saved: true;
    id: string;
    file: string;
    key: string;
    agentId: string | null;
}

export interface SecretPromptHubOptions {
    eventBus?: EventBus;
    isWebUiActive?: () => boolean;
    hasConnectedWebClients?: () => boolean;
    openWebUi?: () => Promise<{ opened: boolean; url?: string }>;
    createFallbackPrompt?: () => UserInputPrompt;
    openFallbackBrowser?: (url: string) => Promise<boolean>;
    onSaved?: (entry: SecretSavedEvent) => Promise<void> | void;
}

interface PendingEntry {
    id: string;
    dedupeKey: string;
    workspacePath: string;
    projectName: string;
    agentId: string | null;
    agentName: string | null;
    file: string;
    key: string;
    multiline: boolean;
    createdAt: string;
    failed: boolean;
    error: string | null;
    busy: boolean;
    onSubmit: (value: string) => Promise<void>;
}

const SAFE_ERROR_CLASSES = [PolicyError, ConflictError, UnsupportedOperationError, FormatParseError];

function deriveProjectName(workspacePath: string): string {
    const normalized = path.resolve(workspacePath).replace(/[\\/]+$/, "");
    const base = path.basename(normalized);
    return base !== "" ? base : normalized;
}

function buildDedupeKey(workspacePath: string, file: string, key: string): string {
    const normalizedWorkspace = path.resolve(workspacePath).toLowerCase();
    return `${normalizedWorkspace}\u0000${file}\u0000${key}`;
}

function sanitizeErrorMessage(error: unknown, secretValue: string): string {
    if(error instanceof Error) {
        const isSafe = SAFE_ERROR_CLASSES.some((errorClass) => error instanceof errorClass);
        if(isSafe == true && (secretValue === "" || error.message.includes(secretValue) == false)) {
            return error.message;
        }
        return `Failed to save secret (${error.name})`;
    }
    return "Failed to save secret";
}

function toPublicView(entry: PendingEntry): PendingSecretView {
    return {
        id: entry.id,
        workspacePath: entry.workspacePath,
        projectName: entry.projectName,
        agentId: entry.agentId,
        agentName: entry.agentName,
        file: entry.file,
        key: entry.key,
        multiline: entry.multiline,
        createdAt: entry.createdAt,
        failed: entry.failed,
        error: entry.error,
    };
}

/**
 * Central per-daemon manager for `env_set(source: { ask_user: true })`.
 * Keeps `onSubmit` callbacks in memory only and never writes secret values to disk, DB, logs, or EventBus.
 */
export class SecretPromptHub {
    private readonly entriesById = new Map<string, PendingEntry>();
    private readonly idByDedupeKey = new Map<string, string>();
    private readonly eventBus?: EventBus;
    private readonly isWebUiActive: () => boolean;
    private readonly hasConnectedWebClients: () => boolean;
    private readonly openWebUi?: () => Promise<{ opened: boolean; url?: string }>;
    private readonly createFallbackPrompt: () => UserInputPrompt;
    private readonly onSaved?: (entry: SecretSavedEvent) => Promise<void> | void;
    private fallbackPrompt: UserInputPrompt | null = null;

    constructor(options: SecretPromptHubOptions = {}) {
        this.eventBus = options.eventBus;
        this.isWebUiActive = options.isWebUiActive ?? (() => false);
        this.hasConnectedWebClients = options.hasConnectedWebClients ?? (() => false);
        this.openWebUi = options.openWebUi;
        this.createFallbackPrompt = options.createFallbackPrompt ?? (() => new LocalUserInputPrompt({
            openBrowser: options.openFallbackBrowser,
        }));
        this.onSaved = options.onSaved;
    }

    async request(input: SecretRequestInput): Promise<SecretRequestOutcome> {
        const workspacePath = path.resolve(input.workspacePath);
        const dedupeKey = buildDedupeKey(workspacePath, input.file, input.key);
        const existingId = this.idByDedupeKey.get(dedupeKey);
        if(existingId != null) {
            this.entriesById.delete(existingId);
            this.idByDedupeKey.delete(dedupeKey);
        }

        const id = `sec_${randomBytes(12).toString("hex")}`;
        const entry: PendingEntry = {
            id,
            dedupeKey,
            workspacePath,
            projectName: deriveProjectName(workspacePath),
            agentId: input.agentId,
            agentName: input.agentName,
            file: input.file,
            key: input.key,
            multiline: input.multiline === true,
            createdAt: new Date().toISOString(),
            failed: false,
            error: null,
            busy: false,
            onSubmit: input.onSubmit,
        };
        this.entriesById.set(id, entry);
        this.idByDedupeKey.set(dedupeKey, id);
        this.emitChange();

        if(this.isWebUiActive() == true) {
            let opened = false;
            let url: string | undefined;
            if(this.hasConnectedWebClients() == false && this.openWebUi != null) {
                try {
                    const result = await this.openWebUi();
                    opened = result.opened;
                    url = result.url;
                }
                catch {
                    opened = false;
                }
            }
            return {
                id,
                mode: "web_ui",
                opened,
                url,
            };
        }

        if(this.fallbackPrompt == null) {
            this.fallbackPrompt = this.createFallbackPrompt();
        }
        const fallbackResult = await this.fallbackPrompt.request(
            {
                file: entry.file,
                key: entry.key,
                multiline: entry.multiline,
            },
            async (value: string) => {
                await this.submit(id, value);
            },
        );
        return {
            id,
            mode: "ephemeral_fallback",
            opened: fallbackResult.opened,
            url: fallbackResult.url,
        };
    }

    async submit(id: string, value: string): Promise<SecretSubmitResult> {
        const entry = this.entriesById.get(id);
        if(entry == null) {
            throw new Error(`Pending secret request not found: ${id}`);
        }
        if(entry.busy == true) {
            throw new Error(`Pending secret request is already being saved: ${id}`);
        }

        const normalizedValue = entry.multiline == true ? value.replace(/\r\n?/g, "\n") : value;
        entry.busy = true;
        try {
            await entry.onSubmit(normalizedValue);
        }
        catch(error) {
            entry.busy = false;
            entry.failed = true;
            entry.error = sanitizeErrorMessage(error, normalizedValue);
            this.emitChange();
            throw new Error(entry.error);
        }

        this.removeEntry(entry);
        this.emitChange();

        if(this.onSaved != null) {
            try {
                await this.onSaved({
                    id: entry.id,
                    workspacePath: entry.workspacePath,
                    projectName: entry.projectName,
                    agentId: entry.agentId,
                    agentName: entry.agentName,
                    file: entry.file,
                    key: entry.key,
                });
            }
            catch {
                // saving the secret to disk already succeeded; notification failure must not fail submit
            }
        }

        await this.closeFallbackIfEmpty();
        return {
            saved: true,
            id: entry.id,
            file: entry.file,
            key: entry.key,
            agentId: entry.agentId,
        };
    }

    async dismiss(id: string): Promise<boolean> {
        const entry = this.entriesById.get(id);
        if(entry == null) {
            return false;
        }
        this.removeEntry(entry);
        this.emitChange();
        await this.closeFallbackIfEmpty();
        return true;
    }

    listPending(): PendingSecretView[] {
        const views: PendingSecretView[] = [];
        for(const entry of this.entriesById.values()) {
            views.push(toPublicView(entry));
        }
        return views;
    }

    async close(): Promise<void> {
        this.entriesById.clear();
        this.idByDedupeKey.clear();
        const fallback = this.fallbackPrompt;
        this.fallbackPrompt = null;
        if(fallback != null) {
            await fallback.close();
        }
    }

    private removeEntry(entry: PendingEntry): void {
        if(this.entriesById.get(entry.id) === entry) {
            this.entriesById.delete(entry.id);
        }
        if(this.idByDedupeKey.get(entry.dedupeKey) === entry.id) {
            this.idByDedupeKey.delete(entry.dedupeKey);
        }
    }

    private emitChange(): void {
        if(this.eventBus != null) {
            this.eventBus.emit("secrets");
        }
    }

    private async closeFallbackIfEmpty(): Promise<void> {
        if(this.entriesById.size > 0 || this.fallbackPrompt == null) {
            return;
        }
        const fallback = this.fallbackPrompt;
        this.fallbackPrompt = null;
        await fallback.close();
    }
}

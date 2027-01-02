import type { IncomingMessage, ServerResponse } from "node:http";
import { TASK_STATUSES } from "../../_defs";
import type { TaskStatus } from "../../_defs";
import { MAX_PROPOSAL_DECISIONS } from "../proposals/limits";
import type { AnswerInput, ProposalDetail } from "../proposals/proposal-store";
import { RoomError } from "../store/room-error";
import type { ProposalPages } from "./proposal-pages";
import type { ClientSetupAction, WebBoardBackend } from "./types";

const MAX_JSON_BODY_BYTES = 256 * 1024;
const VALID_TASK_STATUSES = new Set<string>(TASK_STATUSES);
const VALID_CLIENT_ACTIONS = new Set<ClientSetupAction>([
    "register",
    "update",
    "remove",
    "hooks_on",
    "hooks_off",
    "wake_on",
    "wake_off",
]);

class BadRequestError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "BadRequestError";
    }
}

class PayloadTooLargeError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "PayloadTooLargeError";
    }
}

function sendJson(response: ServerResponse, statusCode: number, payload: unknown): void {
    const body = JSON.stringify(payload);
    response.statusCode = statusCode;
    response.setHeader("Content-Type", "application/json; charset=utf-8");
    response.end(body);
}

function parseOptionalAgentIds(value: unknown): string[] | null {
    if(value == null) {
        return null;
    }
    if(Array.isArray(value) == false || value.every((id) => typeof id === "string") == false) {
        throw new BadRequestError("agentIds must be a list of strings.");
    }
    return value;
}

function parseAnswers(value: unknown): AnswerInput[] {
    if(Array.isArray(value) == false || value.length == 0 || value.length > MAX_PROPOSAL_DECISIONS) {
        throw new BadRequestError(`answers must be a list of 1 to ${MAX_PROPOSAL_DECISIONS} answers.`);
    }
    return value.map((entry: unknown) => {
        const item = (entry ?? {}) as Record<string, unknown>;
        if(Number.isSafeInteger(item.decisionId) == false) {
            throw new BadRequestError("decisionId must be an integer.");
        }
        if(item.choice != null && (Number.isSafeInteger(item.choice) == false || (item.choice as number) < 0)) {
            throw new BadRequestError("choice must be a place in the decision's choices or null.");
        }
        if(item.comment != null && typeof item.comment !== "string") {
            throw new BadRequestError("comment must be a string.");
        }
        return { decisionId: item.decisionId as number, choice: (item.choice as number | null | undefined) ?? null, comment: (item.comment as string | null | undefined) ?? "" };
    });
}

async function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += buffer.length;
        if(totalBytes > MAX_JSON_BODY_BYTES) {
            throw new PayloadTooLargeError("Request body exceeds 256 KiB limit.");
        }
        chunks.push(buffer);
    }
    if(totalBytes === 0) {
        return {};
    }
    const raw = Buffer.concat(chunks).toString("utf8").trim();
    if(raw === "") {
        return {};
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    }
    catch {
        throw new BadRequestError("Request body must be valid JSON.");
    }
    if(parsed == null || typeof parsed !== "object" || Array.isArray(parsed) == true) {
        throw new BadRequestError("Request body must be a JSON object.");
    }
    return parsed as Record<string, unknown>;
}

function parsePositiveInteger(value: string | null, fieldName: string): number {
    if(value == null || /^\d+$/.test(value) == false) {
        throw new BadRequestError(`${fieldName} must be a positive integer.`);
    }
    const parsed = Number(value);
    if(Number.isSafeInteger(parsed) == false || parsed <= 0) {
        throw new BadRequestError(`${fieldName} must be a positive integer.`);
    }
    return parsed;
}

function parseOptionalPositiveInteger(value: string | null, fieldName: string): number | undefined {
    if(value == null || value.trim() === "") {
        return undefined;
    }
    return parsePositiveInteger(value.trim(), fieldName);
}

function decodeSegment(segment: string): string {
    try {
        return decodeURIComponent(segment);
    }
    catch {
        throw new BadRequestError("Invalid URL path encoding.");
    }
}

export async function handleApiRequest(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    backend: WebBoardBackend,
    proposalPages: ProposalPages,
): Promise<boolean> {
    const method = (request.method ?? "GET").toUpperCase();
    const pathname = url.pathname;
    if(pathname.startsWith("/api/") == false) {
        return false;
    }

    const withPageAddresses = (proposal: ProposalDetail) => ({
        ...proposal,
        versions: proposal.versions.map((version) => ({ ...version, url: proposalPages.urlFor(version.id, version.page) })),
    });

    try {
        if(method === "GET" && pathname === "/api/server") {
            sendJson(response, 200, backend.getServerInfo());
            return true;
        }

        if(method === "POST" && pathname === "/api/server/restart") {
            sendJson(response, 200, backend.requestServerRestart());
            return true;
        }

        if(method === "POST" && pathname === "/api/server/stop") {
            sendJson(response, 200, backend.requestServerStop());
            return true;
        }

        if(method === "GET" && pathname === "/api/runtime") {
            sendJson(response, 200, backend.getRuntimeInfo());
            return true;
        }

        if(method === "PATCH" && pathname === "/api/settings/web-ui") {
            const body = await readJsonBody(request);
            let enabled: boolean | undefined;
            if(body.enabled !== undefined) {
                if(typeof body.enabled !== "boolean") {
                    throw new BadRequestError("enabled must be a boolean.");
                }
                enabled = body.enabled;
            }
            let port: number | undefined;
            if(body.port !== undefined) {
                if(typeof body.port !== "number" || Number.isInteger(body.port) == false || (body.port != 0 && (body.port < 1024 || body.port > 65535))) {
                    throw new BadRequestError("port must be 0 or an integer between 1024 and 65535.");
                }
                port = body.port;
            }
            const updated = await backend.updateWebUiSettings({ enabled, port });
            sendJson(response, 200, updated);
            return true;
        }

        if(method === "GET" && pathname === "/api/clients") {
            sendJson(response, 200, { clients: backend.listClients() });
            return true;
        }

        const clientPreviewMatch = /^\/api\/clients\/([^/]+)\/preview$/.exec(pathname);
        if(method === "POST" && clientPreviewMatch != null) {
            const host = decodeSegment(clientPreviewMatch[1]);
            const body = await readJsonBody(request);
            if(typeof body.action !== "string" || VALID_CLIENT_ACTIONS.has(body.action as ClientSetupAction) == false) {
                throw new BadRequestError("action must be one of: register, update, remove, hooks_on, hooks_off, wake_on, wake_off.");
            }
            sendJson(response, 200, backend.previewClientSetup(host, body.action as ClientSetupAction));
            return true;
        }

        const clientApplyMatch = /^\/api\/clients\/([^/]+)\/apply$/.exec(pathname);
        if(method === "POST" && clientApplyMatch != null) {
            const host = decodeSegment(clientApplyMatch[1]);
            const body = await readJsonBody(request);
            if(typeof body.action !== "string" || VALID_CLIENT_ACTIONS.has(body.action as ClientSetupAction) == false) {
                throw new BadRequestError("action must be one of: register, update, remove, hooks_on, hooks_off, wake_on, wake_off.");
            }
            sendJson(response, 200, backend.applyClientSetup(host, body.action as ClientSetupAction));
            return true;
        }

        if(method === "GET" && pathname === "/api/overview") {
            const messageLimit = parseOptionalPositiveInteger(url.searchParams.get("messageLimit"), "messageLimit");
            sendJson(response, 200, backend.getOverview(messageLimit));
            return true;
        }

        if(method === "POST" && pathname === "/api/agents/takedown-flagged") {
            const body = await readJsonBody(request);
            sendJson(response, 200, backend.retireFlagged(parseOptionalAgentIds(body.agentIds)));
            return true;
        }

        if(method === "DELETE" && pathname === "/api/agents/ended") {
            const body = await readJsonBody(request);
            sendJson(response, 200, backend.clearEndedAgents(parseOptionalAgentIds(body.agentIds)));
            return true;
        }

        const agentNameMatch = /^\/api\/agents\/([^/]+)\/name$/.exec(pathname);
        if(method === "PATCH" && agentNameMatch != null) {
            const agentId = decodeSegment(agentNameMatch[1]);
            const body = await readJsonBody(request);
            if(typeof body.displayName !== "string") {
                throw new BadRequestError("displayName must be a string.");
            }
            sendJson(response, 200, backend.editAgentName(agentId, body.displayName));
            return true;
        }

        const agentRoleMatch = /^\/api\/agents\/([^/]+)\/role$/.exec(pathname);
        if(method === "PATCH" && agentRoleMatch != null) {
            const agentId = decodeSegment(agentRoleMatch[1]);
            const body = await readJsonBody(request);
            if(typeof body.role !== "string") {
                throw new BadRequestError("role must be a string.");
            }
            sendJson(response, 200, backend.editAgentRole(agentId, body.role));
            return true;
        }

        // One of the three ways words reach an agent from the browser, one agent at a time. The others
        // are an answer to a decision its proposal asks for and a question about the page it posted.
        const agentMessagesMatch = /^\/api\/agents\/([^/]+)\/messages$/.exec(pathname);
        if(method === "POST" && agentMessagesMatch != null) {
            const agentId = decodeSegment(agentMessagesMatch[1]);
            const body = await readJsonBody(request);
            if(typeof body.text !== "string" || body.text.trim() === "") {
                throw new BadRequestError("text must be a non-empty string.");
            }
            sendJson(response, 200, backend.messageAgent(agentId, body.text));
            return true;
        }

        const agentTakedownMatch = /^\/api\/agents\/([^/]+)\/takedown$/.exec(pathname);
        if(method === "POST" && agentTakedownMatch != null) {
            const agentId = decodeSegment(agentTakedownMatch[1]);
            sendJson(response, 200, backend.retireAgent(agentId));
            return true;
        }

        const agentEndedMatch = /^\/api\/agents\/([^/]+)\/ended$/.exec(pathname);
        if(method === "DELETE" && agentEndedMatch != null) {
            const agentId = decodeSegment(agentEndedMatch[1]);
            sendJson(response, 200, backend.deleteEndedAgent(agentId));
            return true;
        }

        const agentDetailMatch = /^\/api\/agents\/([^/]+)$/.exec(pathname);
        if(method === "GET" && agentDetailMatch != null) {
            const agentId = decodeSegment(agentDetailMatch[1]);
            const detail = backend.getAgentDetail(agentId);
            if(detail == null) {
                sendJson(response, 404, { error: "Agent not found." });
                return true;
            }
            sendJson(response, 200, detail);
            return true;
        }

        if(method === "GET" && pathname === "/api/messages/search") {
            const query = url.searchParams.get("query") ?? undefined;
            const topic = url.searchParams.get("topic") ?? undefined;
            const sender = url.searchParams.get("sender") ?? undefined;
            const limit = parseOptionalPositiveInteger(url.searchParams.get("limit"), "limit");
            sendJson(response, 200, backend.searchMessages({ query, topic, sender, limit }));
            return true;
        }

        // The browser writes to one agent at a time (above). Posts to the room and to several agents stay in the CLI.
        if(method === "POST" && (pathname === "/api/messages" || pathname === "/api/messages/tidy-notices")) {
            sendJson(response, 403, { error: "The Web UI sends messages to one agent at a time. Use the CLI to write to several." });
            return true;
        }

        if(method === "POST" && pathname === "/api/messages/delete-read") {
            sendJson(response, 200, backend.deleteReadMessages());
            return true;
        }

        const messageIdMatch = /^\/api\/messages\/([^/]+)$/.exec(pathname);
        if(messageIdMatch != null) {
            const messageId = parsePositiveInteger(decodeSegment(messageIdMatch[1]), "messageId");
            if(method === "GET") {
                const detail = backend.getMessageDetail(messageId);
                if(detail == null) {
                    sendJson(response, 404, { error: "Message not found." });
                    return true;
                }
                sendJson(response, 200, detail);
                return true;
            }
            if(method === "DELETE") {
                sendJson(response, 200, backend.deleteMessage(messageId));
                return true;
            }
        }

        if(method === "POST" && pathname === "/api/tasks") {
            const body = await readJsonBody(request);
            if(typeof body.title !== "string" || body.title.trim() === "") {
                throw new BadRequestError("title must be a non-empty string.");
            }
            if(typeof body.instruction !== "string" || body.instruction.trim() === "") {
                throw new BadRequestError("instruction must be a non-empty string.");
            }
            let waitingOn: string | null | undefined;
            if(body.waitingOn === null) {
                waitingOn = null;
            }
            else if(body.waitingOn !== undefined) {
                if(typeof body.waitingOn !== "string") {
                    throw new BadRequestError("waitingOn must be a string or null.");
                }
                waitingOn = body.waitingOn;
            }
            sendJson(response, 200, backend.createTask({ title: body.title, instruction: body.instruction, waitingOn }));
            return true;
        }

        const taskStatusMatch = /^\/api\/tasks\/([^/]+)\/status$/.exec(pathname);
        if(method === "PATCH" && taskStatusMatch != null) {
            const taskId = parsePositiveInteger(decodeSegment(taskStatusMatch[1]), "taskId");
            const body = await readJsonBody(request);
            if(typeof body.status !== "string" || VALID_TASK_STATUSES.has(body.status) == false) {
                throw new BadRequestError(`status must be one of: ${TASK_STATUSES.join(", ")}.`);
            }
            let waitingOn: string | null | undefined;
            if(body.waitingOn === null) {
                waitingOn = null;
            }
            else if(body.waitingOn !== undefined) {
                if(typeof body.waitingOn !== "string") {
                    throw new BadRequestError("waitingOn must be a string or null.");
                }
                waitingOn = body.waitingOn;
            }
            sendJson(response, 200, backend.updateTaskStatus(taskId, body.status as TaskStatus, waitingOn));
            return true;
        }

        if(method === "GET" && pathname === "/api/tasks/done") {
            sendJson(response, 200, backend.doneTasks({
                project: url.searchParams.get("project"),
                query: url.searchParams.get("query"),
                beforeTaskId: parseOptionalPositiveInteger(url.searchParams.get("beforeTaskId"), "beforeTaskId") ?? null,
            }));
            return true;
        }

        if(method === "GET" && pathname === "/api/tasks/finished") {
            const since = new Date(url.searchParams.get("since") ?? "");
            if(Number.isNaN(since.getTime())) {
                throw new BadRequestError("since must be a time.");
            }
            sendJson(response, 200, backend.finishedTasks(since.toISOString()));
            return true;
        }

        const taskIdMatch = /^\/api\/tasks\/([^/]+)$/.exec(pathname);
        if(taskIdMatch != null) {
            const taskId = parsePositiveInteger(decodeSegment(taskIdMatch[1]), "taskId");
            if(method === "GET") {
                const progressLimit = parseOptionalPositiveInteger(url.searchParams.get("progressLimit"), "progressLimit");
                const beforeEntryId = parseOptionalPositiveInteger(url.searchParams.get("beforeEntryId"), "beforeEntryId");
                const workLimit = parseOptionalPositiveInteger(url.searchParams.get("workLimit"), "workLimit");
                const beforeWorkId = parseOptionalPositiveInteger(url.searchParams.get("beforeWorkId"), "beforeWorkId");
                sendJson(response, 200, backend.getTaskDetail(taskId, { progressLimit, beforeEntryId, workLimit, beforeWorkId }));
                return true;
            }
            if(method === "DELETE") {
                sendJson(response, 200, backend.deleteTask(taskId));
                return true;
            }
        }

        if(method === "GET" && pathname === "/api/proposals") {
            sendJson(response, 200, backend.listProposals());
            return true;
        }

        const proposalAnswersMatch = /^\/api\/proposals\/([^/]+)\/answers$/.exec(pathname);
        if(method === "POST" && proposalAnswersMatch != null) {
            const proposalId = parsePositiveInteger(decodeSegment(proposalAnswersMatch[1]), "proposalId");
            const body = await readJsonBody(request);
            const answered = backend.answerProposal(proposalId, parseAnswers(body.answers));
            sendJson(response, 200, { ...answered, proposal: withPageAddresses(answered.proposal) });
            return true;
        }

        const proposalReadingMatch = /^\/api\/proposals\/([^/]+)\/(questions|read)$/.exec(pathname);
        if(method === "POST" && proposalReadingMatch != null) {
            const proposalId = parsePositiveInteger(decodeSegment(proposalReadingMatch[1]), "proposalId");
            const body = await readJsonBody(request);
            if(proposalReadingMatch[2] === "questions") {
                if(typeof body.question !== "string") {
                    throw new BadRequestError("question must be a string.");
                }
                const asked = backend.askProposal(proposalId, body.question);
                sendJson(response, 200, { ...asked, proposal: withPageAddresses(asked.proposal) });
                return true;
            }
            if(Number.isSafeInteger(body.versionId) == false) {
                throw new BadRequestError("versionId must be an integer.");
            }
            sendJson(response, 200, withPageAddresses(backend.confirmProposal(proposalId, body.versionId as number)));
            return true;
        }

        const proposalIdMatch = /^\/api\/proposals\/([^/]+)$/.exec(pathname);
        if(proposalIdMatch != null) {
            const proposalId = parsePositiveInteger(decodeSegment(proposalIdMatch[1]), "proposalId");
            if(method === "GET") {
                sendJson(response, 200, withPageAddresses(backend.getProposal(proposalId)));
                return true;
            }
            if(method === "DELETE") {
                sendJson(response, 200, backend.deleteProposal(proposalId));
                return true;
            }
        }

        if(method === "POST" && pathname === "/api/wake/all") {
            const wakeResult = await backend.wakeAll();
            sendJson(response, 200, wakeResult);
            return true;
        }

        if(method === "GET" && pathname === "/api/secrets/pending") {
            sendJson(response, 200, { items: backend.listPendingSecrets() });
            return true;
        }

        if(method === "POST" && pathname === "/api/secrets/submit") {
            const body = await readJsonBody(request);
            if(typeof body.id !== "string" || body.id.trim() === "") {
                throw new BadRequestError("id must be a non-empty string.");
            }
            if(typeof body.value !== "string" || body.value === "") {
                throw new BadRequestError("value must be a non-empty string.");
            }
            const saved = await backend.submitSecret(body.id.trim(), body.value);
            sendJson(response, 200, saved);
            return true;
        }

        if(method === "POST" && pathname === "/api/secrets/dismiss") {
            const body = await readJsonBody(request);
            if(typeof body.id !== "string" || body.id.trim() === "") {
                throw new BadRequestError("id must be a non-empty string.");
            }
            const dismissed = await backend.dismissSecret(body.id.trim());
            sendJson(response, 200, dismissed);
            return true;
        }

        if(method === "PATCH" && pathname === "/api/settings/modules") {
            const body = await readJsonBody(request);
            if(body.docs !== undefined && typeof body.docs !== "boolean") {
                throw new BadRequestError("docs must be a boolean.");
            }
            if(body.secrets !== undefined && typeof body.secrets !== "boolean") {
                throw new BadRequestError("secrets must be a boolean.");
            }
            if(body.docs === undefined && body.secrets === undefined) {
                throw new BadRequestError("Provide docs or secrets boolean.");
            }
            const updated = await backend.updateModuleSettings({
                docs: body.docs as boolean | undefined,
                secrets: body.secrets as boolean | undefined,
            });
            sendJson(response, 200, updated);
            return true;
        }

        if(method === "GET" && pathname === "/api/workspaces") {
            sendJson(response, 200, backend.listWorkspaces());
            return true;
        }

        if(method === "GET" && pathname === "/api/workspaces/secret-files") {
            const workspacePath = url.searchParams.get("workspacePath");
            if(workspacePath == null || workspacePath.trim() === "") {
                throw new BadRequestError("workspacePath is required.");
            }
            sendJson(response, 200, await backend.listSecretFiles(workspacePath.trim()));
            return true;
        }

        if(method === "PUT" && pathname === "/api/workspaces/docs") {
            const body = await readJsonBody(request);
            const scope = body.scope === "shared" ? "shared" : body.scope === "workspace" ? "workspace" : null;
            if(scope == null) {
                throw new BadRequestError("scope must be workspace or shared.");
            }
            if(typeof body.name !== "string" || body.name.trim() === "") {
                throw new BadRequestError("name must be a non-empty string.");
            }
            if(typeof body.root !== "string" || body.root.trim() === "") {
                throw new BadRequestError("root must be a non-empty string.");
            }
            if(scope === "workspace" && (typeof body.workspacePath !== "string" || body.workspacePath.trim() === "")) {
                throw new BadRequestError("workspacePath is required when scope is workspace.");
            }
            let exclude: string[] | undefined;
            if(body.exclude !== undefined) {
                if(Array.isArray(body.exclude) == false || body.exclude.every((item) => typeof item === "string") == false) {
                    throw new BadRequestError("exclude must be an array of strings.");
                }
                exclude = body.exclude as string[];
            }
            let maxBytes: number | undefined;
            if(body.maxBytes !== undefined) {
                if(typeof body.maxBytes !== "number" || Number.isInteger(body.maxBytes) == false) {
                    throw new BadRequestError("maxBytes must be an integer.");
                }
                maxBytes = body.maxBytes;
            }
            const updated = await backend.upsertWorkspaceDocs({
                scope: scope,
                workspacePath: typeof body.workspacePath === "string" ? body.workspacePath.trim() : undefined,
                name: body.name.trim(),
                root: body.root.trim(),
                exclude: exclude,
                maxBytes: maxBytes,
            });
            sendJson(response, 200, updated);
            return true;
        }

        if(method === "DELETE" && pathname === "/api/workspaces/docs") {
            const body = await readJsonBody(request);
            const rawScope = body.scope ?? url.searchParams.get("scope");
            const rawName = body.name ?? url.searchParams.get("name");
            const rawWorkspacePath = body.workspacePath ?? url.searchParams.get("workspacePath");
            const scope = rawScope === "shared" ? "shared" : rawScope === "workspace" ? "workspace" : null;
            if(scope == null) {
                throw new BadRequestError("scope must be workspace or shared.");
            }
            if(typeof rawName !== "string" || rawName.trim() === "") {
                throw new BadRequestError("name must be a non-empty string.");
            }
            if(scope === "workspace" && (typeof rawWorkspacePath !== "string" || rawWorkspacePath.trim() === "")) {
                throw new BadRequestError("workspacePath is required when scope is workspace.");
            }
            const updated = await backend.removeWorkspaceDocs({
                scope: scope,
                workspacePath: typeof rawWorkspacePath === "string" ? rawWorkspacePath.trim() : undefined,
                name: rawName.trim(),
            });
            sendJson(response, 200, updated);
            return true;
        }

        if(method === "POST" && pathname === "/api/workspaces/docs/check") {
            const body = await readJsonBody(request);
            if(typeof body.root !== "string" || body.root.trim() === "") {
                throw new BadRequestError("root must be a non-empty string.");
            }
            let exclude: string[] | undefined;
            if(body.exclude !== undefined) {
                if(Array.isArray(body.exclude) == false || body.exclude.every((item) => typeof item === "string") == false) {
                    throw new BadRequestError("exclude must be an array of strings.");
                }
                exclude = body.exclude as string[];
            }
            sendJson(response, 200, backend.checkDocsFolder(body.root.trim(), exclude));
            return true;
        }

        if(method === "POST" && pathname === "/api/folder-picker") {
            const body = await readJsonBody(request);
            if(body.startPath !== undefined && typeof body.startPath !== "string") {
                throw new BadRequestError("startPath must be a string.");
            }
            // the page was closed or took its request back: nobody is left to choose a folder for
            const abort = new AbortController();
            response.once("close", () => abort.abort());
            sendJson(response, 200, await backend.pickFolder(body.startPath ?? null, abort.signal));
            return true;
        }

        sendJson(response, 404, { error: "Not found." });
        return true;
    }
    catch(error) {
        if(error instanceof PayloadTooLargeError) {
            sendJson(response, 413, { error: error.message });
            return true;
        }
        if(error instanceof BadRequestError || error instanceof RoomError) {
            sendJson(response, 400, { error: error.message });
            return true;
        }
        sendJson(response, 500, { error: "Internal server error." });
        return true;
    }
}

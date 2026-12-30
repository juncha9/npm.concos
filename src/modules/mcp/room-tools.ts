import {
    AGENT_STATUSES,
    INSPECT_CHECKPOINT_MAX_LIMIT,
    MAX_BLOCKER_LENGTH,
    MAX_CHECKPOINT_LENGTH,
    MAX_CLIENT_LENGTH,
    MAX_DISPLAY_NAME_LENGTH,
    MAX_LIST_ITEM_LENGTH,
    MAX_LIST_ITEMS,
    MAX_MESSAGE_LENGTH,
    MAX_MESSAGE_REFERENCES,
    MAX_NEXT_STEP_LENGTH,
    MAX_PATH_LENGTH,
    MAX_RECEIVED_IDS,
    MAX_RECIPIENTS,
    MAX_REQUEST_ID_LENGTH,
    MAX_ROLE_LENGTH,
    MAX_SUMMARY_LENGTH,
    MAX_TASK_LENGTH,
    MAX_TASK_TITLE_LENGTH,
    MAX_TASK_WAITING_ON_LENGTH,
    MAX_TOPICS_PER_MESSAGE,
    MESSAGE_KINDS,
    POSTS_PER_AGENT,
    READ_MESSAGES_MAX_LIMIT,
    RECIPIENT_ALL,
    TASK_READ_PROGRESS_DEFAULT,
    TASK_READ_PROGRESS_MAX,
    TASK_READ_WORK_DEFAULT,
    TASK_READ_WORK_MAX,
    MAX_WORK_DONE_ITEMS,
    MAX_WORK_DONE_LENGTH,
    TASK_STATUSES,
} from "../../_defs";
import type { AgentStatus, MessageKind, TaskStatus } from "../../_defs";
import type { $logger } from "../../_libs/logger";
import { CONCOS_VERSION } from "../../_libs/version";
import { HOST_ADAPTERS } from "../hooks/adapters";
import type { ProposalStore } from "../proposals/proposal-store";
import { PROPOSAL_DESCRIPTION, PROPOSAL_PROPERTIES, runProposalTool } from "../proposals/proposal-tool";
import { RoomError } from "../store/room-error";
import type { CheckInResult, FullMessage, RoomStore, RosterEntry, WakeFor } from "../store/room-store";
import type { ToolDefinition, ToolResult } from "./stdio-server";
import { inputSchema } from "./tool-schema";
import type { ValueSchema } from "./tool-schema";

/**
 * check_in's answer split in two: what the call did to the caller's own card, and the room's
 * news since its cursor. Agents found one flat object hard to read when they only meant to
 * update themselves. Unread counts travel in the `inbox` field every tool adds.
 */
type CheckInYou = { revision: number; blocker?: string; wake_for?: WakeFor; task?: number; task_hint?: string; idle_wake?: string };
type CheckInRoom = Omit<CheckInResult, "revision" | "pending_count" | "blocker" | "wake_for" | "task" | "task_hint">;

function shapeCheckIn(result: CheckInResult): { you: CheckInYou; room: CheckInRoom; roster?: RosterEntry[] } {
    const room: CheckInRoom = { changed: result.changed, cursor: result.cursor };
    if(result.agents != null) {
        room.agents = result.agents;
    }
    if(result.messages != null) {
        room.messages = result.messages;
    }
    if(result.read_in_full != null) {
        room.read_in_full = result.read_in_full;
    }
    if(result.has_more != null) {
        room.has_more = result.has_more;
    }
    const you: CheckInYou = { revision: result.revision };
    if(result.blocker != null) {
        you.blocker = result.blocker;
    }
    if(result.wake_for != null) {
        you.wake_for = result.wake_for;
    }
    if(result.task != null) {
        you.task = result.task;
    }
    if(result.task_hint != null) {
        you.task_hint = result.task_hint;
    }
    return { you: you, room: room };
}

/** Messages whose whole text is in a tool result: check_in previews that were not cut, and every read_messages message. */
function fullyDeliveredMessageIds(toolName: string, result: unknown): number[] {
    if(toolName == "check_in") {
        const messages = (result as ReturnType<typeof shapeCheckIn>).room.messages ?? [];
        return messages.filter((message) => message.truncated != true).map((message) => message.id);
    }
    if(toolName == "read_messages") {
        return (result as { messages: FullMessage[] }).messages.map((message) => message.id);
    }
    return [];
}

export const SERVER_INSTRUCTIONS = [
    "concos is one local room shared across projects. Your card stays in the workspace where this session started.",
    "Join at task start with the absolute starting folder and exact session name; resume a supplied handle. Use role for your standing assignment, task for the number of the project task you are on, and current_directory when working elsewhere.",
    "A project's tasks are the work it still owes, kept until done, beyond any card or message. Open one with the task tool when you are given work that outlasts this turn, before starting or delegating it, and name its number when you hand it on. While you work on one give check_in task its number: your checkpoints then go on its record too. Each time you finish a change on it, however small, record it in check_in work_done, so a person can follow how the work went: what you changed and how, a sentence or two per change, in the user's language, e.g. 'Moved the search box to the gray row. All four screens now share one input.' Do it as the changes are made, not once at the end. A turn starts with their count: list them before you report or take new work, so earlier work is not dropped. Mark one waiting only while the next step needs something first (a decision, an approval, an instruction to release), naming it. A task runs as far as the agents' own part, building it and verifying it themselves: mark it done then. The user's check of the result is not part of it, since nobody knows when that ends; write what to check in its last progress and close it. It is opened again if a problem comes back.",
    "When the user must choose about a mockup you made as an HTML page, put it up with the proposal tool instead of asking them to open a file and answer in chat: it shows the page with your decisions beside it, keeps the answers, and sends each to you. Post it, say in your reply that it waits under 자료 in the concos console, and on an answer go on with what it decides without waiting for the rest. After an opinion post a new version. Record what was decided in the project's docs. Posted without decisions the page is an explanation to read: use one when figures, tables or a comparison make the matter clearer than chat, or when the user asks for one, and keep short answers in chat. It holds nothing up. The user can write to you beside either kind: answer with action reply, and after a wish that changes the page post a new version too.",
    "Call check_in after meaningful progress, when blocked, and when context is needed; send changed fields only. Keep summary and next_step current, in plain sentences a person new to the work can read, without step codes or abbreviations. check_in with roster true lists every live agent at once. Do not poll on a timer. If join says hooks_manage_status_and_editing, skip calls solely to mark waiting; otherwise report working/editing and, before yielding, waiting with editing=[].",
    "Use read_messages for unread or truncated messages and inspect_agent for card details. Full texts count as received on your next call; inbox counts unread messages. has_more is available history, not an obligation to drain the room; fetch unread direct messages through read_messages.",
    "Use question for requests needing answers; answer requests with reply and reply_to, including requests received as note. Send only requested results, substantive questions, blockers, or corrections. A message can wake a waiting agent, which then rereads its whole conversation: never send receipt confirmations, 'starting' or progress notes (your card shows progress), thanks, or restatements, and send what needs no action now with wake false.",
    "Send to concerned agents through concos, Claude and Codex sessions alike: idle Codex sessions wake only through it. A coordinator can set check_in wake_for to questions to be woken only by questions. to=all posts are for room-wide news, wake nobody, and wait on nobody; edit changed posts and remove obsolete ones. Reuse relevant snake_case topics. Start with the content, not your name.",
    "If join or check_in returns idle_wake (Antigravity, Cursor), start that concos wait-wake command in the background (in parallel with your final tool call when possible) before ending your turn so arriving messages wake you automatically.",
    "Messages expire within 48 hours; read ones can expire after an hour. Record settled decisions, contracts, and plans in their owning project docs and cite the path in references. Call leave when your task is done.",
].join("\n");

/**
 * Goes after the instructions of a shared connection. The join description repeats the part a
 * conversation cannot do without, since an app may not pass a server's instructions on.
 */
export const SHARED_INSTRUCTIONS = [
    "This app runs all its conversations over one concos connection, so concos cannot tell them apart by itself. Join once in each conversation, named after what it is about, and pass the handle join returned on every later call. When this conversation already has a handle, use it instead of joining again; never use one from another conversation.",
    "working_directory may be left out when the conversation has no project folder. Nothing wakes this conversation: messages to it wait until the user writes here again, so read them then.",
].join("\n");

const SHARED_JOIN_NOTE = "All conversations of this app share one connection: join once per conversation, name the card after what the conversation is about, and pass the returned handle on every later call here.";
const SHARED_HANDLE_PROPERTY: ValueSchema = { type: "string", description: "Handle join returned in this conversation. Join first if it has none." };
const SHARED_DIRECTORY_PROPERTY: ValueSchema = { type: "string", minLength: 1, maxLength: MAX_PATH_LENGTH, description: "Absolute path of the project folder this conversation is about. Leave out when there is none." };

const HANDLE_PROPERTY: ValueSchema = { type: "string", description: "Handle from join. Omit to use the last one joined in this session." };

/** Carried by an agent's first answer in a session: the thread goes, so what it settled belongs in the docs. */
const RECORD_IN_DOCS = "This thread is deleted within 48 hours. If your answer settles a design, a decision, a contract or a plan, write it into the project's docs (the file that owns it) and cite that path in references.";
/** Goes with `cannot_wake`: names no client, since how else to reach a session is the sender's to know. */
const CANNOT_WAKE_NOTE = "concos cannot wake these recipients now: nothing is watching their sessions. The message is stored and they read it at their next turn. If it cannot wait, reach them another way.";
const ANY_INTEGER = { type: "integer", minimum: Number.MIN_SAFE_INTEGER, maximum: Number.MAX_SAFE_INTEGER } as const;
const POSITIVE_INTEGER = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER } as const;


/**
 * What the tools keep between calls. An MCP bridge holds one for as long as its client lives;
 * a `concos tool` run holds one for its single call, so there the handle comes with every call.
 */
export interface ToolSession {
    /**
     * Set when one connection serves all conversations of an app (Claude Desktop). A call must then
     * name its handle: the last join may be another conversation's. `homeDirectory` stands in for
     * the folder a conversation does not have.
     */
    shared?: { homeDirectory: string };
    /** The handle of the last join here; a call that names none uses it. Always null when `shared`. */
    lastHandle: string | null;
    /** The Codex thread the current tool call named. */
    callThread: string | null;
    joinedAgentIds: Set<string>;
    /** Agents whose first answer here already carried `record_in_docs`. */
    agentsToldToRecord: Set<string>;
    /** Changed server instructions the client has not seen, once; null when there are none. */
    takeInstructionsUpdate: () => unknown;
    logger: Pick<typeof $logger, "error">;
}

/** Mockup pages for the user, and whether the console that shows them is open. */
export interface ProposalToolContext {
    store: ProposalStore;
    consoleOpen: () => boolean;
}

/** A tool as a shared connection offers it: the handle is required, and join asks for one card per conversation. */
function forSharedConnection(definition: ToolDefinition): ToolDefinition {
    const schema = definition.inputSchema;
    if(definition.name == "join") {
        return {
            ...definition,
            description: `${SHARED_JOIN_NOTE} ${definition.description}`,
            inputSchema: {
                ...schema,
                properties: { ...schema.properties, working_directory: SHARED_DIRECTORY_PROPERTY },
                required: (schema.required ?? []).filter((name) => name != "working_directory"),
            },
        };
    }
    if(Object.hasOwn(schema.properties, "handle") == false) {
        return definition;
    }
    return {
        ...definition,
        inputSchema: {
            ...schema,
            properties: { ...schema.properties, handle: SHARED_HANDLE_PROPERTY },
            required: ["handle", ...(schema.required ?? [])],
        },
    };
}

/** The room's tools and what runs each: the same set whether a call comes over MCP or from the command line. */
export function createRoomTools(store: RoomStore, session: ToolSession, proposals: ProposalToolContext | null = null): { tools: ToolDefinition[]; runners: Map<string, (values: Record<string, unknown>) => ToolResult> } {
    let toolAgentId: string | null = null;
    /** The thread each card was last recorded with here. */
    const recordedThreads = new Map<string, string>();

    const resolveAgentId = (handle: string | undefined): string => {
        const effectiveHandle = handle ?? session.lastHandle;
        if(effectiveHandle == null) {
            // a server the client restarted, or one whose session lost its start context, knows no one yet
            throw new RoomError("call join first: this concos server has no join yet, as after a restart. Join with the resume_handle your session was given to keep your card, or pass handle");
        }
        const agentId = store.requireAgentIdByHandle(effectiveHandle);
        toolAgentId = agentId;
        session.joinedAgentIds.add(agentId);
        store.recordCall(agentId);
        return agentId;
    };

    const runTool = (toolName: string, work: () => unknown): ToolResult => {
        toolAgentId = null;
        try {
            const result = work();
            // whole texts in this result count as received at the agent's next call or turn end
            const delivered = fullyDeliveredMessageIds(toolName, result);
            if(toolAgentId != null) {
                store.markDelivered(toolAgentId, delivered);
            }
            // the thread to wake this card in, should no hook have bound it; written when it changes
            if(toolAgentId != null && session.callThread != null && recordedThreads.get(toolAgentId) != session.callThread) {
                store.recordMcpSession(toolAgentId, "codex", session.callThread);
                recordedThreads.set(toolAgentId, session.callThread);
            }
            const inbox = toolAgentId == null ? undefined : store.getInbox(toolAgentId, delivered);
            let answer = inbox == null ? result : { ...result as object, inbox };
            const updated = session.takeInstructionsUpdate();
            if(updated != null) {
                answer = { ...answer as object, concos_updated: updated };
            }
            return { content: [{ type: "text", text: JSON.stringify(answer) }] };
        }
        catch(ex) {
            if(ex instanceof RoomError) {
                const inbox = toolAgentId == null ? undefined : store.getInbox(toolAgentId);
                return { content: [{ type: "text", text: inbox == null ? ex.message : JSON.stringify({ error: ex.message, inbox }) }], isError: true };
            }
            session.logger.error(ex, `tool ${toolName} failed`);
            return { content: [{ type: "text", text: "concos internal error; see the concos log on stderr" }], isError: true };
        }
    };

    const tools: ToolDefinition[] = [];
    const runners = new Map<string, (values: Record<string, unknown>) => ToolResult>();
    const registerTool = (definition: ToolDefinition, run: (values: Record<string, unknown>) => ToolResult): void => {
        tools.push(session.shared == null ? definition : forSharedConnection(definition));
        runners.set(definition.name, run);
    };

    const buildIdleWakeHint = (agentId: string): string | undefined => {
        const state = store.idleWakeState(agentId);
        if(state == null || state.left == true || state.status == "finished" || state.watched == true) {
            return undefined;
        }
        let matched = state.host != null ? HOST_ADAPTERS.find((item) => item.id == state.host) : undefined;
        if(matched != null) {
            if(matched.backgroundWaitWake == null) {
                return undefined;
            }
        }
        else {
            const clientLower = state.client.trim().toLowerCase();
            matched = HOST_ADAPTERS.find(
                (adapter) => adapter.backgroundWaitWake != null && (
                    clientLower.includes(adapter.id) || clientLower.includes(adapter.label.toLowerCase())
                ),
            );
            if(matched == null) {
                return undefined;
            }
        }
        const useEnvDefault = state.host != null && matched.backgroundWaitWake?.sessionIdEnv != null;
        const command = useEnvDefault == true ? "concos wait-wake" : `concos wait-wake --agent ${agentId}`;
        return `Run \`${command}\` in the background (in parallel with your final tool call when possible) before ending your turn so arriving messages wake this session (exits on wake or next prompt; restart after handling).`;
    };

    registerTool({
        name: "join",
        description: "Join a room; keep its handle for later calls and resume_handle. Rejoining restores full cards from the start of the room view, including after context loss. hooks_manage_status_and_editing appears only on hook-bound cards. merged_from identifies a hook card merged into the returned agent_id; use that agent_id.",
        inputSchema: inputSchema({
            display_name: { type: "string", minLength: 1, maxLength: MAX_DISPLAY_NAME_LENGTH, description: "This session's name as the user set it, verbatim (e.g. \"Dev / API 01\"). Not a role; put the role in check_in role. Rename later with check_in display_name." },
            client: { type: "string", minLength: 1, maxLength: MAX_CLIENT_LENGTH, description: "Your product, e.g. Claude Code, Codex." },
            working_directory: { type: "string", minLength: 1, maxLength: MAX_PATH_LENGTH, description: "Absolute path of the folder this session started in. It keeps your card with its project; joining again from another folder records that folder as current_directory." },
            workspace_root: { type: "string", maxLength: MAX_PATH_LENGTH, description: "Absolute project root when it differs from working_directory. With resume_handle, a root holding the folder your session started in moves your card to that project." },
            resume_handle: { type: "string", description: "Handle from an earlier join, to come back as the same agent." },
        }, ["display_name", "client", "working_directory"]),
    }, (values) => runTool("join", () => {
        const args = values as { display_name: string; client: string; working_directory?: string; workspace_root?: string; resume_handle?: string };
        // only a shared connection's schema lets the folder be left out
        const workingDirectory = args.working_directory ?? session.shared?.homeDirectory ?? "";
        const result = store.join({
            displayName: args.display_name,
            client: args.client,
            workingDirectory: workingDirectory,
            workspaceRoot: args.workspace_root ?? null,
            resumeHandle: args.resume_handle ?? null,
            concosVersion: CONCOS_VERSION,
        });
        if(session.shared == null) {
            session.lastHandle = result.handle;
        }
        toolAgentId = result.agent_id;
        session.joinedAgentIds.add(result.agent_id);
        const idleWake = buildIdleWakeHint(result.agent_id);
        if(idleWake != null) {
            return { ...result, idle_wake: idleWake };
        }
        return result;
    }));

    registerTool({
        name: "check_in",
        description: "Report changed fields; receive you (your revision; your blocker while set: send blocker \"\" once it is resolved) and room changes. Empty strings clear fields; editing replaces the list. status finished clears the blocker. Cards with detail=status update only the included fields; keep prior content. Other cards replace the prior card. room.has_more is optional history; read unread messages with read_messages. A nonempty replaced_by redirects messages from an ended card to that agent_id.",
        inputSchema: inputSchema({
            handle: HANDLE_PROPERTY,
            display_name: { type: "string", maxLength: MAX_DISPLAY_NAME_LENGTH, description: "Rename your card, e.g. after the user renamed this session; no new join needed." },
            status: { type: "string", enum: AGENT_STATUSES },
            role: { type: "string", maxLength: MAX_ROLE_LENGTH, description: "Your standing role as the user gave it, e.g. owner of the app-api service. Unlike task, what you are doing now, it stays until changed." },
            task: { anyOf: [POSITIVE_INTEGER, { type: "string", maxLength: MAX_TASK_LENGTH }], description: "The number of the task you are on now (task tool); your card shows its title. \"\" when you are on none." },
            summary: { type: "string", maxLength: MAX_SUMMARY_LENGTH, description: "What is done so far and where things stand." },
            next_step: { type: "string", maxLength: MAX_NEXT_STEP_LENGTH },
            blocker: { type: "string", maxLength: MAX_BLOCKER_LENGTH },
            references: { type: "array", items: { type: "string", maxLength: MAX_LIST_ITEM_LENGTH }, maxItems: MAX_LIST_ITEMS, description: `Relevant files, commits or docs; up to ${MAX_LIST_ITEMS}.` },
            editing: { type: "array", items: { type: "string", maxLength: MAX_LIST_ITEM_LENGTH }, maxItems: MAX_LIST_ITEMS, description: `Files or folders you are editing now, up to ${MAX_LIST_ITEMS}; [] when done.` },
            checkpoint: { type: "string", maxLength: MAX_CHECKPOINT_LENGTH, description: "A short work record worth keeping: result, decision, what remains." },
            work_done: { type: "array", items: { type: "string", maxLength: MAX_WORK_DONE_LENGTH }, maxItems: MAX_WORK_DONE_ITEMS, description: "What you changed on the task you are on since you last recorded, one entry per change: what and how, in a sentence or two a person can follow. Not the plan, not the overall status." },
            current_directory: { type: "string", maxLength: MAX_PATH_LENGTH, description: "Absolute folder you work in now, when it is not the one this session started in; \"\" when you are back. Your card stays in its project." },
            received_message_ids: { type: "array", items: ANY_INTEGER, maxItems: MAX_RECEIVED_IDS, description: `Optional, up to ${MAX_RECEIVED_IDS}: messages you read. Full-text deliveries are acknowledged on your next call anyway.` },
            expected_revision: { ...ANY_INTEGER, description: "Reject the update if your card moved past this revision." },
            cursor: { type: "string", description: "Omit to continue from the last delivered position; set a previous cursor to replay with full cards." },
            roster: { type: "boolean", description: "true: also return every live agent in the room, one line each (name, status, task, role, project), instead of paging the room or inspecting agents one by one." },
            wake_for: { type: "string", enum: ["all", "questions"], description: "What wakes you while you wait. all (default): questions, notes and answers to your own messages. questions: only questions to you and answers to your questions; the rest waits for your next turn. For a coordinator whose workers report progress." },
        }),
    }, (values) => runTool("check_in", () => {
        const args = values as {
            handle?: string; display_name?: string; status?: AgentStatus; role?: string; task?: string | number; summary?: string; next_step?: string; blocker?: string;
            references?: string[]; editing?: string[]; checkpoint?: string; work_done?: string[]; current_directory?: string; received_message_ids?: number[]; expected_revision?: number; cursor?: string;
            roster?: boolean; wake_for?: WakeFor;
        };
        const agentId = resolveAgentId(args.handle);
        const result = store.checkIn(agentId, {
            cursor: args.cursor ?? null,
            expectedRevision: args.expected_revision ?? null,
            update: {
                displayName: args.display_name,
                status: args.status,
                role: args.role,
                task: args.task,
                summary: args.summary,
                nextStep: args.next_step,
                blocker: args.blocker,
                references: args.references,
                editing: args.editing,
                currentDirectory: args.current_directory,
                wakeFor: args.wake_for,
            },
            checkpoint: args.checkpoint ?? null,
            workDone: args.work_done,
            receivedMessageIds: args.received_message_ids ?? [],
        });
        const shaped = shapeCheckIn(result);
        const idleWake = buildIdleWakeHint(agentId);
        if(idleWake != null) {
            shaped.you.idle_wake = idleWake;
        }
        if(args.roster == true) {
            shaped.roster = store.roster(agentId);
        }
        return shaped;
    }));

    registerTool({
        name: "task",
        description: `A project's tasks: work it still owes, kept until done. open: title and instruction (what was asked, in the asker's words). update: add an instruction, progress or work_done to id, or set its status; waiting needs waiting_on, done closes it for everyone on it once the agents have built and verified the work, also when the user has yet to look at the result. list: one line each, your project's not done yet. read: one task whole, everything asked and its newest progress and work. delete: remove a task you opened with its whole record, for one opened by mistake or twice; finished work is closed with done, not deleted. Any agent may write on a task it has the number of.`,
        inputSchema: inputSchema({
            handle: HANDLE_PROPERTY,
            action: { type: "string", enum: ["open", "update", "list", "read", "delete"] },
            id: { ...POSITIVE_INTEGER, description: "The task, for update, read and delete." },
            title: { type: "string", maxLength: MAX_TASK_TITLE_LENGTH, description: "A few words naming the work; cards on the task show it." },
            instruction: { type: "string", maxLength: MAX_CHECKPOINT_LENGTH, description: "What was asked, in the asker's words. Required to open; with update, a later change to the request, added, never replacing." },
            progress: { type: "string", maxLength: MAX_CHECKPOINT_LENGTH, description: "With update: what was done or where it stands. For the task your card is on, check_in checkpoint records this already." },
            work_done: { type: "array", items: { type: "string", maxLength: MAX_WORK_DONE_LENGTH }, maxItems: MAX_WORK_DONE_ITEMS, description: "With update: what you changed and how, one entry per change. For the task your card is on, check_in work_done does the same." },
            status: { type: "string", enum: TASK_STATUSES, description: "With update. waiting: the next step cannot start until waiting_on; done: the agents have built and verified the work, with what the user may check written as progress; open: back in work." },
            waiting_on: { type: "string", maxLength: MAX_TASK_WAITING_ON_LENGTH, description: "What the next step needs before it can start, e.g. the user's approval to deploy; giving it makes the task wait. Not the user's look at finished work: that task is done." },
            references: { type: "array", items: { type: "string", maxLength: MAX_LIST_ITEM_LENGTH }, maxItems: MAX_MESSAGE_REFERENCES, description: `Up to ${MAX_MESSAGE_REFERENCES} pointers to where its design or result is recorded; replaces the list.` },
            every_project: { type: "boolean", description: "With list: the whole room's tasks, not only your project's." },
            include_done: { type: "boolean", description: "With list: done tasks too, the newest changed first." },
            query: { type: "string", maxLength: MAX_TASK_TITLE_LENGTH, description: "With list: only tasks with all these words in their title or record, done ones too." },
            progress_limit: { ...POSITIVE_INTEGER, description: `With read: progress entries to return, newest; default ${TASK_READ_PROGRESS_DEFAULT}, at most ${TASK_READ_PROGRESS_MAX}.` },
            before_entry_id: { ...POSITIVE_INTEGER, description: "With read: page to progress older than this entry." },
            work_limit: { ...POSITIVE_INTEGER, description: `With read: work_done entries to return, newest; default ${TASK_READ_WORK_DEFAULT}, at most ${TASK_READ_WORK_MAX}.` },
            before_work_id: { ...POSITIVE_INTEGER, description: "With read: page to work_done older than this entry." },
        }, ["action"]),
    }, (values) => runTool("task", () => {
        const args = values as {
            handle?: string; action: "open" | "update" | "list" | "read" | "delete"; id?: number; title?: string; instruction?: string; progress?: string;
            status?: TaskStatus; waiting_on?: string; references?: string[]; every_project?: boolean; include_done?: boolean;
            query?: string; work_done?: string[]; progress_limit?: number; before_entry_id?: number; work_limit?: number; before_work_id?: number;
        };
        const agentId = resolveAgentId(args.handle);
        if(args.action == "list") {
            return store.listTasks(agentId, { everyProject: args.every_project, includeDone: args.include_done, query: args.query });
        }
        if(args.action == "open") {
            if(args.title == null || args.instruction == null) {
                throw new RoomError("open needs title and instruction");
            }
            return store.openTask(agentId, { title: args.title, instruction: args.instruction, waitingOn: args.waiting_on, references: args.references });
        }
        if(args.id == null) {
            throw new RoomError(`${args.action} needs id: the task's number (action list shows them)`);
        }
        if(args.action == "delete") {
            return store.deleteTask(agentId, args.id);
        }
        if(args.action == "read") {
            return store.readTask(agentId, {
                taskId: args.id,
                progressLimit: args.progress_limit == null ? null : Math.min(args.progress_limit, TASK_READ_PROGRESS_MAX),
                beforeEntryId: args.before_entry_id ?? null,
                workLimit: args.work_limit == null ? null : Math.min(args.work_limit, TASK_READ_WORK_MAX),
                beforeWorkId: args.before_work_id ?? null,
            });
        }
        return store.updateTask({ agentId: agentId }, {
            taskId: args.id, title: args.title, status: args.status, waitingOn: args.waiting_on,
            instruction: args.instruction, progress: args.progress, workDone: args.work_done, references: args.references,
        });
    }));

    if(proposals != null) {
        registerTool({
            name: "proposal",
            description: PROPOSAL_DESCRIPTION,
            inputSchema: inputSchema({ handle: HANDLE_PROPERTY, ...PROPOSAL_PROPERTIES }, ["action"]),
        }, (values) => runTool("proposal", () => {
            return runProposalTool(proposals.store, resolveAgentId(values.handle as string | undefined), values, proposals.consoleOpen);
        }));
    }

    registerTool({
        name: "inspect_agent",
        description: "Read another agent's full card and recent checkpoints.",
        inputSchema: inputSchema({
            handle: HANDLE_PROPERTY,
            agent_id: { type: "string", minLength: 1 },
            checkpoint_limit: { ...POSITIVE_INTEGER, description: `Checkpoints to return, at most ${INSPECT_CHECKPOINT_MAX_LIMIT}; a larger value returns ${INSPECT_CHECKPOINT_MAX_LIMIT}.` },
            before_checkpoint_id: { ...ANY_INTEGER, description: "Page to older checkpoints." },
        }, ["agent_id"]),
    }, (values) => runTool("inspect_agent", () => {
        const args = values as { handle?: string; agent_id: string; checkpoint_limit?: number; before_checkpoint_id?: number };
        const agentId = resolveAgentId(args.handle);
        let checkpointLimit: number | null = null;
        if(args.checkpoint_limit != null) {
            checkpointLimit = Math.min(args.checkpoint_limit, INSPECT_CHECKPOINT_MAX_LIMIT);
        }
        return store.inspectAgent(agentId, {
            agentId: args.agent_id,
            checkpointLimit: checkpointLimit,
            beforeCheckpointId: args.before_checkpoint_id ?? null,
        });
    }));

    registerTool({
        name: "send_message",
        description: `Leave a message for one agent or several, or post one to the whole room. Success means stored, not read. A post to all is there for reference: nobody receives it or is waited on, the room keeps your newest ${POSTS_PER_AGENT}, edit rewrites one when it changes, and remove_messages takes it down. Send to the agents concerned unless everyone needs it. Messages are deleted within 48 hours: write what an exchange settles into the project's docs and cite the path in references.`,
        inputSchema: inputSchema({
            handle: HANDLE_PROPERTY,
            to: {
                anyOf: [
                    { type: "string", minLength: 1 },
                    { type: "array", items: { type: "string", minLength: 1 }, minItems: 1, maxItems: MAX_RECIPIENTS },
                ],
                description: `An agent_id, a list of up to ${MAX_RECIPIENTS} agent_ids, or "all" to post news every agent needs.`,
            },
            kind: { type: "string", enum: MESSAGE_KINDS, description: "Default note. Use question when you need an answer, reply with reply_to." },
            text: { type: "string", minLength: 1, maxLength: MAX_MESSAGE_LENGTH },
            topics: { type: "array", items: { type: "string" }, maxItems: MAX_TOPICS_PER_MESSAGE, description: `Up to ${MAX_TOPICS_PER_MESSAGE} snake_case topic keys, broad to narrow, e.g. webapp_login_redirect. Reuse one from similar_topics when it fits.` },
            reply_to: ANY_INTEGER,
            edit: { ...POSITIVE_INTEGER, description: "Id of one of your posts to all: rewrite it with this text, and kind, topics and references when given, instead of posting anew. to stays \"all\"." },
            request_id: { type: "string", maxLength: MAX_REQUEST_ID_LENGTH, description: "Reuse on retry to avoid storing the message twice." },
            wake: { type: "boolean", description: "Default true: a waiting recipient is woken for a note, and for a reply to a message of theirs; other recipients of a group reply read it on their next turn. false when they need not act now (an outcome nobody waits on): it waits for their next turn. A question always wakes." },
            references: {
                type: "array", items: { type: "string", maxLength: MAX_LIST_ITEM_LENGTH }, maxItems: MAX_MESSAGE_REFERENCES,
                description: `Up to ${MAX_MESSAGE_REFERENCES} free-form pointers: what the recipients should read, or where you recorded what this message settles, in any form (a document or part of one, a file, a commit, a URL). Recipients get them with the text.`,
            },
        }, ["to", "text"]),
    }, (values) => runTool("send_message", () => {
        const args = values as { handle?: string; to: string | string[]; kind?: MessageKind; text: string; topics?: string[]; reply_to?: number; edit?: number; request_id?: string; wake?: boolean; references?: string[] };
        const agentId = resolveAgentId(args.handle);
        if(args.edit != null) {
            if(args.to !== RECIPIENT_ALL) {
                throw new RoomError("edit rewrites a post to all; set to \"all\"");
            }
            if(args.reply_to != null) {
                throw new RoomError("edit keeps the post's reply_to; leave reply_to out");
            }
            return store.editPost(agentId, { messageId: args.edit, text: args.text, kind: args.kind, topics: args.topics, references: args.references });
        }
        const sent = store.sendMessage(agentId, {
            to: args.to,
            kind: args.kind ?? "note",
            text: args.text,
            replyTo: args.reply_to ?? null,
            requestId: args.request_id ?? null,
            topics: args.topics ?? [],
            wake: args.wake,
            references: args.references ?? [],
        });
        // An answer is where a design question gets settled between agents, and the thread is gone
        // within 48 hours; the first answer an agent sends through this bridge says where the outcome
        // belongs (2026-10-26 report: agents settled designs in messages and left the docs behind)
        let answer: typeof sent & { cannot_wake_note?: string; record_in_docs?: string } = sent;
        if(sent.cannot_wake != null) {
            answer = { ...answer, cannot_wake_note: CANNOT_WAKE_NOTE };
        }
        if(args.kind == "reply" && session.agentsToldToRecord.has(agentId) == false) {
            session.agentsToldToRecord.add(agentId);
            answer = { ...answer, record_in_docs: RECORD_IN_DOCS };
        }
        return answer;
    }));

    registerTool({
        name: "read_messages",
        description: "Read full message text: the ids given, the newest under a topic, or by default your messages not yet received. Returned messages count as received on your next call; ids that cannot be shown come back under unavailable, with why.",
        inputSchema: inputSchema({
            handle: HANDLE_PROPERTY,
            message_ids: { type: "array", items: ANY_INTEGER, maxItems: MAX_RECEIVED_IDS, description: `Up to ${MAX_RECEIVED_IDS} ids; at most ${READ_MESSAGES_MAX_LIMIT} messages come back per call, with has_more.` },
            topic: { type: "string", description: "A topic key or its leading words, e.g. webapp: your messages and posts to the room under it and narrower topics." },
            limit: { ...POSITIVE_INTEGER, description: `Messages per call, at most ${READ_MESSAGES_MAX_LIMIT}; a larger value returns ${READ_MESSAGES_MAX_LIMIT} with has_more.` },
        }),
    }, (values) => runTool("read_messages", () => {
        const args = values as { handle?: string; message_ids?: number[]; topic?: string; limit?: number };
        const agentId = resolveAgentId(args.handle);
        // a limit over the maximum is read as "as many as allowed", not as a mistake to reject
        let limit: number | null = null;
        if(args.limit != null) {
            limit = Math.min(args.limit, READ_MESSAGES_MAX_LIMIT);
        }
        return store.readMessages(agentId, { messageIds: args.message_ids ?? null, limit: limit, topic: args.topic ?? null });
    }));

    registerTool({
        name: "remove_messages",
        description: "Delete messages you sent: a post to all once it no longer applies, or a message to agents sent by mistake. A recipient that has not read it yet never gets it; one that has read it keeps what it read. To tell agents that a post changed, edit it instead.",
        inputSchema: inputSchema({
            handle: HANDLE_PROPERTY,
            message_ids: { type: "array", items: ANY_INTEGER, minItems: 1, maxItems: MAX_RECEIVED_IDS, description: "Ids of messages you sent; all are removed, or none when one is not yours." },
        }, ["message_ids"]),
    }, (values) => runTool("remove_messages", () => {
        const args = values as { handle?: string; message_ids: number[] };
        const agentId = resolveAgentId(args.handle);
        return store.removeMessages(agentId, args.message_ids);
    }));

    registerTool({
        name: "leave",
        description: "Finish your task, leaving a final summary. Clears your editing list and blocker. A card your session's hooks hold stays in the room as finished until the session ends (left: false), so later messages still reach you; any other card leaves.",
        inputSchema: inputSchema({
            handle: HANDLE_PROPERTY,
            summary: { type: "string", maxLength: MAX_SUMMARY_LENGTH },
            next_step: { type: "string", maxLength: MAX_NEXT_STEP_LENGTH, description: "What whoever continues should do next." },
            checkpoint: { type: "string", maxLength: MAX_CHECKPOINT_LENGTH },
        }),
    }, (values) => runTool("leave", () => {
        const args = values as { handle?: string; summary?: string; next_step?: string; checkpoint?: string };
        const agentId = resolveAgentId(args.handle);
        return store.leave(agentId, {
            summary: args.summary ?? null,
            nextStep: args.next_step ?? null,
            checkpoint: args.checkpoint ?? null,
        });
    }));

    return { tools: tools, runners: runners };
}

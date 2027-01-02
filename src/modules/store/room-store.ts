import { createHash, createHmac, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync, StatementSync } from "node:sqlite";
import {
    CARD_FIELD_PREVIEW_LENGTH,
    CHECK_IN_MAX_AGENTS,
    CHECK_IN_MAX_CHARS,
    CHECK_IN_MAX_MESSAGES,
    INSPECT_CHECKPOINT_DEFAULT_LIMIT,
    MESSAGE_PREVIEW_LENGTH,
    MAX_LIST_ITEMS,
    MAX_LIST_ITEM_LENGTH,
    MAX_MESSAGE_REFERENCES,
    AGENT_RETENTION_MS,
    CHECKPOINT_KEEP_PER_AGENT,
    ENDED_AFTER_MS,
    MAX_DISPLAY_NAME_LENGTH,
    MAX_RECIPIENTS,
    MAX_ROLE_LENGTH,
    MAX_SIMILAR_TOPICS,
    MAX_TOPIC_KEY_LENGTH,
    MAX_TOPICS_PER_MESSAGE,
    MIN_TOPIC_KEY_LENGTH,
    OFFLINE_AFTER_MS,
    AWAIT_AFTER_MS,
    MESSAGE_LIFETIME_MS,
    POSTS_PER_AGENT,
    READ_MESSAGE_GRACE_MS,
    READ_MESSAGES_DEFAULT_LIMIT,
    RECIPIENT_ALL,
    SHARED_ROOM,
    STALE_CARD_MS,
    TOPIC_KEY_PATTERN,
    WAKE_FALLBACK_MS,
    WAKE_WATCH_ALIVE_MS,
    BOARD_DONE_TASK_LIMIT,
    FINISHED_TASK_LIMIT,
    TASK_LIST_LIMIT,
    TASK_READ_PROGRESS_DEFAULT,
    TASK_READ_WORK_DEFAULT,
} from "../../_defs";
import type { AgentStatus, MessageKind, TaskStatus } from "../../_defs";
import { compareVersions, CONCOS_VERSION } from "../../_libs/version";
import { runInTransaction } from "./database";
import { RoomError } from "./room-error";
import type { HookEvent } from "../hooks/types";

interface AgentRow {
    id: string;
    room: string;
    host_session_id: string | null;
    display_name: string;
    client: string;
    is_human: number;
    workspace_id: string | null;
    /** The folder the session first started in; with `workspace_id`, fixed for the card's life. */
    working_directory: string | null;
    /** The folder the agent works in now, when it is another one; null otherwise. */
    current_directory: string | null;
    /** The concos version of the MCP bridge that last joined or kept it alive; null before 0.1.11. */
    concos_version: string | null;
    /** The client whose hooks bound the card, and the one its MCP tool calls named; null without. */
    host: string | null;
    mcp_host: string | null;
    mcp_session_id: string | null;
    /** When an idle-wake watch for the card last showed it was running; null before any did. */
    watch_seen_at: string | null;
    status: AgentStatus;
    role: string;
    /** `#id title` of the task the agent is on, or its own words; see `task_id`. */
    task: string;
    /** The task the agent is on now; null while `task` holds words of its own or nothing. */
    task_id: number | null;
    summary: string;
    next_step: string;
    blocker: string;
    blocker_since: string | null;
    context_tokens: number | null;
    context_window: number | null;
    context_at: string | null;
    model_joined_at: string | null;
    wake_for: WakeFor;
    reference_list: string;
    editing_list: string;
    recent_folder_list: string;
    revision: number;
    changed_seq: number;
    content_changed_seq: number;
    delivered_seq: number;
    joined_at: string;
    updated_at: string;
    editing_updated_at: string | null;
    last_seen_at: string;
    /** When the agent itself last acted: a concos call or a hook event, never a bridge heartbeat. */
    last_call_at: string | null;
    disconnected_at: string | null;
    left_at: string | null;
}

interface MessageRow {
    id: number;
    seq: number;
    sender_agent_id: string;
    sender_name: string;
    recipient_agent_id: string | null;
    recipient_scope: "direct" | "group" | "all";
    kind: MessageKind;
    reply_to_message_id: number | null;
    body: string;
    created_at: string;
    edited_at: string | null;
    received_at: string | null;
    /** JSON array of topic keys in the sender's order (`MESSAGE_TOPICS_COLUMN`). */
    topics: string;
    /** JSON array of the message's references, as the sender wrote them. */
    reference_list: string;
}

/** Selects `topics` for a message aliased `M`: a JSON array of its topic keys in the sender's order. */
const MESSAGE_TOPICS_COLUMN = `(
    SELECT json_group_array(MT.topic_key ORDER BY MT.position)
    FROM message_topic AS MT
    WHERE MT.message_id = M.id
) AS topics`;

export interface SendResult {
    message_id: number;
    /** Agents that receive it; a post to the whole room is received by nobody. */
    recipient_count: number;
    /** A post to the whole room: others read it for reference, nobody is waited on. */
    posted?: true;
    duplicate?: true;
    /** Named recipients whose session ended or left: stored for them, but nobody reads it until they return. */
    inactive_recipients?: string[];
    /** Named cards whose session had ended, and the live card of the same name in the same project that got the message instead. */
    forwarded?: { from: string; to: string }[];
    reply_target_removed?: true;
    /** Topics already in use that look like a new topic this message introduced. */
    similar_topics?: string[];
    /** Live recipients concos cannot wake now for this message: they read it at their next turn. */
    cannot_wake?: string[];
}

export interface EditResult {
    message_id: number;
    edited_at: string;
    /** Topics already in use that look like a new topic the edit introduced. */
    similar_topics?: string[];
}

const MAX_RECENT_FOLDERS = 3;

const AGENT_COLUMNS = `
    id, room, host_session_id, display_name, client, is_human, workspace_id, working_directory, current_directory, concos_version,
    status, role, task, summary, next_step, blocker, blocker_since, context_tokens, context_window, context_at,
    model_joined_at, wake_for, reference_list, editing_list, recent_folder_list,
    revision, changed_seq, content_changed_seq, delivered_seq, joined_at, updated_at, editing_updated_at,
    last_seen_at, last_call_at, disconnected_at, left_at, host, mcp_host, mcp_session_id, watch_seen_at, task_id
`;

/**
 * What wakes an agent: `all` (the default) the questions, notes and notices named to it and the
 * answers to its own messages; `questions` only questions named to it and answers to its questions, for a
 * coordinator whose workers' progress can wait for its next turn (2026-10-30 user decision).
 */
export type WakeFor = "all" | "questions";

/** An agent in the room at a glance, for a coordinator: one line each, live cards only. */
export interface RosterEntry {
    agent_id: string;
    name: string;
    client: string;
    status: AgentStatus;
    task: string;
    role: string;
    /** The project folder name of the workspace the card belongs to. */
    project: string | null;
    blocker?: string;
}

export interface CardUpdate {
    status?: AgentStatus;
    /** The standing role the user gave the agent; unlike task, it stays until changed. */
    role?: string;
    /** A number: the task the agent is on now. Words: shown as they are, on no task; empty clears. */
    task?: string | number;
    summary?: string;
    nextStep?: string;
    blocker?: string;
    references?: string[];
    editing?: string[];
    /** The card's name; renaming needs no new join. Empty or blank keeps the current name. */
    displayName?: string;
    /** Absolute folder the agent works in now; empty, or the folder its session started in, clears it. */
    currentDirectory?: string;
    /** The agent's own wake preference; it changes nothing other agents see. */
    wakeFor?: WakeFor;
}

/** `left: false`: the session's hooks hold the card, so it stays, finished, until the session ends. */
export type LeaveResult = { left: true } | { left: false; status: "finished"; stays_until: "session_end" };

export interface JoinResult {
    agent_id: string;
    handle: string;
    room: string;
    workspace_id: string;
    resumed: boolean;
    /** Only a host-session-bound card: hooks report status and editing, including waiting at turn end. */
    hooks_manage_status_and_editing?: true;
    /** The card a session-start hook made, when an earlier card of the name took its session over; that agent_id is gone. */
    merged_from?: string;
    /** Joining again with a workspace_root above the folder the session started in moved the card there: the project it left. */
    moved_from_project?: string;
    /** Why a workspace_root given on joining again was not applied; the card stays in its project. */
    workspace_root_ignored?: string;
}

export interface InboxCounts {
    questions: number;
    notes: number;
}

/** An unread message a hook points the model at: a question to it, an answer to its own question, or on a prompt or wake a note to it or an answer to its note or answer. */
export interface HookNotice {
    id: number;
    seq: number;
    kind: MessageKind;
    from_name: string;
    /** The message's first topic key. */
    topic: string | null;
    body: string;
    /** The message's references, as the sender wrote them. */
    references: string[];
}

export interface HookOutcome {
    agentId: string;
    joined?: JoinResult;
    /** Unread messages to mention: at session start and on a prompt. */
    notices?: HookNotice[];
    /** Set when the turn end should continue the turn: the messages it continues for. */
    continueFor?: HookNotice[];
    /** Every unread message for the agent, with those no hook points out; set with `notices` or `continueFor`. */
    unread?: number;
    /** The card's blocker, still set when a turn starts (prompt or session start). */
    blocker?: string;
    /** Its project's tasks not done yet, when a turn starts; absent with none and on no task. */
    tasks?: TaskCounts;
    /** The task its card is on, when it edited files there and recorded no work since; set when a turn starts. */
    workDue?: number;
    /** Set on turn-end when a joined, non-finished session may need a background wait-wake nudge. */
    needsBackgroundWakeAgentId?: string;
}

export interface IdleWakeState {
    host: string | null;
    client: string;
    watched: boolean;
    status: AgentStatus;
    left: boolean;
}

/** A project's tasks at a glance for one agent, for the line a turn starts with. */
export interface TaskCounts {
    /** Tasks of the agent's project not done yet. */
    open: number;
    /** The task the agent's card is on. */
    on: number | null;
    /** Open tasks, not waiting ones, that no live card is on. */
    unattended: number;
    /** Ids of the tasks not done yet that came since the agent's last such line. */
    fresh: number[];
}

/** One line of a task's record. */
export interface TaskEntry {
    id: number;
    by: string;
    at: string;
    text: string;
}

/** A task in one line: what a list shows. */
export interface TaskSummary {
    id: number;
    status: TaskStatus;
    title: string;
    waiting_on?: string;
    /** Names of the live cards on the task now. */
    on?: string[];
    /** Those of `on` in a turn now: a card that says working and acted within STALE_CARD_MS. */
    working?: string[];
    updated_at: string;
    /** Who last wrote on its record. */
    updated_by?: string;
    /** The project folder name, for a task of another project than the reader's. */
    project?: string;
    /** To the agent that closed it: files it edited on the task since it last recorded work. */
    work_hint?: string;
}

/** Who a task's record names: read from its entries, so nobody is appointed to a task. */
export interface TaskPeople {
    /** Who opened it: the writer of its first instruction. */
    opened_by?: string;
    /** The sessions that wrote progress on it, the latest writer first; people at the board are left out. */
    worked?: string[];
}

/** A task on the board, under the project it belongs to. */
export interface BoardTask extends TaskSummary, TaskPeople {
    workspace_path: string | null;
    /** How many entries its work record has. */
    work_count: number;
}

/** A done task as far as the console's office view shows it. */
export interface FinishedTask {
    id: number;
    title: string;
    workspace_path: string | null;
    closed_at: string;
}

/** Done tasks in the order they last changed, newest first. */
export interface DoneTaskPage {
    tasks: BoardTask[];
    has_more: boolean;
}

/** A task with its record: everything asked of it, and its newest progress and work. */
export interface TaskDetail extends TaskSummary, TaskPeople {
    created_at: string;
    references?: string[];
    instructions: TaskEntry[];
    progress: TaskEntry[];
    /** Progress entries older than the ones returned; page with before_entry_id. */
    earlier_progress?: number;
    /** What was changed and how, one change each, oldest of the returned first; its ids are its own. */
    work_done: TaskEntry[];
    /** Work entries older than the ones returned; page with before_work_id. */
    earlier_work_done?: number;
}

interface TaskRow {
    id: number;
    room: string;
    workspace_id: string | null;
    title: string;
    status: TaskStatus;
    waiting_on: string;
    reference_list: string;
    created_at: string;
    updated_at: string;
    closed_at: string | null;
}

/** SQL: who last wrote on task T, in either of its records. */
const LAST_TASK_WRITER = `(
    SELECT W.agent_name FROM (
        SELECT E.agent_name, E.created_at, 0 AS is_work, E.id FROM task_entry AS E WHERE E.task_id = T.id
        UNION ALL
        SELECT K.agent_name, K.created_at, 1 AS is_work, K.id FROM task_work AS K WHERE K.task_id = T.id
    ) AS W
    ORDER BY W.created_at DESC, W.is_work, W.id DESC
    LIMIT 1
)`;

/** SQL: every word of :words is in task T's number, title or record. No words match every task. */
const TASK_HAS_WORDS = `NOT EXISTS (
    SELECT 1 FROM json_each(:words) AS Q
    WHERE '#' || T.id <> Q.value
        AND instr(lower(T.title), Q.value) = 0
        AND NOT EXISTS (SELECT 1 FROM task_entry AS E WHERE E.task_id = T.id AND instr(lower(E.body), Q.value) > 0)
        AND NOT EXISTS (SELECT 1 FROM task_work AS K WHERE K.task_id = T.id AND instr(lower(K.body), Q.value) > 0)
)`;

/** Work entries as stored: trimmed, blank ones dropped. */
function normalizeWork(items: string[] | null | undefined): string[] {
    return (items ?? []).map((item) => item.trim()).filter((item) => item != "");
}

function searchWords(query: string | null | undefined): string {
    return JSON.stringify((query ?? "").toLowerCase().split(/\s+/).filter((word) => word != ""));
}

/** How a card on a task shows it. */
function taskLabel(task: { id: number; title: string }): string {
    return `#${task.id} ${task.title}`;
}

/** An idle-wake watch: the session it watches, and the generation that keeps it live. */
export interface WakeWatch {
    agentId: string;
    generation: number;
}

export type StartWakeWatchForAgentResult =
    | { status: "ok"; watch: WakeWatch; host: string | null }
    | { status: "not_found" }
    | { status: "native_wake"; host: string };

export type WakeCheck =
    | { state: "stop" }
    | { state: "wait" }
    | { state: "wake"; notices: HookNotice[]; unread: number };

/** A session the person at the board may wake; `session_id` is its host session, when hooks bound it. */
export interface WakeTarget {
    agent_id: string;
    name: string;
    client: string;
    host: string | null;
    session_id: string | null;
    online: boolean;
    status: AgentStatus;
}

/** A wake no watch made: the host session to wake and what to tell it. */
export interface FallbackWake {
    host: string;
    sessionId: string;
    notices: HookNotice[];
    unread: number;
}

export interface CompactCard {
    agent_id: string;
    name: string;
    status: AgentStatus;
    /** A partial card: retain content fields; the status fields, including empty lists/strings and false flags, replace prior values. */
    detail?: "status";
    role?: string;
    task?: string;
    next_step?: string;
    blocker?: string;
    editing?: string[];
    checkpoint?: string;
    workspace_id?: string;
    /** The folder the agent works in now, when it is not the one its session started in. */
    current_directory?: string;
    /** For a card whose session ended or left: the live card of its name in its project, which messages to it reach. */
    replaced_by?: string;
    human?: true;
    offline?: boolean;
    stale?: boolean;
    left?: boolean;
}

export interface MessagePreview {
    id: number;
    from: string;
    from_name: string;
    /** `me` (to you alone), `group` (to you and others), `all`, or another agent's id. */
    to: string;
    kind: MessageKind;
    reply_to?: number;
    topics?: string[];
    text: string;
    /** What the sender points at: docs with a section or line range, files, commits. */
    references?: string[];
    truncated?: true;
    /** A post its sender rewrote: when. */
    edited_at?: string;
}

export interface CheckInResult {
    changed: boolean;
    agents?: CompactCard[];
    messages?: MessagePreview[];
    /** Ids of the messages above that were cut: read them with read_messages before acting on them. */
    read_in_full?: number[];
    pending_count: number;
    cursor: string;
    has_more?: true;
    revision: number;
    /** The caller's own blocker, while one is set. */
    blocker?: string;
    /** The caller's wake preference, when it is not the default. */
    wake_for?: WakeFor;
    /** The task the caller's card is on. */
    task?: number;
    /** Set when the caller named its task in words while its project has tasks to be on. */
    task_hint?: string;
}

/** A folder actually edited by a hook, newest first; paths are workspace-relative, with "." for its root. */
export interface RecentFolder {
    path: string;
    /** Last edit in this folder, in ISO 8601 UTC. */
    at: string;
}

export interface FullCard {
    agent_id: string;
    name: string;
    client: string;
    human: boolean;
    status: AgentStatus;
    role: string;
    task: string;
    summary: string;
    next_step: string;
    blocker: string;
    references: string[];
    editing: string[];
    editing_updated_at: string | null;
    recent_folders: RecentFolder[];
    workspace: { id: string; path: string; verified: boolean } | null;
    /** The folder the session started in, which keeps the card with its project. */
    working_directory: string | null;
    /** Same as `CompactCard.current_directory`. */
    current_directory?: string;
    revision: number;
    updated_at: string;
    last_seen_at: string;
    online: boolean;
    stale: boolean;
    left: boolean;
    /** Same as `CompactCard.replaced_by`. */
    replaced_by?: string;
}

export interface InspectResult {
    card: FullCard;
    checkpoints: { id: number; at: string; text: string }[];
    has_more_checkpoints?: true;
}

export interface FullMessage {
    id: number;
    from: string;
    from_name: string;
    /** Same values as `MessagePreview.to`. */
    to: string;
    kind: MessageKind;
    reply_to?: number;
    topics?: string[];
    text: string;
    /** Same as `MessagePreview.references`. */
    references?: string[];
    at: string;
    /** A post its sender rewrote: when. */
    edited_at?: string;
    received: boolean;
}

export type PendingWakeExclusion =
    | "reply_to_other_reply" | "reply_to_other_question"
    | "reply_to_your_note" | "reply_to_other_note"
    | "reply_to_your_notice" | "reply_to_other_notice" | "reply_target_missing" | "sent_without_wake" | "agent_wakes_for_questions";

/** Unreceived messages on a card, for diagnosis; querying them never acknowledges a message. */
export interface PendingMessage {
    id: number;
    kind: MessageKind;
    from: string;
    from_name: string;
    from_client: string;
    from_human: boolean;
    created_at: string;
    delivered_at: string | null;
    wake_target: boolean;
    wake_reason: PendingWakeExclusion | null;
    /** Its seq is at or below the hook's notice cursor; this does not prove it was read. */
    notified: boolean;
    /** Only the first logical line, bounded by MESSAGE_PREVIEW_LENGTH. */
    preview: string;
}

export interface RoomOverviewAgent {
    agent_id: string;
    name: string;
    client: string;
    human: boolean;
    status: AgentStatus;
    role: string;
    task: string;
    next_step: string;
    blocker: string;
    /** When the blocker was set (ISO UTC), or null without one. */
    blocker_since: string | null;
    editing: string[];
    recent_folders: RecentFolder[];
    workspace_path: string | null;
    /** The folder the agent's session started in. */
    working_directory: string | null;
    /** The folder the agent works in now, when it is not the one its session started in. */
    current_directory: string | null;
    updated_at: string;
    online: boolean;
    stale: boolean;
    left: boolean;
    /** Closed or silent past ENDED_AFTER_MS; the board folds these away. */
    ended: boolean;
    pending_count: number;
    /** The concos version of its MCP bridge, when one from 0.1.11 on has touched the card. */
    concos_version: string | null;
    /**
     * The session's conversation in tokens as of its last turn end, which every call rereads, and
     * the client's context window when it records one (Codex); null until a hook read them.
     */
    context: { tokens: number; window: number | null; at: string } | null;
    /** Why a live card needs attention; empty when there is no issue to report. */
    issues: AgentIssue[];
}

/**
 * Why a live card looks wrong. `old_concos`: its bridge runs an older concos than the one
 * reading, so it misses newer behaviour until the session restarts. `duplicate`: a more recently
 * active card has its name in its project. `stuck`: it says working but has not acted for an hour.
 * `unread_unwoken`: a waiting host session has wake targets not yet pointed out, for over ten minutes or with nothing running that could wake it.
 */
export type AgentIssue =
    | { kind: "old_concos"; version: string }
    | { kind: "duplicate"; newer_agent_id: string }
    | { kind: "stuck"; since: string }
    | { kind: "unread_unwoken"; count: number; since: string };

export interface RoomOverviewParticipant {
    name: string;
    client: string;
    human: boolean;
}

export interface RoomOverviewMessage {
    id: number;
    at: string;
    from_name: string;
    from_client: string;
    from_human: boolean;
    to_name: string | null;
    recipients: RoomOverviewParticipant[];
    to_agent_id: string | null;
    /** The recipient is a person at the CLI, who acknowledges by opening the message on the board. */
    to_human: boolean;
    /** Topic keys in the sender's order. */
    topics: string[];
    /** A post to the whole room: nobody receives it, so it never waits on anyone. */
    posted: boolean;
    /** A post its sender rewrote: when; otherwise null. */
    edited_at: string | null;
    /**
     * No recipient it waits on still has to acknowledge it. Only agents that acted within
     * AWAIT_AFTER_MS, and people, are waited on: a closed or idle session would otherwise keep it
     * open forever; one that acts again reopens it.
     */
    resolved: boolean;
    /** Names of recipients it waits on who have not acknowledged it yet. */
    waiting_on: string[];
    waiting_on_participants: RoomOverviewParticipant[];
    kind: MessageKind;
    reply_to: number | null;
    text: string;
}

export interface MessageSearchInput {
    /** Literal substring of the body, ignoring ASCII case. */
    text?: string;
    /** A topic or its leading words, including narrower topics as in readMessages. */
    topic?: string;
    /** Literal substring of the sender's display name, ignoring ASCII case. */
    sender?: string;
    /** Most recent matches to return, from 1 to 100; defaults to 50. */
    limit?: number;
}

export interface MessageSearchResult {
    /** Newest first; the full text is available for the detail view. */
    messages: RoomOverviewMessage[];
    has_more?: true;
}

function preview(text: string, length: number): string {
    if(text.length <= length) {
        return text;
    }
    return `${text.slice(0, length - 1)}…`;
}

function newIdentifier(prefix: string): string {
    return `${prefix}_${randomBytes(5).toString("hex")}`;
}

function hashHandle(handle: string): string {
    return createHash("sha256").update(handle).digest("hex");
}

function parseList(text: string): string[] {
    return JSON.parse(text) as string[];
}

function parseRecentFolders(text: string): RecentFolder[] {
    return JSON.parse(text) as RecentFolder[];
}

function formatCursor(seq: number): string {
    return `c${seq}`;
}

function parseCursor(cursor: string): number {
    const match = /^c(\d+)$/.exec(cursor);
    if(match == null) {
        throw new RoomError("invalid cursor; omit it to continue from the last delivered position");
    }
    return Number(match[1]);
}

function isOnline(row: AgentRow, nowMs: number): boolean {
    if(row.left_at != null || row.disconnected_at != null) {
        return false;
    }
    return nowMs - Date.parse(row.last_seen_at) <= OFFLINE_AFTER_MS;
}

function isStale(row: AgentRow, nowMs: number): boolean {
    return nowMs - Date.parse(row.updated_at) > STALE_CARD_MS;
}

/** A session that closed or went silent; an explicit leave is `left`, not ended. People never end. */
function isEnded(row: AgentRow, nowMs: number): boolean {
    if(row.left_at != null || row.is_human == 1) {
        return false;
    }
    if(row.disconnected_at != null) {
        return true;
    }
    return nowMs - Date.parse(row.last_seen_at) > ENDED_AFTER_MS;
}

/**
 * SQL condition on alias `A` matching `isEnded == false && left == false`: a person at the
 * CLI, or an agent whose session is connected and was heard from since `:active_since`.
 */
const ACTIVE_AGENT_CONDITION = `(
    A.left_at IS NULL
    AND (A.is_human = 1 OR (A.disconnected_at IS NULL AND A.last_seen_at >= :active_since))
)`;

/** The `:active_since` value for `ACTIVE_AGENT_CONDITION`; stored times are ISO UTC, so text order is time order. */
function activeSince(nowMs: number): string {
    return new Date(nowMs - ENDED_AFTER_MS).toISOString();
}

/**
 * SQL condition on alias `A` for a participant a message still waits on: a person at the CLI, or
 * an agent whose session is connected and itself called concos or ran a hook since
 * `:awaited_since`. A session left idle keeps its heartbeat, but nobody waits on it.
 */
const AWAITED_CONDITION = `(
    A.left_at IS NULL
    AND (A.is_human = 1 OR (A.disconnected_at IS NULL AND A.last_call_at >= :awaited_since))
)`;

/** The `:awaited_since` value for `AWAITED_CONDITION`. */
function awaitedSince(nowMs: number): string {
    return new Date(nowMs - AWAIT_AFTER_MS).toISOString();
}

/** Lowercase, with spaces and hyphens turned into single underscores: `Webapp login-redirect` → `webapp_login_redirect`. */
function canonicalTopic(raw: string): string {
    return raw.trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
}

/** Topic keys for a message: canonical, valid, without repeats, at most MAX_TOPICS_PER_MESSAGE. */
export function normalizeTopics(raw: string[]): string[] {
    const topics = [...new Set(raw.map(canonicalTopic).filter((topic) => topic != ""))];
    if(topics.length > MAX_TOPICS_PER_MESSAGE) {
        throw new RoomError(`at most ${MAX_TOPICS_PER_MESSAGE} topics per message`);
    }
    for(const topic of topics) {
        const lengthOk = topic.length >= MIN_TOPIC_KEY_LENGTH && topic.length <= MAX_TOPIC_KEY_LENGTH;
        if(lengthOk == false || TOPIC_KEY_PATTERN.test(topic) == false) {
            throw new RoomError(
                `topic "${topic}" must be 2-6 lowercase English words joined by underscores, broad to narrow, e.g. webapp_login_redirect`
            );
        }
    }
    return topics;
}

/** A message's references: trimmed, blanks and repeats dropped, in the sender's order. */
function normalizeReferences(raw: string[]): string[] {
    const references = [...new Set(raw.map((reference) => reference.trim()).filter((reference) => reference != ""))];
    if(references.length > MAX_MESSAGE_REFERENCES) {
        throw new RoomError(`at most ${MAX_MESSAGE_REFERENCES} references per message`);
    }
    for(const reference of references) {
        if(reference.length > MAX_LIST_ITEM_LENGTH) {
            throw new RoomError(`a reference may be at most ${MAX_LIST_ITEM_LENGTH} characters`);
        }
    }
    return references;
}

/** A topic or the leading words of one, for reading a topic with everything narrower under it. */
function normalizeTopicPrefix(raw: string): string {
    const topic = canonicalTopic(raw);
    if(/^[a-z0-9]+(_[a-z0-9]+){0,5}$/.test(topic) == false || topic.length > MAX_TOPIC_KEY_LENGTH) {
        throw new RoomError("topic must be lowercase English words joined by underscores, e.g. webapp or webapp_login");
    }
    return topic;
}

/**
 * Existing topics that look like `topic`, so the sender can reuse one instead of splitting an
 * issue across spellings: one is a leading part of the other, or they share the first word and
 * another word, or they are the same words in another order.
 */
function similarTopics(topic: string, existing: string[]): string[] {
    const words = topic.split("_");
    return existing.filter((other) => {
        if(other == topic) {
            return false;
        }
        if(other.startsWith(`${topic}_`) == true || topic.startsWith(`${other}_`) == true) {
            return true;
        }
        const otherWords = other.split("_");
        const sameWords = otherWords.length == words.length && [...otherWords].sort().join("_") == [...words].sort().join("_");
        if(sameWords == true) {
            return true;
        }
        return otherWords[0] == words[0] && otherWords.slice(1).some((word) => words.slice(1).includes(word));
    });
}

/** Topics in use that look like the ones in `topics` new to `known`, at most MAX_SIMILAR_TOPICS. */
function topicsSimilarToNew(topics: string[], known: string[]): string[] {
    const similar = new Set<string>();
    for(const topic of topics) {
        if(known.includes(topic) == true) {
            continue;
        }
        for(const other of similarTopics(topic, known)) {
            similar.add(other);
        }
    }
    return [...similar].sort().slice(0, MAX_SIMILAR_TOPICS);
}

/** How a message is addressed, as seen by `viewerId`. */
function addressedTo(row: { recipient_agent_id: string | null; recipient_scope: string }, viewerId: string): string {
    if(row.recipient_scope == "all") {
        return RECIPIENT_ALL;
    }
    if(row.recipient_scope == "group") {
        return "group";
    }
    if(row.recipient_agent_id == viewerId) {
        return "me";
    }
    return row.recipient_agent_id ?? RECIPIENT_ALL;
}

/** Canonical comparison key for a workspace path; an unreachable path stays separate from verified ones. */
function resolveWorkspacePath(rawPath: string): { displayPath: string; comparePath: string; isVerified: boolean } {
    if(path.isAbsolute(rawPath) == false) {
        throw new RoomError("working_directory and workspace_root must be absolute paths");
    }
    const displayPath = path.resolve(rawPath);
    try {
        const realPath = fs.realpathSync.native(displayPath);
        return { displayPath: displayPath, comparePath: realPath, isVerified: true };
    }
    catch {
        return { displayPath: displayPath, comparePath: `unverified:${displayPath}`, isVerified: false };
    }
}

/** Whether `folder` is the folder `root` names or one inside it, both as real paths; false when either cannot be reached. */
function isWithin(root: { comparePath: string; isVerified: boolean }, folder: string): boolean {
    const inner = resolveWorkspacePath(folder);
    if(root.isVerified == false || inner.isVerified == false) {
        return false;
    }
    const relative = path.relative(root.comparePath, inner.comparePath);
    return path.isAbsolute(relative) == false && relative.split(path.sep)[0] != "..";
}

/**
 * Where a card says the agent works now: null for no folder or the folder its session started
 * in, so the card carries a current folder only while it differs.
 */
function currentDirectoryOf(directory: string | null, startedIn: string | null): string | null {
    const trimmed = directory?.trim() ?? "";
    if(trimmed == "") {
        return null;
    }
    if(path.isAbsolute(trimmed) == false) {
        throw new RoomError("current_directory must be an absolute path");
    }
    if(startedIn != null && resolveWorkspacePath(trimmed).comparePath == resolveWorkspacePath(startedIn).comparePath) {
        return null;
    }
    return path.resolve(trimmed);
}

function applyCardUpdate(current: AgentRow, update: Omit<CardUpdate, "task"> & { task?: string }): {
    values: Pick<AgentRow, "status" | "role" | "task" | "summary" | "next_step" | "blocker" | "reference_list" | "editing_list" | "current_directory">;
    cardChanged: boolean;
    contentChanged: boolean;
    editingChanged: boolean;
} {
    const values = {
        status: update.status ?? current.status,
        role: update.role?.trim() ?? current.role,
        task: update.task?.trim() ?? current.task,
        summary: update.summary?.trim() ?? current.summary,
        next_step: update.nextStep?.trim() ?? current.next_step,
        blocker: update.blocker?.trim() ?? current.blocker,
        reference_list: current.reference_list,
        editing_list: current.editing_list,
        current_directory: current.current_directory,
    };
    if(update.currentDirectory != null) {
        values.current_directory = currentDirectoryOf(update.currentDirectory, current.working_directory);
    }
    if(update.references != null) {
        values.reference_list = JSON.stringify(update.references);
    }
    if(update.editing != null) {
        values.editing_list = JSON.stringify(update.editing);
    }
    const editingChanged = values.editing_list != current.editing_list;
    const contentChanged = values.role != current.role
        || values.task != current.task
        || values.summary != current.summary
        || values.next_step != current.next_step
        || values.blocker != current.blocker
        || values.reference_list != current.reference_list;
    const cardChanged = editingChanged == true
        || contentChanged == true
        || values.status != current.status
        || values.current_directory != current.current_directory;
    return { values: values, cardChanged: cardChanged, contentChanged: contentChanged, editingChanged: editingChanged };
}

/**
 * Domain operations on the shared database. Every bridge, CLI command and hook
 * opens its own connection and goes through this class; SQLite serializes writers.
 * Methods take an already-resolved agent id; handle resolution is separate.
 */
export class RoomStore {
    private readonly database: DatabaseSync;
    /*
     * SQL text → its statement, prepared once on this connection. The SQL in this class binds every
     * value, so this holds a few dozen entries; SQL built with a value inside would grow it forever.
     */
    private readonly statements = new Map<string, StatementSync>();

    /**
     * Hosts whose sessions concos wakes from outside, without a watch (the adapters with
     * `deliverWake`). Set by whoever knows the adapters; the store reads them to tell whether a
     * card can be woken now.
     */
    outsideWakeHosts: string[] = [];

    constructor(database: DatabaseSync) {
        this.database = database;
    }

    /**
     * Whether concos can start a turn in the card's session now: it is online, and either its host
     * is woken from outside or a watch for it showed itself within WAKE_WATCH_ALIVE_MS. A session
     * opened but never given a prompt has no watch (2026-11-12 report: a note waited two hours).
     */
    private canWake(row: AgentRow, nowMs: number): boolean {
        if(isOnline(row, nowMs) == false) {
            return false;
        }
        let host = row.mcp_host;
        let sessionId = row.mcp_session_id;
        if(row.host_session_id != null) {
            host = row.host;
            sessionId = row.host_session_id;
        }
        if(host != null && sessionId != null && this.outsideWakeHosts.includes(host) == true) {
            return true;
        }
        return row.watch_seen_at != null && nowMs - Date.parse(row.watch_seen_at) <= WAKE_WATCH_ALIVE_MS;
    }

    /**
     * A statement prepared anew on every call stays in native memory until garbage collection, which
     * node:sqlite does not hurry because V8 cannot see that memory. Reusing one keeps it flat.
     */
    private prepare(sql: string): StatementSync {
        let statement = this.statements.get(sql);
        if(statement == null) {
            statement = this.database.prepare(sql);
            this.statements.set(sql, statement);
        }
        return statement;
    }

    /** One counter orders card changes and messages together, so a single cursor covers both. */
    private nextSeq(): number {
        const row = this.prepare(`
            UPDATE meta SET value = CAST(value AS INTEGER) + 1
            WHERE key = 'last_seq'
            RETURNING CAST(value AS INTEGER) AS seq
        `).get() as { seq: number };
        return row.seq;
    }

    /**
     * The next message number. SQLite would hand out a deleted number again once the newest
     * messages go, and agents refer to messages by number, so `#44` could come to mean another
     * message (2026-10-25). Also above any number a bridge older than schema 9 has inserted.
     */
    private nextMessageId(): number {
        const row = this.prepare(`
            UPDATE meta SET value = MAX(CAST(value AS INTEGER), (SELECT COALESCE(MAX(id), 0) FROM message)) + 1
            WHERE key = 'last_message_id'
            RETURNING CAST(value AS INTEGER) AS id
        `).get() as { id: number };
        return row.id;
    }

    private readLastSeq(): number {
        const row = this.prepare(`
            SELECT CAST(value AS INTEGER) AS seq FROM meta WHERE key = 'last_seq'
        `).get() as { seq: number };
        return row.seq;
    }

    private selectAgent(agentId: string): AgentRow | null {
        const row = this.prepare(`SELECT ${AGENT_COLUMNS} FROM agent WHERE id = :id`).get({ id: agentId });
        if(row == null) {
            return null;
        }
        return row as unknown as AgentRow;
    }

    /** The one live agent card with `card`'s name in its project, or null when there is none or more than one. */
    private liveCardNamed(card: AgentRow, nowMs: number): AgentRow | null {
        if(card.workspace_id == null) {
            return null;
        }
        const rows = this.prepare(`
            SELECT ${AGENT_COLUMNS} FROM agent AS A
            WHERE A.room = :room
                AND A.id <> :id
                AND A.is_human = 0
                AND A.display_name = :display_name
                AND A.workspace_id = :workspace_id
                AND ${ACTIVE_AGENT_CONDITION}
        `).all({
            room: card.room, id: card.id, display_name: card.display_name, workspace_id: card.workspace_id, active_since: activeSince(nowMs),
        }) as unknown as AgentRow[];
        return rows.length == 1 ? rows[0] : null;
    }

    /**
     * The live card that takes the messages sent to `card`: one of its name in its project, when
     * `card`'s own session ended or left. Sending forwards to it and cards show it as `replaced_by`,
     * so the two always agree.
     */
    private successorOf(card: AgentRow, nowMs: number): AgentRow | null {
        if(card.is_human == 1 || (card.left_at == null && isEnded(card, nowMs) == false)) {
            return null;
        }
        return this.liveCardNamed(card, nowMs);
    }

    /**
     * A session that joins under a name takes over the unread messages left on cards of that
     * name in the same project whose sessions ended: one session reaches others by its name, and
     * a reply to an id from an earlier session would otherwise wait on a card nobody reads.
     */
    private adoptFromEndedCards(agentId: string, displayName: string, workspaceId: string, nowMs: number): void {
        const ended = this.prepare(`
            SELECT A.id FROM agent AS A
            WHERE A.room = :room
                AND A.id <> :id
                AND A.is_human = 0
                AND A.display_name = :display_name
                AND A.workspace_id = :workspace_id
                AND NOT ${ACTIVE_AGENT_CONDITION}
        `).all({ room: SHARED_ROOM, id: agentId, display_name: displayName, workspace_id: workspaceId, active_since: activeSince(nowMs) }) as { id: string }[];
        for(const card of ended) {
            const ids = { from: card.id, to: agentId };
            this.prepare(`
                UPDATE message SET recipient_agent_id = :to
                WHERE recipient_agent_id = :from
                    AND id IN (SELECT message_id FROM message_receipt WHERE agent_id = :from AND received_at IS NULL)
                    AND id NOT IN (SELECT message_id FROM message_receipt WHERE agent_id = :to)
            `).run(ids);
            // what went out to the ended session never reached this one, so its next call must not receive it
            this.prepare(`
                UPDATE message_receipt SET agent_id = :to, delivered_at = NULL
                WHERE agent_id = :from
                    AND received_at IS NULL
                    AND message_id NOT IN (SELECT message_id FROM message_receipt WHERE agent_id = :to)
            `).run(ids);
        }
    }

    private requireAgent(agentId: string): AgentRow {
        const row = this.selectAgent(agentId);
        if(row == null) {
            throw new RoomError(`unknown agent ${agentId}`);
        }
        return row;
    }

    private selectLatestCheckpoint(agentId: string): string | null {
        const row = this.prepare(`
            SELECT body FROM checkpoint WHERE agent_id = :agent_id ORDER BY id DESC LIMIT 1
        `).get({ agent_id: agentId }) as { body: string } | undefined;
        if(row == null) {
            return null;
        }
        return row.body;
    }

    /** `undeliveredOnly`: as in `hookNotices`. */
    private countPending(agentId: string, undeliveredOnly = false): number {
        const row = this.prepare(`
            SELECT COUNT(*) AS pending_count
            FROM message_receipt
            WHERE agent_id = :agent_id AND received_at IS NULL
                AND (:undelivered_only = 0 OR delivered_at IS NULL)
        `).get({ agent_id: agentId, undelivered_only: Number(undeliveredOnly) }) as { pending_count: number };
        return row.pending_count;
    }

    /** Counts only; looking at an inbox never acknowledges or advances its cursor. */
    /** `excludeMessageIds`: delivered in full in the response being built, so not "waiting" any more. */
    getInbox(agentId: string, excludeMessageIds: number[] = []): InboxCounts | undefined {
        const row = this.prepare(`
            SELECT SUM(M.kind = 'question') AS questions, SUM(M.kind <> 'question') AS notes
            FROM message_receipt AS R JOIN message AS M ON M.id = R.message_id
            WHERE R.agent_id = :id
                AND R.received_at IS NULL
                AND R.message_id NOT IN (SELECT value FROM json_each(:exclude))
        `).get({ id: agentId, exclude: JSON.stringify(excludeMessageIds) }) as { questions: number | null; notes: number | null };
        if(!row.questions && !row.notes) {
            return undefined;
        }
        return { questions: row.questions ?? 0, notes: row.notes ?? 0 };
    }

    private hookHandle(host: string, sessionId: string): string {
        const row = this.prepare("SELECT value FROM meta WHERE key = 'hook_handle_secret'").get() as { value: string };
        return createHmac("sha256", row.value).update(JSON.stringify([host, sessionId])).digest("base64url");
    }

    requireAgentIdByHandle(handle: string): string {
        const row = this.prepare(`
            SELECT id FROM agent WHERE handle_hash = :handle_hash
        `).get({ handle_hash: hashHandle(handle) }) as { id: string } | undefined;
        if(row == null) {
            throw new RoomError("unknown handle; call join again");
        }
        return row.id;
    }

    join(input: {
        /** Legacy input; all participants now join the shared room. */
        room?: string;
        displayName: string;
        client: string;
        workingDirectory: string;
        workspaceRoot: string | null;
        resumeHandle: string | null;
        hookSession?: { host: string; sessionId: string };
        /** The joining MCP bridge's concos version; hooks leave the card's as it is. */
        concosVersion?: string;
    }): JoinResult {
        const room = SHARED_ROOM;
        if(path.isAbsolute(input.workingDirectory) == false) {
            throw new RoomError("working_directory must be an absolute path");
        }
        const workspacePath = resolveWorkspacePath(input.workspaceRoot ?? input.workingDirectory);
        const workingDirectory = path.resolve(input.workingDirectory);
        const nowMs = Date.now();
        const nowText = new Date(nowMs).toISOString();

        const joined = runInTransaction(this.database, (): JoinResult => {
            const session = input.hookSession;
            const existingSession = session == null ? undefined : this.prepare(`
                SELECT id, room FROM agent WHERE host = :host AND host_session_id = :session_id
            `).get({ host: session.host, session_id: session.sessionId }) as { id: string; room: string } | undefined;
            if(existingSession != null && existingSession.room != room) {
                throw new RoomError("host session belongs to another room");
            }
            let workspaceId: string;
            const existingWorkspace = this.prepare(`
                SELECT id FROM workspace WHERE compare_path = :compare_path
            `).get({ compare_path: workspacePath.comparePath }) as { id: string } | undefined;
            if(existingWorkspace != null) {
                workspaceId = existingWorkspace.id;
            }
            else {
                workspaceId = newIdentifier("ws");
                this.prepare(`
                    INSERT INTO workspace (id, display_path, compare_path, is_verified, created_at)
                    VALUES (:id, :display_path, :compare_path, :is_verified, :created_at)
                `).run({
                    id: workspaceId,
                    display_path: workspacePath.displayPath,
                    compare_path: workspacePath.comparePath,
                    is_verified: Number(workspacePath.isVerified),
                    created_at: nowText,
                });
            }

            const seq = this.nextSeq();
            const resumeHandle = existingSession != null && session != null
                ? this.hookHandle(session.host, session.sessionId) : input.resumeHandle;
            if(resumeHandle != null) {
                const resumedId = this.requireAgentIdByHandle(resumeHandle);
                const resumed = this.requireAgent(resumedId);
                if(resumed.room != room) {
                    throw new RoomError("resume_handle belongs to another room");
                }
                // The folder the session first started in keeps the card with its project for good
                // (2026-10-26 user decision, a card had moved to a repository inside its project).
                // Joining again from another folder, by the model or by a session start that resumes
                // or compacts the session from where it has moved, records that folder instead.
                let startedIn = { workspaceId: workspaceId, directory: workingDirectory };
                let currentDirectory: string | null = null;
                let movedFromProject: string | undefined;
                let rootIgnored: string | undefined;
                // editing claims are paths from the project; null leaves them as they are
                let editingList: string | null = null;
                let recentFolderList: string | null = null;
                if(resumed.workspace_id != null && resumed.working_directory != null) {
                    startedIn = { workspaceId: resumed.workspace_id, directory: resumed.working_directory };
                    currentDirectory = currentDirectoryOf(workingDirectory, resumed.working_directory);
                    // The model may move its card up to a project root holding the folder its session
                    // started in, never down into a folder below it (2026-10-26 user decision, after an
                    // agent told its project root could only leave and join as a new card).
                    if(session == null && input.workspaceRoot != null && workspaceId != resumed.workspace_id) {
                        if(isWithin(workspacePath, resumed.working_directory)) {
                            const left = this.prepare(`
                                SELECT display_path FROM workspace WHERE id = :id
                            `).get({ id: resumed.workspace_id }) as { display_path: string } | undefined;
                            movedFromProject = left?.display_path ?? resumed.workspace_id;
                            startedIn.workspaceId = workspaceId;
                            if(left != null) {
                                // `src/a.ts` claimed under the repository reads `repo/src/a.ts` under the root above it
                                editingList = JSON.stringify(parseList(resumed.editing_list).map((entry) =>
                                    path.relative(workspacePath.displayPath, path.resolve(left.display_path, entry)).replaceAll(path.sep, "/") || "."));
                                recentFolderList = JSON.stringify(parseRecentFolders(resumed.recent_folder_list).map((folder) => ({
                                    path: path.relative(workspacePath.displayPath, path.resolve(left.display_path, folder.path)).replaceAll(path.sep, "/") || ".",
                                    at: folder.at,
                                })));
                            }
                        }
                        else {
                            rootIgnored = `workspace_root must hold the folder this session started in (${resumed.working_directory}); the card stays in its project`;
                        }
                    }
                }
                let displayName = resumed.display_name;
                let client = resumed.client;
                if(session == null) {
                    displayName = input.displayName;
                    client = input.client;
                }
                const contentChanged = displayName != resumed.display_name || client != resumed.client
                    || startedIn.workspaceId != resumed.workspace_id || startedIn.directory != resumed.working_directory;
                this.prepare(`
                    UPDATE agent
                    SET display_name = :display_name,
                        client = :client,
                        workspace_id = :workspace_id,
                        working_directory = :working_directory,
                        current_directory = :current_directory,
                        editing_list = COALESCE(:editing_list, editing_list),
                        recent_folder_list = COALESCE(:recent_folder_list, recent_folder_list),
                        concos_version = COALESCE(:concos_version, concos_version),
                        changed_seq = :changed_seq,
                        content_changed_seq = CASE WHEN :content_changed = 1 THEN :changed_seq ELSE content_changed_seq END,
                        last_seen_at = :now,
                        last_call_at = :now,
                        status = CASE WHEN left_at IS NOT NULL THEN 'working' ELSE status END,
                        disconnected_at = NULL,
                        left_at = NULL
                    WHERE id = :id
                `).run({
                    id: resumed.id,
                    display_name: displayName,
                    client: client,
                    workspace_id: startedIn.workspaceId,
                    working_directory: startedIn.directory,
                    current_directory: currentDirectory,
                    editing_list: editingList,
                    recent_folder_list: recentFolderList,
                    concos_version: input.concosVersion ?? null,
                    changed_seq: seq,
                    content_changed: Number(contentChanged),
                    now: nowText,
                });
                // the model naming the card its session-start hook made, or coming back by its handle
                let cardId = resumed.id;
                if(session == null) {
                    cardId = this.mergeIntoEarlierCard(resumed.id, input.displayName, startedIn.workspaceId, nowText) ?? resumed.id;
                    this.adoptFromEndedCards(cardId, input.displayName, startedIn.workspaceId, nowMs);
                }
                // A rejoin, including a compaction hook, starts a fresh card-content baseline.
                this.prepare(`DELETE FROM card_delivery WHERE viewer_agent_id = :id`).run({ id: cardId });
                this.prepare(`UPDATE agent SET delivered_seq = 0 WHERE id = :id`).run({ id: cardId });
                const result: JoinResult = { agent_id: cardId, handle: resumeHandle, room: room, workspace_id: startedIn.workspaceId, resumed: true };
                if(this.requireAgent(cardId).host_session_id != null) {
                    result.hooks_manage_status_and_editing = true;
                }
                // the agent was told the hook card's id; say why another came back (2026-10-25 report)
                if(cardId != resumed.id) {
                    result.merged_from = resumed.id;
                }
                if(movedFromProject != null) {
                    result.moved_from_project = movedFromProject;
                }
                if(rootIgnored != null) {
                    result.workspace_root_ignored = rootIgnored;
                }
                return result;
            }

            const agentId = newIdentifier("agt");
            const handle = session == null ? randomBytes(24).toString("base64url") : this.hookHandle(session.host, session.sessionId);
            this.prepare(`
                INSERT INTO agent (
                    id, room, handle_hash, display_name, client, is_human, workspace_id, working_directory, concos_version,
                    changed_seq, content_changed_seq, joined_at, updated_at, last_seen_at, last_call_at, host, host_session_id
                )
                VALUES (
                    :id, :room, :handle_hash, :display_name, :client, 0, :workspace_id, :working_directory, :concos_version,
                    :changed_seq, :changed_seq, :now, :now, :now, :now, :host, :host_session_id
                )
            `).run({
                id: agentId,
                room: room,
                handle_hash: hashHandle(handle),
                display_name: input.displayName,
                client: input.client,
                workspace_id: workspaceId,
                working_directory: workingDirectory,
                concos_version: input.concosVersion ?? null,
                changed_seq: seq,
                host: session?.host ?? null,
                host_session_id: session?.sessionId ?? null,
                now: nowText,
            });
            // a hook's card carries a placeholder name, so only a name the model gave takes over
            if(session == null) {
                this.adoptFromEndedCards(agentId, input.displayName, workspaceId, nowMs);
            }
            const result: JoinResult = { agent_id: agentId, handle: handle, room: room, workspace_id: workspaceId, resumed: false };
            if(session != null) {
                result.hooks_manage_status_and_editing = true;
            }
            return result;
        });
        // a model joined; a session-start hook leaves the card unmarked until its model uses it
        if(input.hookSession == null) {
            this.markModelJoined(joined.agent_id, nowText);
        }
        return joined;
    }

    private markModelJoined(agentId: string, nowText: string): void {
        this.prepare(`
            UPDATE agent SET model_joined_at = COALESCE(model_joined_at, :now) WHERE id = :id
        `).run({ now: nowText, id: agentId });
    }

    /**
     * One session, one card. When the model names the card its session-start hook made, an
     * earlier card it joined by itself under that name (before the hooks were on, or without the
     * hook's handle) would otherwise stay apart, and messages to it go unread (2026-10-25 report).
     * The earlier card, whose id other agents use, takes over the hook card's handle, host session
     * and hook state, and what reached the hook card; the hook card goes.
     *
     * Only a card of that name in the same workspace qualifies, not left, not a person and not
     * bound to a host session itself; the most recently seen one when several do. Returns its id,
     * or null when there is none or `hookCardId` is not a hook card.
     */
    private mergeIntoEarlierCard(hookCardId: string, displayName: string, workspaceId: string, nowText: string): string | null {
        const hook = this.prepare(`
            SELECT handle_hash, host, host_session_id, hook_nudged_seq, wake_generation, woken_at_list, client, working_directory, current_directory, recent_folder_list, concos_version, status, client_pid
            FROM agent
            WHERE id = :id
        `).get({ id: hookCardId }) as {
            handle_hash: string; host: string | null; host_session_id: string | null; hook_nudged_seq: number; wake_generation: number;
            woken_at_list: string; client: string; working_directory: string | null; current_directory: string | null; recent_folder_list: string; concos_version: string | null; status: AgentStatus;
            client_pid: number | null;
        };
        if(hook.host_session_id == null) {
            return null;
        }
        const earlier = this.prepare(`
            SELECT id FROM agent
            WHERE room = :room
                AND id <> :id
                AND is_human = 0
                AND left_at IS NULL
                AND host_session_id IS NULL
                AND display_name = :display_name
                AND workspace_id = :workspace_id
            ORDER BY last_seen_at DESC
            LIMIT 1
        `).get({ room: SHARED_ROOM, id: hookCardId, display_name: displayName, workspace_id: workspaceId }) as { id: string } | undefined;
        if(earlier == null) {
            return null;
        }

        // what reached the hook card moves to the earlier one
        const ids = { from: hookCardId, to: earlier.id };
        this.prepare(`
            UPDATE message_receipt SET agent_id = :to
            WHERE agent_id = :from AND message_id NOT IN (SELECT message_id FROM message_receipt WHERE agent_id = :to)
        `).run(ids);
        this.prepare(`DELETE FROM message_receipt WHERE agent_id = :from`).run({ from: hookCardId });
        this.prepare(`UPDATE message SET sender_agent_id = :to WHERE sender_agent_id = :from`).run(ids);
        this.prepare(`UPDATE message SET recipient_agent_id = :to WHERE recipient_agent_id = :from`).run(ids);
        this.prepare(`UPDATE checkpoint SET agent_id = :to WHERE agent_id = :from`).run(ids);
        this.prepare(`DELETE FROM card_delivery WHERE viewer_agent_id = :from OR agent_id = :from`).run({ from: hookCardId });
        // the hook card frees its unique handle and session key before the earlier card takes them
        this.prepare(`DELETE FROM agent WHERE id = :from`).run({ from: hookCardId });
        this.prepare(`
            UPDATE agent
            SET handle_hash = :handle_hash,
                host = :host,
                host_session_id = :host_session_id,
                hook_nudged_seq = MAX(hook_nudged_seq, :hook_nudged_seq),
                wake_generation = :wake_generation,
                woken_at_list = :woken_at_list,
                client = :client,
                working_directory = :working_directory,
                current_directory = :current_directory,
                recent_folder_list = :recent_folder_list,
                concos_version = COALESCE(:concos_version, concos_version),
                status = :status,
                client_pid = :client_pid,
                changed_seq = :changed_seq,
                content_changed_seq = :changed_seq,
                last_seen_at = :now,
                last_call_at = :now,
                disconnected_at = NULL
            WHERE id = :to
        `).run({
            client_pid: hook.client_pid,
            handle_hash: hook.handle_hash,
            host: hook.host,
            host_session_id: hook.host_session_id,
            hook_nudged_seq: hook.hook_nudged_seq,
            wake_generation: hook.wake_generation,
            woken_at_list: hook.woken_at_list,
            client: hook.client,
            working_directory: hook.working_directory,
            current_directory: hook.current_directory,
            recent_folder_list: hook.recent_folder_list,
            concos_version: hook.concos_version,
            status: hook.status,
            changed_seq: this.nextSeq(),
            now: nowText,
            to: earlier.id,
        });
        return earlier.id;
    }

    /**
     * Unread messages a hook may point out, newer than `afterSeq`: questions named to this agent,
     * alone or in a group, answers to its own questions, and the user's answers to its proposals.
     * Room-wide messages would continue
     * every session in the room, so they never count. `includeNotes` adds notes and notices named
     * to it and answers to any message of its own, its answers included, for the line a prompt or
     * session start shows and for idle wake; they never continue a turn, so answers to answers
     * cannot keep two agents' turns going. A message sent with wake false is never pointed out: it
     * waits for the next turn, counted among the unread. `undeliveredOnly` leaves out what already
     * reached the agent in full and waits only for its turn end to count as received. Reading this
     * list acknowledges nothing.
     */
    hookNotices(agentId: string, afterSeq = 0, includeNotes = false, undeliveredOnly = false): HookNotice[] {
        const rows = this.prepare(`
            SELECT
                M.id,
                M.seq,
                M.kind,
                S.display_name AS from_name,
                (
                    SELECT MT.topic_key
                    FROM message_topic AS MT
                    WHERE MT.message_id = M.id
                    ORDER BY MT.position
                    LIMIT 1
                ) AS topic,
                M.body,
                M.reference_list
            FROM message_receipt AS R
            JOIN message AS M
                ON M.id = R.message_id
            JOIN agent AS S
                ON S.id = M.sender_agent_id
            WHERE R.agent_id = :agent_id
                AND R.received_at IS NULL
                AND (:undelivered_only = 0 OR R.delivered_at IS NULL)
                AND M.seq > :after_seq
                AND M.wake = 1
                -- a direct row without a recipient is a room-wide message from an older bridge
                AND (M.recipient_scope = 'group' OR (M.recipient_scope = 'direct' AND M.recipient_agent_id IS NOT NULL))
                AND (
                    M.kind = 'question'
                    OR M.proposal_id IS NOT NULL
                    OR (:include_notes = 1 AND M.kind IN ('note', 'notice'))
                    OR (
                        M.kind = 'reply'
                        AND EXISTS (
                            SELECT 1
                            FROM message AS Q
                            WHERE Q.id = M.reply_to_message_id
                                AND Q.sender_agent_id = :agent_id
                                -- work is often handed over as a note and its result comes back as
                                -- the answer, so idle wake counts those too (2026-10-27 user decision),
                                -- and an answer to its answer, which senders mean to wake it
                                -- (2026-11-01 user decision)
                                AND (Q.kind = 'question' OR :include_notes = 1)
                        )
                    )
                )
            ORDER BY M.seq
        `).all({ agent_id: agentId, after_seq: afterSeq, include_notes: Number(includeNotes), undelivered_only: Number(undeliveredOnly) }) as unknown as (Omit<HookNotice, "references"> & { reference_list: string })[];
        return rows.map(({ reference_list, ...row }) => ({ ...row, references: parseList(reference_list) }));
    }

    /** Card diagnostics, oldest first: previews only, with the same wake targets as the hooks. */
    pendingFor(agentId: string): PendingMessage[] {
        const rows = this.prepare(`
            SELECT M.id, M.kind, M.sender_agent_id AS from_id,
                S.display_name AS from_name, S.client AS from_client, S.is_human AS from_human,
                M.created_at, R.delivered_at, M.seq <= A.hook_nudged_seq AS notified,
                SUBSTR(M.body, 1, :preview_length) AS preview, M.wake,
                Q.kind AS reply_kind, Q.sender_agent_id AS reply_author
            FROM message_receipt AS R
            JOIN message AS M ON M.id = R.message_id
            JOIN agent AS A ON A.id = R.agent_id
            JOIN agent AS S ON S.id = M.sender_agent_id
            LEFT JOIN message AS Q ON Q.id = M.reply_to_message_id
            WHERE R.agent_id = :agent_id AND R.received_at IS NULL
                AND (M.recipient_scope = 'group' OR (M.recipient_scope = 'direct' AND M.recipient_agent_id IS NOT NULL))
            ORDER BY M.created_at, M.id
        `).all({ agent_id: agentId, preview_length: MESSAGE_PREVIEW_LENGTH }) as unknown as {
            id: number; kind: MessageKind; from_id: string; from_name: string; from_client: string; from_human: number;
            created_at: string; delivered_at: string | null; notified: number; preview: string; wake: number;
            reply_kind: MessageKind | null; reply_author: string | null;
        }[];
        if(rows.length == 0) return [];
        const wakeFor = this.requireAgent(agentId).wake_for;
        const targets = new Set(this.hookNotices(agentId, 0, wakeFor == "all").map((notice) => notice.id));
        // what would wake an agent that takes everything, for saying why its own preference held it back
        const allTargets = wakeFor == "all" ? targets : new Set(this.hookNotices(agentId, 0, true).map((notice) => notice.id));
        return rows.map((row) => {
            const target = targets.has(row.id);
            const own = row.reply_author == agentId;
            let reason: PendingWakeExclusion | null = null;
            if(target == false) {
                if(row.wake == 0) reason = "sent_without_wake";
                else if(allTargets.has(row.id)) reason = "agent_wakes_for_questions";
                else if(row.reply_kind == "reply") reason = "reply_to_other_reply";
                else if(row.reply_kind == "question") reason = "reply_to_other_question";
                else if(row.reply_kind == "note") reason = own ? "reply_to_your_note" : "reply_to_other_note";
                else if(row.reply_kind == "notice") reason = own ? "reply_to_your_notice" : "reply_to_other_notice";
                else reason = "reply_target_missing";
            }
            return {
                id: row.id, kind: row.kind, from: row.from_id,
                from_name: row.from_name, from_client: row.from_client, from_human: row.from_human == 1,
                created_at: row.created_at, delivered_at: row.delivered_at,
                wake_target: target, wake_reason: reason, notified: row.notified == 1,
                preview: row.preview.split(/\r\n?|\n/, 1)[0],
            };
        });
    }

    /**
     * Mechanical hook updates. A hook never calls checkIn, which would move the model's cursor,
     * and acknowledges only what already went out in full, when the turn ends.
     *
     * Flow:
     *  1) session-start: join or come back by host session key; a prompt from a session with no
     *     card yet, one that started before its hooks were on or whose start made none
     *     (`defersCard`), joins the same way first
     *  2) Other events: find the participant by session key; none, or one that left, is ignored
     *  3) A turn end receives what went out in full during the turn, then with unread messages not
     *     pointed out yet continues the turn once: it stays working, keeps its editing claims and
     *     records how far it has pointed
     *  4) Otherwise update status, editing and recent edit folders; a prompt reports what is unread
     */
    applyHookEvent(event: HookEvent, room = SHARED_ROOM): HookOutcome | null {
        room = SHARED_ROOM;
        // without a card the hooks can never point this session at its messages (2026-10-26 report)
        if(event.kind == "prompt") {
            const known = this.prepare(`
                SELECT 1 FROM agent WHERE host = :host AND host_session_id = :session_id AND room = :room
            `).get({ host: event.host, session_id: event.sessionId, room: room });
            if(known == null) {
                const started = this.applyHookEvent({ ...event, kind: "session-start" }, room)!;
                return { ...(this.applyHookEvent(event, room) ?? { agentId: started.agentId }), joined: started.joined };
            }
        }
        // (1) Session start
        if(event.kind == "session-start") {
            // a session that may never get a prompt: its card waits for the first one
            if(event.defersCard == true) {
                const known = this.prepare(`
                    SELECT 1 FROM agent WHERE host = :host AND host_session_id = :session_id AND room = :room
                `).get({ host: event.host, session_id: event.sessionId, room: room });
                if(known == null) return null;
            }
            const client = event.client ?? event.host;
            // the model's join renames it to the session's own name
            const displayName = `${client} · ${path.basename(event.cwd) || event.cwd}`.slice(0, MAX_DISPLAY_NAME_LENGTH);
            const joined = this.join({
                room, displayName: displayName, client: client,
                workingDirectory: event.cwd, workspaceRoot: null, resumeHandle: null,
                hookSession: { host: event.host, sessionId: event.sessionId },
            });
            this.recordClientPid(joined.agent_id, event.clientPid);
            const started: HookOutcome = { agentId: joined.agent_id, joined: joined, notices: this.hookNotices(joined.agent_id, 0, true), unread: this.countPending(joined.agent_id) };
            const tasks = this.taskCounts(joined.agent_id);
            if(tasks != null) {
                started.tasks = tasks;
            }
            const workDue = this.workDueTask(joined.agent_id);
            if(workDue != null) {
                started.workDue = workDue;
            }
            const blocker = this.requireAgent(joined.agent_id).blocker;
            if(blocker != "") {
                started.blocker = blocker;
            }
            return started;
        }
        return runInTransaction(this.database, () => {
            // (2) Participant
            const row = this.prepare(`
                SELECT id, hook_nudged_seq FROM agent WHERE host = :host AND host_session_id = :session_id AND room = :room
            `).get({ host: event.host, session_id: event.sessionId, room }) as { id: string; hook_nudged_seq: number } | undefined;
            // A missing start or an explicit leave must not create a phantom participant.
            if(row == null) return null;
            const current = this.requireAgent(row.id);
            if(current.left_at != null) return null;
            const now = new Date().toISOString();

            // (3) The turn is over, so what went out in full was read; then continue it once per message
            if(event.kind == "turn-end") {
                this.acknowledgeDelivered(row.id);
                // for the board only: no trigger watches these columns, so no card change goes to other agents
                if(event.context != null) {
                    this.prepare(`
                        UPDATE agent SET context_tokens = :tokens, context_window = :window, context_at = :now WHERE id = :id
                    `).run({ tokens: event.context.tokens, window: event.context.window, now: now, id: row.id });
                }
            }
            if(event.kind == "turn-end" && event.canContinue == true) {
                const continueFor = this.hookNotices(row.id, row.hook_nudged_seq);
                if(continueFor.length > 0) {
                    this.prepare(`
                        UPDATE agent
                        SET hook_nudged_seq = :nudged_seq, last_seen_at = :now, last_call_at = :now, disconnected_at = NULL
                        WHERE id = :id
                    `).run({ nudged_seq: continueFor[continueFor.length - 1].seq, now: now, id: row.id });
                    return { agentId: row.id, continueFor: continueFor, unread: this.countPending(row.id) };
                }
            }

            // (4) Status, editing and recent edit locations
            let editing = parseList(current.editing_list);
            let recentFolders = parseRecentFolders(current.recent_folder_list);
            if(event.kind == "file-edited") {
                const files = event.files.map((file) => {
                    const absolute = path.resolve(event.cwd, file);
                    const workspace = this.prepare("SELECT display_path FROM workspace WHERE id = :id")
                        .get({ id: current.workspace_id }) as { display_path: string };
                    return path.relative(workspace.display_path, absolute).replaceAll(path.sep, "/") || ".";
                }).filter((file) => file.length <= MAX_LIST_ITEM_LENGTH);
                editing = [...new Set([...editing, ...files])].slice(0, MAX_LIST_ITEMS);
                for(const file of files) {
                    // Claims may include work elsewhere; the board location stays inside this project.
                    if(file == ".." || file.startsWith("../") || path.isAbsolute(file)) continue;
                    const folder = path.posix.dirname(file);
                    recentFolders = [{ path: folder, at: now }, ...recentFolders.filter((entry) => entry.path != folder)].slice(0, MAX_RECENT_FOLDERS);
                }
            }
            if(event.kind == "turn-end" || event.kind == "session-end") editing = [];
            const status = event.kind == "prompt" ? "working" : event.kind == "turn-end" ? "waiting" : current.status;
            const { values, cardChanged, editingChanged } = applyCardUpdate(current, { status, editing });
            // a prompt means the session is in use: an idle-wake watch from the previous turn ends,
            // unless the prompt starts a watch of its own that replaces it
            this.prepare(`
                UPDATE agent SET status = :status, editing_list = :editing, recent_folder_list = :recent_folder_list,
                    revision = revision + :changed, changed_seq = :seq,
                    updated_at = CASE WHEN :changed THEN :now ELSE updated_at END,
                    editing_updated_at = CASE WHEN :editing_changed THEN :now ELSE editing_updated_at END,
                    last_seen_at = :now, last_call_at = :now, disconnected_at = :disconnected,
                    wake_generation = wake_generation + :wake_step,
                    watch_seen_at = CASE WHEN :wake_step = 1 THEN NULL ELSE watch_seen_at END,
                    work_due_since = CASE WHEN :edited = 1 AND task_id IS NOT NULL THEN COALESCE(work_due_since, :now) ELSE work_due_since END
                WHERE id = :id
            `).run({
                id: row.id, status: values.status, editing: values.editing_list,
                recent_folder_list: JSON.stringify(recentFolders),
                changed: Number(cardChanged), seq: cardChanged ? this.nextSeq() : current.changed_seq,
                editing_changed: Number(editingChanged), now,
                disconnected: event.kind == "session-end" ? now : null,
                wake_step: event.kind == "prompt" && event.keepsWatch != true ? 1 : 0,
                edited: Number(event.kind == "file-edited"),
            });
            // a session that started before 0.1.16 learns its client from its next hook
            this.recordClientPid(row.id, event.clientPid);
            const outcome: HookOutcome = { agentId: row.id };
            if(event.kind == "turn-end" && event.canContinue == true && current.model_joined_at != null && current.status != "finished") {
                outcome.needsBackgroundWakeAgentId = row.id;
            }
            if(event.kind == "prompt") {
                // a wake or a continued turn that carried a message in full started this turn: pointing
                // at it again sent the agent to read_messages for nothing (2026-10-29)
                outcome.notices = this.hookNotices(row.id, 0, true, true);
                outcome.unread = this.countPending(row.id, true);
                if(current.blocker != "") {
                    outcome.blocker = current.blocker;
                }
                const tasks = this.taskCounts(row.id);
                if(tasks != null) {
                    outcome.tasks = tasks;
                }
                const workDue = this.workDueTask(row.id);
                if(workDue != null) {
                    outcome.workDue = workDue;
                }
            }
            return outcome;
        });
    }

    /**
     * Idle wake: starts a watch for the session behind `event` and makes it the only
     * live one, so a watch left from an earlier turn ends. A session that never started, or
     * left, has nothing to watch.
     */
    startWakeWatch(event: HookEvent): WakeWatch | null {
        return runInTransaction(this.database, () => {
            const row = this.prepare(`
                SELECT id, left_at FROM agent WHERE host = :host AND host_session_id = :session_id
            `).get({ host: event.host, session_id: event.sessionId }) as { id: string; left_at: string | null } | undefined;
            if(row == null || row.left_at != null) {
                return null;
            }
            const started = this.prepare(`
                UPDATE agent SET wake_generation = wake_generation + 1, watch_seen_at = :now WHERE id = :id RETURNING wake_generation
            `).get({ id: row.id, now: new Date().toISOString() }) as { wake_generation: number };
            return { agentId: row.id, generation: started.wake_generation };
        });
    }

    /**
     * Starts a background `concos wait-wake` watch by `agentId` or `(host, sessionId)`.
     * Rejects cards whose host already has native idle-wake hooks (`nativeWakeHosts`).
     */
    startWakeWatchForAgent(
        target: { agentId?: string; host?: string; sessionId?: string },
        nativeWakeHosts: readonly string[],
    ): StartWakeWatchForAgentResult {
        return runInTransaction(this.database, () => {
            let row: { id: string; host: string | null; mcp_host: string | null; left_at: string | null; disconnected_at: string | null } | undefined;
            if(target.agentId != null) {
                row = this.prepare(`
                    SELECT id, host, mcp_host, left_at, disconnected_at FROM agent WHERE id = :id
                `).get({ id: target.agentId }) as typeof row;
            }
            else if(target.host != null && target.sessionId != null) {
                row = this.prepare(`
                    SELECT id, host, mcp_host, left_at, disconnected_at FROM agent
                    WHERE (host = :host AND host_session_id = :session_id)
                        OR (mcp_host = :host AND mcp_session_id = :session_id)
                    ORDER BY CASE WHEN host = :host AND host_session_id = :session_id THEN 0 ELSE 1 END,
                        last_seen_at DESC
                    LIMIT 1
                `).get({ host: target.host, session_id: target.sessionId }) as typeof row;
            }
            if(row == null || row.left_at != null || row.disconnected_at != null) {
                return { status: "not_found" };
            }
            const cardHost = row.host ?? row.mcp_host;
            if(cardHost != null && nativeWakeHosts.includes(cardHost) == true) {
                return { status: "native_wake", host: cardHost };
            }
            const started = this.prepare(`
                UPDATE agent SET wake_generation = wake_generation + 1, watch_seen_at = :now WHERE id = :id RETURNING wake_generation
            `).get({ id: row.id, now: new Date().toISOString() }) as { wake_generation: number };
            return {
                status: "ok",
                watch: { agentId: row.id, generation: started.wake_generation },
                host: cardHost,
            };
        });
    }

    /**
     * One look at a watched session.
     *
     * Flow:
     *  1) stop: a newer watch or a prompt replaced this one, or the session ended or left
     *  2) wait: still inside the quiet time, or nothing new to point out
     *  3) wake: under the write lock, check again, then record the wake and the messages pointed
     *     out, and end this watch
     *
     * Reads take no lock, so a watch polling every few seconds never holds up other writers.
     */
    checkWakeWatch(watch: WakeWatch, quietEnough: boolean, nowMs: number = Date.now()): WakeCheck {
        // the check, and for a wake the wake times within the last hour
        const look = (): { check: WakeCheck; woken: string[] } => {
            const row = this.prepare(`
                SELECT wake_generation, hook_nudged_seq, woken_at_list, left_at, disconnected_at, wake_for
                FROM agent
                WHERE id = :id
            `).get({ id: watch.agentId }) as {
                wake_generation: number; hook_nudged_seq: number; woken_at_list: string; left_at: string | null; disconnected_at: string | null;
                wake_for: WakeFor;
            } | undefined;
            // (1) Replaced or ended
            if(row == null || row.wake_generation != watch.generation || row.left_at != null || row.disconnected_at != null) {
                return { check: { state: "stop" }, woken: [] };
            }
            // (2) Not now
            if(quietEnough == false) {
                return { check: { state: "wait" }, woken: [] };
            }
            // a note or notice named to the session wakes it too (2026-10-25 user decision). No hourly
            // limit (2026-10-26 user decision): with one, a busy agent spent its wakes within minutes
            // and then slept through its messages for the rest of the hour.
            const notices = this.hookNotices(watch.agentId, row.hook_nudged_seq, row.wake_for == "all");
            if(notices.length == 0) {
                return { check: { state: "wait" }, woken: [] };
            }
            // wake times of the last hour, kept on the card for diagnosis
            const woken = parseList(row.woken_at_list).filter((at) => nowMs - Date.parse(at) < 60 * 60 * 1000);
            return { check: { state: "wake", notices: notices, unread: this.countPending(watch.agentId) }, woken: woken };
        };
        const first = look();
        if(first.check.state != "wake") {
            return first.check;
        }
        // (3) Wake
        return runInTransaction(this.database, () => {
            const confirmed = look();
            if(confirmed.check.state != "wake") {
                return confirmed.check;
            }
            const notices = confirmed.check.notices;
            this.prepare(`
                UPDATE agent
                SET wake_generation = wake_generation + 1, watch_seen_at = NULL, hook_nudged_seq = :nudged_seq, woken_at_list = :woken_at_list
                WHERE id = :id
            `).run({
                nudged_seq: notices[notices.length - 1].seq,
                woken_at_list: JSON.stringify([...confirmed.woken, new Date(nowMs).toISOString()]),
                id: watch.agentId,
            });
            return confirmed.check;
        });
    }

    /**
     * The sessions the person at the board can try to wake: agents that have not left and whose
     * session has not ended through its end hook, heard from within 48 hours (the longest a message
     * lives). Offline and silent cards are included: an open session that was never given work
     * goes offline, and the board's Wake all sessions is for exactly those (2026-10-28).
     */
    wakeTargets(nowMs: number = Date.now()): WakeTarget[] {
        const rows = this.prepare(`
            SELECT id, display_name, client,
                CASE WHEN host_session_id IS NULL THEN mcp_host ELSE host END AS host,
                COALESCE(host_session_id, mcp_session_id) AS host_session_id,
                status, last_seen_at
            FROM agent
            WHERE room = :room
                AND is_human = 0
                AND left_at IS NULL
                AND disconnected_at IS NULL
                AND last_seen_at >= :since
            ORDER BY display_name, id
        `).all({ room: SHARED_ROOM, since: new Date(nowMs - MESSAGE_LIFETIME_MS).toISOString() }) as {
            id: string; display_name: string; client: string; host: string | null; host_session_id: string | null; status: AgentStatus; last_seen_at: string;
        }[];
        return rows.map((row) => ({
            agent_id: row.id, name: row.display_name, client: row.client, host: row.host, session_id: row.host_session_id,
            online: nowMs - Date.parse(row.last_seen_at) <= OFFLINE_AFTER_MS, status: row.status,
        }));
    }

    /**
     * The cards `fallbackWake` may wake: bound to a session of one of `hosts`, online, and quiet
     * for `WAKE_FALLBACK_MS`. Every MCP server looks at all of them, not only the cards joined
     * through it, so one server of this version on the machine covers every such session, even
     * those whose own server is older (2026-10-27 user decision). A card no hook bound counts
     * through the session its tool calls named, and need not be quiet: no watch wakes it
     * (2026-10-31: Codex without trusted hooks).
     */
    fallbackWakeCandidates(hosts: string[], nowMs: number = Date.now()): string[] {
        const rows = this.prepare(`
            SELECT id
            FROM agent
            WHERE (
                    (host IN (SELECT value FROM json_each(:hosts)) AND host_session_id IS NOT NULL)
                    OR (host_session_id IS NULL AND mcp_host IN (SELECT value FROM json_each(:hosts)) AND mcp_session_id IS NOT NULL)
                )
                AND left_at IS NULL
                AND disconnected_at IS NULL
                AND last_seen_at >= :online_since
                AND (host_session_id IS NULL OR last_call_at IS NULL OR last_call_at <= :quiet_since)
            ORDER BY id
        `).all({
            hosts: JSON.stringify(hosts),
            online_since: new Date(nowMs - OFFLINE_AFTER_MS).toISOString(),
            quiet_since: new Date(nowMs - WAKE_FALLBACK_MS).toISOString(),
        }) as { id: string }[];
        return rows.map((row) => row.id);
    }

    /**
     * Idle wake that no watch made. A turn that fails ends without the Stop hook, so no watch
     * starts and the card stays working; a watch may also have run out or failed to start. When a
     * message to wake for has waited `WAKE_FALLBACK_MS` without being pointed out, and the agent,
     * bound to a session of one of `hosts` and online, has not acted for as long, the wake is
     * recorded as a watch records it, any watch still running ends, and the session to wake comes
     * back. An offline card is left alone: its session may have closed without its end hook.
     * A card no hook bound has no watch to wait for, so it wakes at once, but only for messages
     * that have not reached it in full: no turn end receives those for it (2026-10-31).
     * `force`, for the person at the board waking every session, skips the online and waiting
     * conditions; the wake still needs a message not pointed out yet. A wake taken back by
     * `undoWake` is tried again `WAKE_FALLBACK_MS` after that try.
     *
     * Reads take no lock; the wake is checked again under the write lock before it is recorded.
     */
    fallbackWake(agentId: string, hosts: string[], nowMs: number = Date.now(), options: { force?: boolean } = {}): FallbackWake | null {
        const force = options.force == true;
        // the wake, and the wake times within the last hour
        const look = (): { wake: FallbackWake; woken: string[] } | null => {
            // a hook's binding first; otherwise the session the card's tool calls named
            const row = this.prepare(`
                SELECT
                    CASE WHEN host_session_id IS NULL THEN mcp_host ELSE host END AS host,
                    COALESCE(host_session_id, mcp_session_id) AS host_session_id,
                    host_session_id IS NOT NULL AS hooked,
                    hook_nudged_seq, woken_at_list, last_call_at, last_seen_at, wake_for
                FROM agent
                WHERE id = :id AND left_at IS NULL AND disconnected_at IS NULL
            `).get({ id: agentId }) as {
                host: string | null; host_session_id: string | null; hooked: number; hook_nudged_seq: number; woken_at_list: string;
                last_call_at: string | null; last_seen_at: string; wake_for: WakeFor;
            } | undefined;
            if(row == null || row.host == null || row.host_session_id == null || hosts.includes(row.host) == false) {
                return null;
            }
            if(force == false && nowMs - Date.parse(row.last_seen_at) > OFFLINE_AFTER_MS) {
                return null;
            }
            // how long the agent and the message stay quiet first: a hooked card leaves the wake to its watch
            const waitMs = row.hooked == 1 ? WAKE_FALLBACK_MS : 0;
            if(force == false && row.last_call_at != null && nowMs - Date.parse(row.last_call_at) < waitMs) {
                return null;
            }
            const notices = this.hookNotices(agentId, row.hook_nudged_seq, row.wake_for == "all", force == false && row.hooked == 0);
            if(notices.length == 0) {
                return null;
            }
            const oldest = this.prepare(`SELECT created_at FROM message WHERE id = :id`).get({ id: notices[0].id }) as { created_at: string };
            if(force == false && nowMs - Date.parse(oldest.created_at) < waitMs) {
                return null;
            }
            const woken = parseList(row.woken_at_list).filter((at) => nowMs - Date.parse(at) < 60 * 60 * 1000);
            // a message older than the last wake yet not pointed out: that wake failed and `undoWake`
            // took it back. Without the wait every MCP server would run the client again at each heartbeat
            if(force == false && woken.length > 0) {
                const triedMs = Date.parse(woken[woken.length - 1]);
                if(Date.parse(oldest.created_at) < triedMs && nowMs - triedMs < WAKE_FALLBACK_MS) {
                    return null;
                }
            }
            return { wake: { host: row.host, sessionId: row.host_session_id, notices: notices, unread: this.countPending(agentId) }, woken: woken };
        };
        if(look() == null) {
            return null;
        }
        return runInTransaction(this.database, () => {
            const confirmed = look();
            if(confirmed == null) {
                return null;
            }
            const notices = confirmed.wake.notices;
            this.prepare(`
                UPDATE agent
                SET wake_generation = wake_generation + 1, watch_seen_at = NULL, hook_nudged_seq = :nudged_seq, woken_at_list = :woken_at_list
                WHERE id = :id
            `).run({
                nudged_seq: notices[notices.length - 1].seq,
                woken_at_list: JSON.stringify([...confirmed.woken, new Date(nowMs).toISOString()]),
                id: agentId,
            });
            return confirmed.wake;
        });
    }

    /**
     * Takes back a wake whose delivery failed: a wake is recorded before it goes out, so the failed
     * one would keep its messages from ever waking the session again (2026-11-02 report: a note
     * stayed unread 37 minutes, until another message came). `notices` are the ones the wake pointed
     * out. Its time stays in `woken_at_list`, which spaces the tries. A position that moved since,
     * through a newer wake, stays where it is.
     */
    undoWake(agentId: string, notices: HookNotice[]): void {
        this.prepare(`
            UPDATE agent SET hook_nudged_seq = :before
            WHERE id = :id AND hook_nudged_seq = :recorded
        `).run({ id: agentId, before: notices[0].seq - 1, recorded: notices[notices.length - 1].seq });
    }

    /**
     * Reports this agent's changes and returns what changed for it since its cursor.
     *
     * Flow:
     *  1) Under the write lock: check revision, mark received messages, apply card changes and checkpoint
     *  2) Snapshot the sequence bound, then read other agents' card changes and messages after the cursor
     *  3) Merge both by sequence and fill the page until a count or character limit is reached
     *  4) Store the new delivered position so the next call can omit the cursor
     */
    checkIn(agentId: string, input: {
        cursor: string | null;
        expectedRevision: number | null;
        update: CardUpdate;
        checkpoint: string | null;
        /** What the agent changed on the task its card is on, one change each. */
        workDone?: string[];
        receivedMessageIds: number[];
    }): CheckInResult {
        const nowMs = Date.now();
        const nowText = new Date(nowMs).toISOString();
        let cursorSeq: number | null = null;
        if(input.cursor != null) {
            cursorSeq = parseCursor(input.cursor);
        }

        // (1) Write
        const agent = runInTransaction(this.database, () => {
            const current = this.requireAgent(agentId);
            if(current.left_at != null) {
                throw new RoomError("this participant has left; join again (pass resume_handle to keep the same agent_id)");
            }
            if(input.expectedRevision != null && input.expectedRevision != current.revision) {
                throw new RoomError(`revision conflict: your card is at revision ${current.revision}; inspect it and retry`);
            }

            const acknowledge = this.prepare(`
                UPDATE message_receipt SET received_at = :now
                WHERE message_id = :message_id AND agent_id = :agent_id AND received_at IS NULL
            `);
            for(const messageId of input.receivedMessageIds) {
                acknowledge.run({ now: nowText, message_id: messageId, agent_id: agentId });
            }

            // only a model checks in
            this.markModelJoined(agentId, nowText);
            if(input.update.wakeFor != null && input.update.wakeFor != current.wake_for) {
                this.prepare(`UPDATE agent SET wake_for = :wake_for WHERE id = :id`).run({ wake_for: input.update.wakeFor, id: agentId });
            }
            const checkpoint = input.checkpoint?.trim() ?? "";
            // finished work is blocked by nothing: agents left a resolved blocker on the card (2026-10-28 report)
            let update = input.update;
            if(update.status == "finished" && update.blocker == null) {
                update = { ...update, blocker: "" };
            }
            // a number puts the card on that task and shows its title; words take it off any task
            let taskId = current.task_id;
            let taskText: string | undefined;
            if(typeof update.task == "number") {
                const task = this.requireTask(update.task);
                if(task.status == "done") {
                    throw new RoomError(`task #${task.id} is done; open it again with the task tool (action update, status open) or name another`);
                }
                taskId = task.id;
                taskText = taskLabel(task);
            }
            else if(update.task != null) {
                taskId = null;
                taskText = update.task;
            }
            const { values, cardChanged: fieldsChanged, contentChanged, editingChanged } = applyCardUpdate(current, { ...update, task: taskText });
            let displayName = current.display_name;
            if(input.update.displayName != null && input.update.displayName.trim() != "") {
                displayName = input.update.displayName.trim();
            }
            // on the task's record alone: other agents' cards do not change with it
            const workDone = normalizeWork(input.workDone);
            if(workDone.length > 0) {
                if(taskId == null) {
                    throw new RoomError("work_done goes on the record of the task you are on, and your card is on none: give task its number too");
                }
                this.addTaskWork(taskId, workDone, displayName, nowText);
            }
            if(workDone.length > 0 || taskId != current.task_id) {
                this.prepare(`UPDATE agent SET work_due_since = NULL WHERE id = :id`).run({ id: agentId });
            }
            const cardChanged = fieldsChanged == true || displayName != current.display_name || taskId != current.task_id;
            if(cardChanged == false && checkpoint == "") {
                this.prepare(`
                    UPDATE agent SET last_seen_at = :now, last_call_at = :now, disconnected_at = NULL WHERE id = :id
                `).run({ now: nowText, id: agentId });
                return this.requireAgent(agentId);
            }

            let revision = current.revision;
            if(cardChanged == true) {
                revision += 1;
            }
            let editingUpdatedAt = current.editing_updated_at;
            if(editingChanged == true) {
                editingUpdatedAt = nowText;
            }
            this.prepare(`
                UPDATE agent
                SET display_name = :display_name,
                    status = :status,
                    role = :role,
                    task = :task,
                    task_id = :task_id,
                    summary = :summary,
                    next_step = :next_step,
                    blocker = :blocker,
                    reference_list = :reference_list,
                    editing_list = :editing_list,
                    current_directory = :current_directory,
                    revision = :revision,
                    changed_seq = :changed_seq,
                    content_changed_seq = CASE WHEN :content_changed = 1 THEN :changed_seq ELSE content_changed_seq END,
                    updated_at = :now,
                    editing_updated_at = :editing_updated_at,
                    last_seen_at = :now,
                    last_call_at = :now,
                    disconnected_at = NULL
                WHERE id = :id
            `).run({
                ...values,
                task_id: taskId,
                display_name: displayName,
                revision: revision,
                changed_seq: this.nextSeq(),
                content_changed: Number(contentChanged || displayName != current.display_name || checkpoint != ""),
                now: nowText,
                editing_updated_at: editingUpdatedAt,
                id: agentId,
            });
            if(checkpoint != "") {
                this.prepare(`
                    INSERT INTO checkpoint (agent_id, workspace_id, body, created_at)
                    VALUES (:agent_id, :workspace_id, :body, :created_at)
                `).run({ agent_id: agentId, workspace_id: current.workspace_id, body: checkpoint, created_at: nowText });
                // also on the record of the task the card is on: that record outlives the card and its checkpoints
                if(taskId != null) {
                    this.addTaskEntry(taskId, "progress", checkpoint, displayName, nowText);
                }
            }
            return this.requireAgent(agentId);
        });

        // (2) Read; rows at or below the bound are committed, so nothing below it can appear later
        const startSeq = cursorSeq ?? agent.delivered_seq;
        const boundSeq = this.readLastSeq();
        // a session that ended or left before this agent joined never reaches it; one that ended
        // later (or in the same millisecond) was seen alive, so its final card is delivered once
        const changedAgents = this.prepare(`
            SELECT ${AGENT_COLUMNS},
                (SELECT CD.content_seq FROM card_delivery AS CD
                 WHERE CD.viewer_agent_id = :agent_id AND CD.agent_id = A.id) AS delivered_content_seq
            FROM agent AS A
            WHERE A.room = :room
                AND A.id <> :agent_id
                AND A.changed_seq > :start_seq
                AND A.changed_seq <= :bound_seq
                -- a card no model used is a session-start hook's: 66 of 102 cards on one machine were
                -- such, left by clients' short helper runs, and filled every check_in (2026-10-30)
                AND (A.model_joined_at IS NOT NULL OR A.is_human = 1)
                AND (${ACTIVE_AGENT_CONDITION} OR COALESCE(A.left_at, A.disconnected_at, A.last_seen_at) >= :viewer_joined_at)
            ORDER BY A.changed_seq
            LIMIT :limit
        `).all({
            room: agent.room,
            agent_id: agentId,
            start_seq: startSeq,
            bound_seq: boundSeq,
            active_since: activeSince(nowMs),
            viewer_joined_at: agent.joined_at,
            limit: CHECK_IN_MAX_AGENTS + 1,
        }) as unknown as (AgentRow & { delivered_content_seq: number | null })[];
        const newMessages = this.prepare(`
            SELECT
                M.id,
                M.seq,
                M.sender_agent_id,
                S.display_name AS sender_name,
                M.recipient_agent_id,
                M.recipient_scope,
                M.kind,
                M.reply_to_message_id,
                M.body,
                M.created_at,
                M.edited_at,
                M.reference_list,
                MR.received_at,
                ${MESSAGE_TOPICS_COLUMN}
            FROM message AS M
            LEFT JOIN message_receipt AS MR
                ON MR.message_id = M.id
                AND MR.agent_id = :agent_id
            JOIN agent AS S
                ON S.id = M.sender_agent_id
            WHERE M.seq > :start_seq AND M.seq <= :bound_seq
                -- unread messages to this agent (all on explicit replay), and others' posts after each edit
                AND ((MR.agent_id IS NOT NULL AND (MR.received_at IS NULL OR :replay = 1))
                    OR (M.recipient_scope = 'all' AND M.sender_agent_id <> :agent_id))
            ORDER BY M.seq
            LIMIT :limit
        `).all({
            agent_id: agentId,
            start_seq: startSeq,
            bound_seq: boundSeq,
            replay: Number(input.cursor != null),
            limit: CHECK_IN_MAX_MESSAGES + 1,
        }) as unknown as MessageRow[];

        // (3) Page
        const events = [
            ...changedAgents.map((row) => ({ seq: row.changed_seq, agent: row })),
            ...newMessages.map((row) => ({ seq: row.seq, message: row })),
        ].sort((left, right) => left.seq - right.seq);

        const pendingCount = this.countPending(agentId);
        const cards: CompactCard[] = [];
        const deliveredCards: AgentRow[] = [];
        const previews: MessagePreview[] = [];
        let deliveredSeq = startSeq;
        let hasMore = false;
        // envelope with every optional key present, so the budget check is never optimistic
        const envelopeLength = JSON.stringify({
            changed: true,
            agents: [],
            messages: [],
            read_in_full: Array.from({ length: CHECK_IN_MAX_MESSAGES }, () => Number.MAX_SAFE_INTEGER),
            pending_count: pendingCount,
            cursor: formatCursor(boundSeq),
            has_more: true,
            revision: agent.revision,
            inbox: this.getInbox(agentId),
        }).length;
        let usedLength = envelopeLength;

        for(const event of events) {
            let item: CompactCard | MessagePreview;
            if("agent" in event) {
                if(cards.length >= CHECK_IN_MAX_AGENTS) {
                    hasMore = true;
                    break;
                }
                const statusOnly = input.cursor == null && event.agent.delivered_content_seq != null
                    && event.agent.content_changed_seq <= event.agent.delivered_content_seq;
                item = this.toCompactCard({ row: event.agent, nowMs, statusOnly });
            }
            else {
                if(previews.length >= CHECK_IN_MAX_MESSAGES) {
                    hasMore = true;
                    break;
                }
                item = this.toMessagePreview(event.message, agentId);
            }
            const itemLength = JSON.stringify(item).length + 1;
            if(cards.length + previews.length > 0 && usedLength + itemLength > CHECK_IN_MAX_CHARS) {
                hasMore = true;
                break;
            }
            usedLength += itemLength;
            if("agent" in event) {
                cards.push(item as CompactCard);
                if((item as CompactCard).detail != "status") {
                    deliveredCards.push(event.agent);
                }
            }
            else {
                previews.push(item as MessagePreview);
            }
            deliveredSeq = event.seq;
        }
        if(hasMore == false) {
            deliveredSeq = Math.max(startSeq, boundSeq);
        }

        // (4) The position and the full card content included in this page.
        runInTransaction(this.database, () => {
            // A rejoin during the read reset this viewer's context. Do not overwrite that reset
            // with the old page; other concurrent viewer changes safely leave it available again.
            const sameViewer = this.prepare(`
                SELECT 1 FROM agent WHERE id = :id AND changed_seq = :changed_seq
            `).get({ id: agentId, changed_seq: agent.changed_seq });
            if(sameViewer == null) {
                return;
            }
            this.prepare(`
                UPDATE agent SET delivered_seq = :delivered_seq WHERE id = :id
            `).run({ delivered_seq: deliveredSeq, id: agentId });
            for(const card of deliveredCards) {
                // Another connection may have merged the target since the page was read.
                this.prepare(`
                    INSERT INTO card_delivery (viewer_agent_id, agent_id, content_seq)
                    SELECT :viewer_agent_id, :agent_id, :content_seq
                    WHERE EXISTS (SELECT 1 FROM agent WHERE id = :agent_id)
                    ON CONFLICT (viewer_agent_id, agent_id) DO UPDATE
                        SET content_seq = MAX(card_delivery.content_seq, excluded.content_seq)
                `).run({ viewer_agent_id: agentId, agent_id: card.id, content_seq: card.content_changed_seq });
            }
        });

        const result: CheckInResult = {
            changed: cards.length + previews.length > 0,
            pending_count: pendingCount,
            cursor: formatCursor(deliveredSeq),
            revision: agent.revision,
        };
        if(cards.length > 0) {
            result.agents = cards;
        }
        if(previews.length > 0) {
            result.messages = previews;
            // a cut preview was taken for the whole message and acknowledged unread (2026-10-25 report)
            const cut = previews.filter((preview) => preview.truncated == true).map((preview) => preview.id);
            if(cut.length > 0) {
                result.read_in_full = cut;
            }
        }
        if(hasMore == true) {
            result.has_more = true;
        }
        // repeated on every check_in while set: agents left a resolved blocker on the card (2026-10-28 report)
        if(agent.blocker != "") {
            result.blocker = agent.blocker;
        }
        if(agent.wake_for != "all") {
            result.wake_for = agent.wake_for;
        }
        if(agent.task_id != null) {
            result.task = agent.task_id;
        }
        else if(typeof input.update.task == "string" && input.update.task.trim() != "") {
            const open = this.countOpenTasks(agent.workspace_id);
            if(open > 0) {
                result.task_hint = `${open} task${open == 1 ? "" : "s"} not done in this project: if you are on one, give check_in task its number (task tool, action list).`;
            }
        }
        return result;
    }

    /**
     * Every live agent but the caller, one line each, for a coordinator who asks for the whole
     * room: check_in pages through changes three cards at a time, so a status report took one
     * inspect_agent per worker (2026-10-30 report). People, a session-start hook's card no model
     * used, and ended or left sessions stay out. By project, then name.
     */
    roster(agentId: string, nowMs: number = Date.now()): RosterEntry[] {
        const rows = this.prepare(`
            SELECT A.id, A.display_name, A.client, A.status, A.task, A.role, A.blocker, W.display_path
            FROM agent AS A
            LEFT JOIN workspace AS W
                ON W.id = A.workspace_id
            WHERE A.room = :room
                AND A.id <> :agent_id
                AND A.is_human = 0
                AND A.model_joined_at IS NOT NULL
                AND ${ACTIVE_AGENT_CONDITION}
            ORDER BY W.display_path, A.display_name
        `).all({ room: SHARED_ROOM, agent_id: agentId, active_since: activeSince(nowMs) }) as {
            id: string; display_name: string; client: string; status: AgentStatus; task: string; role: string; blocker: string; display_path: string | null;
        }[];
        return rows.map((row) => {
            const entry: RosterEntry = {
                agent_id: row.id,
                name: row.display_name,
                client: row.client,
                status: row.status,
                task: preview(row.task, CARD_FIELD_PREVIEW_LENGTH),
                role: preview(row.role, CARD_FIELD_PREVIEW_LENGTH),
                project: row.display_path == null ? null : path.basename(row.display_path),
            };
            if(row.blocker != "") {
                entry.blocker = preview(row.blocker, CARD_FIELD_PREVIEW_LENGTH);
            }
            return entry;
        });
    }

    private toCompactCard({ row, nowMs, statusOnly }: { row: AgentRow; nowMs: number; statusOnly: boolean }): CompactCard {
        const card: CompactCard = { agent_id: row.id, name: row.display_name, status: row.status };
        if(statusOnly == true) {
            card.detail = "status";
            card.current_directory = "";
            card.replaced_by = "";
            card.left = false;
            card.offline = false;
            card.stale = false;
        }
        else {
            if(row.role != "") {
                card.role = preview(row.role, CARD_FIELD_PREVIEW_LENGTH);
            }
            if(row.task != "") {
                card.task = preview(row.task, CARD_FIELD_PREVIEW_LENGTH);
            }
            if(row.next_step != "") {
                card.next_step = preview(row.next_step, CARD_FIELD_PREVIEW_LENGTH);
            }
            if(row.blocker != "") {
                card.blocker = preview(row.blocker, CARD_FIELD_PREVIEW_LENGTH);
            }
            const checkpoint = this.selectLatestCheckpoint(row.id);
            if(checkpoint != null) {
                card.checkpoint = preview(checkpoint, CARD_FIELD_PREVIEW_LENGTH);
            }
        }
        const editing = parseList(row.editing_list);
        if(statusOnly == true || editing.length > 0) {
            card.editing = editing.map((entry) => preview(entry, CARD_FIELD_PREVIEW_LENGTH));
        }
        if(row.workspace_id != null) {
            card.workspace_id = row.workspace_id;
        }
        if(row.current_directory != null) {
            card.current_directory = row.current_directory;
        }
        if(row.is_human == 1) {
            card.human = true;
            return card;
        }
        const successor = this.successorOf(row, nowMs);
        if(successor != null) {
            card.replaced_by = successor.id;
        }
        if(row.left_at != null) {
            card.left = true;
            return card;
        }
        if(isOnline(row, nowMs) == false) {
            card.offline = true;
        }
        if(isStale(row, nowMs) == true) {
            card.stale = true;
        }
        return card;
    }

    private toMessagePreview(row: MessageRow, viewerId: string): MessagePreview {
        const item: MessagePreview = {
            id: row.id,
            from: row.sender_agent_id,
            from_name: row.sender_name,
            to: addressedTo(row, viewerId),
            kind: row.kind,
            text: preview(row.body, MESSAGE_PREVIEW_LENGTH),
        };
        if(row.reply_to_message_id != null) {
            item.reply_to = row.reply_to_message_id;
        }
        const topics = parseList(row.topics);
        if(topics.length > 0) {
            item.topics = topics;
        }
        const references = parseList(row.reference_list);
        if(references.length > 0) {
            item.references = references;
        }
        if(row.body.length > MESSAGE_PREVIEW_LENGTH) {
            item.truncated = true;
        }
        if(row.edited_at != null) {
            item.edited_at = row.edited_at;
        }
        return item;
    }

    inspectAgent(viewerId: string, input: {
        agentId: string;
        checkpointLimit: number | null;
        beforeCheckpointId: number | null;
    }): InspectResult {
        const viewer = this.requireAgent(viewerId);
        const target = this.selectAgent(input.agentId);
        if(target == null || target.room != viewer.room) {
            throw new RoomError(`no agent ${input.agentId} in room ${viewer.room}`);
        }
        const nowMs = Date.now();

        let workspace: FullCard["workspace"] = null;
        if(target.workspace_id != null) {
            const workspaceRow = this.prepare(`
                SELECT id, display_path, is_verified FROM workspace WHERE id = :id
            `).get({ id: target.workspace_id }) as { id: string; display_path: string; is_verified: number };
            workspace = { id: workspaceRow.id, path: workspaceRow.display_path, verified: workspaceRow.is_verified == 1 };
        }

        const limit = input.checkpointLimit ?? INSPECT_CHECKPOINT_DEFAULT_LIMIT;
        const checkpointRows = this.prepare(`
            SELECT id, body, created_at
            FROM checkpoint
            WHERE agent_id = :agent_id AND (:before_id IS NULL OR id < :before_id)
            ORDER BY id DESC
            LIMIT :limit
        `).all({ agent_id: target.id, before_id: input.beforeCheckpointId, limit: limit + 1 }) as {
            id: number;
            body: string;
            created_at: string;
        }[];

        const result: InspectResult = {
            card: {
                agent_id: target.id,
                name: target.display_name,
                client: target.client,
                human: target.is_human == 1,
                status: target.status,
                role: target.role,
                task: target.task,
                summary: target.summary,
                next_step: target.next_step,
                blocker: target.blocker,
                references: parseList(target.reference_list),
                editing: parseList(target.editing_list),
                editing_updated_at: target.editing_updated_at,
                recent_folders: parseRecentFolders(target.recent_folder_list),
                workspace: workspace,
                working_directory: target.working_directory,
                revision: target.revision,
                updated_at: target.updated_at,
                last_seen_at: target.last_seen_at,
                online: isOnline(target, nowMs),
                stale: isStale(target, nowMs),
                left: target.left_at != null,
            },
            checkpoints: checkpointRows.slice(0, limit).map((row) => ({ id: row.id, at: row.created_at, text: row.body })),
        };
        if(target.current_directory != null) {
            result.card.current_directory = target.current_directory;
        }
        const successor = this.successorOf(target, nowMs);
        if(successor != null) {
            result.card.replaced_by = successor.id;
        }
        if(checkpointRows.length > limit) {
            result.has_more_checkpoints = true;
        }
        return result;
    }

    /**
     * Stores a message for one agent or several, or posts one to the whole room, tagged with up to
     * three topics. A post has no receipts: others read it for reference and nobody is waited on.
     *
     * Flow:
     *  1) Check the text, the reply kind and the topic keys before taking the write lock
     *  2) Repeat of a request id: return the stored message
     *  3) Resolve recipients into a scope: `direct` (one), `group` (several) or `all` (a post)
     *  4) Check reply_to; a reply to a message already cleaned up keeps its text and loses the link
     *  5) Insert the message, its topics and, for named recipients, their receipts
     *  6) Report inactive recipients, a removed reply target, and existing topics similar to new ones
     */
    sendMessage(senderId: string, input: {
        to: string | string[];
        kind: MessageKind;
        text: string;
        replyTo: number | null;
        requestId: string | null;
        topics?: string[];
        /** false: the recipients need not act now; it waits for their next turn. A question always wakes. */
        wake?: boolean;
        /** What the recipients should read, or where the sender recorded what this settles. */
        references?: string[];
        /** The proposal of the recipient this brings the user's answer or question to. */
        proposalId?: number;
    }): SendResult {
        // (1) Input
        const text = input.text.trim();
        if(text == "") {
            throw new RoomError("text is empty");
        }
        if(input.kind == "reply" && input.replyTo == null) {
            throw new RoomError("kind reply needs reply_to");
        }
        const topics = normalizeTopics(input.topics ?? []);
        const references = normalizeReferences(input.references ?? []);

        return runInTransaction(this.database, () => {
            const sender = this.requireAgent(senderId);
            if(sender.left_at != null) {
                throw new RoomError("this participant has left; join again before sending");
            }

            // (2) Retry
            if(input.requestId != null) {
                const existing = this.prepare(`
                    SELECT
                        M.id,
                        M.recipient_scope,
                        (SELECT COUNT(*) FROM message_receipt AS MR WHERE MR.message_id = M.id) AS recipient_count
                    FROM message AS M
                    WHERE M.sender_agent_id = :sender_agent_id AND M.request_id = :request_id
                `).get({ sender_agent_id: senderId, request_id: input.requestId }) as { id: number; recipient_count: number; recipient_scope: string } | undefined;
                if(existing != null) {
                    const repeated: SendResult = { message_id: existing.id, recipient_count: existing.recipient_count, duplicate: true };
                    if(existing.recipient_scope == "all") {
                        repeated.posted = true;
                    }
                    return repeated;
                }
            }

            // (3) Recipients
            const nowMs = Date.now();
            const requested = [...new Set(Array.isArray(input.to) ? input.to : [input.to])];
            let scope: "direct" | "group" | "all" = "all";
            const recipientIds: string[] = [];
            const inactiveRecipients: string[] = [];
            const cannotWake: string[] = [];
            const wakes = input.wake != false || input.kind == "question";
            const forwarded: { from: string; to: string }[] = [];
            if(requested.includes(RECIPIENT_ALL) == true) {
                if(requested.length > 1) {
                    throw new RoomError("send to \"all\" alone, or list agent ids");
                }
            }
            else {
                if(requested.length > MAX_RECIPIENTS) {
                    throw new RoomError(`at most ${MAX_RECIPIENTS} recipients; use "all" for the whole room`);
                }
                for(const agentId of requested) {
                    let recipient = this.selectAgent(agentId);
                    if(recipient == null || recipient.room != sender.room) {
                        throw new RoomError(`no agent ${agentId} in room ${sender.room}`);
                    }
                    // the user knows a session by its name: an ended card whose session goes on under
                    // that name in the same project hands the message to the live card
                    const successor = this.successorOf(recipient, nowMs);
                    if(successor != null && successor.id != senderId) {
                        forwarded.push({ from: recipient.id, to: successor.id });
                        recipient = successor;
                    }
                    if(recipient.id == senderId) {
                        throw new RoomError("cannot send a message to yourself");
                    }
                    if(recipientIds.includes(recipient.id) == true) {
                        continue;
                    }
                    recipientIds.push(recipient.id);
                    // still stored: an ended session that comes back reads it, but the sender should know
                    if(recipient.left_at != null || isEnded(recipient, nowMs) == true) {
                        inactiveRecipients.push(recipient.id);
                    }
                    else if(wakes == true && recipient.is_human == 0 && this.canWake(recipient, nowMs) == false) {
                        cannotWake.push(recipient.id);
                    }
                }
                scope = "direct";
                if(recipientIds.length > 1) {
                    scope = "group";
                }
            }

            // (4) Reply target
            let replyTo = input.replyTo;
            let replyTargetRemoved = false;
            if(replyTo != null) {
                const target = this.prepare(`SELECT id FROM message WHERE id = :id`).get({ id: replyTo });
                if(target == null) {
                    // cleaned up after it was resolved: the answer still goes out, without the link
                    replyTo = null;
                    replyTargetRemoved = true;
                }
            }
            if(replyTo != null) {
                const visible = this.prepare(`
                    SELECT 1 AS found
                    FROM message AS M
                    WHERE M.id = :message_id
                        AND M.room = :room
                        AND (
                            M.sender_agent_id = :agent_id
                            OR M.recipient_scope = 'all'
                            OR EXISTS (
                                SELECT 1 FROM message_receipt AS MR
                                WHERE MR.message_id = M.id AND MR.agent_id = :agent_id
                            )
                        )
                `).get({ message_id: replyTo, room: sender.room, agent_id: senderId });
                if(visible == null) {
                    throw new RoomError(`message ${replyTo} is not one you sent or received, nor a post to the room`);
                }
            }

            // topics already in use, read before this message adds its own
            const knownTopics = (this.prepare(`SELECT DISTINCT topic_key FROM message_topic`).all() as { topic_key: string }[])
                .map((row) => row.topic_key);

            // (5) Insert
            let directRecipient: string | null = null;
            if(scope == "direct") {
                directRecipient = recipientIds[0];
            }
            const inserted = this.prepare(`
                INSERT INTO message (
                    id, seq, room, sender_agent_id, recipient_agent_id, recipient_scope, kind, reply_to_message_id,
                    body, workspace_id, request_id, created_at, wake, reference_list, proposal_id
                )
                VALUES (
                    :id, :seq, :room, :sender_agent_id, :recipient_agent_id, :recipient_scope, :kind, :reply_to_message_id,
                    :body, :workspace_id, :request_id, :created_at, :wake, :reference_list, :proposal_id
                )
                RETURNING id
            `).get({
                id: this.nextMessageId(),
                seq: this.nextSeq(),
                room: sender.room,
                sender_agent_id: senderId,
                recipient_agent_id: directRecipient,
                recipient_scope: scope,
                kind: input.kind,
                reply_to_message_id: replyTo,
                body: text,
                workspace_id: sender.workspace_id,
                request_id: input.requestId,
                created_at: new Date(nowMs).toISOString(),
                wake: input.wake == false && input.kind != "question" ? 0 : 1,
                reference_list: JSON.stringify(references),
                proposal_id: input.proposalId ?? null,
            }) as { id: number };

            const insertTopic = this.prepare(`
                INSERT INTO message_topic (message_id, topic_key, position) VALUES (:message_id, :topic_key, :position)
            `);
            topics.forEach((topic, position) => {
                insertTopic.run({ message_id: inserted.id, topic_key: topic, position: position });
            });

            // every named recipient keeps a receipt, one that left too: it gets the message when it
            // joins again. Without one, questions to a card that had left reached nobody, even after
            // its session came back (2026-10-28 report). A post has none.
            const receipts = this.prepare(`
                INSERT INTO message_receipt (message_id, agent_id)
                SELECT :message_id, A.id
                FROM agent AS A
                WHERE A.room = :room
                    AND A.id IN (SELECT value FROM json_each(:recipients))
            `).run({
                message_id: inserted.id,
                room: sender.room,
                recipients: JSON.stringify(recipientIds),
            });

            // (6) Report
            const result: SendResult = { message_id: inserted.id, recipient_count: Number(receipts.changes) };
            if(scope == "all") {
                result.posted = true;
            }
            if(inactiveRecipients.length > 0) {
                result.inactive_recipients = inactiveRecipients;
            }
            if(forwarded.length > 0) {
                result.forwarded = forwarded;
            }
            if(cannotWake.length > 0) {
                result.cannot_wake = cannotWake;
            }
            if(replyTargetRemoved == true) {
                result.reply_target_removed = true;
            }
            const similar = topicsSimilarToNew(topics, knownTopics);
            if(similar.length > 0) {
                result.similar_topics = similar;
            }
            return result;
        });
    }

    /**
     * Rewrites one of the sender's own posts to the room in place: its text, and its kind, topics
     * and references when given. It takes the next seq, so other agents' check_in brings it again,
     * marked with `edited_at`, and it counts as the sender's newest post.
     *
     * Flow:
     *  1) Check the text, the kind, the topic keys and the references before taking the write lock
     *  2) The post must exist and be the sender's own
     *  3) Update the row and replace its topics when given
     *  4) Report existing topics similar to new ones
     */
    editPost(senderId: string, input: { messageId: number; text: string; kind?: MessageKind; topics?: string[]; references?: string[] }): EditResult {
        // (1) Input
        const text = input.text.trim();
        if(text == "") {
            throw new RoomError("text is empty");
        }
        let topics: string[] | null = null;
        if(input.topics != null) {
            topics = normalizeTopics(input.topics);
        }
        let references: string[] | null = null;
        if(input.references != null) {
            references = normalizeReferences(input.references);
        }

        return runInTransaction(this.database, () => {
            const sender = this.requireAgent(senderId);
            if(sender.left_at != null) {
                throw new RoomError("this participant has left; join again before editing");
            }

            // (2) Post
            const post = this.prepare(`
                SELECT kind, reply_to_message_id FROM message
                WHERE id = :id AND room = :room AND sender_agent_id = :sender_agent_id AND recipient_scope = 'all'
            `).get({ id: input.messageId, room: sender.room, sender_agent_id: senderId }) as { kind: MessageKind; reply_to_message_id: number | null } | undefined;
            if(post == null) {
                throw new RoomError(`message ${input.messageId} is not one of your posts to all; only those can be edited`);
            }
            const kind = input.kind ?? post.kind;
            if(kind == "reply" && post.reply_to_message_id == null) {
                throw new RoomError("kind reply needs reply_to, which an edit cannot add");
            }

            // (3) Update
            const editedAt = new Date().toISOString();
            this.prepare(`
                UPDATE message SET body = :body, kind = :kind, seq = :seq, edited_at = :edited_at WHERE id = :id
            `).run({ body: text, kind: kind, seq: this.nextSeq(), edited_at: editedAt, id: input.messageId });
            if(references != null) {
                this.prepare(`
                    UPDATE message SET reference_list = :reference_list WHERE id = :id
                `).run({ reference_list: JSON.stringify(references), id: input.messageId });
            }
            let similar: string[] = [];
            if(topics != null) {
                const knownTopics = (this.prepare(`
                    SELECT DISTINCT topic_key FROM message_topic WHERE message_id <> :id
                `).all({ id: input.messageId }) as { topic_key: string }[]).map((row) => row.topic_key);
                this.prepare(`DELETE FROM message_topic WHERE message_id = :id`).run({ id: input.messageId });
                const insertTopic = this.prepare(`
                    INSERT INTO message_topic (message_id, topic_key, position) VALUES (:message_id, :topic_key, :position)
                `);
                topics.forEach((topic, position) => {
                    insertTopic.run({ message_id: input.messageId, topic_key: topic, position: position });
                });
                similar = topicsSimilarToNew(topics, knownTopics);
            }

            // (4) Report
            const result: EditResult = { message_id: input.messageId, edited_at: editedAt };
            if(similar.length > 0) {
                result.similar_topics = similar;
            }
            return result;
        });
    }

    /**
     * Deletes messages, posts to the room and messages to agents alike, all or none: a sender's
     * own, or with `senderId` null any message, for the person at the board. A recipient that has
     * not read a deleted message never gets it. Answers to a deleted message stay, without the
     * link, as when cleanup removed what they answer.
     *
     * Flow:
     *  1) Every id must be a message the caller may delete
     *  2) Unlink answers, then delete receipts, topics and the messages in one transaction
     */
    removeMessages(senderId: string | null, messageIds: number[]): { removed: number[] } {
        const ids = [...new Set(messageIds)];
        if(ids.length == 0) {
            throw new RoomError("name at least one message to remove");
        }

        return runInTransaction(this.database, () => {
            // (1) Posts
            let room = SHARED_ROOM;
            if(senderId != null) {
                room = this.requireAgent(senderId).room;
            }
            const found = (this.prepare(`
                SELECT id FROM message
                WHERE id IN (SELECT value FROM json_each(:ids))
                    AND room = :room
                    AND (:sender_agent_id IS NULL OR sender_agent_id = :sender_agent_id)
            `).all({ ids: JSON.stringify(ids), room: room, sender_agent_id: senderId }) as { id: number }[]).map((row) => row.id);
            const missing = ids.filter((id) => found.includes(id) == false);
            if(missing.length > 0) {
                const what = senderId == null ? "no such messages" : "not messages you sent";
                throw new RoomError(`${what}: ${missing.join(", ")}; nothing was removed`);
            }

            // (2) Delete
            const json = JSON.stringify(ids);
            this.prepare(`
                UPDATE message SET reply_to_message_id = NULL WHERE reply_to_message_id IN (SELECT value FROM json_each(:ids))
            `).run({ ids: json });
            this.prepare(`DELETE FROM message_receipt WHERE message_id IN (SELECT value FROM json_each(:ids))`).run({ ids: json });
            this.prepare(`DELETE FROM message_topic WHERE message_id IN (SELECT value FROM json_each(:ids))`).run({ ids: json });
            this.prepare(`DELETE FROM message WHERE id IN (SELECT value FROM json_each(:ids))`).run({ ids: json });
            return { removed: ids.sort((left, right) => left - right) };
        });
    }

    /** Takes back a message no recipient has been given yet; false when someone has it or it is gone. */
    withdrawUnseen(senderId: string, messageId: number): boolean {
        const unseen = this.prepare(`
            SELECT 1 AS found
            FROM message AS M
            WHERE M.id = :id
                AND M.sender_agent_id = :sender_agent_id
                AND NOT EXISTS (
                    SELECT 1 FROM message_receipt AS MR
                    WHERE MR.message_id = M.id AND (MR.delivered_at IS NOT NULL OR MR.received_at IS NOT NULL)
                )
        `).get({ id: messageId, sender_agent_id: senderId });
        if(unseen == null) {
            return false;
        }
        this.removeMessages(senderId, [messageId]);
        return true;
    }

    /** Ids of the messages to agents that every recipient has read: what the board deletes in one go. Posts are not among them. */
    readMessageIds(): number[] {
        return (this.prepare(`
            SELECT M.id FROM message AS M
            WHERE M.room = :room AND M.recipient_scope <> 'all'
                AND EXISTS (SELECT 1 FROM message_receipt AS R WHERE R.message_id = M.id)
                AND NOT EXISTS (SELECT 1 FROM message_receipt AS R WHERE R.message_id = M.id AND R.received_at IS NULL)
            ORDER BY M.id
        `).all({ room: SHARED_ROOM }) as { id: number }[]).map((row) => row.id);
    }

    /**
     * Deletes a task with everything asked of it and its progress, in any state, and takes the
     * cards on it off it. An agent deletes only a task it opened, known by the name on the first
     * instruction; `agentId` null is the person at the board, who deletes any.
     */
    deleteTask(agentId: string | null, taskId: number): { deleted: number; title: string } {
        return runInTransaction(this.database, () => {
            const task = this.requireTask(taskId);
            if(agentId != null) {
                const agent = this.requireAgent(agentId);
                if(this.taskPeople(taskId).opened_by != agent.display_name) {
                    throw new RoomError(`task #${taskId} was not opened by you: close it with status done, or ask the user to delete it at the board`);
                }
            }
            this.relabelTaskCards(taskId, null, new Date().toISOString());
            this.prepare(`DELETE FROM task WHERE id = :id`).run({ id: taskId });
            return { deleted: taskId, title: task.title };
        });
    }

    /** Agents with posts to the room whose sessions are live (not people, left or ended), by name, each with its posts newest first. */
    livePosters(nowMs: number = Date.now()): { agent_id: string; name: string; client: string; posts: { id: number; text: string }[] }[] {
        const rows = this.prepare(`
            SELECT A.id AS agent_id, A.display_name AS name, A.client, M.id, M.body
            FROM message AS M
            JOIN agent AS A
                ON A.id = M.sender_agent_id
            WHERE M.recipient_scope = 'all'
                AND A.is_human = 0
                AND ${ACTIVE_AGENT_CONDITION}
            ORDER BY A.display_name, A.id, M.seq DESC
        `).all({ active_since: activeSince(nowMs) }) as { agent_id: string; name: string; client: string; id: number; body: string }[];
        const posters = new Map<string, { agent_id: string; name: string; client: string; posts: { id: number; text: string }[] }>();
        for(const row of rows) {
            const poster = posters.get(row.agent_id) ?? { agent_id: row.agent_id, name: row.name, client: row.client, posts: [] };
            poster.posts.push({ id: row.id, text: row.body });
            posters.set(row.agent_id, poster);
        }
        return [...posters.values()];
    }

    /** Retained messages visible on the board, newest first, without delivery or receipt changes. */
    searchMessages(input: MessageSearchInput): MessageSearchResult {
        return this.queryBoardMessages(input, null);
    }

    /** A retained message by id, including ones older than the board's recent-message list. */
    messageForBoard(messageId: number): RoomOverviewMessage | null {
        return this.queryBoardMessages({ limit: 1 }, messageId).messages[0] ?? null;
    }

    /** Stable sender identity for board actions; names can be shared by several sessions. */
    messageSender(messageId: number): { agent_id: string; human: boolean; left: boolean } | null {
        const sender = this.prepare(`
            SELECT S.id, S.is_human, S.left_at
            FROM message AS M
            JOIN agent AS S ON S.id = M.sender_agent_id
            WHERE M.id = :message_id AND M.room = :room
        `).get({ message_id: messageId, room: SHARED_ROOM }) as { id: string; is_human: number; left_at: string | null } | undefined;
        if(sender == null) return null;
        return { agent_id: sender.id, human: sender.is_human == 1, left: sender.left_at != null };
    }

    private queryBoardMessages(input: MessageSearchInput, messageId: number | null): MessageSearchResult {
        const limit = input.limit ?? 50;
        if(Number.isInteger(limit) == false || limit < 1 || limit > 100) {
            throw new RoomError("message search limit must be an integer from 1 to 100");
        }
        let topic = "";
        if(input.topic != null && input.topic.trim() != "") {
            topic = normalizeTopicPrefix(input.topic);
        }
        const rows = this.prepare(`
            SELECT
                M.id, M.created_at, M.edited_at, M.recipient_agent_id, M.recipient_scope,
                M.kind, M.reply_to_message_id, M.body,
                S.display_name AS from_name, S.client AS from_client, S.is_human AS from_is_human,
                R.display_name AS to_name, R.client AS to_client, R.is_human AS to_is_human,
                ${MESSAGE_TOPICS_COLUMN},
                (
                    SELECT json_group_array(json_object('name', G.display_name, 'client', G.client, 'human', G.is_human) ORDER BY G.display_name)
                    FROM message_receipt AS GR
                    JOIN agent AS G ON G.id = GR.agent_id
                    WHERE GR.message_id = M.id
                ) AS group_participants,
                (
                    SELECT json_group_array(json_object('name', A.display_name, 'client', A.client, 'human', A.is_human) ORDER BY A.display_name)
                    FROM message_receipt AS MR
                    JOIN agent AS A ON A.id = MR.agent_id
                    WHERE MR.message_id = M.id AND MR.received_at IS NULL AND ${AWAITED_CONDITION}
                ) AS waiting_on
            FROM message AS M
            JOIN agent AS S ON S.id = M.sender_agent_id
            LEFT JOIN agent AS R ON R.id = M.recipient_agent_id
            WHERE M.room = :room
                AND (:message_id IS NULL OR M.id = :message_id)
                AND (:text = '' OR instr(lower(M.body), lower(:text)) > 0)
                AND (:sender = '' OR instr(lower(S.display_name), lower(:sender)) > 0)
                AND (:topic = '' OR EXISTS (
                    SELECT 1 FROM message_topic AS T
                    WHERE T.message_id = M.id
                        AND (T.topic_key = :topic OR substr(T.topic_key, 1, length(:topic) + 1) = :topic || '_')
                ))
            ORDER BY M.seq DESC
            LIMIT :limit
        `).all({
            room: SHARED_ROOM,
            message_id: messageId,
            text: input.text?.trim() ?? "",
            sender: input.sender?.trim() ?? "",
            topic: topic,
            limit: limit + 1,
            awaited_since: awaitedSince(Date.now()),
        }) as {
            id: number;
            created_at: string;
            edited_at: string | null;
            recipient_agent_id: string | null;
            recipient_scope: "direct" | "group" | "all";
            kind: MessageKind;
            reply_to_message_id: number | null;
            body: string;
            from_name: string;
            from_client: string;
            from_is_human: number;
            to_name: string | null;
            to_client: string | null;
            to_is_human: number | null;
            topics: string;
            group_participants: string;
            waiting_on: string;
        }[];
        const participants = (json: string): RoomOverviewParticipant[] => {
            const people = JSON.parse(json) as { name: string; client: string; human: number }[];
            return people.map((person) => ({ ...person, human: person.human == 1 }));
        };
        const messages = rows.slice(0, limit).map((row): RoomOverviewMessage => {
            let recipients: RoomOverviewParticipant[] = [];
            if(row.recipient_scope == "group") {
                recipients = participants(row.group_participants);
            }
            else if(row.recipient_scope == "direct" && row.to_name != null && row.to_client != null) {
                recipients = [{ name: row.to_name, client: row.to_client, human: row.to_is_human == 1 }];
            }
            const waitingOn = participants(row.waiting_on);
            let toName = row.to_name;
            if(row.recipient_scope == "group") {
                toName = recipients.map((recipient) => recipient.name).join(", ");
            }
            return {
                id: row.id,
                at: row.created_at,
                from_name: row.from_name,
                from_client: row.from_client,
                from_human: row.from_is_human == 1,
                to_name: toName,
                recipients: recipients,
                to_agent_id: row.recipient_agent_id,
                to_human: row.to_is_human == 1,
                topics: parseList(row.topics),
                posted: row.recipient_scope == "all",
                edited_at: row.edited_at,
                resolved: waitingOn.length == 0,
                waiting_on: waitingOn.map((person) => person.name),
                waiting_on_participants: waitingOn,
                kind: row.kind,
                reply_to: row.reply_to_message_id,
                text: row.body,
            };
        });
        const result: MessageSearchResult = { messages: messages };
        if(rows.length > limit) {
            result.has_more = true;
        }
        return result;
    }

    /**
     * Full message text. With ids: those messages, and for each id that cannot be shown, why.
     * With a topic: the newest messages under that topic or its narrower topics. Otherwise: the
     * caller's messages not yet received. Only messages the caller sent or received, and posts to
     * the room, are visible.
     */
    readMessages(viewerId: string, input: { messageIds: number[] | null; limit: number | null; topic?: string | null }): {
        messages: FullMessage[];
        has_more?: true;
        unavailable?: { id: number; reason: string }[];
    } {
        const viewer = this.requireAgent(viewerId);
        const limit = input.limit ?? READ_MESSAGES_DEFAULT_LIMIT;
        const selectColumns = `
            SELECT
                M.id,
                M.seq,
                M.sender_agent_id,
                S.display_name AS sender_name,
                M.recipient_agent_id,
                M.recipient_scope,
                M.kind,
                M.reply_to_message_id,
                M.body,
                M.created_at,
                M.edited_at,
                M.reference_list,
                MR.received_at,
                ${MESSAGE_TOPICS_COLUMN}
            FROM message AS M
            JOIN agent AS S
                ON S.id = M.sender_agent_id
            LEFT JOIN message_receipt AS MR
                ON MR.message_id = M.id
                AND MR.agent_id = :agent_id
        `;
        const visible = `(MR.agent_id IS NOT NULL OR M.sender_agent_id = :agent_id OR M.recipient_scope = 'all')`;

        let pageRows: MessageRow[];
        let hasMore: boolean;
        let unavailable: { id: number; reason: string }[] = [];
        if(input.messageIds != null && input.messageIds.length > 0) {
            const rows = this.prepare(`
                ${selectColumns}
                WHERE M.id IN (SELECT value FROM json_each(:message_ids))
                    AND M.room = :room
                    AND ${visible}
                ORDER BY M.seq
            `).all({
                agent_id: viewerId,
                message_ids: JSON.stringify(input.messageIds),
                room: viewer.room,
            }) as unknown as MessageRow[];
            pageRows = rows.slice(0, limit);
            hasMore = rows.length > limit;
            // an empty answer read as "deleted" when the message had gone to another card (2026-10-25 report)
            const shown = new Set(rows.map((row) => row.id));
            unavailable = [...new Set(input.messageIds)].filter((id) => shown.has(id) == false).map((id) => ({ id: id, reason: this.unavailableReason(id) }));
        }
        else if(input.topic != null && input.topic.trim() != "") {
            const topic = normalizeTopicPrefix(input.topic);
            // newest first to cut the page, then back to reading order
            const rows = this.prepare(`
                ${selectColumns}
                WHERE M.room = :room
                    AND ${visible}
                    AND EXISTS (
                        SELECT 1 FROM message_topic AS T
                        WHERE T.message_id = M.id
                            AND (T.topic_key = :topic OR substr(T.topic_key, 1, length(:topic) + 1) = :topic || '_')
                    )
                ORDER BY M.seq DESC
                LIMIT :limit
            `).all({ agent_id: viewerId, room: viewer.room, topic: topic, limit: limit + 1 }) as unknown as MessageRow[];
            pageRows = rows.slice(0, limit).reverse();
            hasMore = rows.length > limit;
        }
        else {
            const rows = this.prepare(`
                ${selectColumns}
                WHERE MR.agent_id IS NOT NULL AND MR.received_at IS NULL
                ORDER BY M.seq
                LIMIT :limit
            `).all({ agent_id: viewerId, limit: limit + 1 }) as unknown as MessageRow[];
            pageRows = rows.slice(0, limit);
            hasMore = rows.length > limit;
        }

        const messages = pageRows.map((row) => {
            const message: FullMessage = {
                id: row.id,
                from: row.sender_agent_id,
                from_name: row.sender_name,
                to: addressedTo(row, viewerId),
                kind: row.kind,
                text: row.body,
                at: row.created_at,
                received: row.received_at != null,
            };
            if(row.edited_at != null) {
                message.edited_at = row.edited_at;
            }
            if(row.reply_to_message_id != null) {
                message.reply_to = row.reply_to_message_id;
            }
            const topics = parseList(row.topics);
            if(topics.length > 0) {
                message.topics = topics;
            }
            const references = parseList(row.reference_list);
            if(references.length > 0) {
                message.references = references;
            }
            return message;
        });
        const result: { messages: FullMessage[]; has_more?: true; unavailable?: { id: number; reason: string }[] } = { messages: messages };
        if(hasMore == true) {
            result.has_more = true;
        }
        if(unavailable.length > 0) {
            result.unavailable = unavailable;
        }
        return result;
    }

    /** Why a message the caller asked for by id is not shown: gone, or for whom it is. */
    private unavailableReason(messageId: number): string {
        const row = this.prepare(`
            SELECT
                (
                    SELECT json_group_array(A.display_name || ' (' || A.id || ')')
                    FROM agent AS A
                    WHERE A.id = M.recipient_agent_id
                        OR (M.recipient_scope = 'group' AND A.id IN (SELECT MR.agent_id FROM message_receipt AS MR WHERE MR.message_id = M.id))
                ) AS recipients
            FROM message AS M
            WHERE M.id = :id
        `).get({ id: messageId }) as { recipients: string } | undefined;
        if(row == null) {
            return "not found: deleted (an hour after it was read, after 48 hours, or taken down) or never sent";
        }
        return `sent to ${parseList(row.recipients).join(", ")}, not to you`;
    }

    /**
     * The person at the board takes down a card that looks wrong (`AgentIssue`): it leaves as with
     * `leave`, without a final word, and its unread messages go to the live card of its name in
     * its project when there is one, as for a session that ended. A running bridge cannot bring it
     * back by heartbeat; only a `join` with its handle does. Returns that live card's id, if any.
     */
    retireAgent(agentId: string): { moved_to: string | null } {
        return runInTransaction(this.database, () => {
            const current = this.requireAgent(agentId);
            if(current.is_human == 1) {
                throw new RoomError("a person has no card to take down");
            }
            if(current.left_at != null) {
                return { moved_to: null };
            }
            const nowMs = Date.now();
            const nowText = new Date(nowMs).toISOString();
            this.prepare(`
                UPDATE agent
                SET status = 'finished',
                    editing_list = '[]',
                    current_directory = NULL,
                    revision = revision + 1,
                    changed_seq = :changed_seq,
                    updated_at = :now,
                    editing_updated_at = :now,
                    left_at = :now
                WHERE id = :id
            `).run({ changed_seq: this.nextSeq(), now: nowText, id: agentId });
            const successor = this.successorOf(this.requireAgent(agentId), nowMs);
            if(successor == null || current.workspace_id == null) {
                return { moved_to: null };
            }
            this.adoptFromEndedCards(successor.id, current.display_name, current.workspace_id, nowMs);
            return { moved_to: successor.id };
        });
    }

    /** A board rename leaves activity times untouched; false means another live card owns the name. */
    setNameFromBoard(agentId: string, displayName: string): boolean {
        const name = displayName.trim();
        if(name.length == 0 || name.length > MAX_DISPLAY_NAME_LENGTH) {
            throw new RoomError(`display name must contain 1 to ${MAX_DISPLAY_NAME_LENGTH} characters`);
        }
        return runInTransaction(this.database, () => {
            const current = this.requireAgent(agentId);
            if(current.is_human == 1) {
                throw new RoomError("a person's name cannot be changed from the agent board");
            }
            if(current.display_name == name) {
                return true;
            }
            const now = new Date();
            const duplicate = this.prepare(`
                SELECT A.id FROM agent AS A
                WHERE A.room = :room
                    AND A.id <> :id
                    AND A.display_name = :name
                    AND ${ACTIVE_AGENT_CONDITION}
                LIMIT 1
            `).get({ room: current.room, id: agentId, name, active_since: activeSince(now.getTime()) });
            if(duplicate != null) {
                return false;
            }
            this.prepare(`
                UPDATE agent
                SET display_name = :name,
                    revision = revision + 1,
                    changed_seq = :changed_seq,
                    content_changed_seq = :changed_seq,
                    updated_at = :now
                WHERE id = :id
            `).run({ name, changed_seq: this.nextSeq(), now: now.toISOString(), id: agentId });
            return true;
        });
    }

    /**
     * The person at the board sets an agent's role. The card's revision and change sequence move,
     * so the agent and others see it on their next check_in; the agent's own activity times stay,
     * since a person's edit says nothing about whether the agent is at work.
     */
    setRoleFromBoard(agentId: string, role: string): void {
        const text = role.trim();
        if(text.length > MAX_ROLE_LENGTH) {
            throw new RoomError(`role must contain at most ${MAX_ROLE_LENGTH} characters`);
        }
        runInTransaction(this.database, () => {
            const current = this.requireAgent(agentId);
            if(current.is_human == 1) {
                throw new RoomError("a person has no role card");
            }
            if(current.role == text) {
                return;
            }
            this.prepare(`
                UPDATE agent
                SET role = :role, revision = revision + 1, changed_seq = :changed_seq,
                    content_changed_seq = :changed_seq, updated_at = :now
                WHERE id = :id
            `).run({ role: text, changed_seq: this.nextSeq(), now: new Date().toISOString(), id: agentId });
        });
    }

    /** Leaves the final context on the card, clears the editing claim and marks the participant left. */
    /**
     * The agent's task is done. A card its session hooks hold, while that session is open, stays
     * in the room as finished: agents called leave on finishing a task while the user kept the
     * session open, and the messages sent to it next were stored without a receipt and never
     * reached it, nor woke it (2026-10-28 report). The session's end hook ends the card. Any
     * other card leaves. Either way it works nowhere and is blocked by nothing.
     */
    leave(agentId: string, input: { summary: string | null; nextStep: string | null; checkpoint: string | null }): LeaveResult {
        const nowText = new Date().toISOString();
        const stays = runInTransaction(this.database, () => {
            const current = this.requireAgent(agentId);
            if(current.left_at != null) {
                return false;
            }
            const held = current.host_session_id != null && current.disconnected_at == null;
            // a participant that left works nowhere: its editing claim and current folder go
            const { values, contentChanged } = applyCardUpdate(current, {
                status: "finished",
                summary: input.summary ?? undefined,
                nextStep: input.nextStep ?? undefined,
                blocker: "",
                editing: [],
                currentDirectory: "",
            });
            const checkpoint = input.checkpoint?.trim() ?? "";
            this.prepare(`
                UPDATE agent
                SET status = :status,
                    role = :role,
                    task = :task,
                    summary = :summary,
                    next_step = :next_step,
                    blocker = :blocker,
                    reference_list = :reference_list,
                    editing_list = :editing_list,
                    current_directory = :current_directory,
                    revision = revision + 1,
                    changed_seq = :changed_seq,
                    content_changed_seq = CASE WHEN :content_changed = 1 THEN :changed_seq ELSE content_changed_seq END,
                    updated_at = :now,
                    editing_updated_at = :now,
                    last_seen_at = :now,
                    last_call_at = :now,
                    left_at = CASE WHEN :stays = 1 THEN left_at ELSE :now END
                WHERE id = :id
            `).run({ ...values, changed_seq: this.nextSeq(), content_changed: Number(contentChanged || checkpoint != ""), now: nowText, stays: Number(held), id: agentId });
            if(checkpoint != "") {
                this.prepare(`
                    INSERT INTO checkpoint (agent_id, workspace_id, body, created_at)
                    VALUES (:agent_id, :workspace_id, :body, :created_at)
                `).run({ agent_id: agentId, workspace_id: current.workspace_id, body: checkpoint, created_at: nowText });
            }
            return held;
        });
        if(stays == true) {
            return { left: false, status: "finished", stays_until: "session_end" };
        }
        return { left: true };
    }

    /**
     * Deletes messages, with their receipts and topics, that are no longer current: the store
     * holds at most the last 48 hours of messages.
     *
     * Flow:
     *  1) Candidates:
     *     - any message past MESSAGE_LIFETIME_MS, a post counted from its last edit
     *     - posts beyond the newest POSTS_PER_AGENT of their sender
     *     - messages to agents whose recipients all read them READ_MESSAGE_GRACE_MS ago; a
     *       question only once an answer to it was read that long ago as well
     *  2) Keep any candidate that a remaining message replies to, until that reply goes as well
     *  3) Delete receipts, topics, then messages, in one transaction
     *
     * Returns the number of messages deleted.
     */
    purgeMessages(nowMs: number = Date.now()): number {
        return runInTransaction(this.database, () => {
            // (1) Candidates; `read_before(X)`: X has receipts and every one was read before the grace began
            const readBefore = (alias: string) => `(
                EXISTS (SELECT 1 FROM message_receipt AS RR WHERE RR.message_id = ${alias}.id)
                AND NOT EXISTS (
                    SELECT 1 FROM message_receipt AS RR
                    WHERE RR.message_id = ${alias}.id AND (RR.received_at IS NULL OR RR.received_at >= :read_grace_start)
                )
            )`;
            const candidates = this.prepare(`
                WITH post_rank AS (
                    SELECT id, ROW_NUMBER() OVER (PARTITION BY sender_agent_id ORDER BY seq DESC) AS newest_first
                    FROM message
                    WHERE recipient_scope = 'all'
                )
                SELECT M.id
                FROM message AS M
                LEFT JOIN post_rank AS P
                    ON P.id = M.id
                WHERE COALESCE(M.edited_at, M.created_at) < :lifetime_start
                    OR P.newest_first > :posts_kept
                    OR (
                        M.recipient_scope <> 'all'
                        AND ${readBefore("M")}
                        AND (
                            M.kind <> 'question'
                            OR EXISTS (SELECT 1 FROM message AS A WHERE A.reply_to_message_id = M.id AND ${readBefore("A")})
                        )
                    )
            `).all({
                lifetime_start: new Date(nowMs - MESSAGE_LIFETIME_MS).toISOString(),
                posts_kept: POSTS_PER_AGENT,
                read_grace_start: new Date(nowMs - READ_MESSAGE_GRACE_MS).toISOString(),
            }) as { id: number }[];
            if(candidates.length == 0) {
                return 0;
            }

            // (2) Reply chains: a reply that stays keeps what it answers, repeated until nothing changes
            const deletable = new Set(candidates.map((row) => row.id));
            const replies = this.prepare(`
                SELECT id, reply_to_message_id FROM message WHERE reply_to_message_id IS NOT NULL
            `).all() as { id: number; reply_to_message_id: number }[];
            let changed = true;
            while(changed == true) {
                changed = false;
                for(const reply of replies) {
                    if(deletable.has(reply.reply_to_message_id) == true && deletable.has(reply.id) == false) {
                        deletable.delete(reply.reply_to_message_id);
                        changed = true;
                    }
                }
            }
            if(deletable.size == 0) {
                return 0;
            }

            // (3) Delete. ON DELETE RESTRICT is checked row by row, not at the end of the statement,
            // so a reply must go before what it answers: newest first, since a reply is always newer
            const ids = [...deletable].sort((left, right) => right - left);
            this.prepare(`
                DELETE FROM message_receipt WHERE message_id IN (SELECT value FROM json_each(:ids))
            `).run({ ids: JSON.stringify(ids) });
            this.prepare(`
                DELETE FROM message_topic WHERE message_id IN (SELECT value FROM json_each(:ids))
            `).run({ ids: JSON.stringify(ids) });
            const deleteMessage = this.prepare(`DELETE FROM message WHERE id = :id`);
            for(const id of ids) {
                deleteMessage.run({ id: id });
            }
            return ids.length;
        });
    }

    /** Deletes agent cards with their receipts, checkpoints and card deliveries; returns how many checkpoints went. */
    private deleteAgents(agentIds: string[]): number {
        if(agentIds.length == 0) {
            return 0;
        }
        const ids = JSON.stringify(agentIds);
        this.prepare(`DELETE FROM message_receipt WHERE agent_id IN (SELECT value FROM json_each(:ids))`).run({ ids: ids });
        const removedCheckpoints = this.prepare(`DELETE FROM checkpoint WHERE agent_id IN (SELECT value FROM json_each(:ids))`).run({ ids: ids });
        this.prepare(`
            DELETE FROM card_delivery
            WHERE viewer_agent_id IN (SELECT value FROM json_each(:ids))
                OR agent_id IN (SELECT value FROM json_each(:ids))
        `).run({ ids: ids });
        this.prepare(`DELETE FROM agent WHERE id IN (SELECT value FROM json_each(:ids))`).run({ ids: ids });
        return Number(removedCheckpoints.changes);
    }

    /**
     * Agent cards of sessions that left or ended, each with whether a kept message still names it,
     * as sender or recipient or by an unread receipt: such a card cannot be deleted before that
     * message goes, since the message's agent references restrict it.
     */
    private endedAgentsNamed(nowMs: number): { id: string; named: number }[] {
        return this.prepare(`
            SELECT A.id,
                EXISTS (SELECT 1 FROM message AS M WHERE M.sender_agent_id = A.id OR M.recipient_agent_id = A.id)
                OR EXISTS (SELECT 1 FROM message_receipt AS R WHERE R.agent_id = A.id AND R.received_at IS NULL) AS named
            FROM agent AS A
            WHERE A.is_human = 0 AND NOT ${ACTIVE_AGENT_CONDITION}
        `).all({ active_since: activeSince(nowMs) }) as { id: string; named: number }[];
    }

    /** Ids of the ended or left cards a kept message still names; the board marks them as kept and offers no delete. */
    heldEndedAgentIds(nowMs: number = Date.now()): Set<string> {
        return new Set(this.endedAgentsNamed(nowMs).filter((row) => row.named != 0).map((row) => row.id));
    }

    /**
     * The board's ended sessions: deletes the cards of sessions that left or ended, with their
     * checkpoints, now instead of after AGENT_RETENTION_MS (2026-10-30 user request: ended sessions
     * piled up on the board). `agentIds` limits it to the cards the person was shown (2026-10-31:
     * one at a time, or all listed), so a session that ended meanwhile is not deleted unseen. A card
     * a kept message still names stays until that message goes, so no message loses an end, and so
     * does a session that came back. People stay. Returns how many went and how many stayed for
     * their messages.
     */
    clearEndedAgents(nowMs: number = Date.now(), agentIds: string[] | null = null): { removed: number; kept: number } {
        return runInTransaction(this.database, () => {
            let ended = this.endedAgentsNamed(nowMs);
            if(agentIds != null) {
                ended = ended.filter((row) => agentIds.includes(row.id));
            }
            const removable = ended.filter((row) => row.named == 0).map((row) => row.id);
            this.deleteAgents(removable);
            return { removed: removable.length, kept: ended.length - removable.length };
        });
    }

    /**
     * Removes everything that would otherwise pile up, so the database stays the size of what is
     * still in use. Safe to call often: each step only touches rows past its retention.
     *
     * Flow:
     *  0) Posts that bridges older than schema version 8 still write: a room-wide message stored
     *     as a direct one without a recipient, and receipts for a post
     *  1) Messages no longer current (`purgeMessages`)
     *  2) Agent cards silent past AGENT_RETENTION_MS, with their checkpoints and receipts, once no
     *     message still names them; people at the CLI are kept
     *  3) Checkpoints beyond the newest CHECKPOINT_KEEP_PER_AGENT of each agent
     *  4) Workspaces nothing refers to any more
     *
     * Tasks and their records stay, done ones too (2026-12-21 user decision): deleteTask is the only way out.
     */
    cleanUp(nowMs: number = Date.now()): { messages: number; agents: number; checkpoints: number; workspaces: number } {
        // (0) Older bridges
        runInTransaction(this.database, () => {
            this.prepare(`
                UPDATE message SET recipient_scope = 'all' WHERE recipient_scope = 'direct' AND recipient_agent_id IS NULL
            `).run();
            this.prepare(`
                DELETE FROM message_receipt WHERE message_id IN (SELECT id FROM message WHERE recipient_scope = 'all')
            `).run();
        });

        // (1) Messages
        const messages = this.purgeMessages(nowMs);

        return runInTransaction(this.database, () => {
            // (2) Agents
            // silent past retention, or a session-start hook's card no model used, once its session
            // ended and with nothing written on or to it (2026-10-30: they made up 66 of 102 cards)
            const retired = this.prepare(`
                SELECT A.id
                FROM agent AS A
                WHERE A.is_human = 0
                    AND NOT EXISTS (
                        SELECT 1 FROM message AS M
                        WHERE M.sender_agent_id = A.id OR M.recipient_agent_id = A.id
                    )
                    AND (
                        A.last_seen_at < :retire_before
                        OR (
                            A.model_joined_at IS NULL
                            AND A.role = '' AND A.task = '' AND A.summary = '' AND A.next_step = '' AND A.blocker = ''
                            AND (A.left_at IS NOT NULL OR A.disconnected_at IS NOT NULL OR A.last_seen_at < :ended_before)
                            AND NOT EXISTS (SELECT 1 FROM message_receipt AS R WHERE R.agent_id = A.id)
                            AND NOT EXISTS (SELECT 1 FROM checkpoint AS C WHERE C.agent_id = A.id)
                        )
                    )
            `).all({
                retire_before: new Date(nowMs - AGENT_RETENTION_MS).toISOString(),
                ended_before: new Date(nowMs - ENDED_AFTER_MS).toISOString(),
            }) as { id: string }[];
            let checkpoints = this.deleteAgents(retired.map((row) => row.id));

            // (3) Checkpoints over the per-agent cap
            const capped = this.prepare(`
                DELETE FROM checkpoint
                WHERE id IN (
                    SELECT id FROM (
                        SELECT id, ROW_NUMBER() OVER (PARTITION BY agent_id ORDER BY id DESC) AS newest_first
                        FROM checkpoint
                    )
                    WHERE newest_first > :keep
                )
            `).run({ keep: CHECKPOINT_KEEP_PER_AGENT });
            checkpoints += Number(capped.changes);

            // (4) Workspaces
            const workspaces = this.prepare(`
                DELETE FROM workspace
                WHERE NOT EXISTS (SELECT 1 FROM agent AS A WHERE A.workspace_id = workspace.id)
                    AND NOT EXISTS (SELECT 1 FROM checkpoint AS C WHERE C.workspace_id = workspace.id)
                    AND NOT EXISTS (SELECT 1 FROM message AS M WHERE M.workspace_id = workspace.id)
                    AND NOT EXISTS (SELECT 1 FROM task AS T WHERE T.workspace_id = workspace.id)
            `).run();

            return {
                messages: messages,
                agents: retired.length,
                checkpoints: checkpoints,
                workspaces: Number(workspaces.changes),
            };
        });
    }

    private requireTask(taskId: number): TaskRow {
        const row = this.prepare(`
            SELECT id, room, workspace_id, title, status, waiting_on, reference_list, created_at, updated_at, closed_at
            FROM task WHERE id = :id
        `).get({ id: taskId }) as TaskRow | undefined;
        if(row == null) {
            throw new RoomError(`no task #${taskId}; it was deleted or never opened (task tool, action list)`);
        }
        return row;
    }

    private countOpenTasks(workspaceId: string | null): number {
        const row = this.prepare(`
            SELECT COUNT(*) AS count FROM task WHERE room = :room AND workspace_id IS :workspace_id AND status <> 'done'
        `).get({ room: SHARED_ROOM, workspace_id: workspaceId }) as { count: number };
        return row.count;
    }

    private addTaskEntry(taskId: number, kind: "instruction" | "progress", body: string, by: string, nowText: string): void {
        this.prepare(`
            INSERT INTO task_entry (task_id, kind, body, agent_name, created_at)
            VALUES (:task_id, :kind, :body, :agent_name, :created_at)
        `).run({ task_id: taskId, kind: kind, body: body, agent_name: by, created_at: nowText });
        this.prepare(`UPDATE task SET updated_at = :now WHERE id = :id`).run({ now: nowText, id: taskId });
    }

    private addTaskWork(taskId: number, items: string[], by: string, nowText: string): void {
        const insert = this.prepare(`
            INSERT INTO task_work (task_id, body, agent_name, created_at) VALUES (:task_id, :body, :agent_name, :created_at)
        `);
        for(const body of items) {
            insert.run({ task_id: taskId, body: body, agent_name: by, created_at: nowText });
        }
        this.prepare(`UPDATE task SET updated_at = :now WHERE id = :id`).run({ now: nowText, id: taskId });
    }

    /** The task the agent's card is on, when it edited files there and recorded no work since; else null. */
    private workDueTask(agentId: string): number | null {
        const row = this.prepare(`
            SELECT task_id FROM agent WHERE id = :id AND work_due_since IS NOT NULL
        `).get({ id: agentId }) as { task_id: number | null } | undefined;
        return row?.task_id ?? null;
    }

    /** Shows `label` on every card on the task, or with null takes them off it; other agents get the changed cards. */
    private relabelTaskCards(taskId: number, label: string | null, nowText: string): void {
        const cards = this.prepare(`SELECT id FROM agent WHERE task_id = :task_id`).all({ task_id: taskId }) as { id: string }[];
        for(const card of cards) {
            this.prepare(`
                UPDATE agent
                SET task = :task, task_id = :task_id, revision = revision + 1, changed_seq = :seq, updated_at = :now,
                    work_due_since = CASE WHEN :task_id IS NULL THEN NULL ELSE work_due_since END
                WHERE id = :id
            `).run({ task: label ?? "", task_id: label == null ? null : taskId, seq: this.nextSeq(), now: nowText, id: card.id });
        }
    }

    private toTaskSummary(row: TaskRow & { updated_by?: string | null; display_path?: string | null }, viewerWorkspaceId: string | null, nowMs: number): TaskSummary {
        const summary: TaskSummary = { id: row.id, status: row.status, title: row.title, updated_at: row.updated_at };
        if(row.waiting_on != "") {
            summary.waiting_on = row.waiting_on;
        }
        const on = this.prepare(`
            SELECT A.display_name, A.status, COALESCE(A.last_call_at, A.updated_at) AS acted_at FROM agent AS A
            WHERE A.task_id = :task_id AND A.is_human = 0 AND ${ACTIVE_AGENT_CONDITION}
            ORDER BY A.display_name
        `).all({ task_id: row.id, active_since: activeSince(nowMs) }) as { display_name: string; status: string; acted_at: string }[];
        if(on.length > 0) {
            summary.on = on.map((card) => card.display_name);
        }
        // a card left on working by a turn that never ended is not at work: the board calls it stuck
        const working = on.filter((card) => card.status == "working" && nowMs - Date.parse(card.acted_at) <= STALE_CARD_MS);
        if(working.length > 0) {
            summary.working = working.map((card) => card.display_name);
        }
        if(row.updated_by != null) {
            summary.updated_by = row.updated_by;
        }
        if(row.workspace_id != viewerWorkspaceId && row.display_path != null) {
            summary.project = path.basename(row.display_path);
        }
        return summary;
    }

    /**
     * What a turn starts with for an agent: its project's tasks not done yet, and the ones that
     * came since the last time it was told. Null with nothing to say.
     */
    private taskCounts(agentId: string, nowMs: number = Date.now()): TaskCounts | null {
        const agent = this.requireAgent(agentId);
        const rows = this.prepare(`
            SELECT T.id, T.status,
                EXISTS (
                    SELECT 1 FROM agent AS A
                    WHERE A.task_id = T.id AND A.is_human = 0 AND ${ACTIVE_AGENT_CONDITION}
                ) AS attended
            FROM task AS T
            WHERE T.room = :room AND T.workspace_id IS :workspace_id AND T.status <> 'done'
            ORDER BY T.id
        `).all({ room: SHARED_ROOM, workspace_id: agent.workspace_id, active_since: activeSince(nowMs) }) as { id: number; status: TaskStatus; attended: number }[];
        if(rows.length == 0 && agent.task_id == null) {
            return null;
        }
        const notified = (this.prepare(`SELECT task_notified_id FROM agent WHERE id = :id`).get({ id: agentId }) as { task_notified_id: number }).task_notified_id;
        const fresh = rows.filter((row) => row.id > notified).map((row) => row.id);
        if(fresh.length > 0) {
            this.prepare(`UPDATE agent SET task_notified_id = :task_id WHERE id = :id`).run({ task_id: fresh[fresh.length - 1], id: agentId });
        }
        return {
            open: rows.length,
            on: agent.task_id,
            unattended: rows.filter((row) => row.status == "open" && row.attended == 0).length,
            fresh: fresh,
        };
    }

    /**
     * Opens a task in the caller's project: work the project owes until someone closes it. The
     * card of the caller stays as it is; it goes on the task with check_in.
     */
    openTask(agentId: string, input: { title: string; instruction: string; waitingOn?: string | null; references?: string[] }): TaskSummary {
        const title = input.title.trim();
        const instruction = input.instruction.trim();
        const waitingOn = input.waitingOn?.trim() ?? "";
        if(title == "" || instruction == "") {
            throw new RoomError("a task needs a title and an instruction: what was asked, in the asker's words");
        }
        return runInTransaction(this.database, () => {
            const agent = this.requireAgent(agentId);
            const nowText = new Date().toISOString();
            const created = this.prepare(`
                INSERT INTO task (room, workspace_id, title, status, waiting_on, reference_list, created_at, updated_at)
                VALUES (:room, :workspace_id, :title, :status, :waiting_on, :reference_list, :now, :now)
            `).run({
                room: SHARED_ROOM, workspace_id: agent.workspace_id, title: title,
                status: waitingOn == "" ? "open" : "waiting", waiting_on: waitingOn,
                reference_list: JSON.stringify(normalizeReferences(input.references ?? [])), now: nowText,
            });
            const taskId = Number(created.lastInsertRowid);
            this.addTaskEntry(taskId, "instruction", instruction, agent.display_name, nowText);
            // the opener knows of its own task: its next turn does not call it new, unless others came too
            this.prepare(`
                UPDATE agent SET task_notified_id = :task_id
                WHERE id = :id AND NOT EXISTS (
                    SELECT 1 FROM task AS T
                    WHERE T.workspace_id IS :workspace_id AND T.status <> 'done' AND T.id > agent.task_notified_id AND T.id < :task_id
                )
            `).run({ task_id: taskId, id: agentId, workspace_id: agent.workspace_id });
            return this.toTaskSummary({ ...this.requireTask(taskId), updated_by: agent.display_name }, agent.workspace_id, Date.now());
        });
    }

    /**
     * Adds to a task's record or changes its state. `writer`: the agent, or a person at the board
     * by name. Any agent may write on any task it knows the number of: work crosses projects.
     *
     * Flow:
     *  1) The new status: `waiting` says what it waits on; any other status forgets that
     *  2) The record: what was asked, what was done, and a line for a status change; an agent that
     *     closes the task is told of files it edited there without recording the work
     *  3) A new title shows on the cards on the task; a done task takes them off it
     */
    updateTask(writer: { agentId: string } | { name: string }, input: {
        taskId: number;
        title?: string | null;
        status?: TaskStatus | null;
        waitingOn?: string | null;
        instruction?: string | null;
        progress?: string | null;
        workDone?: string[] | null;
        references?: string[] | null;
    }): TaskSummary {
        return runInTransaction(this.database, () => {
            const task = this.requireTask(input.taskId);
            const agent = "agentId" in writer ? this.requireAgent(writer.agentId) : null;
            const by = agent?.display_name ?? (writer as { name: string }).name;
            const nowText = new Date().toISOString();
            const title = input.title?.trim() ?? "";
            const instruction = input.instruction?.trim() ?? "";
            const progress = input.progress?.trim() ?? "";
            const workDone = normalizeWork(input.workDone);

            // (1) Status
            let status = input.status ?? task.status;
            let waitingOn = task.waiting_on;
            if(input.waitingOn != null && input.waitingOn.trim() != "") {
                waitingOn = input.waitingOn.trim();
                // naming what it waits on makes an open task wait
                if(input.status == null && task.status != "done") {
                    status = "waiting";
                }
            }
            if(status == "waiting" && waitingOn == "") {
                throw new RoomError("a waiting task says what it waits on: give waiting_on");
            }
            if(status != "waiting") {
                waitingOn = "";
            }
            const changed = status != task.status || waitingOn != task.waiting_on || (title != "" && title != task.title)
                || instruction != "" || progress != "" || workDone.length > 0 || input.references != null;
            if(changed == false) {
                throw new RoomError("nothing to change: give status, waiting_on, instruction, progress, work_done, title or references");
            }

            // (2) Record
            if(instruction != "") {
                this.addTaskEntry(task.id, "instruction", instruction, by, nowText);
            }
            if(workDone.length > 0) {
                this.addTaskWork(task.id, workDone, by, nowText);
                if(agent?.task_id == task.id) {
                    this.prepare(`UPDATE agent SET work_due_since = NULL WHERE id = :id`).run({ id: agent.id });
                }
            }
            if(progress != "") {
                this.addTaskEntry(task.id, "progress", progress, by, nowText);
            }
            const closesUnrecorded = status == "done" && agent != null && this.workDueTask(agent.id) == task.id;
            if(status != task.status || waitingOn != task.waiting_on) {
                let line = status == task.status ? `still ${status}` : `${task.status} → ${status}`;
                if(waitingOn != "") {
                    line += `, waiting on: ${waitingOn}`;
                }
                this.addTaskEntry(task.id, "progress", line, by, nowText);
            }
            let closedAt = task.closed_at;
            if(status == "done" && task.status != "done") {
                closedAt = nowText;
            }
            else if(status != "done") {
                closedAt = null;
            }
            this.prepare(`
                UPDATE task
                SET title = :title, status = :status, waiting_on = :waiting_on, reference_list = :reference_list,
                    updated_at = :now, closed_at = :closed_at
                WHERE id = :id
            `).run({
                title: title == "" ? task.title : title, status: status, waiting_on: waitingOn,
                reference_list: input.references == null ? task.reference_list : JSON.stringify(normalizeReferences(input.references)),
                now: nowText, closed_at: closedAt, id: task.id,
            });

            // (3) Cards on the task
            if(status == "done") {
                this.relabelTaskCards(task.id, null, nowText);
            }
            else if(title != "" && title != task.title) {
                this.relabelTaskCards(task.id, taskLabel({ id: task.id, title: title }), nowText);
            }
            const summary = this.toTaskSummary({ ...this.requireTask(task.id), updated_by: by }, agent?.workspace_id ?? task.workspace_id, Date.now());
            if(closesUnrecorded == true) {
                summary.work_hint = "you edited files on this task since its last work_done: add what you changed and how with update, id and work_done.";
            }
            return summary;
        });
    }

    /**
     * The tasks of the caller's project not done yet, with the one its card is on wherever that
     * is; newest change first. `everyProject`: the whole room's; `includeDone`: done ones too;
     * `query`: only those with all its words in their number, title or record, done ones too.
     */
    listTasks(agentId: string, options: { everyProject?: boolean; includeDone?: boolean; query?: string } = {}, nowMs: number = Date.now()): { tasks: TaskSummary[]; has_more?: true } {
        const agent = this.requireAgent(agentId);
        const words = searchWords(options.query);
        const rows = this.prepare(`
            SELECT T.id, T.room, T.workspace_id, T.title, T.status, T.waiting_on, T.reference_list, T.created_at, T.updated_at, T.closed_at,
                W.display_path,
                ${LAST_TASK_WRITER} AS updated_by
            FROM task AS T
            LEFT JOIN workspace AS W
                ON W.id = T.workspace_id
            WHERE T.room = :room
                AND (:every_project = 1 OR T.workspace_id IS :workspace_id OR T.id IS :task_id)
                AND (:include_done = 1 OR T.status <> 'done')
                AND ${TASK_HAS_WORDS}
            ORDER BY T.updated_at DESC, T.id DESC
            LIMIT :limit
        `).all({
            room: SHARED_ROOM, every_project: Number(options.everyProject == true), workspace_id: agent.workspace_id, task_id: agent.task_id,
            include_done: Number(options.includeDone == true || words != "[]"), words: words, limit: TASK_LIST_LIMIT + 1,
        }) as unknown as (TaskRow & { updated_by: string | null; display_path: string | null })[];
        const result: { tasks: TaskSummary[]; has_more?: true } = {
            tasks: rows.slice(0, TASK_LIST_LIMIT).map((row) => this.toTaskSummary(row, agent.workspace_id, nowMs)),
        };
        if(rows.length > TASK_LIST_LIMIT) {
            result.has_more = true;
        }
        return result;
    }

    /**
     * The room's tasks for the board, by project: every one not done first, then those of the
     * newest BOARD_DONE_TASK_LIMIT done ones, newest change first. `doneTasks` pages to the rest.
     */
    boardTasks(nowMs: number = Date.now()): BoardTask[] {
        const rows = this.prepare(`
            SELECT T.id, T.room, T.workspace_id, T.title, T.status, T.waiting_on, T.reference_list, T.created_at, T.updated_at, T.closed_at,
                W.display_path,
                ${LAST_TASK_WRITER} AS updated_by
            FROM task AS T
            LEFT JOIN workspace AS W
                ON W.id = T.workspace_id
            WHERE T.room = :room
                AND (T.status <> 'done' OR T.id IN (
                    SELECT D.id FROM task AS D
                    WHERE D.room = :room AND D.status = 'done'
                    ORDER BY D.updated_at DESC, D.id DESC
                    LIMIT :done_limit
                ))
            ORDER BY W.display_path, T.status = 'done', T.updated_at DESC, T.id DESC
        `).all({ room: SHARED_ROOM, done_limit: BOARD_DONE_TASK_LIMIT }) as unknown as (TaskRow & { updated_by: string | null; display_path: string | null })[];
        return rows.map((row) => this.boardTask(row, nowMs));
    }

    /** Done tasks closed at `since` or later, newest first. */
    finishedTasks(since: string): FinishedTask[] {
        return this.prepare(`
            SELECT T.id, T.title, W.display_path AS workspace_path, T.closed_at
            FROM task AS T
            LEFT JOIN workspace AS W
                ON W.id = T.workspace_id
            WHERE T.room = :room AND T.status = 'done' AND T.closed_at >= :since
            ORDER BY T.closed_at DESC, T.id DESC
            LIMIT :limit
        `).all({ room: SHARED_ROOM, since: since, limit: FINISHED_TASK_LIMIT }) as unknown as FinishedTask[];
    }

    private boardTask(row: TaskRow & { updated_by: string | null; display_path: string | null }, nowMs: number): BoardTask {
        const work = this.prepare(`SELECT COUNT(*) AS count FROM task_work WHERE task_id = :task_id`).get({ task_id: row.id }) as { count: number };
        return { ...this.toTaskSummary(row, row.workspace_id, nowMs), ...this.taskPeople(row.id), workspace_path: row.display_path, work_count: work.count };
    }

    /** How many done tasks each project has, also those boardTasks leaves out. */
    doneTaskCounts(): { workspace_path: string | null; count: number }[] {
        return this.prepare(`
            SELECT W.display_path AS workspace_path, COUNT(*) AS count
            FROM task AS T
            LEFT JOIN workspace AS W
                ON W.id = T.workspace_id
            WHERE T.room = :room AND T.status = 'done'
            GROUP BY T.workspace_id
            ORDER BY W.display_path
        `).all({ room: SHARED_ROOM }) as { workspace_path: string | null; count: number }[];
    }

    /**
     * A page of done tasks for the board, newest change first. `workspacePaths`: only those
     * projects', an empty one for tasks of no project; `query`: as in listTasks; `beforeTaskId`: only those after that task in this order.
     */
    doneTasks(input: { workspacePaths?: string[] | null; query?: string | null; beforeTaskId?: number | null; limit: number }, nowMs: number = Date.now()): DoneTaskPage {
        const before = input.beforeTaskId == null ? null : this.requireTask(input.beforeTaskId);
        const rows = this.prepare(`
            SELECT T.id, T.room, T.workspace_id, T.title, T.status, T.waiting_on, T.reference_list, T.created_at, T.updated_at, T.closed_at,
                W.display_path,
                ${LAST_TASK_WRITER} AS updated_by
            FROM task AS T
            LEFT JOIN workspace AS W
                ON W.id = T.workspace_id
            WHERE T.room = :room
                AND T.status = 'done'
                AND (:every_project = 1 OR COALESCE(W.display_path, '') IN (SELECT value FROM json_each(:workspace_paths)))
                AND (:before_id IS NULL OR T.updated_at < :before_at OR (T.updated_at = :before_at AND T.id < :before_id))
                AND ${TASK_HAS_WORDS}
            ORDER BY T.updated_at DESC, T.id DESC
            LIMIT :limit
        `).all({
            room: SHARED_ROOM, every_project: Number(input.workspacePaths == null), workspace_paths: JSON.stringify(input.workspacePaths ?? []),
            before_id: before?.id ?? null, before_at: before?.updated_at ?? null, words: searchWords(input.query), limit: input.limit + 1,
        }) as unknown as (TaskRow & { updated_by: string | null; display_path: string | null })[];
        return {
            tasks: rows.slice(0, input.limit).map((row) => this.boardTask(row, nowMs)),
            has_more: rows.length > input.limit,
        };
    }

    /** The numbered task an agent is on, or null when it is on none or describes its work in words. */
    currentTaskId(agentId: string): number | null {
        const row = this.prepare(`SELECT task_id FROM agent WHERE id = :id`).get({ id: agentId }) as { task_id: number | null } | undefined;
        return row?.task_id ?? null;
    }

    /** Who opened a task and which sessions wrote progress or work on it, from its record. */
    private taskPeople(taskId: number): TaskPeople {
        const people: TaskPeople = {};
        const opener = this.prepare(`
            SELECT agent_name FROM task_entry WHERE task_id = :task_id AND kind = 'instruction' ORDER BY id LIMIT 1
        `).get({ task_id: taskId }) as { agent_name: string } | undefined;
        if(opener != null) {
            people.opened_by = opener.agent_name;
        }
        // a person's status change at the board is an entry too, but not work on the task
        const writers = this.prepare(`
            SELECT E.agent_name FROM (
                SELECT agent_name, created_at, id FROM task_entry WHERE task_id = :task_id AND kind = 'progress'
                UNION ALL
                SELECT agent_name, created_at, id FROM task_work WHERE task_id = :task_id
            ) AS E
            WHERE NOT EXISTS (SELECT 1 FROM agent AS A WHERE A.is_human = 1 AND A.display_name = E.agent_name)
            GROUP BY E.agent_name
            ORDER BY MAX(E.created_at) DESC, MAX(E.id) DESC
        `).all({ task_id: taskId }) as { agent_name: string }[];
        if(writers.length > 0) {
            people.worked = writers.map((writer) => writer.agent_name);
        }
        return people;
    }

    /**
     * A task whole: everything asked of it, in order, and its newest progress and work, oldest of
     * those first. `agentId` null: read at the board, by no agent.
     */
    readTask(agentId: string | null, input: {
        taskId: number;
        progressLimit?: number | null;
        beforeEntryId?: number | null;
        workLimit?: number | null;
        beforeWorkId?: number | null;
    }, nowMs: number = Date.now()): TaskDetail {
        const task = this.requireTask(input.taskId);
        const agent = agentId == null ? { workspace_id: task.workspace_id } : this.requireAgent(agentId);
        const entries = (kind: string, limit: number, beforeId: number) => (this.prepare(`
            SELECT id, agent_name AS by, created_at AS at, body AS text
            FROM task_entry
            WHERE task_id = :task_id AND kind = :kind AND id < :before_id
            ORDER BY id DESC
            LIMIT :limit
        `).all({ task_id: task.id, kind: kind, before_id: beforeId, limit: limit }) as unknown as TaskEntry[]).reverse();
        const display = this.prepare(`SELECT display_path FROM workspace WHERE id = :id`).get({ id: task.workspace_id }) as { display_path: string } | undefined;
        const progress = entries("progress", input.progressLimit ?? TASK_READ_PROGRESS_DEFAULT, input.beforeEntryId ?? Number.MAX_SAFE_INTEGER);
        const instructions = entries("instruction", -1, Number.MAX_SAFE_INTEGER);
        const workDone = (this.prepare(`
            SELECT id, agent_name AS by, created_at AS at, body AS text
            FROM task_work
            WHERE task_id = :task_id AND id < :before_id
            ORDER BY id DESC
            LIMIT :limit
        `).all({
            task_id: task.id, before_id: input.beforeWorkId ?? Number.MAX_SAFE_INTEGER, limit: input.workLimit ?? TASK_READ_WORK_DEFAULT,
        }) as unknown as TaskEntry[]).reverse();
        const newest = this.prepare(`SELECT ${LAST_TASK_WRITER} AS by FROM task AS T WHERE T.id = :id`).get({ id: task.id }) as { by: string | null };
        const detail: TaskDetail = {
            ...this.toTaskSummary({ ...task, updated_by: newest.by, display_path: display?.display_path ?? null }, agent.workspace_id, nowMs),
            ...this.taskPeople(task.id),
            created_at: task.created_at,
            instructions: instructions,
            progress: progress,
            work_done: workDone,
        };
        const references = parseList(task.reference_list);
        if(references.length > 0) {
            detail.references = references;
        }
        if(progress.length > 0) {
            const earlier = this.prepare(`
                SELECT COUNT(*) AS count FROM task_entry WHERE task_id = :task_id AND kind = 'progress' AND id < :first_id
            `).get({ task_id: task.id, first_id: progress[0].id }) as { count: number };
            if(earlier.count > 0) {
                detail.earlier_progress = earlier.count;
            }
        }
        if(workDone.length > 0) {
            const earlier = this.prepare(`
                SELECT COUNT(*) AS count FROM task_work WHERE task_id = :task_id AND id < :first_id
            `).get({ task_id: task.id, first_id: workDone[0].id }) as { count: number };
            if(earlier.count > 0) {
                detail.earlier_work_done = earlier.count;
            }
        }
        return detail;
    }

    /** Marks messages received by one participant; repeating an id changes nothing. */
    acknowledge(agentId: string, messageIds: number[]): void {
        if(messageIds.length == 0) {
            return;
        }
        this.prepare(`
            UPDATE message_receipt SET received_at = :now
            WHERE agent_id = :agent_id
                AND received_at IS NULL
                AND message_id IN (SELECT value FROM json_each(:message_ids))
        `).run({ now: new Date().toISOString(), agent_id: agentId, message_ids: JSON.stringify(messageIds) });
    }

    /**
     * A person at the CLI opened a message on the board: their acknowledgement, whether the
     * message named them alone or in a group. Nothing happens when it did not name them.
     */
    acknowledgeForPerson(displayName: string, messageId: number): void {
        this.prepare(`
            UPDATE message_receipt SET received_at = :now
            WHERE message_id = :message_id
                AND received_at IS NULL
                AND agent_id IN (SELECT id FROM agent WHERE is_human = 1 AND display_name = :display_name)
        `).run({ now: new Date().toISOString(), message_id: messageId, display_name: displayName });
    }

    /**
     * Any tool call from an agent: it is alive and connected again, and the messages whose full
     * text reached it in an earlier response count as received. Acknowledging on the next call
     * rather than on delivery keeps a message unread when the session died before reading it; the
     * delivery is recorded in the database, so a bridge that restarted in between still counts it.
     */
    recordCall(agentId: string): void {
        runInTransaction(this.database, () => {
            this.prepare(`
                UPDATE agent
                SET last_seen_at = :now, last_call_at = :now, disconnected_at = NULL, model_joined_at = COALESCE(model_joined_at, :now)
                WHERE id = :id AND left_at IS NULL
            `).run({ now: new Date().toISOString(), id: agentId });
            this.acknowledgeDelivered(agentId);
        });
    }

    /**
     * The client session the agent's tool call named, kept for idle wake (2026-10-31 user decision:
     * a Codex session whose hooks never ran had no thread to wake). One card per session: another
     * card that named it lets go. Only the wake reads it; the card's content does not change.
     */
    recordMcpSession(agentId: string, host: string, sessionId: string): void {
        runInTransaction(this.database, () => {
            this.prepare(`
                UPDATE agent SET mcp_host = NULL, mcp_session_id = NULL
                WHERE mcp_host = :host AND mcp_session_id = :session_id AND id <> :id
            `).run({ host: host, session_id: sessionId, id: agentId });
            this.prepare(`
                UPDATE agent SET mcp_host = :host, mcp_session_id = :session_id WHERE id = :id
            `).run({ host: host, session_id: sessionId, id: agentId });
        });
    }

    /** Messages whose full text went out to the agent in a tool result; received at its next call or turn end. */
    markDelivered(agentId: string, messageIds: number[]): void {
        if(messageIds.length == 0) {
            return;
        }
        this.prepare(`
            UPDATE message_receipt SET delivered_at = :now
            WHERE agent_id = :agent_id
                AND received_at IS NULL
                AND message_id IN (SELECT value FROM json_each(:message_ids))
        `).run({ now: new Date().toISOString(), agent_id: agentId, message_ids: JSON.stringify(messageIds) });
    }

    /** Receives what already went out to the agent in full. */
    private acknowledgeDelivered(agentId: string): void {
        this.prepare(`
            UPDATE message_receipt SET received_at = :now
            WHERE agent_id = :agent_id AND received_at IS NULL AND delivered_at IS NOT NULL
        `).run({ now: new Date().toISOString(), agent_id: agentId });
    }

    /** Liveness only: never creates a change event for other agents. A bridge also leaves its concos version. */
    heartbeat(agentIds: string[], concosVersion?: string): void {
        if(agentIds.length == 0) {
            return;
        }
        this.prepare(`
            UPDATE agent SET last_seen_at = :now, concos_version = COALESCE(:concos_version, concos_version)
            WHERE id IN (SELECT value FROM json_each(:agent_ids)) AND left_at IS NULL AND disconnected_at IS NULL
        `).run({ now: new Date().toISOString(), concos_version: concosVersion ?? null, agent_ids: JSON.stringify(agentIds) });
    }

    /**
     * An MCP server keeps the cards of the client process it runs under online, joined through it
     * or not: a session given no work never calls concos, and its card went offline within minutes
     * (2026-10-28 report). Liveness only, as `heartbeat`.
     */
    keepAliveForClient(clientPid: number, concosVersion?: string): void {
        this.prepare(`
            UPDATE agent SET last_seen_at = :now, concos_version = COALESCE(:concos_version, concos_version)
            WHERE client_pid = :client_pid AND left_at IS NULL AND disconnected_at IS NULL
        `).run({ now: new Date().toISOString(), concos_version: concosVersion ?? null, client_pid: clientPid });
    }

    /**
     * Binds the card to the client process its hook ran under. Any other card of that process was
     * a session it ended or replaced (`/clear`, a resume), or one of an earlier process given the
     * same id, so it lets go of the process.
     */
    private recordClientPid(agentId: string, clientPid: number | undefined): void {
        if(clientPid == null) {
            return;
        }
        this.prepare(`UPDATE agent SET client_pid = NULL WHERE client_pid = :client_pid AND id <> :id`).run({ client_pid: clientPid, id: agentId });
        this.prepare(`UPDATE agent SET client_pid = :client_pid WHERE id = :id AND client_pid IS NOT :client_pid`).run({ client_pid: clientPid, id: agentId });
    }

    /** An idle-wake watch still running: its session is open and waiting, so the card stays online. */
    keepAlive(agentId: string): void {
        this.prepare(`
            UPDATE agent SET last_seen_at = :now WHERE id = :id AND left_at IS NULL AND disconnected_at IS NULL
        `).run({ now: new Date().toISOString(), id: agentId });
    }

    /** A running watch shows itself, so the card counts as one concos can wake; only while it is still the live watch. */
    touchWatch(watch: WakeWatch): void {
        this.prepare(`
            UPDATE agent SET watch_seen_at = :now WHERE id = :id AND wake_generation = :generation
        `).run({ now: new Date().toISOString(), id: watch.agentId, generation: watch.generation });
    }

    /** Clears `watch_seen_at` when a background wait-wake ends, unless a newer watch or wake replaced it. */
    clearWatch(watch: WakeWatch): void {
        this.prepare(`
            UPDATE agent SET watch_seen_at = NULL WHERE id = :id AND wake_generation = :generation
        `).run({ id: watch.agentId, generation: watch.generation });
    }

    /** Returns host, client, status and watch liveness for idle-wake guidance on join/check_in. */
    idleWakeState(agentId: string, nowMs: number = Date.now()): IdleWakeState | null {
        const row = this.prepare(`
            SELECT host, mcp_host, client, watch_seen_at, status, left_at
            FROM agent
            WHERE id = :id
        `).get({ id: agentId }) as {
            host: string | null;
            mcp_host: string | null;
            client: string;
            watch_seen_at: string | null;
            status: AgentStatus;
            left_at: string | null;
        } | undefined;
        if(row == null) {
            return null;
        }
        const watched = row.watch_seen_at != null && nowMs - Date.parse(row.watch_seen_at) <= WAKE_WATCH_ALIVE_MS;
        return {
            host: row.host ?? row.mcp_host,
            client: row.client,
            watched: watched,
            status: row.status,
            left: row.left_at != null,
        };
    }

    /**
     * Bridge shutdown: releases editing claims at once (a visible change) and marks the agents
     * disconnected, except those a host session holds: such a card ends with its session, through
     * the session-end hook. Clients restart MCP servers within an open session, and a card marked
     * disconnected then dropped off the board and stopped its idle wake (2026-10-26 report).
     */
    disconnect(agentIds: string[]): void {
        if(agentIds.length == 0) {
            return;
        }
        const nowText = new Date().toISOString();
        runInTransaction(this.database, () => {
            for(const agentId of agentIds) {
                const current = this.selectAgent(agentId);
                if(current == null || current.left_at != null) {
                    continue;
                }
                if(current.editing_list != "[]") {
                    this.prepare(`
                        UPDATE agent
                        SET editing_list = '[]',
                            editing_updated_at = :now,
                            revision = revision + 1,
                            changed_seq = :changed_seq
                        WHERE id = :id
                    `).run({ now: nowText, changed_seq: this.nextSeq(), id: agentId });
                }
                this.prepare(`
                    UPDATE agent SET disconnected_at = :now WHERE id = :id AND host_session_id IS NULL
                `).run({ now: nowText, id: agentId });
            }
        });
    }

    /** A person posting from the CLI; one row per (room, name), created on first use. */
    ensureHumanParticipant(room: string, displayName: string): string {
        room = SHARED_ROOM;
        return runInTransaction(this.database, () => {
            const existing = this.prepare(`
                SELECT id FROM agent WHERE room = :room AND is_human = 1 AND display_name = :display_name
            `).get({ room: room, display_name: displayName }) as { id: string } | undefined;
            if(existing != null) {
                return existing.id;
            }
            const agentId = newIdentifier("agt");
            const nowText = new Date().toISOString();
            this.prepare(`
                INSERT INTO agent (
                    id, room, handle_hash, display_name, client, is_human, status,
                    changed_seq, content_changed_seq, joined_at, updated_at, last_seen_at
                )
                VALUES (
                    :id, :room, :handle_hash, :display_name, 'human', 1, 'idle',
                    :changed_seq, :changed_seq, :now, :now, :now
                )
            `).run({
                id: agentId,
                room: room,
                handle_hash: hashHandle(randomBytes(24).toString("base64url")),
                display_name: displayName,
                changed_seq: this.nextSeq(),
                now: nowText,
            });
            return agentId;
        });
    }

    listRooms(): string[] {
        const rows = this.prepare(`SELECT DISTINCT room FROM agent ORDER BY room`).all() as { room: string }[];
        return rows.map((row) => row.room);
    }

    /** Resolves an agent id, or a display name matched case-insensitively, within one room. */
    findAgentInRoom(room: string, idOrName: string): string {
        room = SHARED_ROOM;
        const byId = this.selectAgent(idOrName);
        if(byId != null && byId.room == room) {
            return byId.id;
        }
        let byName = this.prepare(`
            SELECT id FROM agent WHERE room = :room AND lower(display_name) = lower(:name) AND left_at IS NULL
        `).all({ room: room, name: idOrName }) as { id: string }[];
        if(byName.length > 1) {
            // a session name is reused by every new conversation; the live one is the one meant
            const nowMs = Date.now();
            const active = byName.filter((row) => isEnded(this.requireAgent(row.id), nowMs) == false);
            if(active.length > 0) {
                byName = active;
            }
        }
        if(byName.length == 1) {
            return byName[0].id;
        }
        if(byName.length > 1) {
            throw new RoomError(`several agents are named ${idOrName}; use an agent id: ${byName.map((row) => row.id).join(", ")}`);
        }
        throw new RoomError(`no agent ${idOrName} in room ${room}`);
    }

    getRoomOverview(room: string, messageLimit: number): { agents: RoomOverviewAgent[]; messages: RoomOverviewMessage[]; message_count: number; activity: { events_per_minute: number[]; active_agent_count: number } } {
        room = SHARED_ROOM;
        const nowMs = Date.now();
        const agentRows = this.prepare(`
            SELECT ${AGENT_COLUMNS} FROM agent WHERE room = :room ORDER BY left_at IS NOT NULL, joined_at
        `).all({ room: room }) as unknown as AgentRow[];
        const agents: RoomOverviewAgent[] = agentRows.map((row) => {
            let workspacePath: string | null = null;
            if(row.workspace_id != null) {
                const workspaceRow = this.prepare(`
                    SELECT display_path FROM workspace WHERE id = :id
                `).get({ id: row.workspace_id }) as { display_path: string };
                workspacePath = workspaceRow.display_path;
            }
            return {
                agent_id: row.id,
                name: row.display_name,
                client: row.client,
                human: row.is_human == 1,
                status: row.status,
                role: row.role,
                task: row.task,
                next_step: row.next_step,
                blocker: row.blocker,
                blocker_since: row.blocker_since,
                editing: parseList(row.editing_list),
                recent_folders: parseRecentFolders(row.recent_folder_list),
                workspace_path: workspacePath,
                working_directory: row.working_directory,
                current_directory: row.current_directory,
                updated_at: row.updated_at,
                online: isOnline(row, nowMs),
                stale: isStale(row, nowMs),
                left: row.left_at != null,
                ended: isEnded(row, nowMs),
                pending_count: this.countPending(row.id),
                concos_version: row.concos_version,
                context: row.context_tokens == null || row.context_at == null
                    ? null
                    : { tokens: row.context_tokens, window: row.context_window, at: row.context_at },
                issues: [],
            };
        });

        // (issues) live cards only; ended and left ones are folded away on the board anyway
        const live = agentRows.map((row, index) => ({ row, agent: agents[index] }))
            .filter(({ agent }) => agent.human == false && agent.left == false && agent.ended == false);
        const actedAt = (row: AgentRow) => row.last_call_at ?? row.updated_at;
        for(const { row, agent } of live) {
            if(agent.online == true && row.concos_version != null && compareVersions(row.concos_version, CONCOS_VERSION) < 0) {
                agent.issues.push({ kind: "old_concos", version: row.concos_version });
            }
            if(row.status == "working" && nowMs - Date.parse(actedAt(row)) > STALE_CARD_MS) {
                agent.issues.push({ kind: "stuck", since: actedAt(row) });
            }
            const newer = live.find((other) => other.row.id != row.id
                && other.agent.name == agent.name && other.agent.workspace_path == agent.workspace_path
                && actedAt(other.row) > actedAt(row));
            if(newer != null) {
                agent.issues.push({ kind: "duplicate", newer_agent_id: newer.row.id });
            }
            if(row.host_session_id != null && row.status == "waiting" && agent.pending_count > 0) {
                const waiting = this.pendingFor(row.id).filter((message) => message.wake_target && !message.notified);
                const oldest = waiting[0];
                // a card nothing can wake shows at once; one the fallback wakes, after it had its time
                if(oldest != null && (this.canWake(row, nowMs) == false || nowMs - Date.parse(oldest.created_at) > WAKE_FALLBACK_MS)) {
                    agent.issues.push({ kind: "unread_unwoken", count: waiting.length, since: oldest.created_at });
                }
            }
        }

        const messageCount = this.prepare(`
            SELECT COUNT(*) AS message_count FROM message WHERE room = :room
        `).get({ room }) as { message_count: number };
        const activityStart = nowMs - 30 * 60000;
        const eventRows = this.prepare(`
            SELECT created_at FROM message
            WHERE room = :room AND created_at BETWEEN :since AND :now
            UNION ALL
            SELECT C.created_at FROM checkpoint AS C
            JOIN agent AS A ON A.id = C.agent_id
            WHERE A.room = :room AND C.created_at BETWEEN :since AND :now
        `).all({ room, since: new Date(activityStart).toISOString(), now: new Date(nowMs).toISOString() }) as { created_at: string }[];
        const eventsPerMinute = Array<number>(30).fill(0);
        for(const event of eventRows) {
            const minute = Math.min(29, Math.floor((Date.parse(event.created_at) - activityStart) / 60000));
            eventsPerMinute[minute] += 1;
        }
        const activeAgentCount = live.filter(({ row }) => {
            const calledAt = Date.parse(row.last_call_at ?? "");
            return calledAt >= nowMs - 5 * 60000 && calledAt <= nowMs;
        }).length;
        const messageRows = this.prepare(`
            SELECT
                M.id,
                M.created_at,
                M.edited_at,
                S.display_name AS from_name,
                S.client AS from_client,
                S.is_human AS from_is_human,
                R.display_name AS to_name,
                R.client AS to_client,
                M.recipient_agent_id,
                M.recipient_scope,
                R.is_human AS to_is_human,
                M.kind,
                M.reply_to_message_id,
                M.body,
                ${MESSAGE_TOPICS_COLUMN},
                -- Keep identity and client together, even when two clients use the same name.
                (
                    SELECT json_group_array(json_object('name', G.display_name, 'client', G.client, 'human', G.is_human) ORDER BY G.display_name)
                    FROM message_receipt AS GR
                    JOIN agent AS G
                        ON G.id = GR.agent_id
                    WHERE GR.message_id = M.id
                ) AS group_participants,
                -- recipients it still waits on who have not acknowledged it yet, including their clients,
                -- by name so the row a refresh redraws names the same people in the same order
                (
                    SELECT json_group_array(json_object('name', A.display_name, 'client', A.client, 'human', A.is_human) ORDER BY A.display_name)
                    FROM message_receipt AS MR
                    JOIN agent AS A
                        ON A.id = MR.agent_id
                    WHERE MR.message_id = M.id
                        AND MR.received_at IS NULL
                        AND ${AWAITED_CONDITION}
                ) AS waiting_on
            FROM message AS M
            JOIN agent AS S
                ON S.id = M.sender_agent_id
            LEFT JOIN agent AS R
                ON R.id = M.recipient_agent_id
            WHERE M.room = :room
            ORDER BY M.seq DESC
            LIMIT :limit
        `).all({ room: room, limit: messageLimit, awaited_since: awaitedSince(nowMs) }) as {
            id: number;
            created_at: string;
            edited_at: string | null;
            from_name: string;
            from_client: string;
            from_is_human: number;
            to_name: string | null;
            to_client: string | null;
            recipient_agent_id: string | null;
            recipient_scope: "direct" | "group" | "all";
            to_is_human: number | null;
            kind: MessageKind;
            reply_to_message_id: number | null;
            body: string;
            topics: string;
            group_participants: string;
            waiting_on: string;
        }[];
        const participants = (json: string): RoomOverviewParticipant[] => {
            const rows = JSON.parse(json) as { name: string; client: string; human: number }[];
            return rows.map((row) => ({ ...row, human: row.human == 1 }));
        };
        const messages = messageRows.reverse().map((row) => {
            const waitingOn = participants(row.waiting_on);
            let recipients: RoomOverviewParticipant[] = [];
            let toName = row.to_name;
            if(row.recipient_scope == "group") {
                recipients = participants(row.group_participants);
                toName = recipients.map((recipient) => recipient.name).join(", ");
            }
            else if(row.recipient_scope == "direct" && row.to_name != null && row.to_client != null) {
                recipients = [{ name: row.to_name, client: row.to_client, human: row.to_is_human == 1 }];
            }
            return {
                id: row.id,
                at: row.created_at,
                from_name: row.from_name,
                from_client: row.from_client,
                from_human: row.from_is_human == 1,
                to_name: toName,
                recipients,
                to_agent_id: row.recipient_agent_id,
                to_human: row.to_is_human == 1,
                kind: row.kind,
                reply_to: row.reply_to_message_id,
                text: row.body,
                topics: parseList(row.topics),
                posted: row.recipient_scope == "all",
                edited_at: row.edited_at,
                resolved: waitingOn.length == 0,
                waiting_on: waitingOn.map((participant) => participant.name),
                waiting_on_participants: waitingOn,
            };
        });
        return {
            agents: agents, messages: messages, message_count: messageCount.message_count,
            activity: { events_per_minute: eventsPerMinute, active_agent_count: activeAgentCount },
        };
    }
}

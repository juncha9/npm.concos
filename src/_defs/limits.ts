export const MAX_ROOM_LENGTH = 60;
export const MAX_DISPLAY_NAME_LENGTH = 60;
export const MAX_CLIENT_LENGTH = 40;
export const MAX_PATH_LENGTH = 1000;
export const MAX_TASK_LENGTH = 200;
export const MAX_ROLE_LENGTH = 200;
/** A task's title; a card on the task shows it as `#id title`, within MAX_TASK_LENGTH. */
export const MAX_TASK_TITLE_LENGTH = 100;
/** What a waiting task waits on. */
export const MAX_TASK_WAITING_ON_LENGTH = 200;
/** Tasks one list call returns, newest change first. */
export const TASK_LIST_LIMIT = 30;
/** Progress entries a task read returns unless asked for more, and the most it returns. */
export const TASK_READ_PROGRESS_DEFAULT = 5;
export const TASK_READ_PROGRESS_MAX = 20;
/** One piece of work on a task's record, in a sentence or two, and how many one call adds. */
export const MAX_WORK_DONE_LENGTH = 300;
export const MAX_WORK_DONE_ITEMS = 10;
/** Work entries a task read returns unless asked for more, and the most it returns. */
export const TASK_READ_WORK_DEFAULT = 10;
export const TASK_READ_WORK_MAX = 50;
/** Done tasks the board loads at once, newest change first; tasks are never removed by age, so it pages to the rest. */
export const BOARD_DONE_TASK_LIMIT = 100;
/** Finished tasks the console's office view reads at once, newest first; a week had about 230 (2027-01). */
export const FINISHED_TASK_LIMIT = 1000;
/** New task ids a prompt hook names; the rest are counted. */
export const HOOK_NEW_TASKS_SHOWN = 3;
export const MAX_SUMMARY_LENGTH = 2000;
export const MAX_NEXT_STEP_LENGTH = 300;
export const MAX_BLOCKER_LENGTH = 300;
export const MAX_LIST_ITEMS = 20;
export const MAX_LIST_ITEM_LENGTH = 300;
export const MAX_CHECKPOINT_LENGTH = 2000;
export const MAX_MESSAGE_LENGTH = 4000;
export const MAX_RECEIVED_IDS = 50;
/** Agents one message can name at once; more than this is what `all` is for. */
export const MAX_RECIPIENTS = 10;
export const MAX_TOPICS_PER_MESSAGE = 3;
/** Docs, files or commits one message points at; each at most `MAX_LIST_ITEM_LENGTH`. */
export const MAX_MESSAGE_REFERENCES = 10;
/** A topic key: two to six lowercase words joined by underscores, broad to narrow. */
export const TOPIC_KEY_PATTERN = /^[a-z0-9]+(_[a-z0-9]+){1,5}$/;
export const MAX_TOPIC_KEY_LENGTH = 48;
export const MIN_TOPIC_KEY_LENGTH = 3;
/** Existing topics suggested back when a message introduces a new one. */
export const MAX_SIMILAR_TOPICS = 5;
/** Unread messages a hook names in its one line; the rest are counted. */
export const HOOK_NOTICES_SHOWN = 3;
/**
 * The longest text a wake or a continued turn may be. It carries every message it names in full,
 * with no budget of its own (2026-10-29 user decision): a woken session then answers without a
 * read_messages call, and in four days each such call reread about 378K tokens of conversation to
 * take in about 1,400 characters. Claude Code moves hook text past 10,000 characters to a file and
 * shows only its first 2,000, so a message that would not fit goes by number instead.
 */
export const HOOK_TEXT_LIMIT = 10_000;
/** Idle wake: a session wakes only after this long without a prompt since its turn ended. */
export const WAKE_IDLE_MS = 60 * 1000;
export const WAKE_POLL_MS = 3 * 1000;
/**
 * One watch's life after a turn ends: until the session ends, at most a day (2026-10-26 user
 * decision; with an hour, messages that came later waited for the user). Shorter than a message's
 * life since 2026-10-29 (`MESSAGE_LIFETIME_MS`): a longer watch would need every hook re-registered.
 * Claude Code's registered hook timeout adds a minute so the watch ends on its own first.
 */
export const WAKE_WATCH_MS = 24 * 60 * 60 * 1000;
/**
 * Idle wake without a watch: a message to wake for that has waited this long, to an agent that has
 * not acted for as long, is delivered by the session's MCP server. A failed turn ends without the
 * Stop hook, so no watch starts (2026-10-27 user decision). A card no hook bound has no watch at
 * all and does not wait (2026-10-31).
 */
export const WAKE_FALLBACK_MS = 10 * 60 * 1000;
/** A watch shows itself every heartbeat; one silent for this long no longer counts as running. */
export const WAKE_WATCH_ALIVE_MS = 150 * 1000;
/** `wake-failures.log` past this size starts over, keeping one older file. */
export const WAKE_FAILURE_LOG_BYTES = 256 * 1024;
/** Node flags for the long-lived processes a client starts: a 1 MB young generation keeps an idle MCP server about 2 MB smaller (2026-10-26, 26.5 → 24.1 MB). */
export const NODE_FLAGS = ["--max-semi-space-size=1"];
export const MAX_REQUEST_ID_LENGTH = 100;

export const CHECK_IN_MAX_AGENTS = 3;
export const CHECK_IN_MAX_MESSAGES = 3;
export const CHECK_IN_MAX_CHARS = 1500;
export const CARD_FIELD_PREVIEW_LENGTH = 120;
export const MESSAGE_PREVIEW_LENGTH = 200;
export const READ_MESSAGES_DEFAULT_LIMIT = 5;
export const READ_MESSAGES_MAX_LIMIT = 10;
export const INSPECT_CHECKPOINT_DEFAULT_LIMIT = 3;
export const INSPECT_CHECKPOINT_MAX_LIMIT = 10;

export const STALE_CARD_MS = 60 * 60 * 1000;
export const OFFLINE_AFTER_MS = 3 * 60 * 1000;
/**
 * A session counts as ended once its bridge or host session has closed, or after this long
 * without a tool call, hook event or heartbeat. Ended sessions stay on record but drop out of
 * other agents' check_in and the board; any later call brings them back.
 */
export const ENDED_AFTER_MS = 30 * 60 * 1000;
/**
 * A message stays at most this long after it was sent (a post: after its last edit), read or not,
 * so a session that closed for the night and comes back still gets it. A day was where returning
 * sessions stopped losing messages in a simulation; two days leave a session away for a day room
 * to come back (2026-10-29 user decision). Still a fixed bound: what nobody handles goes.
 */
export const MESSAGE_LIFETIME_MS = 48 * 60 * 60 * 1000;
/** A message to agents goes this long after its last recipient read it; a question waits for its answer to be read too. */
export const READ_MESSAGE_GRACE_MS = 60 * 60 * 1000;
/** Posts to the whole room kept per sender: the newest ones. */
export const POSTS_PER_AGENT = 3;
/**
 * A message waits only on agents that called a concos tool or ran a hook this recently. A session
 * left open but idle keeps its bridge heartbeat, so it would otherwise be waited on forever.
 */
export const AWAIT_AFTER_MS = 30 * 60 * 1000;
/**
 * An agent card with no activity for this long is deleted with its checkpoints: its last
 * summary stays available for handoff that long, then it is residue.
 */
export const AGENT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * A session conversation this long is shown as costly on the board: every call rereads it, so a
 * wake or a step costs about a tenth of it in input tokens (2026-10-29: woken sessions averaged
 * 378K, a fresh one starts near 50K).
 */
export const CONTEXT_WARN_TOKENS = 200_000;
/** Checkpoints kept per agent; older ones are deleted, so one long session cannot grow without bound. */
export const CHECKPOINT_KEEP_PER_AGENT = 50;
/**
 * How long the newest concos backup of a client settings file stays; older backups of the file
 * go at once. Each is a full copy of the file, other MCP servers' secrets included.
 */
export const SETTINGS_BACKUP_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const HEARTBEAT_INTERVAL_MS = 60 * 1000;

export const AGENT_STATUSES = ["working", "waiting", "idle", "finished"] as const;
export type AgentStatus = typeof AGENT_STATUSES[number];

export const MESSAGE_KINDS = ["note", "question", "reply", "notice"] as const;
export type MessageKind = typeof MESSAGE_KINDS[number];

export const TASK_STATUSES = ["open", "waiting", "done"] as const;
export type TaskStatus = typeof TASK_STATUSES[number];

/** send_message `to` value addressing every active participant of the room. */
export const RECIPIENT_ALL = "all";

/** One shared waiting room per local user database; workspace paths identify projects. */
export const SHARED_ROOM = "main";

/** `concos mcp --shared`: the client, an app such as Claude Desktop, runs all its conversations over this one connection. */
export const SHARED_FLAG = "--shared";
/** The folder in the data directory that stands for the project of an app conversation without one; the console shows its name. */
export const SHARED_HOME_NAME = "Claude Desktop";

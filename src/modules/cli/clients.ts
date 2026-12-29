import { RoomError } from "../store/room-error";

/** MCP registration targets are independent of the legacy host-hook adapters. */
export const MCP_CLIENTS = [
    { id: "claude", label: "Claude Code", userMcp: ".claude.json", mcpFormat: "json" },
    // the folder depends on how the app was installed; setup finds it
    { id: "claude-desktop", label: "Claude Desktop", userMcp: "claude_desktop_config.json", mcpFormat: "json" },
    { id: "codex", label: "Codex CLI", userMcp: ".codex/config.toml", mcpFormat: "toml" },
    { id: "antigravity", label: "Antigravity CLI", userMcp: ".gemini/config/mcp_config.json", mcpFormat: "json" },
    { id: "cursor", label: "Cursor", userMcp: ".cursor/mcp.json", mcpFormat: "json" },
    { id: "copilot", label: "Copilot CLI", userMcp: ".copilot/mcp-config.json", mcpFormat: "json" },
    { id: "opencode", label: "OpenCode", userMcp: ".config/opencode/opencode.json", mcpFormat: "opencode" },
] as const;

/**
 * Clients whose hooks are exposed in registration and setup (Claude Code, Codex CLI,
 * Antigravity CLI, Cursor, OpenCode). The other clients keep their hook adapters for earlier registrations.
 */
export const HOOK_CLIENTS = ["claude", "codex", "antigravity", "cursor", "opencode"] as const;

export function getMcpClient(id: string) {
    const client = MCP_CLIENTS.find((entry) => entry.id == id);
    if(client == null) throw new RoomError(`--host must be one of ${MCP_CLIENTS.map((entry) => entry.id).join(", ")}`);
    return client;
}

# Concos 1.0.0 — Workspace Conventions, Docs (`librian`) & Secrets (`env-tweezers`) Integration Design

This document is the implementation contract for integrating workspace folder conventions, markdown documentation indexing (`docs` module, ported from `npm.librian`), and secret/environment management (`secrets` module, ported from `npm.env-tweezers`) into the `concos` single-server architecture for **`concos-mcp` 1.0.0**.

---

## 1. Goals & Architectural Invariants

1. **Workspace-centered model**: `concos` already tracks every agent, message, checkpoint, and task under a `workspace` (project root directory). Both `docs` and `secrets` modules attach to the session's workspace root so agents get scoped tools without global tool-list explosion.
2. **Formalized open-source workspace conventions**:
   - **Docs (`*.docs`)**:
     - Auto-detected sibling folder: `../<workspace-name>.docs`
     - Auto-detected direct child folders: `./*.docs` (sorted by name)
     - Optional user-managed per-workspace folders and global `sharedDocs` in `<dataDirectory>/settings.json`
     - Optional repository-shared override file `<workspace>/.concos.json` (strictly read-only metadata for docs folders/excludes/maxBytes; **never** expands secret boundaries)
   - **Secrets & Environment (`.creds`, `.env*`, config, key files)**:
     - Strictly bounded to the session's workspace root (`..` traversal and symlink escapes always rejected).
     - Official credential store convention: `.creds/*.md` (alias `.credentials/*.md`) using `## section` + `- label: \`value\`` syntax.
     - Supported formats: `dotenv` (`.env`, `.env.*`), `ini`, `npmrc`, `properties`, `credstore`, `json`/`jsonc`, `yaml`/`yml`, `opaque` (`*.pem`, `*.key`, `id_rsa`/`id_ed25519` etc.).
3. **Hard security invariants**:
   - **Zero-leak secrets**: Secret values NEVER enter SQLite (`room.db`), server logs, `EventBus`, WebSocket payloads, or AI conversation transcripts (except explicit `env_get`, which remains a last-resort tool).
   - **Docs/Secrets firewall**: Hidden dot-folders (`.creds`, `.credentials`, `.git`, etc.), `node_modules`, and symlinks are **always excluded** from `docs` scanning even if listed in `.concos.json` or settings.
   - **Default 0-TCP-port preserved**: When `settings.webUi.enabled == false`, `concos` opens 0 TCP ports at idle. If `env_set(source: "ask_user")` is called while Web UI is OFF, an ephemeral `127.0.0.1` fallback prompt listener opens on demand and closes immediately when all pending items finish.
   - **Agent non-interference**: `concos` operates strictly at the MCP/hook boundary.

---

## 2. Settings & Workspace Profile Schema

Extend `ConcosSettings` in `src/modules/server/contracts.ts` and `src/modules/server/settings.ts` (fully backward compatible with existing `{ webUi }` files):

```ts
export interface DocsFolderConfig {
    name: string;        // /^[a-z][a-z0-9_]{0,23}$/
    root: string;        // absolute path (or relative to workspace for workspace-scoped entries)
    exclude?: string[];  // folder/path names to skip
    maxBytes?: number;   // default 24 * 1024, min 1024
}

export interface WorkspaceProfile {
    /** Canonical workspace root path (normalized via comparePath on lookup). */
    workspacePath: string;
    /** Whether auto-detection of ../<name>.docs and ./*.docs is enabled (default true). */
    autoDetectDocs?: boolean;
    /** Extra docs folders registered for this workspace. */
    docs?: DocsFolderConfig[];
    /** Additional exclude patterns applied to auto-detected docs in this workspace. */
    docsExclude?: string[];
}

export interface ConcosSettings {
    webUi: {
        enabled: boolean;
        port: number;
    };
    modules: {
        docs: { enabled: boolean };     // default true
        secrets: { enabled: boolean };  // default true
    };
    workspaces: WorkspaceProfile[];     // default []
    sharedDocs: DocsFolderConfig[];     // default []
}
```

### Optional `<workspace>/.concos.json`

Read-only project override file (if present and valid JSON):

```json
{
  "docs": {
    "autoDetect": true,
    "folders": [
      { "name": "spec", "path": "./docs/spec", "exclude": ["archive"], "maxBytes": 24576 }
    ],
    "exclude": ["evidence", "tmp"]
  }
}
```

- Paths inside `.concos.json` resolve relative to the workspace root.
- Folders that are home directory, drive root, dot-prefixed secret folders (`.creds`, `.credentials`), or missing are ignored with a diagnostic note.
- `.concos.json` CANNOT configure secrets scope or relax path boundaries.

---

## 3. Session `cwd` Propagation

To scope `docs_*` and `env_*` tools accurately per MCP session:

1. `McpOpenInput` adds `cwd?: string | null`.
2. Node bridge (`src/modules/mcp/bridge.ts`) passes `cwd: process.cwd()` in `mcp.open`.
3. Rust native shim (`shim/src/mcp.rs`) passes `cwd` from `std::env::current_dir()` in `mcp.open`.
4. `McpRouter` stores `session.cwd` on `McpSessionEntry`. When a tool needs the workspace root, it resolves:
   1. Explicit `session.cwd` (if non-empty and exists)
   2. Otherwise the joined agent's `working_directory` from `RoomStore` (if joined in this session)
   3. Otherwise returns a clear `isError: true` message explaining that no workspace directory is attached to this session.

---

## 4. `docs` Module (`src/modules/workspace/` + `src/modules/docs/`)

### 4.1 Workspace Conventions (`src/modules/workspace/conventions.ts`)

Exports:
- `ResolvedDocsLibrary`: `{ name: string; root: string; source: "auto-sibling" | "auto-child" | "concos-json" | "workspace" | "shared"; exclude: string[]; maxBytes: number; available: boolean; fileCount?: number }`
- `WorkspaceInspection`:
  ```ts
  export interface WorkspaceInspection {
      workspacePath: string;
      projectName: string;
      hasConcosJson: boolean;
      concosJsonError: string | null;
      docs: ResolvedDocsLibrary[];
      secrets: {
          hasCredsDir: boolean;
          hasEnvFile: boolean;
          gitignoreWarnings: string[];
      };
  }
  ```
- `discoverWorkspaceDocs(workspacePath: string, settings: ConcosSettings): ResolvedDocsLibrary[]`
  - Resolution order (deduplicating by canonical realpath and ensuring unique library names via `defaultEntryName`):
    1. If `autoDetectDocs != false`:
       - Sibling `../<basename(workspacePath)>.docs` (if directory exists, not home/drive root) → source `"auto-sibling"`
       - Direct children `./*.docs` (directories only, sorted case-insensitively) → source `"auto-child"`
    2. `<workspace>/.concos.json` `docs.folders` → source `"concos-json"`
    3. Matching `WorkspaceProfile.docs` from `settings.workspaces` → source `"workspace"`
    4. `settings.sharedDocs` → source `"shared"`
  - Safety checks: reject home directory, drive root, `.creds`/`.credentials` directories, and symlinks to dot-secret folders.
- `inspectWorkspace(workspacePath: string, settings: ConcosSettings): WorkspaceInspection`
  - Checks `.creds/` / `.credentials/` presence, `.env` presence, and inspects `<workspace>/.gitignore` (if present, checks whether `.creds` / `.env` patterns are covered; reports actionable warnings if missing).

### 4.2 Docs Engine (`src/modules/docs/`)

Ported from `npm.librian/src/modules/docs/` and `src/modules/tools/` with zero external npm dependencies (uses Node built-in `node:sqlite`):
- `blocks.ts`, `block-diff.ts`, `history-store.ts`, `library.ts`, `parse.ts`, `reference.ts`
- `format.ts`, `since.ts`, `table-row.ts`, `list.ts`, `outline.ts`, `read.ts`, `search.ts`, `changes.ts`
- `workspace-docs.ts`: `WorkspaceDocsManager`
  - Caches opened `Library` + `HistoryStore` instances keyed by canonical folder path (`<dataDirectory>/docs-history/<hash>.db`), reused across all MCP sessions sharing the same docs folder!
  - `resolveForWorkspace(workspacePath: string, settings: ConcosSettings): OpenedWorkspaceDocs`
  - `checkFolder(root: string, exclude: string[])` (file count, total bytes, 3 largest files)
  - `close()` (closes all SQLite history handles on daemon shutdown)

### 4.3 Fixed 5 MCP Tools (`src/modules/docs/docs-tools.ts`)

Instead of cloning 7 tools per folder, `concos` registers **5 fixed tools** using concos's `ToolDefinition` + `checkArguments` (no `@modelcontextprotocol/sdk` or `zod`):

| Tool | Arguments | Behavior |
|---|---|---|
| `docs_list` | `library?: string`, `prefix?: string` | Lists markdown files with size and title. If `library` is omitted and the workspace has multiple libraries, lists all available libraries with file counts and sources (`auto-sibling`, `auto-child`, `workspace`, `shared`) plus summary; if 1 library, lists its files directly. |
| `docs_outline` | `ref: string`, `library?: string` | Shows headings of a file or section with line ranges and sizes. Supports `path`/`file` aliases for `ref`. |
| `docs_read` | `ref?: string`, `refs?: string[]`, `library?: string` | Reads file, section (`path#heading`), line range (`path:start-end`), or table row (`path#heading?row=key`). Supports `path`/`file` aliases for `ref`. |
| `docs_search` | `query: string`, `library?: string`, `prefix?: string`, `limit?: number`, `offset?: number` | Searches blocks matching all words/phrases across the selected library (or across all workspace libraries when `library` is omitted and multiple exist!). Supports `q` alias for `query`. |
| `docs_changes` | `since?: string`, `library?: string`, `prefix?: string`, `offset?: number` | Lists blocks added/changed/removed since session start or ISO 8601 `since`. |

Library selection helper:
- If `library` is provided: look up by exact `name` in resolved workspace libraries; if missing, return error listing available names.
- If `library` is omitted:
  - 0 libraries → return helpful message explaining `*.docs` convention & `concos` Settings.
  - 1 library → use it automatically.
  - >1 libraries → for `docs_list` show library index; for `docs_search` search across libraries with `[library]` headers (or require `library` for `docs_outline`/`docs_read`/`docs_changes` if ambiguous, unless only 1 library contains the referenced file!). Wait: auto-resolving a unique file match across workspace libraries for `docs_outline`/`docs_read` when `library` is omitted is extra ergonomic; if ambiguous across 2+ libraries, return error asking for `library`.

---

## 5. `secrets` Module (`src/modules/secrets/`)

Ported from `npm.env-tweezers/src/{policy,env,format,run,prompt,tools}` with only 1 added runtime dependency (`yaml` `^2.9.1`; `jsonc-parser` is already in `concos`).

### 5.1 Core Files
- `src/modules/secrets/policy.ts`: `PolicyError`, `isTargetFile`, `normalizeTargetPath`
- `src/modules/secrets/store.ts`: `EnvStore`, `StoreError`, `FileSummary`, `FileDiff`
- `src/modules/secrets/format/`: `adapter.ts`, `lines.ts`, `registry.ts`, `value-status.ts`, `dotenv/*`, `ini/index.ts`, `json/*`, `yaml/index.ts`, `credstore/index.ts`, `opaque/index.ts`
- `src/modules/secrets/run/`: `process.ts`, `redact.ts`, `references.ts`
- `src/modules/secrets/prompt/`: `browser.ts`, `listener.ts`, `page.ts` (used **only** as ephemeral fallback when Concos Web UI is disabled)

### 5.2 `SecretPromptHub` (`src/modules/secrets/prompt-hub.ts`)

Central per-daemon manager for `env_set(source: "ask_user")`:

```ts
export interface PendingSecretView {
    id: string;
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
}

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
```

Behavior:
1. `request(input)`:
   - Deduplicates by `(workspacePath, file, key)` (replaces older pending entry if re-requested).
   - Stores `onSubmit` callback in memory only (**never** persisted to disk or SQLite).
   - Emits `eventBus.emit("secrets")` so connected Web UI clients receive immediate notification.
   - Checks `isWebUiActive()`:
     - **If Concos Web UI is ON**:
       - Mode is `"web_ui"`. No extra port is opened.
       - If no WebSocket dashboard client is currently connected (`hasConnectedWebClients() == false`), opens the browser once via `openWebUi()` (using a one-time ticket to `#secrets`) if browser opener is enabled.
       - Returns `{ id, mode: "web_ui", opened, url }`.
     - **If Concos Web UI is OFF**:
       - Mode is `"ephemeral_fallback"`.
       - Delegates to `LocalUserInputPrompt` (ephemeral `127.0.0.1` listener, closes automatically as soon as queue becomes empty).
       - Note: Submitting via `SecretPromptHub.submit(id, value)` (e.g. from CLI UI or if Web UI is later turned on) ALSO works and resolves the same pending entry and cleans up the fallback listener when empty!
2. `submit(id, value)`:
   - Executes `entry.onSubmit(value)` directly onto the target file.
   - On failure: marks `entry.failed = true`, `entry.error = safeMessage` (never includes `value`), emits `eventBus.emit("secrets")`, throws/returns error.
   - On success:
     - Deletes pending entry from map.
     - Emits `eventBus.emit("secrets")`.
     - Invokes `onSaved(entry)` hook (wired in `daemon.ts`):
       - **Wake-on-Save**: If `entry.agentId != null`, sends a direct value-less notice to `entry.agentId` via `BoardService.sendMessage` (`kind: "notice"`, text: `Secret saved: ${entry.file} · ${entry.key} (written directly to file).`) which triggers `EventBus("messages")` → `WakeHub` automatically wakes Claude Code / Codex sessions!
     - If ephemeral fallback listener is running and pending queue is now empty, closes fallback listener.
3. `dismiss(id)`:
   - Removes pending entry, emits `eventBus.emit("secrets")`, closes ephemeral fallback if empty.
4. `listPending(): PendingSecretView[]`:
   - Returns safe metadata only (no callbacks, no values).
5. `close()`:
   - Clears pending map and closes any ephemeral fallback listener.

### 5.3 9 MCP Tools (`src/modules/secrets/secrets-tools.ts`)

Registered using concos's `ToolDefinition` + `checkArguments` (returning `ToolResult | Promise<ToolResult>`, matching `npm.env-tweezers` exact tool names and parameter shapes):
- `env_files` (`prefix?`)
- `env_list` (`file`)
- `env_get` (`file`, `key`, `reason`)
- `env_set` (`file`, `key`, `source: { generate: { bytes?, format? } } | { copy: { file, key } } | { ask_user: true } | { literal: string | number | boolean, as?: "string" | "number" | "boolean" }`, `after?`, `comment?`)
- `env_unset` (`file`, `key`)
- `env_rename` (`file`, `from`, `to`)
- `env_comment` (`file`, `key`, `comment`)
- `env_diff` (`left`, `right`)
- `env_run` (`file`, `command`, `args?`, `env?: Record<string, string>`, `stdin?`, `cwd?`, `timeoutMs?`) — async, redacts all secret values from stdout/stderr before returning!

---

## 6. Server, Web UI & CLI Control APIs

### 6.1 `BoardChangeKind` & WebSocket Events
- Add `"secrets"` and `"workspaces"` to `BoardChangeKind` (`"agents" | "messages" | "tasks" | "settings" | "secrets" | "workspaces"`).

### 6.2 HTTP Control APIs (`src/modules/web/api-routes.ts`)
All state-changing routes enforce `Host`, `Origin`, `HttpOnly; SameSite=Strict` session cookie, and `X-Concos-UI: 1` header:

| Method & Path | Request / Response |
|---|---|
| `GET /api/secrets/pending` | `{ items: PendingSecretView[] }` |
| `POST /api/secrets/submit` | Body `{ id: string, value: string }` → `{ saved: true, id: string, file: string, key: string, wokeAgentId: string \| null }` (value NEVER logged) |
| `POST /api/secrets/dismiss` | Body `{ id: string }` → `{ dismissed: true, id: string }` |
| `PATCH /api/settings/modules` | Body `{ docs?: boolean, secrets?: boolean }` → `{ settings: ConcosSettings }` |
| `GET /api/workspaces` | `{ workspaces: WorkspaceInspection[], sharedDocs: ResolvedDocsLibrary[] }` (includes active workspaces from `RoomStore` + configured profiles from `settings.json`) |
| `GET /api/workspaces/secret-files?workspacePath=` | `{ workspacePath: string, files: { path: string, kind: "env" \| "credentials" \| "key" \| "config" }[], otherConfigCount: number }` (root-relative paths only, never keys or values; refused for a folder that is not in the workspace list; JSON/YAML files are only counted) |
| `PUT /api/workspaces/docs` | Body `{ scope: "workspace" \| "shared", workspacePath?: string, name: string, root: string, exclude?: string[], maxBytes?: number }` → `{ settings: ConcosSettings, inspection?: WorkspaceInspection }` |
| `DELETE /api/workspaces/docs` | Body `{ scope: "workspace" \| "shared", workspacePath?: string, name: string }` → `{ settings: ConcosSettings }` |
| `POST /api/workspaces/docs/check` | Body `{ root: string, exclude?: string[] }` → `FolderCheck` |

### 6.3 Web UI (`src/web/index.html`, `styles.css`, `app.js`) — Option 2 Selected
- **Top header & live alert banner**:
  - Shows a highlighted `비밀 입력 대기 (N)` badge/banner whenever `pendingSecrets.length > 0` (updates live via WebSocket `"secrets"` event).
  - Clicking opens the **Secret Input Modal** directly inside the Web UI:
    - Displays each pending item's `projectName`, `agentName`, `file`, `key`.
    - Single-line uses `<input type="password" autocomplete="off" spellcheck="false">`; multi-line uses masked `<textarea>` (`-webkit-text-security` / hidden text with clear toggle option or submit-only).
    - Submit calls `POST /api/secrets/submit` with `X-Concos-UI: 1`, clears input immediately from DOM, shows saved toast (`저장 완료 · 에이전트에 알림 전송됨`), and closes/updates list.
    - Dismiss button calls `POST /api/secrets/dismiss`.
- **Settings tab extensions**:
  - **Modules section**: Toggle switches for `Docs (librian)` and `Secrets (env-tweezers)`.
- **Docs & env paths tab**: One card per workspace with its docs folders (path and the rule that attached it), the paths of its env and secret files grouped by folder, `.gitignore` warnings, plus Add/Remove docs folder form with folder Check preview.

### 6.4 CLI UI (`src/modules/cli/`)
- Main menu / settings adds:
  - **Workspaces & Modules** screen (`src/modules/cli/workspace-screen.ts`): toggle `docs` / `secrets` modules, inspect workspace conventions (`*.docs`, `.creds`, `.gitignore` warnings), add/remove docs folders.
  - Pending secrets indicator in board/menu + ability to enter a masked secret directly in terminal or open Web UI.

---

## 7. File Ownership Split (Zero-Conflict Parallel Work)

### Wave A (Parallel)
- **Worker 1 (`AK:A 개발01` · `dev/feature/workspace-docs`)**:
  - `src/modules/workspace/conventions.ts`
  - `src/modules/docs/**`
  - `tests/workspace-conventions.test.ts`, `tests/docs-module.test.ts`
- **Worker 2 (`AK:A 개발02` · `dev/feature/workspace-secrets`)**:
  - `src/modules/secrets/**`
  - `tests/secrets-module.test.ts`, `tests/secret-prompt-hub.test.ts`
- **No overlap**: Neither worker edits `package.json`, `src/modules/server/*`, `src/modules/web/*`, `src/modules/cli/*`, `src/web/*`, or `shim/*`.

### Integration (Master on `dev/main` after Wave A merges)
- `src/modules/server/{contracts,settings,mcp-router,board-service,daemon}.ts`
- `src/modules/mcp/bridge.ts`, `shim/src/mcp.rs` + rebuild `concos-shim.exe`
- `src/modules/web/{api-routes,types,http-server}.ts`

### Wave B (Parallel)
- **Worker 1 (`AK:A 개발01` · `dev/feature/cli-workspaces`)**: `src/modules/cli/workspace-screen.ts`, `src/modules/cli/menu.ts`, CLI tests.
- **Worker 2 (`AK:A 개발02` · `dev/feature/web-secrets-workspaces`)**: `src/web/{index.html,styles.css,app.js}`, Web UI tests.

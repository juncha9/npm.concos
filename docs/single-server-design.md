# concos 단일 서버 전환 및 선택형 웹 UI 설계

상태: 1A·1B·1C·1D 전체 구현 및 `dev/main` 통합·검증 완료 · 2026-12-19 (Task `#122`, 목표 릴리스 버전 `1.0.0`). `cargo test` 6/6, `tsc --noEmit` 0 오류, Vitest 25개 파일 643/643 통과. 실물 `shim/target/release/concos-shim.exe` 282 KB(288,768 B), 실행 중 Windows 전용 메모리 0.65 MB(Working Set 4.00 MB) 실측 완료. `1.0.0` 버전 커밋·`main` 병합·배포는 사용자 지시 대기.

## 1. 배경과 확정 원칙

### 1.1 실측 근거 (2026-12-19, Windows 로컬)

`concos.db` 크기가 **1.23 MB**(WAL 3.98 MB)인 상태에서 22개 Node.js 프로세스가 **전용 메모리(Private) 802.1 MB / 상주 메모리(WorkingSet) 1,452.3 MB**를 점유했다.

| 역할 | 프로세스 수 | 전용 메모리 합 (Private) | 개당 평균 | 상주 메모리 합 (WorkingSet) | 비고 |
| --- | ---: | ---: | ---: | ---: | --- |
| `mcp-bridge` (`cli.js mcp`) | 18 | 505.0 MB (63.0%) | 28.1 MB | 1,088.6 MB | `--max-semi-space-size=1` 적용 |
| `board-ui` (`cli.js`) | 1 | 213.6 MB (26.6%) | 213.6 MB | 189.1 MB | 47.9시간 실행, 1초 SQLite 폴링 |
| `hook-watch` (`hook watch`) | 3 | 83.5 MB (10.4%) | 27.8 MB | 174.6 MB | Claude `asyncRewake`, 대기 세션 수에 비례 |
| **합계** | **22** | **802.1 MB** | — | **1,452.3 MB** | |

### 1.2 사용자 확정 원칙

1. **에이전트 비개입**: 각 AI 에이전트(Claude Code, Codex CLI, Antigravity CLI, Cursor, Copilot CLI)의 내부 실행 루프나 작동 방식에는 개입하지 않는다. `concos`는 외부 MCP·훅 경계면에서만 상태를 공유하고 조율한다.
2. **포트 없는 기본 구조 (안 B)**: 단일 서버(`concos-server`) 1개가 SQLite(`concos.db`)와 이벤트 버스를 독점 소유한다. 기본 상태에서는 TCP 포트를 전혀 열지 않고, OS 사용자 권한으로 격리되는 **Named Pipe(Windows) / Unix Domain Socket(macOS·Linux)**만 연다.
3. **깨우기 신뢰성 우선**:
   - Claude Code의 `asyncRewake`(종료 코드 `2` + `stderr` 1줄) 계약을 그대로 유지하되, SQLite 폴링을 없애고 단일 서버가 메시지 도착 즉시 IPC 응답으로 깨운다.
   - Codex CLI의 `codex queue`는 단일 서버가 이벤트 발생 즉시 직접 호출한다. 64 MB PowerShell 런처와 detached Node `watch` 프로세스를 제거한다.
4. **기본 CLI UI + 설정 선택형 웹 UI**:
   - 기본 UI는 기존 터미널 CLI 보드(`concos` / `concos ui`)를 유지한다. 단, SQLite 1초 직접 폴링 대신 단일 서버의 IPC 이벤트 스트림을 구독하도록 바꾸고 48시간 실행 시 213.6 MB 누적 원인도 함께 제거한다.
   - 웹 UI는 사용자 설정(`webUi.enabled`)에서 켤 때만(opt-in) `127.0.0.1` HTTP + WebSocket 리스너를 띄운다.

## 2. 전체 아키텍처와 이중 보안 경계

```text
[에이전트·CLI 경로 — TCP 포트 0개, OS 사용자 ACL로만 격리]

  Claude / Codex / AGY / Cursor / Copilot
       │ stdio (기존 등록 구조 유지)
       ▼
  concos-shim (1A: Node 폴백 / 1C: ~1.5 MB 네이티브) ──┐
  Claude asyncRewake 대기자 ───────────────────────────┼──► Named Pipe / Unix Socket
  일반 훅 / CLI 명령 (status, say, tool) ──────────────┤              │
  CLI 보드 UI (기본 UI, 이벤트 구독) ──────────────────┘              ▼
                                                           ┌─────────────────────────────┐
                                                           │   concos-server (단일 1개)   │──► concos.db (SQLite)
                                                           │   · RoomStore 독점 소유      │
                                                           │   · MCP 세션 라우터          │
                                                           │   · 실시간 이벤트 버스       │
                                                           │   · Wake Hub (Codex 직접 ·   │
                                                           │     Claude 즉시 푸시)        │
                                                           └──────────────┬──────────────┘
                                                                          │ settings.webUi.enabled === true 일 때만
                                                                          ▼
                                                           [선택형 웹 UI — 127.0.0.1 HTTP + WebSocket]
                                                            · 파이프 발급 1회용 티켓 → HttpOnly 쿠키
                                                            · Host / Origin / X-Concos-UI 검증
                                                            · MCP·훅·깨우기는 HTTP에 노출 금지
```

## 3. IPC 전송 계층과 프로토콜 계약

### 3.1 엔드포인트 경로 (`resolveIpcEndpoint(dataDirectory)`)

같은 `CONCOS_HOME`(또는 기본 데이터 디렉터리)을 쓰는 프로세스끼리만 같은 서버에 연결되도록 데이터 디렉터리 경로에서 엔드포인트를 결정론적으로 파생한다. 이렇게 하면 테스트용 임시 `CONCOS_HOME`이 실사용 서버와 절대 충돌하지 않는다.

- **Windows**: `\\.\pipe\concos-${sha256(normalizedDataDir).slice(0, 16)}`
  - `normalizedDataDir`: `path.resolve(dataDirectory).toLowerCase()` (Windows 대소문자 무시)
- **macOS / Linux**: `path.join(dataDirectory, "concos.sock")`
  - 디렉터리 권한 `0o700`, 소켓 생성 직후 `fs.chmodSync(sockPath, 0o600)`.
  - 시작 시 소켓 파일이 이미 있으면 연결을 한 번 시도한다. 응답이 오면 이미 서버가 살아 있는 것으로 판단하고 종료하며, `ECONNREFUSED` 등 연결 불가일 때만 stale 소켓을 삭제하고 바인딩한다.

### 3.2 프레이밍

- 전송 형식: UTF-8 **NDJSON** (줄바꿈 `\n`으로 구분된 JSON 객체 1개).
- 단일 프레임 최대 길이: **2 MiB** (초과 시 연결 종료 및 오류 로그).
- 요청 / 응답 / 푸시 Envelope:

```ts
export interface IpcRequest {
    id: string;
    type: IpcRequestType;
    payload?: unknown;
}

export interface IpcResponse {
    id: string;
    ok: boolean;
    result?: unknown;
    error?: { code: string; message: string };
}

export interface IpcPush {
    type: "push";
    channel: "board" | "mcp";
    event: unknown;
}
```

### 3.3 요청 타입 목록

| `type` | `payload` | `result` | 비고 |
| --- | --- | --- | --- |
| `server.ping` | 없음 | `ServerInfo` | 생존·버전·웹 UI 주소 확인 |
| `server.shutdown` | 없음 | `{ stopping: true }` | 정상 종료 요청 |
| `server.reload_settings` | 없음 | `{ settings: ConcosSettings; webUiUrl: string | null }` | 설정 재로딩 및 웹 리스너 on/off 반영 |
| `mcp.open` | `{ clientPid?: number; initializeParams?: Record<string, unknown>; resumeSessionId?: string }` | `{ sessionId: string }` | MCP 세션 등록/복원 |
| `mcp.request` | `{ sessionId: string; line: string }` | `{ responses: string[] }` | JSON-RPC 2.0 1줄 처리 (알림은 `[]`) |
| `mcp.close` | `{ sessionId: string }` | `{ closed: true }` | 클라이언트 stdin 종료 시 세션 정리 |
| `hook.event` | `{ host: string; kind: HookEventKind; raw: unknown; clientPid?: number }` | `{ output: Record<string, unknown>; continueReason?: string }` | 동기 훅 처리 |
| `wake.wait` | `{ host: string; raw: unknown; clientPid?: number; idleMs?: number; watchMs?: number; waitedMs?: number }` | `{ action: "wake"; text: string } \| { action: "stop" }` | 장기 대기; 서버가 메시지 도착 즉시 응답 반환 |
| `board.subscribe` | 없음 | `{ subscribed: true }` | 변경 시 `IpcPush(channel: "board")` 수신 |
| `board.unsubscribe` | 없음 | `{ subscribed: false }` | 구독 해제 |
| `board.call` | `{ action: BoardActionName; params?: unknown }` | 액션별 반환값 | `WebBoardBackend`와 동일 도메인 액션 |
| `web.issue_ticket` | 없음 | `{ ticket: string; url: string; expiresAt: string }` | 30초 1회용 티켓 발급 (`WEB_UI_DISABLED` 오류 가능) |

## 4. 서버 수명주기, 깨우기, CLI 보드 개선

### 4.1 자동 기동과 중복 방지

- 클라이언트(`ipc-client.ts`)가 `resolveIpcEndpoint(dataDirectory)`에 연결을 시도해 `ENOENT` / `ECONNREFUSED`를 받으면:
  1. `<dataDir>/server.lock`을 `wx`(배타 생성)로 시도한다. 이미 존재하고 안의 PID가 살아 있으면 락을 잡은 쪽이 서버를 띄울 때까지 대기한다. PID가 죽어 있으면 stale 락을 교체한다.
  2. `node --max-semi-space-size=1 <cli.js> server run`을 `detached: true`, `stdio: "ignore"`, `windowsHide: true`로 실행하고 `unref()`한다.
  3. 최대 5초 동안 짧은 지수 백오프(30 ms → 50 ms → 100 ms → 200 ms)로 파이프 연결을 재시도한다.
- `<dataDir>/server.pid`에 `{ pid, version, startedAt, endpoint }` JSON을 기록하고 정상 종료 시 정리한다.
- CLI 관리 명령: `concos server start | stop | status | restart | run`.

### 4.2 서버 재시작 시 MCP 세션 무중단 복구

- 브리지/심은 클라이언트와의 `stdin`/`stdout` 파이프를 유지한 채, `concos-server` 파이프가 끊기면 서버를 재연결(필요 시 자동 기동)하고 마지막 `initializeParams`와 `sessionId`로 `mcp.open`을 다시 호출한 뒤 미응답 요청을 재전송한다.
- 서버의 `mcp-router.ts`는 `sessionId`별 `ToolSession`(`lastHandle`, `joinedAgentIds`, `agentsToldToRecord`, `instructionsUpdate`)을 유지하며, 재연결 시 기존 `sessionId`가 없으면 새 세션을 열고 클라이언트의 다음 도구 호출에 기존 핸들을 그대로 받아들인다.

#### 새 버전 설치 후 서버 자동 교체

- 서버는 60초마다 자기 CLI가 있는 패키지의 `package.json` 버전을 읽는다(`self-replace.ts`). 자신보다 높은 버전이면 `ServerInfo.newerVersion`에 넣고 웹 화면에 알린다.
- 두 번째 확인부터 아래 조건이 모두 맞으면 새 서버를 띄우고 자신은 종료한다. 설치 도중의 파일로 재시작하지 않으려고 한 번 더 기다린다.
  - 응답하지 않은 요청, 응답을 기다리는 비밀값 입력, 진행 중인 깨우기가 없다.
  - 열린 `wake.wait`가 모두 다시 연결하는 대기다. 요청에 `waitedMs`가 있으면 그런 대기다.
  - `node cli.js --version`이 그 버전을 출력한다.
- 재시작(`server.shutdown { restarting: true }`)에서는 `wake.wait`에 답하지 않고 연결만 끊는다. 클라이언트는 새 서버에 연결해 지금까지 기다린 시간을 `waitedMs`로 보내고 이어서 기다린다. `server stop`에서는 `{ action: "stop" }`으로 답해 대기를 끝낸다.
- 웹 로그인 세션은 SHA-256 해시로 `<dataDir>/web-sessions.json`에 남기고, 새 서버가 60초 안에 한 번만 읽은 뒤 지운다.

### 4.3 Wake Hub (깨우기 신뢰성)

- **이벤트 주도 깨우기**: `RoomStore`에 새 메시지 저장·수정·`wakeAll`이 일어나면 `EventBus`가 즉시 `WakeHub`에 알린다.
- **Claude Code (`asyncRewake`)**:
  - `concos hook watch --host claude`는 `wake.wait` 요청을 파이프에 걸고 대기한다.
  - `WakeHub`는 대상 `agentId`에 새 깨우기 대상 메시지가 도착하면 `idleMs` 경과를 확인한 즉시 `{ action: "wake", text }`를 응답한다.
  - 훅 프로세스는 `text`를 `stderr`에 1줄 출력하고 종료 코드 `2`로 종료한다(기존 `claude.ts` 계약 100% 유지).
  - 같은 세션의 새 `wake.wait`나 `prompt`/`session-end` 훅이 들어오면 이전 `wake.wait`에 즉시 `{ action: "stop" }`을 돌려주어 구 대기를 종료한다.
  - 대기 중 `keepAlive`는 서버 내부 타이머가 직접 갱신한다(별도 DB 폴링 0회).
- **Codex CLI (`codex queue`)**:
  - `handler.ts`의 `startDetachedWatch`(64 MB PowerShell 런처 + detached Node 프로세스)를 제거한다.
  - 서버의 `WakeHub`가 Codex 세션(`host = "codex"` 또는 `mcp_host = "codex"`)에 깨울 메시지가 생기면 `idleMs` 뒤 서버 프로세스 안에서 직접 `codex.deliverWake`를 호출한다.

### 4.4 CLI 보드 UI 메모리 개선

- `room-board.ts`가 SQLite를 직접 열어 1초마다 `getRoomOverview`를 호출하는 경로를 단일 서버의 `board.subscribe` + `board.call`로 전환한다.
- 이벤트가 없을 때는 DB 재조회와 전체 렌더를 건너뛰고, 경과 시간 표시(`1m ago` 등)만 저비용으로 갱신하며, 장시간(48시간+) 실행 시 메모리 누적 지점을 점검해 수정한다.

## 5. 설정 파일 계약 (`<dataDir>/settings.json`)

```ts
export interface ConcosSettings {
    webUi: {
        /** 기본값 false: TCP 포트를 열지 않는다. */
        enabled: boolean;
        /** 기본값 0: 127.0.0.1의 임시 포트 자동 할당. 1024~65535 지정 시 고정 포트. */
        port: number;
    };
}

export const DEFAULT_SETTINGS: ConcosSettings = {
    webUi: { enabled: false, port: 0 },
};
```

- 파일 경로: `path.join(dataDirectory, "settings.json")`.
- 저장 규칙: 임시 파일 작성 후 원자적 `renameSync`, POSIX에서 `0o600` 권한. 파싱 오류나 미존재 시 `DEFAULT_SETTINGS`를 반환하되, 손상된 기존 파일을 자동으로 덮어쓰지 않고 오류를 기록한다.

## 6. 선택형 웹 UI 및 4중 보안 명세

### 6.1 4중 보안 규칙 (필수 검증 대상)

1. **루프백 전용 바인딩**: `settings.webUi.enabled === true`일 때만 `http.createServer`를 `127.0.0.1`에 바인딩한다. `0.0.0.0` 또는 `::` 바인딩을 금지한다.
2. **1회용 부트스트랩 티켓 → 세션 쿠키**:
   - 티켓은 오직 Named Pipe / Unix Socket의 `web.issue_ticket`으로만 생성한다(`randomBytes(32).toString("hex")`, TTL 30초, 최대 보관 20개).
   - `GET /auth?ticket=<hex>`: `crypto.timingSafeEqual`로 검증 후 즉시 Map에서 삭제(1회용). 성공 시 `randomBytes(32).toString("hex")` 세션 ID를 서버 메모리에 저장하고 `Set-Cookie: concos_sid=<sid>; HttpOnly; SameSite=Strict; Path=/` 헤더와 함께 `302 /`로 리다이렉트한다. 실패 시 `401 Unauthorized`.
   - `/auth`와 `/healthz`(불필요 시 미제공)를 제외한 모든 `/api/*` 및 `/ws` 요청은 유효한 `concos_sid` 쿠키가 없으면 `401 Unauthorized`(WS는 401 후 소켓 종료)를 반환한다.
   - `GET /`(정적 UI)는 쿠키가 없으면 "터미널에서 `concos web` 또는 `concos` 메뉴로 열어 주세요" 안내 페이지를 `401` 상태로 보여 주며, 방 데이터는 일절 노출하지 않는다.
3. **DNS Rebinding · CSRF · CSWSH 차단**:
   - 모든 HTTP 요청과 WebSocket 업그레이드에서 `Host` 헤더가 정확히 `127.0.0.1:<실제포트>` 또는 `localhost:<실제포트>`인지 검증하고, 아니면 `403 Forbidden`으로 거부한다.
   - 모든 상태 변경 요청(`POST`, `PATCH`, `DELETE`)과 WebSocket 업그레이드에서 `Origin` 헤더가 정확히 `http://127.0.0.1:<실제포트>` 또는 `http://localhost:<실제포트>`인지 검증한다.
   - 모든 상태 변경 요청(`POST`, `PATCH`, `DELETE`)은 추가로 커스텀 헤더 `X-Concos-UI: 1`을 요구한다.
4. **보안 응답 헤더 & 경로 분리**:
   - 모든 응답에 `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`를 설정한다.
   - HTML 응답에 `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://127.0.0.1:<실제포트> ws://localhost:<실제포트>; frame-ancestors 'none'`을 설정한다.
   - MCP 도구 호출, 훅 수신, 티켓 발급 경로는 HTTP 서버에 일절 등록하지 않는다.

### 6.2 공유 백엔드 계약 (`WebBoardBackend`)

`1A`의 `board-service.ts`가 구현하고 `1B`의 `src/modules/web/`이 주입받아 사용하는 인터페이스다. 타입 시그니처를 정확히 일치시킨다.

```ts
export interface ServerInfo {
    version: string;
    pid: number;
    startedAt: string;
    dataDirectory: string;
    ipcEndpoint: string;
    webUi: { enabled: boolean; url: string | null };
}

export type BoardChangeKind = "agents" | "messages" | "tasks" | "settings";

export interface BoardChangeEvent {
    seq: number;
    kind: BoardChangeKind;
    at: string;
}

export interface WebBoardBackend {
    getServerInfo(): ServerInfo;
    getOverview(messageLimit?: number): {
        agents: RoomOverviewAgent[];
        messages: RoomOverviewMessage[];
        message_count: number;
        tasks: BoardTask[];
        activity: { events_per_minute: number[]; active_agent_count: number };
        unread_for_person: number;
    };
    getAgentDetail(agentId: string): {
        agent: RoomOverviewAgent;
        pending: PendingMessage[];
        checkpoints: { id: number; body: string; created_at: string; workspace_path: string | null }[];
    } | null;
    getMessageDetail(messageId: number): RoomOverviewMessage | null;
    searchMessages(input: { query?: string; topic?: string; sender?: string; limit?: number }): MessageSearchResult;
    getTaskDetail(taskId: number, progressLimit?: number, beforeEntryId?: number | null): TaskDetail;
    editAgentName(agentId: string, displayName: string): { changed: boolean };
    editAgentRole(agentId: string, role: string): { updated: true };
    sendMessage(input: { to: string[] | "all"; text: string; kind?: MessageKind; topics?: string[]; replyTo?: number | null }): { id: number };
    deleteMessage(messageId: number): { removed: number[] };
    deleteReadMessages(): { removed: number };
    askTidyNotices(): { sent: number };
    retireAgent(agentId: string): { moved_to: string | null };
    retireFlagged(): { retired: number };
    deleteEndedAgent(agentId: string): { removed: number; kept: number };
    clearEndedAgents(): { removed: number; kept: number };
    updateTaskStatus(taskId: number, status: TaskStatus, waitingOn?: string | null): TaskSummary;
    deleteTask(taskId: number): { deleted: number; title: string };
    wakeAll(): { queued: number; noted: number; failed: number };
    subscribe(listener: (event: BoardChangeEvent) => void): () => void;
}
```

### 6.3 웹 HTTP API 및 WebSocket 엔드포인트

| 메서드 및 경로 | 설명 |
| --- | --- |
| `GET /auth?ticket=<hex>` | 1회용 티켓 검증 → `concos_sid` 쿠키 설정 → `302 /` |
| `GET /` 및 `GET /assets/*` | 정적 웹 UI 파일 서빙 (`dist/web/`) |
| `GET /api/server` | `getServerInfo()` |
| `GET /api/overview?messageLimit=50` | `getOverview()` |
| `GET /api/agents/:id` | `getAgentDetail(id)` |
| `PATCH /api/agents/:id/name` | `{ displayName: string }` → `editAgentName` |
| `PATCH /api/agents/:id/role` | `{ role: string }` → `editAgentRole` |
| `POST /api/agents/:id/takedown` | `retireAgent(id)` |
| `POST /api/agents/takedown-flagged` | `retireFlagged()` |
| `DELETE /api/agents/:id/ended` | `deleteEndedAgent(id)` |
| `DELETE /api/agents/ended` | `clearEndedAgents()` |
| `GET /api/messages/:id` | `getMessageDetail(id)` |
| `GET /api/messages/search?query=&topic=&sender=&limit=` | `searchMessages(...)` |
| `POST /api/agents/:id/messages` | `{ text }` → `messageAgent`; one agent at a time |
| `POST /api/messages` | 403: writing to several agents or the whole room stays in the CLI |
| `DELETE /api/messages/:id` | `deleteMessage(id)` |
| `POST /api/messages/delete-read` | `deleteReadMessages()` |
| `POST /api/messages/tidy-notices` | 403, as above |
| `GET /api/tasks/:id?progressLimit=10&beforeEntryId=` | `getTaskDetail(...)` |
| `GET /api/tasks/finished?since=` | `finishedTasks(since)`; done tasks closed since then, newest first |
| `PATCH /api/tasks/:id/status` | `{ status, waitingOn? }` → `updateTaskStatus` |
| `DELETE /api/tasks/:id` | `deleteTask(id)` |
| `POST /api/wake/all` | `wakeAll()` |
| `WS /ws` | 인증된 클라이언트에게 `BoardChangeEvent` JSON 푸시 (외부 WS 라이브러리 없이 Node 내장 HTTP `upgrade` + RFC 6455 프레임 구현으로 런타임 의존성 0 유지) |

### 6.4 웹 UI 기능 범위 및 번들 규칙

- **런타임 의존성 0 추가**: `package.json`의 `dependencies`에 무거운 웹 서버·프레임워크를 추가하지 않는다. 프론트엔드는 가벼운 TypeScript + CSS SPA로 작성해 빌드 시 `dist/web/`(또는 인라인 정적 번들)에 출력하고, 서버의 `node:http`가 직접 서빙한다.
- **화면 구성**:
  - 상단 상태 바(blocked/working/waiting/idle 카운트 + 30분 활동 미니 차트 + 경고/편집 겹침 배너 + 테마 토글 + WebSocket 연결 표시).
  - **Agents** 탭(프로젝트별 그룹, 이름·역할·상태·블로커 경과·작업·다음 단계·최근 폴더, 클릭 시 상세 드로어에서 인라인 Name/Role 편집, 대기 메시지 열람, 체크포인트·컨텍스트 크기 확인, 메시지 보내기·카드 내리기).
  - **Tasks** 탭(프로젝트별 In work / Waiting / Done, 참여 중인 세션 표시, 상세 보기, 완료/재오픈/삭제).
  - **Messages** 탭(Notices / 직접 메시지 구분, 발신자 그룹, 즉시 검색, 전문 보기, 새 메시지/답장 작성 폼, 읽은 메시지 일괄 삭제, 공지 정리 요청).
  - WebSocket 이벤트 수신 시 자동 갱신(재연결 백오프 포함).

## 7. 병렬 구현 분담과 병합 순서

두 작업자가 같은 저장소를 동시에 편집하므로 별도 git worktree와 브랜치에서 작업한다. 파일 소유권을 완전히 분리해 충돌 없이 병합한다.

| 항목 | 1A — `AK:A 개발01` (`agt_6fa4669a3b`) | 1B — `AK:A 개발02` (`agt_7386064891`) |
| --- | --- | --- |
| **worktree 경로** | `C:\projects\me\npm.concos-wt-server` | `C:\projects\me\npm.concos-wt-webui` |
| **브랜치** | `dev/feature/single-server-core` | `dev/feature/opt-in-web-ui` |
| **소유 파일** | `src/modules/server/*`, `src/modules/mcp/bridge.ts`, `src/modules/hooks/handler.ts`, `src/modules/hooks/watch.ts`, `src/modules/cli/room-board.ts`, `src/cli.ts`, `tests/single-server*.test.ts`, `tests/ipc-wake.test.ts` | `src/modules/web/*`, `src/web/*`, `tests/web-security.test.ts`, `tests/web-api.test.ts`, `tests/web-ws.test.ts` |
| **수정 금지 영역** | `src/modules/web/*`, `src/web/*` | `src/modules/server/*`, `src/modules/mcp/*`, `src/modules/hooks/*`, `src/modules/cli/*`, `src/cli.ts`, `tsup.config.ts` (빌드 스크립트 연동안만 주석/문서로 명시하거나 별도 스크립트 `scripts/build-web.mjs` 제공) |
| **인수 기준** | `npm run typecheck`, `npm test` 통과 + 단일 서버 자동 기동·IPC MCP 호출·서버 재시작 무중단 재연결·Claude `wake.wait` 즉시 푸시·Codex 서버 직접 깨우기·CLI 보드 이벤트 구독 테스트 통과 | `npm run typecheck`, `npm test` 통과 + 4중 보안 테스트(127.0.0.1 바인딩, 1회용 티켓 소멸·만료, HttpOnly/SameSite 쿠키, 미인증 401, Host DNS Rebinding 거부, Origin CSRF/CSWSH 거부, `X-Concos-UI` 검증) + 전 API/WS 동작 테스트 + 정적 웹 UI 빌드 검증 |
| **통합 순서** | 1A 먼저 `dev/main` 병합 → 1B 병합 → 1C에서 `daemon.ts` ↔ `web` 연결 + `menu.ts` 웹 UI 설정 토글(`concos web`) + 초경량 네이티브 심(`concos-shim`) 착수 |

## 8. 1D — Rust 초경량 네이티브 심(`concos-shim`) 및 패키징 계약 (2026-12-19 사용자 확정)

세션당 Node.js 브리지·감시 프로세스(~28 MB/개)를 **1~2 MB 수준 네이티브 바이너리**로 대체하기 위해 Rust 기반 `concos-shim`을 도입한다. 네이티브 바이너리가 없는 환경이나 `CONCOS_NO_NATIVE_SHIM=1`에서는 기존 Node.js 경로(`node --max-semi-space-size=1 dist/cli.js`)로 자동 폴백한다.

### 8.1 설계 원칙 (초경량 우선)

- **비동기 런타임(Tokio 등) 미사용**: Rust 표준 라이브러리(`std::thread`, `std::io`, Win32 Named Pipe / POSIX `UnixStream`)와 최소 크레이트(`serde`, `serde_json`, `sha2`, Windows FFI)만 사용해 전용 메모리 **1~3 MB**, 기동 수 ms를 목표로 한다.
- 릴리스 프로필: `opt-level = "z"`, `lto = true`, `codegen-units = 1`, `panic = "abort"`, `strip = true`.
- 크레이트 경로: `shim/` (`Cargo.toml`, 바이너리 이름 `concos-shim`, Windows에서는 `concos-shim.exe`).

### 8.2 경로·엔드포인트·자동 기동 계약 (Node 서버와 100% 동일)

1. **데이터 디렉터리 (`resolveDataDirectory`)**:
   - `CONCOS_HOME` 환경변수가 비어 있지 않으면 `path.resolve(CONCOS_HOME)`.
   - Windows: `%LOCALAPPDATA%\concos` (없으면 `%USERPROFILE%\AppData\Local\concos`).
   - macOS: `$HOME/Library/Application Support/concos`.
   - Linux: `$XDG_STATE_HOME/concos` (없으면 `$HOME/.local/state/concos`). `/mnt/` 하위는 거부.
2. **IPC 엔드포인트 (`resolveIpcEndpoint`)**:
   - Windows: `\\.\pipe\concos-${sha256(normalizedDataDir).slice(0, 16)}` (`normalizedDataDir`는 절대 경로 정규화 후 소문자, Node `path.resolve(dataDirectory).toLowerCase()`와 바이트 단위 일치).
   - macOS / Linux: `<dataDirectory>/concos.sock`.
3. **서버 자동 기동용 런타임 위치 (`<dataDirectory>/runtime.json`)**:
   - `concos setup`과 `concos-server` 기동 시 `<dataDirectory>/runtime.json`에 `{ "nodePath": "<node 절대경로>", "cliPath": "<dist/cli.js 절대경로>" }`를 기록한다.
   - `concos-shim`이 서버를 자동 기동할 때 탐색 순서:
     1) 환경변수 `CONCOS_NODE` / `CONCOS_CLI_JS`
     2) `<dataDirectory>/runtime.json`
     3) 실행 파일 기준 상대 경로(`../dist/cli.js` 또는 `../../dist/cli.js`) + PATH의 `node`
   - `<dataDirectory>/server.lock` 배타 생성 규칙은 §4.1과 동일하며, `node --max-semi-space-size=1 <cliPath> server run`을 Windows에서는 `CREATE_NO_WINDOW | DETACHED_PROCESS`로, POSIX에서는 detached(`setsid`)로 띄우고 최대 5초 백오프 재연결한다.

### 8.3 `concos-shim` 명령 계약

| 명령 | 동작 |
| --- | --- |
| `concos-shim mcp [--room <ignored>]` | 서버 연결(미기동 시 자동 기동) → `mcp.open` → `stdin` JSON-RPC 1줄씩 `mcp.request` 전달 및 응답 `stdout` 출력. 서버 파이프 끊김 시 `stdin`/`stdout`을 유지한 채 재연결·`mcp.open(resumeSessionId, initializeParams, lastHandle, joinedAgentIds, toldToRecord)` 복구 후 미응답 요청 재시도. `stdin` EOF 시 `mcp.close` 후 즉시 종료(`0`). |
| `concos-shim hook <kind> --host <host>` | `stdin`에서 최대 1 MiB JSON 읽기(2초 타임아웃) → 실패·오류 시 `{}\n` 출력 후 종료 코드 `0`. 정상 시 서버에 `hook.event` 전송 → `result.output` JSON 1줄을 `stdout`에 출력 후 종료 코드 `0`. (`kind`: `session-start`, `prompt`, `file-edited`, `turn-end`, `session-end`). |
| `concos-shim hook watch --host <host>` | `stdin` JSON 읽기. `host == "claude"`일 때 서버에 `wake.wait` 장기 요청 → `{ action: "wake", text }` 수신 시 `stderr`에 `text\n`만 출력하고 **종료 코드 `2`** 반환; `{ action: "stop" }` 또는 오류 시 조용히 **종료 코드 `0`**. `host == "codex"`는 서버 직접 깨우기를 쓰므로 `{}\n` 출력 후 즉시 종료(`0`). |
| `concos-shim --version` | `concos-shim <version> (<os>-<arch>)` 출력 후 종료(`0`). |

### 8.4 OS별 `optionalDependencies` 패키징 및 `setup.ts` 등록

- npm 선택 패키지는 `concos-mcp-shim` 하나다(본체 `package.json`의 `optionalDependencies`로 선언) · 2026-12-20 사용자 결정:
  - 여섯 바이너리를 `bin/<os>-<arch>/concos-shim(.exe)`에 함께 담는다: `win32-x64`, `win32-arm64`, `darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`.
  - 처음에는 OS·CPU마다 패키지를 나눴다(`concos-mcp-shim-<os>-<arch>` 1.0.0, 어느 본체 버전도 쓰지 않아 unpublish 대상). 여섯을 합쳐도 내려받는 크기가 약 1.2 MB라 나눠서 아끼는 양이 작고, 올릴 때마다 패키지 6개를 승인해야 했다.
- 심 버전은 본체와 따로 둔다 · 2026-12-20 사용자 결정(본체 릴리스마다 패키지 7개를 올리는 배포가 복잡해서):
  - 심의 버전은 `shim/Cargo.toml`이 정하고, `packages/shim/package.json`과 본체 `optionalDependencies`의 고정 값이 그 버전과 같다(`tests/shim-setup.test.ts`가 확인). 본체 `package.json`의 `version`과는 무관하다.
  - 심과 본체는 따로 배포한다(2026-12-20 사용자 결정, 예전 심이 본체 배포에 섞여 나가지 않게).
  - 심 배포 `npm run release:shim`(`scripts/publish-shim.mjs`): `shim/**`가 바뀌어 심 버전을 올렸을 때만 돌린다. HEAD에 `shim/ver/<버전>` 태그를 만들어 push하고(이 태그가 `build-shim` 워크플로를 시작한다), `gh`로 그 실행이 끝나기를 기다렸다가 `staged-shim-packages` 결과물을 받아 `concos-mcp-shim`만 올린다. 받는 실행은 그 태그의 커밋에서 돈 것만 쓰고, 태그 뒤에 `shim/`이 바뀌었으면 멈춘다. 미리 받아 둔 결과물은 `-- --shims <dir>`로 넘긴다. `-- --dry-run`은 태그를 만들거나 push하지 않는다.
  - 본체 배포 `npm run release`(`scripts/publish-release.mjs`, 또는 `npm publish`): 본체만 올린다. 스크립트는 고정해 둔 심 버전이 npm에 없으면 멈춘다.
  - 심과 서버가 주고받는 계약(`runtime.json`, IPC)을 깨는 변경은 심 버전을 올리고 본체의 고정 값도 함께 바꾼다.
- 바이너리 탐색 순서 (`src/modules/cli/shim-resolver.ts`):
  1. `CONCOS_NO_NATIVE_SHIM=1`이면 `null` 반환(Node 폴백).
  2. `CONCOS_SHIM_BIN` 환경변수 경로가 존재하면 사용(테스트·개발용).
  3. `optionalDependencies` 패키지(`concos-mcp-shim/bin/<platform>-<arch>/concos-shim(.exe)`).
  4. 저장소 로컬 빌드(`shim/target/release/concos-shim(.exe)` 또는 `dist/bin/concos-shim(.exe)`).
  5. 없으면 `null`(기존 `node --max-semi-space-size=1 dist/cli.js` 폴백).
- `setup.ts` 통합:
  - `currentLaunch()`가 네이티브 심이 있으면 `{ command: "<shim 절대경로>", args: [] }`를 반환하고, 동시에 `<dataDirectory>/runtime.json`을 갱신한다.
  - `directArguments()`가 기존 `node ... cli.js <args>`와 신규 `concos-shim(.exe) <args>`를 모두 concos 등록으로 인식한다. 따라서 기존 Node 기반 등록은 자동으로 `Update available`로 표시되고, `unregister`도 양쪽을 안전하게 해제한다.

### 8.5 1D 병렬 작업 분담

| 항목 | 1D-A — `AK:A 개발01` (`agt_6fa4669a3b`) | 1D-B — `AK:A 개발02` (`agt_7386064891`) |
| --- | --- | --- |
| **worktree 경로** | `C:\projects\me\npm.concos-wt-shim` | `C:\projects\me\npm.concos-wt-pkg` |
| **브랜치** | `dev/feature/rust-shim` | `dev/feature/shim-packaging` |
| **소유 파일** | `shim/**`, `tests/rust-shim.e2e.test.ts` | `src/modules/cli/shim-resolver.ts`, `src/modules/cli/setup.ts`, `src/modules/server/lifecycle.ts`(`runtime.json` 기록 추가), `packages/shim/package.json`, `scripts/stage-shim-packages.mjs`, `.github/workflows/build-shim.yml`, `package.json`(`optionalDependencies` 추가), `tests/shim-setup.test.ts` |
| **수정 금지 영역** | `src/**`, `package.json`, `packages/**`, `.github/**` | `shim/**`, `tests/rust-shim.e2e.test.ts` |
| **인수 기준** | `cargo test` + `cargo build --release` 통과 + `tests/rust-shim.e2e.test.ts` 통과(실제 `concos-shim.exe`로 MCP `join`/`check_in`, 서버 재시작 무중단 재연결, 훅 이벤트, Claude `wake.wait` 종료 코드 2 + stderr, stdin 종료 시 즉시 exit 0, Windows Private 메모리 실측값 출력 및 < 10 MB 확인) | `npm run typecheck` + `npm test` 통과 + `tests/shim-setup.test.ts` 통과(`shim-resolver` 우선순위·폴백, `setup.ts` 네이티브 심 등록·Node→심 업그레이드 감지·안전 해제, `runtime.json` 기록, `stage-shim-packages.mjs` 검증) |

## 9. 2단계 — GUI(웹 UI) · CLI UI 통합 조작 계약 (2026-12-19, Task `#123`)

사용자가 터미널 플래그(`concos setup --host ... --apply`, `concos server restart`, `concos web --port ...`)를 외우지 않고 **웹 GUI와 CLI UI 양쪽에서 동일한 조작**을 끝낼 수 있도록 제어 API와 화면을 확장한다. 모든 웹 제어 API는 기존 4중 보안(`127.0.0.1`, `concos_sid` 쿠키, `Host`/`Origin`/`X-Concos-UI: 1`) 안에서만 동작하며, 설정 파일 변경은 반드시 **마스킹된 diff 미리보기(`preview`) → 사용자 확인 → 적용(`apply`)** 순서를 따른다.

### 9.1 신규 HTTP API 계약 (`src/modules/web/api-routes.ts` ↔ `src/web/app.js`)

| 메서드 및 경로 | 요청 본문 | 응답 본문 | 설명 |
| --- | --- | --- | --- |
| `GET /api/clients` | 없음 | `{ clients: ClientRegistrationStatus[] }` | 5개 지원 클라이언트(`claude`, `codex`, `antigravity`, `cursor`, `copilot`)의 등록·업데이트·훅·깨우기 상태 및 오류 목록 조회(타 서버 시크릿 미노출) |
| `POST /api/clients/:host/preview` | `{ action: ClientSetupAction }` | `{ host, action, empty: boolean, files: PreviewFileDiff[], notes: string[] }` | 쓰기 없이 `setup.ts` 플래너로 마스킹된 diff 미리보기 반환 |
| `POST /api/clients/:host/apply` | `{ action: ClientSetupAction }` | `{ host, action, applied: number, client: ClientRegistrationStatus }` | 동일 플래너 실행 후 `applySetup` 반영 및 `"settings"` 이벤트 발행 |
| `GET /api/runtime` | 없음 | `{ server: ServerInfo, settings: ConcosSettings, nativeShim: { active: boolean, path: string | null }, data: RuntimeData }` | 단일 서버·네이티브 심·DB·백업·실패 깨우기·세션 버전 현황 |
| `PATCH /api/settings/web-ui` | `{ enabled?: boolean, port?: number }` | `{ settings: ConcosSettings, closing?: boolean, url?: string | null }` | `settings.json` 저장 및 리로드(`enabled: false`는 응답 송신 직후 HTTP 리스너 종료) |
| `POST /api/server/restart` | 없음 | `{ restarting: true }` | 응답 송신 직후 새 백그라운드 서버를 띄우고 현재 프로세스 정상 종료 |
| `POST /api/server/stop` | 없음 | `{ stopping: true }` | 응답 송신 직후 단일 서버 정상 종료 |
| `POST /api/tasks` | `{ title: string, instruction: string, waitingOn?: string \| null }` | `TaskSummary` | 사람 명의로 새 작업 개설 |

```ts
export type ClientSetupAction =
    | "register"
    | "update"
    | "remove"
    | "hooks_on"
    | "hooks_off"
    | "wake_on"
    | "wake_off";

export interface ClientRegistrationStatus {
    id: string;
    label: string;
    state: "not_registered" | "registered" | "update_available" | "needs_attention";
    registered: boolean;
    updateAvailable: boolean;
    supportsHooks: boolean;
    hooksState: "on" | "partial" | "off" | null;
    supportsWake: boolean;
    wakeOn: boolean;
    problems: string[];
    mcpPath: string;
    hooksPath: string | null;
}

export interface PreviewFileDiff {
    path: string;
    hunks: { header: string; lines: { kind: "add" | "remove"; text: string }[] }[];
    keys: string[];
}
```

### 9.2 CLI UI 보강 (`src/modules/cli/runtime-screen.ts`)

- `Runtime` 화면에 **Single server** 섹션 추가: 실행 여부·PID·IPC 엔드포인트·Web UI 주소·네이티브 Rust 심(`concos-shim.exe` vs Node 폴백) 표시.
- 메뉴 항목에 **Start server** / **Restart server** / **Stop server** 추가(중지는 1회 확인 후 실행).

### 9.3 2단계 병렬 분담 (충돌 없는 2개 worktree)

| 항목 | 2A — `AK:A 개발01` (`agt_6fa4669a3b`) | 2B — `AK:A 개발02` (`agt_7386064891`) |
| --- | --- | --- |
| **worktree / 브랜치** | `C:\projects\me\npm.concos-wt-ctrl-be` / `dev/feature/control-backend-cli` | `C:\projects\me\npm.concos-wt-ctrl-ui` / `dev/feature/web-ui-controls` |
| **소유 파일** | `src/modules/server/contracts.ts`, `src/modules/server/board-service.ts`, `src/modules/server/daemon.ts`, `src/modules/web/types.ts`, `src/modules/web/api-routes.ts`, `src/modules/web/http-server.ts`, `src/modules/cli/runtime-screen.ts`, `tests/web-control-api.test.ts` | `src/web/index.html`, `src/web/app.js`, `src/web/styles.css` |
| **수정 금지 영역** | `src/web/*` | `src/modules/*`, `tests/*`, `package.json` |



# OpenCode 지원 설계 (`concos-mcp`)

상태: 설계 확정 · 2026-12-21, AK:A 설계01 (Task #138)

## 배경과 목표

`concos-mcp`가 OpenCode를 Claude Code·Codex 수준의 1급 클라이언트로 지원한다.

1. **MCP 등록·업데이트·해제**: `concos setup --host opencode`, 대화형 `Register MCP` 메뉴에서 `~/.config/opencode/opencode.json`(또는 `.jsonc`)의 `mcp.concos` 항목을 관리한다.
2. **플러그인 기반 훅**: OpenCode는 정적 `hooks.json` 대신 전역 플러그인 디렉터리(`~/.config/opencode/plugins/`)를 사용한다. `concos`가 관리하는 경량 플러그인 파일(`plugins/concos.js`)을 설치해 세션 시작/입력(`working`), 파일 편집(`editing`), 턴 종료(`waiting` + 미확인 질문 상기), 세션 종료를 대합실에 반영한다.
3. **네이티브 자동 대기 깨우기(Idle Wake)**: 세션이 `session.idle` 상태일 때 플러그인이 `concos hook watch --host opencode`로 대기를 걸고, 메시지가 도착하면 OpenCode SDK의 `client.session.promptAsync`로 실행 중인 같은 세션에 직접 새 턴을 시작한다.

## 로컬 OpenCode(`1.4.3`) 확인 사실

- **전역 설정 디렉터리 우선순위**:
  1. `OPENCODE_CONFIG_DIR` (설정되어 비어 있지 않을 때)
  2. `XDG_CONFIG_HOME/opencode`
  3. `~/.config/opencode` (Windows 포함 전 플랫폼 동일, `opencode debug paths`로 검증)
- **MCP 설정 형식**:
  - 루트 `"mcp"` 아래 평탄 구조 `mcp.concos`:
    ```json
    {
      "mcp": {
        "concos": {
          "type": "local",
          "command": ["C:\\Users\\...\\concos-shim.exe", "mcp"]
        }
      }
    }
    ```
  - `process.env.CONCOS_HOME`이 설정되어 있으면 `"environment": { "CONCOS_HOME": "<절대경로>" }`를 함께 기록한다.
  - `opencode.jsonc`가 존재하면 `opencode.jsonc`를 우선 편집한다(`opencode.json` 위에 병합되어 우선순위가 높기 때문). `opencode.json`만 있거나 둘 다 없으면 `opencode.json`을 사용한다.
- **플러그인 API (`@opencode-ai/plugin` 1.4.3 타입 정의 확인)**:
  - 전역 플러그인은 `<configDir>/plugins/*.js`에서 자동 로드된다.
  - 플러그인 함수 시그니처: `async ({ client, directory }) => Hooks`
  - 사용하는 훅/이벤트:
    - `event`: `session.created`, `session.updated`, `session.idle`, `session.deleted`
    - `"chat.message"`: 사용자 입력 시점 (`input.sessionID`)
    - `"experimental.chat.system.transform"`: 시스템 컨텍스트 주입 (`input.sessionID`, `output.system.push(...)`)
    - `"tool.execute.after"`: 파일 편집 도구 실행 완료 (`input.tool`, `input.sessionID`, `input.args`)
  - 세션 입력 API: `client.session.promptAsync({ path: { id: sessionID }, query: { directory }, body: { parts: [{ type: "text", text }] } })`

## 아키텍처 흐름

```
OpenCode 실행 프로세스
  ├─ MCP (stdio): concos-shim.exe mcp  ──→  concos 단일 서버 (IPC)
  │
  └─ Plugin: ~/.config/opencode/plugins/concos.js (무의존성 ESM, Bun/Node 호환)
       ├─ chat.message ──────────→ concos hook prompt --host opencode
       │                            └─ 반환된 additionalContext를 pendingContext에 저장
       ├─ experimental.chat.system.transform
       │                            └─ pendingContext를 output.system에 1회 주입
       ├─ tool.execute.after ────→ (편집 도구) concos hook file-edited --host opencode (비동기)
       ├─ event: session.idle ───→ concos hook turn-end --host opencode
       │                            ├─ decision:"block" → client.session.promptAsync(reason) (1회)
       │                            └─ 정상 대기 + wake=on → spawn(concos hook watch --host opencode)
       │                                                       └─ exit 2 + stderr → promptAsync(wakeText)
       └─ event: session.deleted ─→ watch 종료 + concos hook session-end --host opencode
```

## 설계 상세

### 1. 클라이언트 정의 (`src/modules/cli/clients.ts`)

- `MCP_CLIENTS`에 추가:
  `{ id: "opencode", label: "OpenCode", userMcp: ".config/opencode/opencode.json", mcpFormat: "opencode" }`
- `HOOK_CLIENTS`에 `"opencode"` 추가:
  `["claude", "codex", "antigravity", "cursor", "opencode"]`

### 2. OpenCode 훅 어댑터 (`src/modules/hooks/adapters/opencode.ts`)

- `HOST_ADAPTERS`에 `opencode` 등록 (`src/modules/hooks/adapters/index.ts`).
- 주요 속성:
  - `id: "opencode"`, `label: "OpenCode"`
  - `cardAtFirstPrompt: true` (빈 세션이나 백그라운드 세션이 카드를 만들지 않도록 첫 프롬프트에서 카드 생성)
  - `registrations`: `session-start`, `prompt`, `file-edited`, `turn-end`, `session-end`
  - `wake`: `[{ event: "session.idle", kind: "watch" }]`
    - `wake != null`이므로 `hasWake("opencode") === true`가 되고 `NATIVE_WAKE_HOSTS`에 자동 포함된다. 따라서 `buildIdleWakeHint`가 불필요한 `concos wait-wake` 안내를 붙이지 않는다.
    - `deliverWake`는 설정하지 않는다. 기존 Claude Code와 동일한 `wake.wait` IPC 대기 + 종료 코드 2 / stderr 출력 경로를 재사용하며, 플러그인이 stderr 텍스트를 `client.session.promptAsync`로 전달한다.
  - `normalize(kind, raw)`:
    - `raw.parent_id` 또는 `raw.parentID`가 비어 있지 않으면 서브에이전트 세션이므로 `null` 반환.
    - `session_id` + `cwd` 검증(`normalizeEvent("opencode", kind, raw, files)`).
    - `file-edited`: 도구 이름이 `/(?:^|_)(?:write|edit|replace|patch)(?:$|_)/i`와 일치할 때 `args`에서 파일 경로(`filePath`, `file_path`, `path`, `target_file`, `patchText` 등 `*** Add/Update/Delete/Move to:` 헤더) 추출. 실패한 호출이나 추출 파일 0건이면 `null`.
    - `turn-end`: `withContinue` 적용 (`stop_hook_active !== true`일 때만 `canContinue = true`).
    - `client_pid`: 페이로드에 양의 정수 `client_pid`가 있으면 `hookClientPid` 또는 `normalize` 경로에서 반영해 OpenCode 프로세스 종료 시 `WakeHub`가 감시를 자동 회수하게 한다.
  - `output(kind, context)`:
    - `session-start` 또는 `prompt`에서 `context`가 있으면 `{ additionalContext: context }`, 아니면 `{}`.
  - `continueTurn(reason)`: `{ decision: "block", reason }`.
  - `setup`:
    `{ userHooks: ".config/opencode/plugins/concos.js", userMcp: ".config/opencode/opencode.json", hookFormat: "opencode-plugin", mcpFormat: "opencode" }`

### 3. OpenCode 플러그인 파일 생성·관리 (`src/modules/hooks/opencode-plugin.ts` + `src/modules/cli/setup.ts`)

- **관리 마커와 메타데이터 헤더**:
  생성되는 `plugins/concos.js` 첫 줄에 버전과 설정을 식별하는 고정 주석 헤더를 넣는다.
  ```js
  // concos-opencode-plugin {"version":1,"wake":true,"command":"...","args":[...]}
  ```
  - `inspectHooks({ host: "opencode" })`: 파일이 없으면 `off`, concos 마커가 있으면 `on` (5/5), 마커 없이 다른 파일이 있으면 설정 문제(`inspectSettings`) 또는 충돌 오류로 거부하여 사용자 직접 작성 파일을 절대 덮어쓰거나 삭제하지 않는다.
  - `inspectWake({ host: "opencode" })`: 마커 메타데이터의 `wake === true` 여부로 판정한다.
  - `planHooks("on")` / `planWake("on"|"off")` / `planRegistration` / `planUpdate`: 현재 `currentLaunch()`와 `wake` 설정으로 `plugins/concos.js` 내용을 생성해 `SetupChange`로 반환한다. `planUpdate`는 `version` 또는 `launch`(`command`/`args`)가 바뀌었을 때만 갱신을 제안하며 기존 `wake` 켜짐/꺼짐 상태를 유지한다.
  - `planHooks("off")` / `planUnregister`: `plugins/concos.js`를 삭제하도록 `SetupChange`에 `deleteFile: true` (또는 `after` 삭제 플래그)를 지원해 빈 `.js` 파일이 남지 않게 한다.
- **백업 및 검증 주의사항**:
  - `applySetup`의 `verifyReadable`는 `.js` 플러그인 파일에 JSON 파서를 돌리지 않고 concos 마커 유무(삭제가 아닐 때)로 검증한다.
  - `backupSettings`는 `<file>.concos-mcp-backup-<stamp>` 이름을 쓰므로 `.js`로 끝나지 않아 OpenCode가 백업 파일을 플러그인으로 오인 로드하지 않는다.
  - `settings-diff.ts`의 `comparableText`는 `.jsonc` 파일도 포맷 비교 대상으로 포함하며, `.js` 파일은 텍스트 diff 그대로 표시한다.
- **플러그인 런타임 동작 규격 (`renderOpenCodePlugin`)**:
  - 외부 npm 패키지 import 금지 (`node:child_process`, `node:fs` 등 Node/Bun 내장 모듈만 사용).
  - OpenCode v1.4 플러그인 export 규격: `export const ConcosPlugin = async ({ client, directory }) => { ... }`
  - `session.created` / `session.updated`에서 `info.parentID != null`인 세션 ID를 `childSessions` Set에 기록해 서브에이전트 세션 무시.
  - `chat.message`:
    - 해당 `sessionID`의 실행 중인 `watch` 자식 프로세스가 있으면 즉시 종료(`kill`).
    - 플러그인 자신이 `continueTurn`으로 주입한 직후의 메시지가 아니면 `continuingSessions.delete(sessionID)`.
    - `concos hook prompt --host opencode` 실행 (timeout 5초, stdin으로 `{ session_id, cwd: directory, client_pid: process.pid }`).
    - 응답의 `additionalContext`가 있으면 `pendingContext.set(sessionID, context)`.
  - `experimental.chat.system.transform`:
    - `input.sessionID`에 `pendingContext`가 있으면 `output.system.push(context)` 후 소비(`delete`).
  - `tool.execute.after`:
    - 파일 편집 도구 패턴 일치 시 `concos hook file-edited --host opencode`를 비동기(fire-and-forget, timeout 5초) 호출.
  - `event: session.idle`:
    - `childSessions`에 있으면 무시.
    - `wasContinuing = continuingSessions.has(sessionID)` 확인 후 `concos hook turn-end --host opencode` 호출 (`{ session_id, cwd: directory, stop_hook_active: wasContinuing, client_pid: process.pid }`).
    - 응답이 `{ decision: "block", reason }`이면 `continuingSessions.add(sessionID)` 설정 후 `client.session.promptAsync`로 `reason` 전송 (이때는 `watch` 시작 안 함).
    - 그 외에는 `continuingSessions.delete(sessionID)` 후, `wake === true`이면 `startWatch(sessionID)` 실행:
      - 기존 watch가 있으면 종료 후 `spawn(launch.command, [...launch.args, "hook", "watch", "--host", "opencode"], { stdio: ["pipe", "ignore", "pipe"], windowsHide: true })`.
      - stdin에 `{ session_id, cwd: directory, client_pid: process.pid }` 쓰고 `end()`.
      - 자식 프로세스가 `code === 2`로 종료하고 `stderr.trim()`이 비어 있지 않으며 해당 자식이 여전히 최신 watch일 때 `client.session.promptAsync`로 `wakeText` 전송.
  - `event: session.deleted`:
    - 해당 세션의 watch 종료, Map/Set 정리, `concos hook session-end --host opencode` 호출.
  - 프로세스 종료 시(`process.once("exit", ...)`) 모든 활성 watch 자식 프로세스 정리.
  - 모든 훅/SDK 호출은 `try/catch`로 감싸 concos 장애가 OpenCode 세션 동작을 방해하지 않게 한다.

### 4. 설정 파일 경로 및 메뉴/CLI 반영

- `setup.ts`:
  - `userPath`에서 `host === "opencode"`일 때 `input.home == null`이면 `OPENCODE_CONFIG_DIR` → `XDG_CONFIG_HOME/opencode` → `~/.config/opencode` 우선순위를 반영한다.
  - `resolveMcpPath`에서 `opencode`일 때 `opencode.jsonc` 존재 시 `.jsonc`를 우선 선택한다 (단 `opencode.json`에 이미 `mcp.concos`가 있고 `.jsonc`에 없으면 `opencode.json` 유지).
  - `planSetup`, `hasRegistration`, `compatibleServer`, `planUpdate`, `planUnregister`, `settingsProblems`에 `mcpFormat === "opencode"` (`mcp` 루트 키, `{ type: "local", command: [...], environment? }`) 분기를 추가한다.
  - `planHooks`, `planWake`, `planRegistration`, `planUpdate`, `planUnregister`, `inspectHooks`, `inspectWake`, `inspectSettings`에 `hookFormat === "opencode-plugin"` 분기를 추가한다.
  - `applySetup`에서 `change.deleteFile === true`인 경우 백업 후 `fs.rmSync(change.path)`로 삭제하고 롤백 시 백업에서 복원한다.
- `cli.ts`:
  - `--wake` 도움말을 `claude|codex|opencode` (또는 동적 목록)로 갱신.
- `src/modules/mcp/room-tools.ts`:
  - `SERVER_INSTRUCTIONS`는 변경 불필요 (OpenCode는 네이티브 idle wake 지원).

### 5. 기존 작업 충돌 방지

현재 `npm.concos`의 `dev/main` 작업 트리에는 `src/web/` 및 `docs/plans/`, `docs/web-canvas-views-design.md`에 진행 중인 웹 UI 변경이 있다. OpenCode 작업은 `src/modules/cli/`, `src/modules/hooks/`, `src/cli.ts`, `docs/`, `tests/`에만 한정하며 `src/web/` 파일은 일절 건드리지 않는다.

## 인수 검증 기준

1. `npm run typecheck` 및 `npm test` 전체 통과 (기존 테스트 포함).
2. OpenCode 전용 단위/통합 테스트 추가 및 통과:
   - `OPENCODE_CONFIG_DIR`, `XDG_CONFIG_HOME`, 기본 `~/.config/opencode` 경로 및 `opencode.json`/`opencode.jsonc` 선택·주석 보존
   - `planSetup` / `planRegistration` / `planUpdate` / `planHooks` / `planWake` / `planUnregister` 및 `applySetup` (플러그인 파일 생성·업데이트·삭제, 사용자 작성 `concos.js` 보호)
   - `opencode` 훅 어댑터 단위 테스트 (`session-start`, `prompt`, `file-edited`, `turn-end` continue/stop_hook_active, `session-end`, 서브에이전트 `parentID` 무시)
   - 생성된 `concos.js` 플러그인 실제 실행 테스트: 가짜 OpenCode `client.session.promptAsync` 모킹 + 실제 concos 단일 서버(또는 CLI)와 연결해 ① `chat.message` → `working` + `experimental.chat.system.transform` 컨텍스트 주입, ② `tool.execute.after` → `editing` 기록, ③ `session.idle` 미확인 질문 시 1회 `promptAsync` 계속, ④ `session.idle` 정상 대기 중 외부 메시지 도착 시 `watch` → `promptAsync` 자동 깨우기, ⑤ 새 `chat.message` / `session.deleted` 시 watch 즉시 정리 검증
   - 로컬 설치된 `opencode debug config`로 생성한 `opencode.json`이 유효성 검사를 통과하는지 확인.

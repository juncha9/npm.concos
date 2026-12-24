# Concos Web UI Design Upgrade Spec (`dev-web-template` · `dev-design` · `dev-style` · `dev-ux-writing`)

## 1. Selected Approved Assets (`dev-web-template`)

| Layer | Asset | Why it fits `concos` Web UI |
|---|---|---|
| **Frame** | `admin-tab-shell` | 4 top-level operator tabs (`에이전트`, `작업`, `메시지`, `설정`), sticky 2-row header (`56px` + `44px`), fluid content capped at `1440px`, right-side sticky detail drawer (`380–420px`) with container-query folding (`container: content / inline-size`). |
| **Look** | `neutral-console` (`tokens.css`) | Calm operator console palette: warm-gray canvas (`--background`) vs white elevated cards (`--surface` + `--surface-shadow` in light mode; lightness separation with `--surface-shadow: none` in dark mode), single blue `--accent` in 3 places only, 4 status hues mixed 8–10% into `--surface` via `color-mix(in oklab, ...)`. |
| **Parts** | `console-parts` | Page heading, 4-card stat row, list panels with filter chips, entity cards (agent cards), status pills (pulsing 5px dot for `working`), notice/hint strips, fixed-frame modals, bottom-center toast, empty/error notices. |

## 2. Visual System & Token Rules (`dev-style` + `neutral-console`)

- Paste `neutral-console/tokens.css` verbatim into `src/web/styles.css` (`:root` light default + `:root[data-theme='dark']`, plus `light | dark | system` persisted in `localStorage`). Never write raw hex values outside the token sheet.
- **Four color owners**:
  - Canvas vs Card: `--background` vs `--surface` + `--surface-shadow` (NO outer border on cards in light mode).
  - Inside card: `--surface-secondary` (table heads, icon tiles, diff/code blocks, notes) and `--default` (secondary buttons, neutral pills).
  - Accent (`--accent`): primary button, `2px solid var(--accent)` focus ring (`offset: 3px`), selected item outline + 5% tint. Never use accent for links, decorative icons, or large fills.
  - Status (`--success`, `--warning`, `--danger`, `--info`): text + `8–10%` `color-mix` tint only; solid `--danger` fill is reserved strictly for destructive confirmation buttons.
- **Spacing & Radius**: 4px grid everywhere; radius scale `6px` (chips), `8px` (small tiles), `10px` (icon tiles, icon buttons), `12px` (buttons, fields, strips, inner cards), `16px` (panels, stat cards, entity cards), `20px` (modals), `999px` (pills).
- **Typography**:
  - Korean prose: `word-break: keep-all; overflow-wrap: anywhere`.
  - Compact controls (tabs, pills, buttons, filter chips): `white-space: nowrap`.
  - Numbers/counts/timestamps: `font-variant-numeric: tabular-nums`.
  - Code/paths/hashes/IDs: `ui-monospace, Consolas, "Cascadia Mono", monospace` (never bare `monospace`).
- **Frame stability**: `html { scrollbar-gutter: stable; }`, fixed `--header-h: 100px`, modals keep fixed header/footer with scrolling body (`max-height: calc(100vh - 48px)`).
- **Motion & Accessibility**: `@media (prefers-reduced-motion: no-preference)` wraps transitions and the `working` status dot pulse (`1.5s`); hidden drawers/modals set `inert`; inline SVG sprite icons (`aria-hidden="true"`).

## 3. Screen-by-Screen Layout & Interaction Upgrades (`dev-design`)

### 3.1 Top Bar & Navigation (`admin-tab-shell`)
- **Row 1 (`56px`)**:
  - Left: Brand mark (`C` 26px dark rounded tile) + `concos` + subtle version caption (`v1.0.0`) separated by `--border`.
  - Right: 30분 활동 스파크라인 (compact subtle tile) · connection dot (`6px` `--success`/`--warning`/`--danger` + `"서버 연결됨"`) · pending secrets warning pill (`비밀 입력 대기 N`, shown ONLY when `pendingSecrets.length > 0`) · theme popover menu (`밝게 / 어둡게 / 시스템`, `<details>` menu matching `console-parts` operator popover).
- **Row 2 (`44px` Main Tabs)**:
  - Underline tabs with thin SVG icons: `에이전트`, `작업`, `메시지`, `설정`.
  - Active tab uses `--foreground` 2px bottom underline + `font-weight: 600` (NOT `--accent`).
  - Exception badges ONLY (e.g. unread/blocked/pending count), not noisy steady-state badges.

### 3.2 Agents Tab (`에이전트`)
- **Page Heading**: `<h1>에이전트</h1>` + `"연결된 에이전트의 작업 상태와 막힘 여부를 한곳에서 확인합니다."` + right-aligned primary action `[모두 깨우기]` (secondary `[종료 정리]` when ended agents exist).
- **Notice Strip (conditional)**:
  - Pending secrets strip (warning 8% tint, key icon, `[비밀 입력]` compact button).
  - Blocked agents strip (danger 10% tint when any agent has a blocker).
- **Stat Row (4 KPI cards, folds 4 → 2 at `880px`)**:
  1. `작업 중` (`working` count, caption `"현재 코드를 다루는 에이전트"`)
  2. `대기 중` (`waiting` count, caption `"다음 지시나 응답을 기다림"`)
  3. `막힘` (blocked count, caption `"확인이 필요한 에이전트"`, `--danger` ink when > 0)
  4. `미확인 메시지` (`unread_for_person`, caption `"직접 확인이 필요한 메시지"`)
- **Filter Chips Row (`dev-design` List Filters)**:
  - `상태: 전체 ▾` (전체 · 작업 중 · 대기 중 · 유휴 · 종료, with right-aligned counts, zero-count disabled, active chip filled `--foreground`)
  - `프로젝트: 전체 ▾` (dynamically populated from workspaces)
- **Entity Card Grid (`agent-grid`, 2 columns → 1 at `720px`)**:
  - 44px icon tile + status pill (`● 작업 중` pulsing dot, `● 대기 중`, `● 막힘`).
  - Name (`18px/600`) + muted `client · project` meta line.
  - Definition list (`dl` with `--separator` lines): `역할`, `작업`, `최근 활동`, `막힘` (if set, `--danger` ink). Missing values read `"아직 정하지 않음"` in muted/warning rather than blank.
  - Action row: `[상세]` (chevron-right icon, opens right drawer) · `[깨우기]` (when wakeable) · `[은퇴]` / `[삭제]` (trailing danger-text secondary button with inline confirm popover!).

### 3.3 Tasks Tab (`작업`)
- **Page Heading**: `<h1>작업</h1>` + `"프로젝트별로 열려 있는 작업과 진행 기록을 관리합니다."` + right-aligned primary `[+ 새 작업]` button (opens clean modal or inline panel).
- **List Panel (`console-parts`)** with filter chips (`상태: 전체 ▾` · `프로젝트: 전체 ▾`):
  - `--surface-secondary` table header + aligned grid rows + `--separator` lines + chevron-right detail trigger.
  - Clicking a row opens the right detail drawer with instructions, status transitions (`진행 중` / `대기` / `완료`), progress log, and delete confirmation.

### 3.4 Messages Tab (`메시지`)
- **Page Heading**: `<h1>메시지</h1>` + `"에이전트 간 대화와 공지를 조회하고 새 메시지를 보냅니다."` + right-aligned `[+ 메시지 보내기]` primary button (or clean 2-column compose + feed layout folding at `960px`) and `[읽은 메시지 정리]` secondary action.
- **List Panel** with search input + filter chip (`종류: 전체 ▾`: 질문 · 메모 · 답변 · 공지) + two-line rows, newest first: kind, sender → recipient, topic chip and time on the first line, one line of the text on the second. The full text and `[삭제]` are in the inspector.
- **Arrival**: a new message grows in at the top, tinted, with its text typed out, and folds into a row after 7 seconds (it stays open under the pointer). Messages of one burst arrive one by one. While the page is scrolled down they arrive folded and a sticky `새 메시지 N개` button counts them.
- **Inspector**: messages in it use the same rows. The agent's `현재 작업` card shows task, summary, next step, files being edited and the newest `한 일` entries, and types out what changes.
- `prefers-reduced-motion` drops the growing and typing; the tint stays.

### 3.4.1 Inspector (detail panel)
- **Order**: what it is and where it stands → what needs attention → records, newest first (instructions keep their order, the first request on top) → settings → the destructive action with its consequence, last.
- **Agent**: role · project · client, `현재 작업`, `안 읽은 메시지` (only when there are any), `진행 기록` (its checkpoints), `주고받은 메시지` (its own only), `에이전트 정보` with the name and role form behind a button.
- **Task**: `작업 개요` (full title, waiting reason, people, project, last change, status buttons), `지시 내용`, `진행 기록`, `한 일`, `관련 자료`, `작업 관리`.
- **Message**: text, `보낸 정보`, the message it answers, `메시지 관리`. **File**: its editors and their tasks, then the path.
- Every named agent, task or message is a link; following one adds to a trail the back button walks. Selecting from a list or the graph starts the trail over.
- Clicking an empty part of the graph clears the selection; dragging the canvas does not.

### 3.5 Settings Tab (`설정`)
Organized into clean `neutral-console` cards with `?` click popovers for domain terms:
1. **클라이언트 연결 (MCP & Hooks)**: Clean list rows per client (`Claude Code`, `Codex`, `Antigravity`, `Cursor`, `Copilot`) with status pill, `[미리보기]` / `[등록]` / `[업데이트]` actions, and masked diff preview modal.
2. **내장 모듈 (Docs · Secrets)**: Clean toggle rows with `?` click popovers explaining `*.docs` auto-detection and `.creds/*.md` secret boundary.
3. **워크스페이스 & 문서 폴더**: Workspace cards showing `.creds`/`.env` detection badges, `.gitignore` notice strip (warning 8% tint when missing!), resolved docs list with source chips (`auto-sibling`, `auto-child`, `concos-json`, `workspace`, `shared`) + file counts, `[제거]` with confirm popover, and `+ 문서 폴더 추가` form with `[폴더 검사]` preview.
4. **웹 대시보드 & 런타임**: Loopback port setting, server PID/IPC endpoint/Native Shim status in definition list.
5. **위험 구역 (Danger Zone)** at bottom (`dev-design`): Visually separated danger-tinted card containing `서버 재시작`, `서버 중지`, `종료된 에이전트 정리` — each row has title + consequence on left, single danger-text action button on right, requiring confirmation popover/modal.

### 3.6 Secret Input Modal (Option 2 + `dev-design` Hold-to-Reveal)
- Opens from top-bar warning pill or notice strip (`radius: 20`, fixed header & footer, scrolling body).
- Each pending secret card displays `projectName`, `agentName`, `file`, `key`, and error strip if previous save failed.
- **Password Field Reveal While Held (`dev-design`)**:
  - Every single-line `<input type="password" autocomplete="off" spellcheck="false">` is paired with an eye-icon button (`type="button"`, `aria-label="누르는 동안 비밀번호 보기"`):
    - Reveals (`type="text"`) ONLY while `pointerdown` or `Space`/`Enter` keydown is held.
    - Immediately restores `type="password"` on `pointerup`, `pointerleave`, `pointercancel`, `blur`, and `keyup`.
  - Multi-line (`multiline: true`) uses a masked `<textarea>` with the same hold-to-reveal eye button.
- `[저장]` (`primary`, right side) calls `POST /api/secrets/submit`, clears input immediately from DOM, shows bottom-center toast (`"비밀 값을 파일에 저장했습니다. 요청한 에이전트에 알림을 보냈습니다."`).
- `[무시]` (`secondary danger`, left side) calls `POST /api/secrets/dismiss`.

### 3.7 UX Writing Rules (`dev-ux-writing`)
- Short 합니다체 throughout (`~합니다`, `~입니다`); zero `해요체`, zero em dashes (`—` → `-` or separate sentences).
- Two-syllable Korean action labels (`저장`, `취소`, `삭제`, `수정`, `적용`, `제거`, `추가`, `확인`, `상세`, `닫기`).
- Empty states use centered `console-parts` `.empty` block (56px icon tile + heading + one helpful sentence + next-step button where applicable).

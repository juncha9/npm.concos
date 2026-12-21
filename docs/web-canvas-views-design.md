# Concos Web Canvas Views (`dev-canvas-ui` · `prod-diagram-canvas` · `dev-design`)

Status: **direction set — Option A+B** (2026-12-21). Plan page with working mockups:
[plans/concos-web-canvas/index.html](plans/concos-web-canvas/index.html).

## 1. Problem

One situation in the room is split across three tabs today. Example from the mockup data:

- `AK:A 개발01` is blocked (`blocker`: waiting for the master's answer on the drawer breakpoint).
- It edits `src/web/App.tsx` together with `AK:A 마스터` (`editing[]` overlap) and `TopBar.tsx` with `AK:A 개발02`.
- Its question (message #41) to `AK:A 마스터` is still unread (`pending_count = 1` on the master).

`에이전트 현황` shows the blocked card and an overlap warning line, `작업 칸반` shows task #13, `메시지 기록` shows
message #41. The user has to join the three to see that the block, the overlap and the unread question are one story.

## 2. Data already available (no API change)

All proposals read only `GET /api/overview` (`OverviewData`) and the existing WebSocket refresh:

| Field | Used for |
|---|---|
| `agents[].status`, `blocker`, `workspace_path` | node state, project grouping |
| `agents[].editing[]` | file nodes; a file with 2+ editors is an overlap |
| `agents[].pending_count`, `messages[].from_id/to_ids/kind` | message edges, unread question emphasis |
| `tasks[].on[]`, `working[]`, `waiting_on` | agent-to-task edges, waiting tasks |
| `activity.events_per_minute[]` | activity strip (option B) |

## 3. Options

| Option | Representation | Library if built | Bundle (gzip, estimate) |
|---|---|---|---|
| Baseline | Current project-grouped agent cards | - | 0 |
| **A. Relationship graph** | Files · agents · tasks in columns per project, message curves, overlap files highlighted | `@xyflow/react` 12 | ~50 kB, lazy chunk |
| **B. Live flow** | Agents clustered by project; messages and check-ins animate as pulses; unread questions pulse | raw 2D `<canvas>` | 0 |
| **A+B. Live relationship graph (chosen · 2026-12-21)** | Option A's 3-column topology + Option B's live message pulses, check-in ripples, pulsing unanswered-question ring, and bottom live activity ticker | `@xyflow/react` 12 + lightweight SVG/RAF overlay | ~50 kB, lazy chunk |
| **D. Cosmic constellation (우주 성좌)** | Non-card orbital star-chart: projects as glowing nebulae/systems, agents as shaded planets with context-arc rings, tasks as orbiting satellites, overlap files as crimson energy arcs, messages as comets with glowing tails | raw 2D `<canvas>` (or `PixiJS` if scaling to 100+ agents) | **0 kB** (2D canvas) |
| **E. Spatial node map (공간 맵)** | Toned-down ambient spatial view (no sci-fi starfield/jargon, no rigid cards): subtle dot-grid + soft status glow orbs with context arc + borderless floating 3-line DOM telemetry (role, task title, activity/blocker), scoped per project via the Left Rail (`전체 프로젝트` = separated project clusters, single project = full spacious canvas) | lightweight `<svg>` / 2D `<canvas>` + synced DOM label overlay | **0 kB** |
| **C. Waiting-room office** | Project = room, agent = desk, task board on the wall, overlap lines between desks | `Konva` (or SVG) | ~45 kB, lazy chunk |
| 3D room (rejected) | Three.js scene | `three` + R3F + drei | ~180-250 kB |

3D Three.js was dropped for v1: heavy for a local CLI dashboard and WebGL is missing in some remote-desktop sessions; Option D delivers the cosmos atmosphere in crisp 2D `<canvas>` at 0 kB extra bundle weight.

## 4. Rules shared by every canvas option

- The canvas is an **alternative view of the `에이전트 현황` tab**: a `[목록] [캔버스]` button row in the top bar
  (`dev-design` → view controls stay a visible button row). The list stays the default and the keyboard path.
- Selecting anything on the canvas opens the existing `InspectorPane`; text, forms and actions stay in DOM.
- Tabs `문서·env 경로`, `설정`, message search and all forms stay DOM.
- Lazy-load the canvas chunk; cap device pixel ratio at 2; stop animation when the view is hidden, the tab is in the
  background, or `prefers-reduced-motion: reduce` is set; read colors from CSS tokens on theme change.
- View bar on every canvas: fit to view, zoom in/out; option A adds auto-arrange and "highlight problems".

## 5. Settled decisions

- **Chosen direction (2026-12-21)**: **Option A+B (`관계도 + 실시간 흐름`)** — `@xyflow/react` 12 (lazy-loaded chunk) for the 3-column `편집 중인 파일 · 에이전트 · 작업` topology, paired with a lightweight SVG/RAF live pulse overlay (flying message pulses, check-in ripples, pulsing unanswered-question border, bottom 30-min activity + live event bar). Scoped by the existing Left Rail project filter (`전체 프로젝트` stacks project lanes; a single project renders only that project).
- **Position persistence (2026-12-21)**: Persist dragged node positions per project scope in `localStorage` (`concos-graph-positions:<scope>`). The `자동 정렬` button clears saved positions for the current scope and snaps every node back to the deterministic 3-column layout.
- **View mode**: `목록` remains the default view of `에이전트 현황`; a `[목록] [관계도]` button row in `TopBar` switches to the canvas view (`localStorage` key `concos-agents-view`).
- **Commit split**: The 20 UI/UX QA fixes were already committed (`ec3d8e2`), so Option A+B lands cleanly in its own commit on `dev/main`.

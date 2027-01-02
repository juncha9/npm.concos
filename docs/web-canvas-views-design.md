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
| `agents[].editing[]` | overlap: a file with 2+ editors (`파일 겹침` on their cards) |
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
- The `설정` window, message search and all forms stay DOM.
- Lazy-load the canvas chunk; cap device pixel ratio at 2; stop animation when the view is hidden, the tab is in the
  background, or `prefers-reduced-motion: reduce` is set; read colors from CSS tokens on theme change.
- View bar on every canvas: fit to view, zoom in/out; option A adds auto-arrange and "highlight problems".

## 5. Settled decisions

- **Chosen direction (2026-12-21)**: **Option A+B (`관계도 + 실시간 흐름`)** — `@xyflow/react` (lazy-loaded chunk) paired with a lightweight SVG/RAF live pulse overlay (flying message pulses, check-in ripples, pulsing unanswered-question ring). Scoped by the existing Left Rail project filter.
- **v2 / Option 1+3 Hybrid Redesign (2026-12-23 — user chosen from [plans/concos-web-canvas-task-modes/index.html](plans/concos-web-canvas-task-modes/index.html))**:
  - **Removed standalone Task nodes and Task→Agent tree wires**: multi-agent shared tasks (2+ assignees) render as color-tinted **Task Group Frames (`TaskFrameNode`)** enclosing their members with a clickable header (`#id · title · status · 공동 N명`).
  - **Solo & unassigned tasks stay lightweight**: 1-assignee and 0-assignee tasks render as interactive color-coded **project-header chips**, paired with clickable `#id` tags in the corresponding agent card footer (secondary tasks on multi-task agents appear as footer tags too). Hovering or clicking any frame header, header chip, or `#id` tag spotlights that task's members and opens `TaskDetail` in `InspectorPane`.
  - **Pure live relationship edges**: only `Agent ↔ Agent` message arcs (routed overhead through the open corridor with haloed `질문 · 미확인` badges) and `Agent → File` editing/overlap lines remain on the canvas.
  - **Dynamic collapse & 2D shelf packing**: projects with zero editing files omit the file row completely (0px wasted space); multiple projects pack into balanced rows (~1.24:1) separating mismatched heights.
  - **Rich agent telemetry cards**: each `AgentNode` displays a left status rail, name + status tag, role + current activity (`next_step`) or red blocker callout strip, client name, task `#id` tags, unread/file chips, and mini context bar.
  - **Unobstructed canvas chrome**: docked a single-row 42px toolbar at the top and a 34px live-flow footer outside `<ReactFlow>` (removing the duplicate 30-min sparkline already in `LeftRail`), and made MiniMap opt-in via toolbar toggle so zero chrome ever covers a card.
  - **Position persistence**: dragged node positions persist per project scope in `localStorage` (`concos-graph-pos-v3:<scope>`); `자동 정렬` clears saved positions and snaps back to the deterministic layout.
  - **Single-project message scoping fix (`App.tsx`)**: matched `from_name`, `to_agent_id`, `to_name`, and `recipients[].name` in addition to `from_id`/`to_ids` so message arcs and unread badges remain visible when focusing a single project in the Left Rail.
- **Files leave the canvas (2026-12-27, user: 「관계도 화면에서, 에이전트가 어떤 파일을 접근하는지 볼수있는건 실효성이 별로인거같아」)**: no file nodes, file row or `Agent → File` lines, which replaces what the 2026-12-23 entry says about them. Only an overlap is shown: `파일 겹침` on the cards of the agents editing the same file, opening the file's details.
- **Card tiers (2026-12-27, user: 「역할은 이름 옆에 서브텍스트 느낌으로 들어가고, 현재 작업중인 내용 나오는 영역을 확보하자」)**: name with the role beside it in small text, then up to three lines of `next_step` (or two of the blocker), then client and tags. Card height 128.
- **Lines (2026-12-27, user: 「관계도 화면에서 줄을 깔끔하게 볼수있는 방안」, answered on mockup #21: 「답을 기다리는 질문만」, 「카드 사이로」)**: replaces the overhead arcs of 2026-12-23.
  - Always drawn: questions waiting for an answer, without a limit on their number. The other messages are drawn for the picked card, task or message; a new one shows its line for about 2.5 seconds.
  - `graph-routes.ts` finds each line's way over a grid laid in the gaps between cards: never over a card, over a title only when the way around is much longer, not along a frame's border. Lines sharing a gap run side by side. It works from the cards on screen, so a drag moves the lines; 16 lines among 40 cards take about 7 ms.
- **View mode**: `목록` remains the default view of `에이전트 현황`; a `[목록] [관계도] [게임]` button row in `TopBar` switches to the canvas view (`localStorage` key `concos-agents-view`).
- **Game view (2027-01-02, user: 「웹에서 게임처럼 에이전트들을 볼수있는 화면을 만들어보자」, decided on mockup #163)**: an office (`사무실`), people gathered by task (`작업별로 모이기`), both answering and talking from it (`답하기와 말 걸기 모두`), finished tasks as reports that are read and then shelved by weekday (`보고서로 받고 요일별로 꽂기`).
  - **Look (2027-01-02, answered on mockup #171, versions 1 and 2)**: a 3D office seen from a corner, without pixels (「도트 느낌을 빼보자」). Light theme `STUDIO` (A, 밝은 스튜디오), dark theme `LOUNGE` (B, 저녁 라운지). People have large heads (「머리를 더 크고 귀엽게」). A flat drawing of the same office and a pixel office seen from above came before it and were replaced; the user did not want the view from above (「이렇게 탑뷰 말고」).
  - `components/AgentsGame/`: `office-data.ts` decides who sits where and which reports are unread. `office.ts` lays out the floor in metres, finds ways over it and tells what was pressed. `furniture.ts` and `people.ts` build from rounded boxes (`model.ts`) in the colors of `looks.ts`. `renderer.ts` draws them with WebGL 2: shadows of the sun, lamps that stay in their room, glass and bloom. `scene.ts` moves the people and places names, signs and bubbles (DOM buttons over the canvas), `AgentsGame.tsx` feeds it. No drawing library and no picture files.
  - **Every office is different (2027-01-02, user: 「사무실 모양에도 조금의 랜덤성을 추가, 게임모드일때 여러 바리에이션을 넣어서 재미있도록」, 「휴게실이나 이런거 크기는 늘어날 수 있어?」)**: one number, the seed, decides the whole office, and the same number gives the same one. A new one is drawn each day and by `다른 사무실` (`localStorage` key `concos-office`: day and seed), so that the office does not change under the user's eyes.
    - `pieces.ts` has `Dice`, the only source of chance, and `Piece`, a thing on the floor with the space people walk around. `nooks.ts` has the parts of the common room, `room-themes.ts` how a room is furnished, `looks.ts` the color schemes (`variedLook`). To add a variation, add an entry to `NOOKS` or `ROOM_THEMES`; the tests walk to every seat in 16 offices.
    - What the user decided stays the same everywhere: the bright studio and the evening lounge, and that my desk, the board and the shelf of the week are in every office.
    - Rooms are rectangles (2027-01-02, user: 「모양을 테트리스처럼 한다고 했는데, 보기가 불편한 부분이 있어서, 철회하고 다시 사각형 모양으로 하자, 다만 사각형의 크기가 2x2 2x3, 3x2, 4x4 ... 이런식으로 사각형(직사각형!) 안에서 커질수있어」). Rooms shaped like the pieces of a falling-block game were tried before and withdrawn; do not bring them back. `room-plan.ts` has a grid of 4 m squares; a room ends 1 m inside its squares, which leaves aisles of 2 m (mockup #178, user: 「복도가 어느정도 너비가 있었으면 해」, 「2m」). The room is then cut into equal parts, one for each square (`partOf`).
      - `pickSize` takes the smallest rectangle with enough squares, or now and then one up to half as large again. `placeRoom` tries every place and takes the one farthest back with few gaps behind it and many neighbors. Rooms that are open never move. The width of the floor is the one with which everything is seen largest.
      - Each square has one purpose: a desk, up to four cushions with the board of notes, or something to look at. Walls stand at the back and left sides only, so every room is entered from the front or the right.
    - Calm picture (2027-01-02, mockup #178, user: 「아직도 좀 복잡한 느낌이 들어」, then 「A 색 줄이기랑, C 일하는 방만을 섞어, 그리고 벽이 다시 있었으면 해」). Color means that someone works there: a room where all wait is gray and its things are paled. For a while such a room was also bare and only taken desks were drawn; the user found that too empty (「사무실 방 안에 오브젝트를 너무 줄인거같아」), so every room is furnished (`room-themes.ts`, `room-basics.ts`) and has a desk and a cushion for each of its crew. Nothing stands outside the building; terraces, a garden and plants between the rooms were tried and left out.
    - Walls (`partition`, 2027-01-02, mockup #178, user: 「유리벽」, 「벽에는 꼭 색깔 안넣어도 되」, 「벽이랑 유리랑 적절하게 배분되어있는건 어때?」, 「벽의 영역을 좀더 많게 하자, 랜덤성을 부여하면 좋아」, 「창문도 섞기」): 1.5 m high, never in the color of the room, which is on the floor and along the open sides. `room-walls.ts` cuts them by chance into solid wall (50 to 80%), glass, half-height glass and windows: solid behind large furniture, and always one open stretch. The glass has slim metal bars and a milky band, because plain sheets did not look like an office (「통유리가, 사무실 유리같지가 않아」).
    - The common room is as wide as those who rest need, up to 44 m; beyond it they stand. Parts are only added at the right, so nobody has to move.
  - **Interior (2027-01-03, task #828, user: 「바닥타일은 커스터마이징 가능하게 해보는건 어떨까?」, 「모양같은경우는 무작위로 할수있는데, 인테리어 관련해서는 메뉴패널 있어서 선택하게 하자」, 「오브젝트의 배치같은것도 무작위로」)**: colors and materials are picked, shapes are left to the seed.
    - Picked: one of ten sets (`SETS`), or one by one the pattern and color of the floor, the color of the walls, wood on the walls, wooden furniture, sofas, rugs and the light. Left to chance: the shape of the rooms, the kinds of wall, which furniture there is and where it stands. A pick changes no place; wood on the walls only adds boards over them.
    - Decided by the user on the mockup: the menu is the bar at the bottom (`B 아래쪽 띠`), rooms keep their carpet (`방은 카펫`) and the floor that is picked is that of the aisles and the common room. Wood belongs to floors and furniture, and painted walls set the mood; so only one set (`재팬디`) has wood on its walls.
    - `interior.ts` has the lists, each color once for the light and once for the dark theme, and `withInterior`, which lays what was picked over the look of `variedLook`. What is null, or an id no longer in the lists, stays as the seed has it. Only the light has a default instead (below). To add a choice, add an entry to a list; a new floor pattern also needs a `MATERIAL` and its branch in the shader of `renderer.ts`.
    - Some colors follow others: the darker wood and the second sofa are shades of what was picked, the rug under the desks goes with the rug of the lounge. The color of the walls also goes on, paler, in the walls between the rooms, the carpets and the ground outside (`PAINT_IN`). The carpet of a room where someone works keeps the color of that room.
    - Eight lights (user: 「조명을 좀더 다양하게 할수있나?」, 「시스템 컬러랑 상관없이 적용할수있도록 하자」): `아침`, `낮`, `흐린 날`, `아늑하게` and `노을` are bright, `저녁`, `밤` and `네온` dark. A light that is picked decides this by itself (`isNight`, read by `isNightOffice`), whatever the theme of the page; only without one does the office go with the theme, as `아늑하게` or `저녁`. Before, each light had a bright and a dark form, and on a dark page `아침` and `낮` hardly differed. Signs, names and the card go with the office (`data-theme` on their layer), the bar with the page. What a light does is its entry in `MOODS`: where the sun stands, its color and that of the sky, how bright the lamps are and which color they lean to (`lampColor`), bloom, and the large pale surfaces that carry it. `네온` also has strips along the walls (`neon`). The ground outside is lit too, so under a colored light its own color is kept quiet.
    - The choice is kept in the browser (`localStorage` key `concos-interior`), apart from the seed in `concos-office`, so it stays when another office is drawn.
  - **Labels (2027-01-02, user: 「라벨이 평소에는 간단한 한줄로 사무실방 위에 표시하게 하고, 사무실을 클릭하면 그 사무실방만 강조되면서 (다른 사무실방은 흑백같은 처리) 디테일한 라벨카드가 나오는건 어때?」)**: each room has one line, number and title, over the corner at its back, at most 85 % as wide as the room; where two would meet, the one behind is only its number. Opening a room (its task is picked, or the room without a number is pressed) hands `focus` to the renderer, which draws everything outside that room gray, and shows the card: project, count of work records, whole title, and a row for each of the crew. The card stands on the side of the room where it covers the least of it and then goes along with the room; it is kept in the window only when it opens. Names are over all heads again (user: 「캐릭터의 이름표는 왜 없어졌어?」); those of the other rooms stay under the card. Tried before and dropped: everything in one sign at the front corner, signs outside the building with lines (mockup #185), and new places for them while zoomed (「라벨이 화면에 맞게 이동할 필요는 없어」). `shortNames` leaves the project out of a name.
  - Furniture is sent to the graphics card only when a report, card, note, seat, room or the theme changes; the people with every picture. Twice as many dots as the page has are drawn, at most 6 million, fewer once moving pictures take longer than 34 ms. Without WebGL 2 a notice points to the other views.
  - Nothing is made up: a bubble holds a message, a `next_step` or a blocker. Only messages newer than the last one seen are shown.
  - CPU: a full frame rate only while something moves, else about 11 pictures a second, none while the tab is hidden or the movement is off. 16 agents at rest take about 1% of the main thread, and a picture about 2 ms of an RTX 5080. Weaker graphics cards have not been measured.
  - Sending reaches one agent per message and is recorded under the person's name; the loopback address and the one-time login are unchanged.

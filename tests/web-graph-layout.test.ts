import { describe, expect, it } from "vitest";
import type { AgentSummary, MessageSummary, TaskSummary } from "../src/web/_defs/types.js";
import {
    GRAPH_DIMS,
    agentNodeId,
    buildAgentsGraph,
    computeMessageArc,
    evalCubic,
    fileNodeId,
    laneNodeId,
    labelPointOnArc,
    messageEdgeId,
    resolvePositions,
    taskFrameId,
    type AgentNodeData,
    type ProjectLaneNodeData,
    type TaskFrameNodeData,
} from "../src/web/components/AgentsGraph/graph-layout.js";

const noop = () => {};

function sampleSmallRoom(): { agents: AgentSummary[]; tasks: TaskSummary[]; messages: MessageSummary[] } {
    const agents: AgentSummary[] = [
        {
            agent_id: "agt_m",
            name: "AK:A 마스터",
            client: "Antigravity CLI",
            role: "총괄, 기획, 설계",
            next_step: "웹 UI 관계도 검수",
            status: "working",
            workspace_path: "C:\\projects\\me\\npm.concos",
            pending_count: 1,
            editing: ["src/web/App.tsx"],
        },
        {
            agent_id: "agt_d1",
            name: "AK:A 개발01",
            client: "Claude Code",
            role: "프론트엔드",
            status: "working",
            blocker: "답변 대기",
            workspace_path: "C:\\projects\\me\\npm.concos",
            editing: ["src/web/App.tsx", "src/web/TopBar.tsx"],
        },
        {
            agent_id: "agt_l1",
            name: "AK:L 문서",
            client: "Codex",
            role: "문서 인덱싱",
            status: "waiting",
            workspace_path: "C:\\projects\\me\\npm.librian",
            editing: ["src/indexer.ts"],
        },
    ];
    const tasks: TaskSummary[] = [
        { id: 10, title: "드로어 전환", status: "open", workspace_path: "C:\\projects\\me\\npm.concos", on: ["AK:A 개발01"], working: ["AK:A 개발01"] },
        { id: 11, title: "완료된 작업", status: "done", workspace_path: "C:\\projects\\me\\npm.concos", on: ["AK:A 마스터"], working: [] },
        { id: 12, title: "인덱서 대기", status: "waiting", waiting_on: "스펙 확정", workspace_path: "C:\\projects\\me\\npm.librian", on: ["AK:L 문서"], working: [] },
        { id: 13, title: "접근성 점검", status: "open", workspace_path: "C:\\projects\\me\\npm.concos", on: [], working: [] },
    ];
    const messages: MessageSummary[] = [
        {
            id: 41,
            from_name: "AK:A 개발01",
            to_name: "AK:A 마스터",
            waiting_on: ["AK:A 마스터"],
            resolved: false,
            kind: "question",
            text: "1180px로 확정할까요?",
            at: "2026-12-21T10:00:00Z",
        },
    ];
    return { agents, tasks, messages };
}

function sampleLargeRoom(): { agents: AgentSummary[]; tasks: TaskSummary[]; messages: MessageSummary[] } {
    const squad137 = ["PF:A 마스터", "PF:A 설계02", "PF:A 개발01", "PF:A 개발02", "PF:A 개발03", "PF:A 개발04"];
    const squad72 = ["PF:D 마스터", "PFC:D 개발12", "PFC:D 개발14"];
    const standby = ["PF:D 정리", "PF:D 비전", "PF:A 설계01", "PF:D 법무검토", "PF:D 설계2", "PFC:D 개발11"];

    const agents: AgentSummary[] = [
        ...squad137.map((name, i) => ({
            agent_id: `pf_137_${i}`,
            name,
            client: i === 1 ? "Antigravity CLI" : "Antigravity",
            role: i === 0 ? "총괄, 에이전트 관리" : "개발, 구현",
            status: "waiting",
            workspace_path: "C:\\projects\\platform",
        })),
        ...squad72.map((name, i) => ({
            agent_id: `pf_72_${i}`,
            name,
            client: "Claude Code",
            role: i === 0 ? "PF 전체 조율" : "플랫폼 개발",
            status: "waiting",
            workspace_path: "C:\\projects\\platform",
        })),
        ...standby.map((name, i) => ({
            agent_id: `pf_st_${i}`,
            name,
            client: "Claude Code",
            role: i === 0 ? "파일 정리, 용량 확보" : "지원",
            status: i === 1 ? "working" : "waiting",
            blocker: i === 0 ? "사용자 결정 대기: CR 산출물 삭제" : undefined,
            workspace_path: "C:\\projects\\platform",
        })),
        { agent_id: "me_1", name: "AK:A 마스터", client: "Antigravity CLI", role: "총괄, 기획", status: "working", workspace_path: "C:\\projects\\me" },
        { agent_id: "me_2", name: "AK:A 개발02", client: "Antigravity", role: "개발", status: "waiting", workspace_path: "C:\\projects\\me" },
        { agent_id: "repo_1", name: "SK:A 스킬", client: "Antigravity", role: "스킬 관리", status: "waiting", workspace_path: "C:\\projects\\repo" },
        { agent_id: "rea_1", name: "rea", client: "Claude Code", status: "waiting", workspace_path: "C:\\projects\\rea" },
    ];

    const tasks: TaskSummary[] = [
        { id: 137, title: "커리큘럼 대체 — 코스 시스템 시안", status: "open", workspace_path: "C:\\projects\\platform", on: squad137, working: ["PF:A 마스터"] },
        { id: 72, title: "마루 런처 관리자 메뉴", status: "open", workspace_path: "C:\\projects\\platform", on: squad72, working: [] },
    ];

    return { agents, tasks, messages: [] };
}

describe("buildAgentsGraph (Option 1+3 hybrid)", () => {
    it("places solo & unassigned tasks as project header chips + agent #id tags, with zero Task->Agent wires", () => {
        const { agents, tasks, messages } = sampleSmallRoom();
        const built = buildAgentsGraph({
            agents,
            tasks,
            messages,
            savedPositions: {},
            problemsOnly: false,
            spotlight: false,
            animatePulse: true,
            selectedKey: null,
            onSelectAgent: noop,
            onSelectTask: noop,
            onSelectMessage: noop,
            onSelectFile: noop,
        });

        // No standalone task frames for solo/unassigned tasks; done task #11 excluded
        expect(built.nodes.some((n) => n.type === "taskFrame")).toBe(false);
        expect(built.edges.some((e) => e.id.startsWith("et:"))).toBe(false);

        // Header chips carry solo task #10 and unassigned task #13 (not done #11)
        const concosLane = built.nodes.find((n) => n.id === laneNodeId("npm.concos"));
        const laneData = concosLane?.data as unknown as ProjectLaneNodeData;
        expect(laneData.headerTasks.map((t) => t.id)).toEqual([10, 13]);

        // Solo agent carries clickable #10 task tag on its card
        const dev1 = built.nodes.find((n) => n.id === agentNodeId("agt_d1"));
        const dev1Data = dev1?.data as unknown as AgentNodeData;
        expect(dev1Data.taskTags.map((t) => t.id)).toEqual([10]);

        // Files sit below agents; overlaps & unread questions stay tracked
        const appFile = built.nodes.find((n) => n.id === fileNodeId("npm.concos", "src/web/App.tsx"));
        expect(dev1!.position.y).toBeLessThan(appFile!.position.y);
        expect(built.problemIds.has(fileNodeId("npm.concos", "src/web/App.tsx"))).toBe(true);
        expect(built.messageLinks).toHaveLength(1);
        expect(built.messageLinks[0]?.hot).toBe(true);
        expect(built.edges.some((e) => e.id === messageEdgeId(41, "agt_m"))).toBe(true);
    });

    it("wraps 2+ member tasks in TaskGroupFrames and packs large multi-project rooms on a 2D shelf", () => {
        const { agents, tasks, messages } = sampleLargeRoom();
        const built = buildAgentsGraph({
            agents,
            tasks,
            messages,
            savedPositions: {},
            problemsOnly: false,
            spotlight: false,
            animatePulse: true,
            selectedKey: null,
            onSelectAgent: noop,
            onSelectTask: noop,
            onSelectMessage: noop,
            onSelectFile: noop,
        });

        // No file nodes when nobody is editing files
        expect(built.nodes.some((n) => n.type === "fileNode")).toBe(false);

        // Multi-agent tasks #137 (6) and #72 (3) become TaskGroupFrames enclosing their agents
        const frame137 = built.nodes.find((n) => n.id === taskFrameId(137));
        const frame72 = built.nodes.find((n) => n.id === taskFrameId(72));
        expect(frame137).toBeDefined();
        expect(frame72).toBeDefined();
        expect((frame137!.data as unknown as TaskFrameNodeData).assigneeCount).toBe(6);
        expect((frame72!.data as unknown as TaskFrameNodeData).assigneeCount).toBe(3);

        // Agents inside #137 do not repeat #137 as a footer card tag
        const pfMaster = built.nodes.find((n) => n.id === agentNodeId("pf_137_0"));
        expect((pfMaster!.data as unknown as AgentNodeData).taskTags).toHaveLength(0);

        // Platform lane records standby divider for unassigned agents; small projects share Shelf Row 2
        const platformLane = built.nodes.find((n) => n.id === laneNodeId("platform"));
        const platformData = platformLane?.data as unknown as ProjectLaneNodeData;
        expect(platformData.standbyDividerY).not.toBeNull();
        expect(platformData.blockedCount).toBe(1);

        const meLane = built.nodes.find((n) => n.id === laneNodeId("me"));
        const repoLane = built.nodes.find((n) => n.id === laneNodeId("repo"));
        const reaLane = built.nodes.find((n) => n.id === laneNodeId("rea"));
        expect(meLane?.position.y).toBe(repoLane?.position.y);
        expect(repoLane?.position.y).toBe(reaLane?.position.y);
    });

    it("supports task spotlight dimming and preserves dragged node positions", () => {
        const { agents, tasks, messages } = sampleLargeRoom();
        // from below the task chips of its lane
        const saved = { [agentNodeId("pf_137_0")]: { x: 1200, y: GRAPH_DIMS.framePadTop } };
        const built = buildAgentsGraph({
            agents,
            tasks,
            messages,
            savedPositions: saved,
            problemsOnly: false,
            spotlight: true,
            animatePulse: false,
            selectedKey: "t:72",
            onSelectAgent: noop,
            onSelectTask: noop,
            onSelectMessage: noop,
            onSelectFile: noop,
        });

        const origin = built.origins[agentNodeId("pf_137_0")];
        expect(built.nodes.find((n) => n.id === agentNodeId("pf_137_0"))?.position).toEqual({ x: origin.x + 1200, y: origin.y + GRAPH_DIMS.framePadTop });
        expect((built.nodes.find((n) => n.id === taskFrameId(137))?.data as unknown as TaskFrameNodeData).dimmed).toBe(true);
        expect((built.nodes.find((n) => n.id === taskFrameId(72))?.data as unknown as TaskFrameNodeData).dimmed).toBe(false);
        expect((built.nodes.find((n) => n.id === agentNodeId("pf_72_0"))?.data as unknown as AgentNodeData).dimmed).toBe(false);
        expect((built.nodes.find((n) => n.id === agentNodeId("pf_137_0"))?.data as unknown as AgentNodeData).dimmed).toBe(true);
    });

    it("computes overhead corridor message arcs cleanly", () => {
        const adj = computeMessageArc({ x: 100, y: 200 }, { x: 370, y: 200 }, 0);
        expect(evalCubic(adj.x0, adj.y0, adj.x1, adj.y1, adj.x2, adj.y2, adj.x3, adj.y3, 0)).toEqual({ x: adj.x0, y: adj.y0 });
        expect(evalCubic(adj.x0, adj.y0, adj.x1, adj.y1, adj.x2, adj.y2, adj.x3, adj.y3, 1)).toEqual({ x: adj.x3, y: adj.y3 });
        expect(adj.midY).toBeLessThan(200);
    });

    it("leaves room for every row of task chips above the task frames", () => {
        const { agents, tasks, messages } = sampleLargeRoom();
        const unassigned: TaskSummary[] = Array.from({ length: 16 }, (_, index) => ({
            id: 200 + index,
            title: `미배정 작업 ${index}`,
            status: "open",
            workspace_path: "C:\\projects\\platform",
            on: [],
            working: [],
        }));
        const frameTop = (extra: TaskSummary[]) => {
            const built = buildAgentsGraph({
                agents, tasks: [...tasks, ...extra], messages, savedPositions: {}, problemsOnly: false,
                spotlight: false, animatePulse: false, selectedKey: null,
                onSelectAgent: noop, onSelectTask: noop, onSelectMessage: noop, onSelectFile: noop,
            });
            const lane = built.nodes.find((n) => n.id === laneNodeId("platform"))!;
            const cols = (lane.data as unknown as ProjectLaneNodeData).headerCols;
            return { cols, top: built.nodes.find((n) => n.id === taskFrameId(137))!.position.y - lane.position.y };
        };

        const one = frameTop(unassigned.slice(0, 1));
        const many = frameTop(unassigned);
        expect(many.cols).toBe(3);
        // 16 chips in 3 columns make 6 rows, 5 more than one
        expect(many.top - one.top).toBe(5 * GRAPH_DIMS.chipRow);
    });

    it("counts blocked agents as problems, not tasks that wait", () => {
        const { agents, tasks, messages } = sampleSmallRoom();
        const built = buildAgentsGraph({
            agents, tasks, messages, savedPositions: {}, problemsOnly: false,
            spotlight: false, animatePulse: false, selectedKey: null,
            onSelectAgent: noop, onSelectTask: noop, onSelectMessage: noop, onSelectFile: noop,
        });
        // the blocked agent, the shared file and the unanswered question; #12 only waits
        expect(built.problemCount).toBe(3);
        expect(built.problemIds.has(taskFrameId(12))).toBe(false);
        expect(built.problemIds.has(taskFrameId(10))).toBe(true);
    });

    it("returns a dragged card to its place when it would cover another", () => {
        const ideal = { "a:1": { x: 0, y: 0 }, "a:2": { x: 300, y: 0 }, "a:3": { x: 600, y: 0 } };
        expect(resolvePositions(ideal, { "a:1": { x: 320, y: 20 } })).toEqual(ideal);
        // two cards that swapped places cover nothing
        const swapped = { "a:1": { x: 300, y: 0 }, "a:2": { x: 0, y: 0 } };
        expect(resolvePositions(ideal, swapped)).toEqual({ ...ideal, ...swapped });
    });

    it("never covers a card, a task chip or another project, wherever cards were dragged", () => {
        const { agents, tasks, messages } = sampleLargeRoom();
        const chips: TaskSummary[] = Array.from({ length: 16 }, (_, index) => ({
            id: 200 + index,
            title: `미배정 작업 ${index}`,
            status: "open",
            workspace_path: "C:\\projects\\platform",
            on: [],
            working: [],
        }));
        const wide = { width: 1280, height: 720, cols: null };
        const build = (savedPositions: Record<string, { x: number; y: number }>, canvas?: typeof wide) => buildAgentsGraph({
            agents, tasks: [...tasks, ...chips], messages, savedPositions, canvas, problemsOnly: false,
            spotlight: false, animatePulse: false, selectedKey: null,
            onSelectAgent: noop, onSelectTask: noop, onSelectMessage: noop, onSelectFile: noop,
        });
        type Built = ReturnType<typeof build>;
        const rectsOf = (built: Built, type: string) => built.nodes.filter((node) => node.type === type)
            .map((node) => ({ id: node.id, x: node.position.x, y: node.position.y, w: node.initialWidth!, h: node.initialHeight! }));
        const meet = (a: ReturnType<typeof rectsOf>[number], b: ReturnType<typeof rectsOf>[number]) =>
            a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        const overlaps = (built: Built) => {
            const lanes = rectsOf(built, "projectLane");
            const frames = rectsOf(built, "taskFrame");
            const cards = [...rectsOf(built, "agentNode"), ...rectsOf(built, "fileNode")];
            const headers = lanes.map((lane) => {
                const data = built.nodes.find((node) => node.id === lane.id)!.data as unknown as ProjectLaneNodeData;
                const rows = Math.ceil(data.headerTasks.length / Math.max(1, data.headerCols));
                return { ...lane, id: `chips of ${lane.id}`, h: rows === 0 ? 40 : 44 + rows * GRAPH_DIMS.chipRow };
            });
            const found: string[] = [];
            for(const group of [lanes, frames, cards]) {
                group.forEach((a, index) => group.slice(index + 1).filter((b) => meet(a, b)).forEach((b) => found.push(`${a.id} x ${b.id}`)));
            }
            for(const header of headers) {
                [...frames, ...cards].filter((other) => meet(header, other)).forEach((other) => found.push(`${header.id} x ${other.id}`));
            }
            return found;
        };

        const cardIds = Object.keys(build({}).origins);
        let seed = 7;
        const random = (from: number, to: number) => {
            seed = (seed * 48271) % 2147483647;
            return from + (seed % (to - from));
        };
        expect(overlaps(build({}))).toEqual([]);
        expect(overlaps(build({}, wide))).toEqual([]);
        // a wide canvas is filled sideways, so everything is drawn larger; dragging does not change the columns
        const scale = ({ bounds }: Built) => Math.min(wide.width / bounds.width, wide.height / bounds.height);
        expect(scale(build({}, wide))).toBeGreaterThan(scale(build({})) * 1.1);
        expect(build({ [cardIds[0]]: { x: 3000, y: 900 } }, wide).cols).toBe(build({}, wide).cols);
        for(let round = 0; round < 200; round++) {
            const saved = Object.fromEntries(Array.from({ length: 1 + (round % 5) }, () => [
                cardIds[random(0, cardIds.length)], { x: random(-900, 1800), y: random(-900, 1500) },
            ]));
            expect(overlaps(build(saved, round % 2 === 0 ? wide : undefined)), JSON.stringify(saved)).toEqual([]);
        }
    });

    it("fades what the selected card is not connected to and brings its lines above the cards", () => {
        const { agents, tasks, messages } = sampleSmallRoom();
        const build = (spotlight: boolean) => buildAgentsGraph({
            agents, tasks, messages, savedPositions: {}, problemsOnly: false,
            spotlight, animatePulse: false, selectedKey: agentNodeId("agt_m"),
            onSelectAgent: noop, onSelectTask: noop, onSelectMessage: noop, onSelectFile: noop,
        });
        const isDimmed = (built: ReturnType<typeof build>, id: string) => (built.nodes.find((n) => n.id === id)!.data as { dimmed: boolean }).dimmed;

        // selected by the page, not picked in the graph: nothing fades and every line runs behind the cards
        const plain = build(false);
        expect(plain.nodes.some((n) => (n.data as { dimmed: boolean }).dimmed)).toBe(false);
        expect(plain.edges.every((edge) => edge.zIndex! < 0)).toBe(true);

        const picked = build(true);
        const own = agentNodeId("agt_m");
        expect(isDimmed(picked, own)).toBe(false);
        for(const edge of picked.edges) {
            const touches = edge.source === own || edge.target === own;
            expect(edge.zIndex! > 1000, edge.id).toBe(touches);
            if(touches) {
                expect(isDimmed(picked, edge.source)).toBe(false);
                expect(isDimmed(picked, edge.target)).toBe(false);
            }
        }
        expect(picked.edges.some((edge) => edge.zIndex! > 1000)).toBe(true);
        expect(picked.nodes.some((n) => (n.data as { dimmed: boolean }).dimmed)).toBe(true);
    });

    it("moves an arc's label off a card under its middle", () => {
        const arc = computeMessageArc({ x: 0, y: 0 }, { x: 900, y: 400 }, 0);
        const card = { x: arc.midX - 60, y: arc.midY - 40, w: 120, h: 80 };
        expect(labelPointOnArc(arc, [])).toBe(0.5);
        const t = labelPointOnArc(arc, [card]);
        const point = evalCubic(arc.x0, arc.y0, arc.x1, arc.y1, arc.x2, arc.y2, arc.x3, arc.y3, t);
        expect(t).not.toBe(0.5);
        // a second label on the same arc goes beside the first
        const first = { x: arc.midX - 46, y: arc.midY - 12, w: 92, h: 24 };
        const beside = labelPointOnArc(arc, [], [first]);
        const other = evalCubic(arc.x0, arc.y0, arc.x1, arc.y1, arc.x2, arc.y2, arc.x3, arc.y3, beside);
        expect(Math.abs(other.x - arc.midX) >= 92 || Math.abs(other.y - arc.midY) >= 24).toBe(true);
        expect(Math.abs(point.x - arc.midX) > 60 || Math.abs(point.y - arc.midY) > 40).toBe(true);
    });
});

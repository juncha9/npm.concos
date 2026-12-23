import { describe, expect, it } from "vitest";
import type { AgentSummary, MessageSummary, TaskSummary } from "../src/web/_defs/types.js";
import {
    agentNodeId,
    buildAgentsGraph,
    computeMessageArc,
    evalCubic,
    fileNodeId,
    laneNodeId,
    messageEdgeId,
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
            hoveredNodeId: null,
            focusedTaskId: null,
            hoveredTaskId: null,
            animatePulse: true,
            selectedKey: null,
            onSelectAgent: noop,
            onSelectTask: noop,
            onHoverTask: noop,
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
            hoveredNodeId: null,
            focusedTaskId: null,
            hoveredTaskId: null,
            animatePulse: true,
            selectedKey: null,
            onSelectAgent: noop,
            onSelectTask: noop,
            onHoverTask: noop,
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
        const saved = { [agentNodeId("pf_137_0")]: { x: 512, y: 240 } };
        const built = buildAgentsGraph({
            agents,
            tasks,
            messages,
            savedPositions: saved,
            problemsOnly: false,
            hoveredNodeId: null,
            focusedTaskId: 72,
            hoveredTaskId: null,
            animatePulse: false,
            selectedKey: "t:72",
            onSelectAgent: noop,
            onSelectTask: noop,
            onHoverTask: noop,
            onSelectMessage: noop,
            onSelectFile: noop,
        });

        expect(built.nodes.find((n) => n.id === agentNodeId("pf_137_0"))?.position).toEqual({ x: 512, y: 240 });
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
});

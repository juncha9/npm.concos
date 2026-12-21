import { describe, expect, it } from "vitest";
import type { AgentSummary, MessageSummary, TaskSummary } from "../src/web/_defs/types.js";
import {
    agentNodeId,
    buildAgentsGraph,
    computeMessageArc,
    evalCubic,
    fileNodeId,
    messageEdgeId,
    taskNodeId,
} from "../src/web/components/AgentsGraph/graph-layout.js";

const noop = () => {};

function sampleData(): { agents: AgentSummary[]; tasks: TaskSummary[]; messages: MessageSummary[] } {
    const agents: AgentSummary[] = [
        {
            agent_id: "agt_m",
            name: "AK:A 마스터",
            client: "Antigravity CLI",
            status: "working",
            workspace_path: "C:\\projects\\me\\npm.concos",
            pending_count: 1,
            editing: ["src/web/App.tsx"],
        },
        {
            agent_id: "agt_d1",
            name: "AK:A 개발01",
            client: "Claude Code",
            status: "working",
            blocker: "답변 대기",
            workspace_path: "C:\\projects\\me\\npm.concos",
            editing: ["src/web/App.tsx", "src/web/TopBar.tsx"],
        },
        {
            agent_id: "agt_l1",
            name: "AK:L 문서",
            client: "Codex",
            status: "working",
            workspace_path: "C:\\projects\\me\\npm.librian",
            editing: ["src/indexer.ts"],
        },
    ];
    const tasks: TaskSummary[] = [
        { id: 10, title: "드로어 전환", status: "open", workspace_path: "C:\\projects\\me\\npm.concos", on: ["AK:A 개발01"], working: ["AK:A 개발01"] },
        { id: 11, title: "완료된 작업", status: "done", workspace_path: "C:\\projects\\me\\npm.concos", on: ["AK:A 마스터"], working: [] },
        { id: 12, title: "인덱서 대기", status: "waiting", waiting_on: "스펙 확정", workspace_path: "C:\\projects\\me\\npm.librian", on: ["AK:L 문서"], working: [] },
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

describe("buildAgentsGraph", () => {
    it("builds 3-column nodes, file overlaps, task links, and unread question arcs", () => {
        const { agents, tasks, messages } = sampleData();
        const built = buildAgentsGraph({
            agents,
            tasks,
            messages,
            savedPositions: {},
            problemsOnly: false,
            hoveredNodeId: null,
            animatePulse: true,
            selectedKey: null,
            onSelectAgent: noop,
            onSelectTask: noop,
            onSelectMessage: noop,
            onSelectFile: noop,
        });

        // Done task #11 is excluded; 2 lanes + 3 files + 3 agents + 2 active tasks = 10 nodes
        expect(built.nodes.some((n) => n.id === taskNodeId(11))).toBe(false);
        expect(built.nodes.some((n) => n.id === taskNodeId(10))).toBe(true);
        expect(built.nodes.some((n) => n.id === fileNodeId("npm.concos", "src/web/App.tsx"))).toBe(true);

        // App.tsx is marked as overlap and placed in problemIds
        expect(built.problemIds.has(fileNodeId("npm.concos", "src/web/App.tsx"))).toBe(true);
        expect(built.problemIds.has(fileNodeId("npm.librian", "src/indexer.ts"))).toBe(false);

        // Unread question from 개발01 -> 마스터 resolves by display name and sets hot=true
        expect(built.messageLinks).toHaveLength(1);
        expect(built.messageLinks[0]?.hot).toBe(true);
        expect(built.edges.some((e) => e.id === messageEdgeId(41, "agt_m"))).toBe(true);

        // Agent -> Task edge resolves by agent display name in task.on
        expect(built.edges.some((e) => e.id === "et:agt_d1:10")).toBe(true);
    });

    it("preserves saved positions for dragged nodes while slotting new nodes cleanly", () => {
        const { agents, tasks, messages } = sampleData();
        const saved = { [agentNodeId("agt_d1")]: { x: 512, y: 240 } };
        const built = buildAgentsGraph({
            agents,
            tasks,
            messages,
            savedPositions: saved,
            problemsOnly: true,
            hoveredNodeId: null,
            animatePulse: false,
            selectedKey: "a:agt_d1",
            onSelectAgent: noop,
            onSelectTask: noop,
            onSelectMessage: noop,
            onSelectFile: noop,
        });

        const d1Node = built.nodes.find((n) => n.id === agentNodeId("agt_d1"));
        expect(d1Node?.position).toEqual({ x: 512, y: 240 });

        const nonProblemFile = built.nodes.find((n) => n.id === fileNodeId("npm.librian", "src/indexer.ts"));
        expect((nonProblemFile?.data as { dimmed?: boolean })?.dimmed).toBe(true);
    });

    it("evaluates message cubic arc endpoints accurately", () => {
        const arc = computeMessageArc({ x: 292, y: 100 }, { x: 292, y: 200 }, 0);
        const start = evalCubic(arc.x0, arc.y0, arc.x1, arc.y1, arc.x2, arc.y2, arc.x3, arc.y3, 0);
        const end = evalCubic(arc.x0, arc.y0, arc.x1, arc.y1, arc.x2, arc.y2, arc.x3, arc.y3, 1);
        expect(start).toEqual({ x: arc.x0, y: arc.y0 });
        expect(end).toEqual({ x: arc.x3, y: arc.y3 });
        expect(arc.midX).toBeGreaterThan(arc.x0);
    });
});

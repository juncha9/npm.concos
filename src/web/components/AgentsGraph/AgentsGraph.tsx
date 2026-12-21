import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { Button } from "@heroui/react";
import {
    Background,
    BackgroundVariant,
    MiniMap,
    ReactFlow,
    ReactFlowProvider,
    useReactFlow,
    type ColorMode,
    type Edge,
    type Node,
    type OnNodeDrag,
    type OnNodesChange,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { AgentSummary, FileSelection, MessageSummary, TaskSummary } from "@/_defs/types";
import { ICONS } from "@/_libs/icons";
import {
    buildAgentsGraph,
    clearSavedPositions,
    loadSavedPositions,
    savePositions,
    type AgentNodeData,
    type FileNodeData,
    type MessageEdgeData,
    type SavedPositions,
    type TaskNodeData,
} from "./graph-layout";
import { GRAPH_EDGE_TYPES, GRAPH_NODE_TYPES } from "./GraphNodes";
import { LivePulseLayer } from "./LivePulseLayer";
import styles from "./AgentsGraph.module.scss";

export interface AgentsGraphProps {
    agents: AgentSummary[];
    tasks: TaskSummary[];
    messages: MessageSummary[];
    activitySeries: number[];
    selectedProject: string;
    hasFilter: boolean;
    selectedKey: string | null;
    onSelectAgent: (agentId: string) => void;
    onSelectTask: (taskId: number) => void;
    onSelectMessage: (messageId: number) => void;
    onSelectFile: (file: FileSelection) => void;
    onResetFilters: () => void;
}

function useDocumentColorMode(): ColorMode {
    const [mode, setMode] = useState<ColorMode>(() =>
        document.documentElement.classList.contains("dark") ? "dark" : "light",
    );

    useEffect(() => {
        const update = () => {
            setMode(document.documentElement.classList.contains("dark") ? "dark" : "light");
        };
        const observer = new MutationObserver(update);
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] });
        return () => observer.disconnect();
    }, []);

    return mode;
}

function usePrefersReducedMotion(): boolean {
    const [reduced, setReduced] = useState<boolean>(() =>
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
    );

    useEffect(() => {
        const media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
        if(!media) return;
        const onChange = () => setReduced(media.matches);
        media.addEventListener("change", onChange);
        return () => media.removeEventListener("change", onChange);
    }, []);

    return reduced;
}

function minimapNodeColor(node: Node): string {
    if(node.type === "projectLane") return "transparent";
    if(node.type === "fileNode") {
        const d = node.data as unknown as FileNodeData;
        return d.overlap ? "var(--danger)" : "var(--border)";
    }
    if(node.type === "taskNode") {
        const d = node.data as unknown as TaskNodeData;
        return d.task.status === "waiting" ? "var(--warning)" : "var(--muted)";
    }
    if(node.type === "agentNode") {
        const d = node.data as unknown as AgentNodeData;
        if(d.agent.blocker) return "var(--danger)";
        if(d.agent.status === "working") return "var(--accent)";
        if(d.agent.status === "finished") return "var(--success)";
        if(d.agent.status === "waiting") return "var(--warning)";
        return "var(--muted)";
    }
    return "var(--border)";
}

function AgentsGraphInner({
    agents,
    tasks,
    messages,
    activitySeries,
    selectedProject,
    hasFilter,
    selectedKey,
    onSelectAgent,
    onSelectTask,
    onSelectMessage,
    onSelectFile,
    onResetFilters,
}: AgentsGraphProps) {
    const { fitView, zoomIn, zoomOut } = useReactFlow();
    const colorMode = useDocumentColorMode();
    const reducedMotion = usePrefersReducedMotion();

    const [problemsOnly, setProblemsOnly] = useState(false);
    const [playing, setPlaying] = useState<boolean>(() => reducedMotion == false);
    const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
    const draggingRef = useRef(false);
    const [savedPositions, setSavedPositions] = useState<SavedPositions>(() => loadSavedPositions(selectedProject));
    const savedPositionsRef = useRef(savedPositions);
    savedPositionsRef.current = savedPositions;

    // Reload saved positions whenever project scope changes
    useEffect(() => {
        setSavedPositions(loadSavedPositions(selectedProject));
    }, [selectedProject]);

    const built = useMemo(
        () =>
            buildAgentsGraph({
                agents,
                tasks,
                messages,
                savedPositions,
                problemsOnly,
                hoveredNodeId,
                animatePulse: playing && reducedMotion == false,
                selectedKey,
                onSelectAgent,
                onSelectTask,
                onSelectMessage,
                onSelectFile,
            }),
        [
            agents,
            tasks,
            messages,
            savedPositions,
            problemsOnly,
            hoveredNodeId,
            playing,
            reducedMotion,
            selectedKey,
            onSelectAgent,
            onSelectTask,
            onSelectMessage,
            onSelectFile,
        ],
    );

    const [nodes, setNodes] = useState<Node[]>(built.nodes);
    useEffect(() => {
        setNodes((prev) => {
            const prevMap = new Map(prev.map((n) => [n.id, n]));
            return built.nodes.map((next) => {
                const old = prevMap.get(next.id);
                if(old == null) return next;
                return {
                    ...old,
                    ...next,
                    measured: old.measured,
                    selected: old.selected,
                    position: draggingRef.current ? old.position : next.position,
                };
            });
        });
    }, [built.nodes]);

    // Fit cleanly on scope change once nodes settle
    const fittedScopeRef = useRef<string | null>(null);
    useEffect(() => {
        if(built.nodes.length === 0) return;
        if(fittedScopeRef.current === selectedProject) return;
        fittedScopeRef.current = selectedProject;
        const timer = window.setTimeout(() => {
            void fitView({ padding: 0.14, duration: 180 });
        }, 40);
        return () => window.clearTimeout(timer);
    }, [built.nodes.length, selectedProject, fitView]);

    const handleNodesChange: OnNodesChange<Node> = useCallback((changes) => {
        setNodes((prev) => changes.applyTo(prev));
    }, []);

    const handleNodeDragStart: OnNodeDrag<Node> = useCallback(() => {
        draggingRef.current = true;
        setHoveredNodeId(null);
    }, []);

    const handleNodeDragStop: OnNodeDrag<Node> = useCallback(
        (_event, node, draggedNodes) => {
            draggingRef.current = false;
            const movedList = draggedNodes.length > 0 ? draggedNodes : [node];
            const next: SavedPositions = { ...savedPositionsRef.current };
            for(const dragged of movedList) {
                if(dragged.type === "projectLane") continue;
                next[dragged.id] = {
                    x: Math.round(dragged.position.x),
                    y: Math.round(dragged.position.y),
                };
            }
            setSavedPositions(next);
            savePositions(selectedProject, next);
        },
        [selectedProject],
    );

    const handleAutoArrange = useCallback(() => {
        clearSavedPositions(selectedProject);
        setSavedPositions({});
        window.setTimeout(() => {
            void fitView({ padding: 0.14, duration: 220 });
        }, 30);
    }, [selectedProject, fitView]);

    const handleNodeClick = useCallback((_event: React.MouseEvent, node: Node) => {
        if(node.type === "agentNode") {
            const d = node.data as unknown as AgentNodeData;
            d.onSelectAgent(d.agent.agent_id);
        }
        else if(node.type === "taskNode") {
            const d = node.data as unknown as TaskNodeData;
            d.onSelectTask(d.task.id);
        }
        else if(node.type === "fileNode") {
            const d = node.data as unknown as FileNodeData;
            d.onSelectFile({ path: d.path, project: d.project, editors: d.editors });
        }
    }, []);

    const handleEdgeClick = useCallback((_event: React.MouseEvent, edge: Edge) => {
        if(edge.type !== "messageArc" || edge.data == null) return;
        const d = edge.data as unknown as MessageEdgeData;
        d.onSelectMessage(d.message.id);
    }, []);

    if(agents.length === 0 && tasks.filter((t) => t.status !== "done").length === 0) {
        return (
            <div className={styles.empty_wrap}>
                <h2>{hasFilter ? "조건에 맞는 에이전트가 없습니다" : "연결된 에이전트가 없습니다"}</h2>
                <p>{hasFilter ? "검색어나 상태·프로젝트 필터를 초기화하면 전체 관계도를 볼 수 있습니다." : "에이전트가 대기실에 참여하면 파일·작업·메시지 관계가 자동으로 그려집니다."}</p>
                {hasFilter && (
                    <Button variant="secondary" size="sm" onPress={onResetFilters}>
                        필터 초기화
                    </Button>
                )}
            </div>
        );
    }

    return (
        <div className={styles.graph_shell} data-testid="agents-graph">
            <ReactFlow
                nodes={nodes}
                edges={built.edges}
                nodeTypes={GRAPH_NODE_TYPES}
                edgeTypes={GRAPH_EDGE_TYPES}
                forceColorMode={colorMode}
                fitView
                fitViewOptions={{ padding: 0.14 }}
                minZoom={0.35}
                maxZoom={2.2}
                nodesConnectable={false}
                elementsSelectable
                deleteKeyCode={null}
                onNodesChange={handleNodesChange}
                onNodeClick={handleNodeClick}
                onNodeDragStart={handleNodeDragStart}
                onNodeDragStop={handleNodeDragStop}
                onEdgeClick={handleEdgeClick}
                onNodeMouseEnter={(_e, node) => {
                    if(draggingRef.current == false && node.type !== "projectLane") {
                        setHoveredNodeId(node.id);
                    }
                }}
                onNodeMouseLeave={() => {
                    if(draggingRef.current == false) {
                        setHoveredNodeId(null);
                    }
                }}
                proOptions={{ hideAttribution: true }}
            >
                <svg width={0} height={0} aria-hidden="true">
                    <defs>
                        <marker id="concos-ah-msg" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--muted)" />
                        </marker>
                        <marker id="concos-ah-hot" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                            <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--accent)" />
                        </marker>
                    </defs>
                </svg>

                <Background variant={BackgroundVariant.Dots} gap={22} size={1} />
                <MiniMap
                    pannable
                    zoomable
                    style={{ width: 132, height: 84 }}
                    nodeColor={minimapNodeColor}
                    nodeStrokeWidth={0}
                    maskColor="color-mix(in oklab, var(--background) 70%, transparent)"
                />

                <LivePulseLayer
                    agents={agents}
                    messages={messages}
                    messageLinks={built.messageLinks}
                    activitySeries={activitySeries}
                    playing={playing}
                    reducedMotion={reducedMotion}
                    problemsOnly={problemsOnly}
                    problemIds={built.problemIds}
                    onSelectAgent={onSelectAgent}
                    onSelectMessage={onSelectMessage}
                />
            </ReactFlow>

            <div className={styles.hud_top}>
                <div className={styles.legend}>
                    <span><i className={styles.lg_box} />파일 · 에이전트 · 작업</span>
                    <span><i className={`${styles.lg_line} ${styles.lg_line_danger}`} />편집 겹침</span>
                    <span><i className={`${styles.lg_line} ${styles.lg_line_accent}`} />질문 · 메시지 흐름</span>
                </div>

                <div className={styles.viewbar} role="toolbar" aria-label="관계도 도구">
                    <Button
                        size="sm"
                        variant={problemsOnly ? "primary" : "ghost"}
                        aria-pressed={problemsOnly}
                        onPress={() => setProblemsOnly((v) => !v)}
                    >
                        문제만 강조
                    </Button>
                    <Button size="sm" variant="ghost" onPress={handleAutoArrange}>
                        자동 정렬
                    </Button>
                    <span className={styles.vb_sep} aria-hidden="true" />
                    <Button
                        size="sm"
                        variant="ghost"
                        isDisabled={reducedMotion}
                        aria-pressed={playing == false}
                        onPress={() => setPlaying((v) => !v)}
                    >
                        <Icon icon={playing && reducedMotion == false ? ICONS.pause : ICONS.play} width={13} height={13} />
                        {playing && reducedMotion == false ? "일시정지" : "재생"}
                    </Button>
                    <span className={styles.vb_sep} aria-hidden="true" />
                    <Button size="sm" variant="ghost" onPress={() => { void fitView({ padding: 0.14, duration: 180 }); }}>
                        <Icon icon={ICONS.fitView} width={13} height={13} />
                        전체 맞춤
                    </Button>
                    <Button size="sm" variant="ghost" isIconOnly aria-label="축소" onPress={() => { void zoomOut({ duration: 150 }); }}>
                        <Icon icon={ICONS.minus} width={14} height={14} />
                    </Button>
                    <Button size="sm" variant="ghost" isIconOnly aria-label="확대" onPress={() => { void zoomIn({ duration: 150 }); }}>
                        <Icon icon={ICONS.plus} width={14} height={14} />
                    </Button>
                </div>
            </div>
        </div>
    );
}

export function AgentsGraph(props: AgentsGraphProps) {
    return (
        <ReactFlowProvider>
            <AgentsGraphInner {...props} />
        </ReactFlowProvider>
    );
}

export default AgentsGraph;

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
    useViewport,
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

const FIT_VIEW_OPTS = { padding: 0.1, maxZoom: 1.05 } as const;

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
        if(!media) {
            return;
        }
        const onChange = () => setReduced(media.matches);
        media.addEventListener("change", onChange);
        return () => media.removeEventListener("change", onChange);
    }, []);

    return reduced;
}

function minimapNodeColor(node: Node): string {
    if(node.type === "projectLane" || node.type === "taskFrame") return "transparent";
    if(node.type === "fileNode") {
        const d = node.data as unknown as FileNodeData;
        return d.overlap ? "var(--danger)" : "var(--border)";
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

/** Isolated viewport reader so zoom readout updates without re-rendering the graph nodes. */
function ZoomReadout() {
    const { zoom } = useViewport();
    return <span className={`${styles.zoom_pct} tabular`}>{Math.round(zoom * 100)}%</span>;
}

function AgentsGraphInner({
    agents,
    tasks,
    messages,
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
    const [showMinimap, setShowMinimap] = useState(false);
    const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
    const [focusedTaskId, setFocusedTaskId] = useState<number | null>(null);
    const [hoveredTaskId, setHoveredTaskId] = useState<number | null>(null);
    const draggingRef = useRef(false);
    const [savedPositions, setSavedPositions] = useState<SavedPositions>(() => loadSavedPositions(selectedProject));
    const savedPositionsRef = useRef(savedPositions);
    savedPositionsRef.current = savedPositions;

    useEffect(() => {
        setSavedPositions(loadSavedPositions(selectedProject));
        setFocusedTaskId(null);
        setHoveredTaskId(null);
    }, [selectedProject]);

    const handleSelectTask = useCallback(
        (taskId: number) => {
            setFocusedTaskId((prev) => (prev === taskId ? null : taskId));
            onSelectTask(taskId);
        },
        [onSelectTask],
    );

    const built = useMemo(
        () =>
            buildAgentsGraph({
                agents,
                tasks,
                messages,
                savedPositions,
                problemsOnly,
                hoveredNodeId,
                focusedTaskId,
                hoveredTaskId,
                animatePulse: playing && reducedMotion == false,
                selectedKey,
                onSelectAgent,
                onSelectTask: handleSelectTask,
                onHoverTask: setHoveredTaskId,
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
            focusedTaskId,
            hoveredTaskId,
            playing,
            reducedMotion,
            selectedKey,
            onSelectAgent,
            handleSelectTask,
            onSelectMessage,
            onSelectFile,
        ],
    );

    const [nodes, setNodes] = useState<Node[]>(built.nodes);
    const [nodesScope, setNodesScope] = useState<string>(selectedProject);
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
        setNodesScope(selectedProject);
    }, [built.nodes, selectedProject]);

    // Fit cleanly AFTER nodes state actually commits for the new project scope
    const fittedScopeRef = useRef<string | null>(null);
    useEffect(() => {
        if(nodes.length === 0) return;
        if(nodesScope !== selectedProject) return;
        if(fittedScopeRef.current === selectedProject) return;
        fittedScopeRef.current = selectedProject;
        let raf2 = 0;
        const raf1 = requestAnimationFrame(() => {
            raf2 = requestAnimationFrame(() => {
                void fitView({ ...FIT_VIEW_OPTS, duration: 200 });
            });
        });
        return () => {
            cancelAnimationFrame(raf1);
            if(raf2 !== 0) cancelAnimationFrame(raf2);
        };
    }, [nodes.length, nodesScope, selectedProject, fitView]);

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
                if(dragged.type === "projectLane" || dragged.type === "taskFrame") continue;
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
            void fitView({ ...FIT_VIEW_OPTS, duration: 220 });
        }, 30);
    }, [selectedProject, fitView]);

    const handleNodeClick = useCallback((_event: React.MouseEvent, node: Node) => {
        if(node.type === "agentNode") {
            const d = node.data as unknown as AgentNodeData;
            d.onSelectAgent(d.agent.agent_id);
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

    const hasCustomLayout = Object.keys(savedPositions).length > 0;

    if(agents.length === 0 && tasks.filter((t) => t.status !== "done").length === 0) {
        return (
            <div className={styles.empty_wrap}>
                <h2>{hasFilter ? "조건에 맞는 에이전트가 없습니다" : "연결된 에이전트가 없습니다"}</h2>
                <p>{hasFilter ? "검색어나 상태·프로젝트 필터를 초기화하면 전체 관계도를 볼 수 있습니다." : "에이전트가 대기실에 참여하면 공동 작업·메시지·파일 관계가 자동으로 그려집니다."}</p>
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
            <div className={styles.toolbar} role="toolbar" aria-label="관계도 도구">
                <div className={styles.legend}>
                    <span className={styles.lg_item}>
                        <i className={styles.lg_frame} />
                        공동 작업 영역
                    </span>
                    <span className={styles.lg_item}>
                        <i className={`${styles.lg_line} ${styles.lg_line_danger}`} />
                        편집 겹침
                    </span>
                    <span className={styles.lg_item}>
                        <i className={styles.lg_arc} />
                        메시지 흐름
                    </span>
                </div>

                <div className={styles.toolbar_controls}>
                    {focusedTaskId != null && (
                        <Button
                            size="sm"
                            variant="secondary"
                            className={styles.tb_btn}
                            onPress={() => setFocusedTaskId(null)}
                        >
                            #{focusedTaskId} 강조 해제
                        </Button>
                    )}

                    <Button
                        size="sm"
                        variant={problemsOnly ? "primary" : "ghost"}
                        aria-pressed={problemsOnly}
                        className={styles.tb_btn}
                        onPress={() => setProblemsOnly((v) => !v)}
                    >
                        문제만 강조
                        {built.problemCount > 0 && (
                            <span className={`${styles.tb_count} ${problemsOnly ? styles.tb_count_on : ""} tabular`}>
                                {built.problemCount}
                            </span>
                        )}
                    </Button>

                    <Button size="sm" variant="ghost" className={styles.tb_btn} onPress={handleAutoArrange}>
                        <Icon icon={ICONS.layoutGrid} width={13} height={13} />
                        자동 정렬
                        {hasCustomLayout && <span className={styles.tb_dot} aria-hidden="true" />}
                    </Button>

                    <span className={styles.tb_sep} aria-hidden="true" />

                    <Button
                        size="sm"
                        variant="ghost"
                        isDisabled={reducedMotion}
                        aria-pressed={playing == false}
                        className={styles.tb_btn}
                        onPress={() => setPlaying((v) => !v)}
                    >
                        <Icon icon={playing && reducedMotion == false ? ICONS.pause : ICONS.play} width={12} height={12} />
                        {playing && reducedMotion == false ? "흐름 끄기" : "흐름 켜기"}
                    </Button>

                    <Button
                        size="sm"
                        variant={showMinimap ? "secondary" : "ghost"}
                        isIconOnly
                        aria-label="미니맵 표시 전환"
                        aria-pressed={showMinimap}
                        className={styles.tb_icon_btn}
                        onPress={() => setShowMinimap((v) => !v)}
                    >
                        <Icon icon={ICONS.map} width={14} height={14} />
                    </Button>

                    <span className={styles.tb_sep} aria-hidden="true" />

                    <Button
                        size="sm"
                        variant="ghost"
                        className={styles.tb_btn}
                        onPress={() => {
                            void fitView({ ...FIT_VIEW_OPTS, duration: 180 });
                        }}
                    >
                        <Icon icon={ICONS.fitView} width={13} height={13} />
                        전체 맞춤
                    </Button>

                    <div className={styles.zoom_group}>
                        <Button
                            size="sm"
                            variant="ghost"
                            isIconOnly
                            aria-label="축소"
                            className={styles.tb_icon_btn}
                            onPress={() => {
                                void zoomOut({ duration: 150 });
                            }}
                        >
                            <Icon icon={ICONS.minus} width={13} height={13} />
                        </Button>
                        <ZoomReadout />
                        <Button
                            size="sm"
                            variant="ghost"
                            isIconOnly
                            aria-label="확대"
                            className={styles.tb_icon_btn}
                            onPress={() => {
                                void zoomIn({ duration: 150 });
                            }}
                        >
                            <Icon icon={ICONS.plus} width={13} height={13} />
                        </Button>
                    </div>
                </div>
            </div>

            <div className={styles.canvas_wrap}>
                <ReactFlow
                    nodes={nodes}
                    edges={built.edges}
                    nodeTypes={GRAPH_NODE_TYPES}
                    edgeTypes={GRAPH_EDGE_TYPES}
                    forceColorMode={colorMode}
                    fitView
                    fitViewOptions={FIT_VIEW_OPTS}
                    minZoom={0.35}
                    maxZoom={2.0}
                    nodesConnectable={false}
                    elementsSelectable
                    deleteKeyCode={null}
                    onNodesChange={handleNodesChange}
                    onNodeClick={handleNodeClick}
                    onPaneClick={() => setFocusedTaskId(null)}
                    onNodeDragStart={handleNodeDragStart}
                    onNodeDragStop={handleNodeDragStop}
                    onEdgeClick={handleEdgeClick}
                    onNodeMouseEnter={(_e, node) => {
                        if(draggingRef.current == false && node.type !== "projectLane" && node.type !== "taskFrame") {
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
                            <marker id="concos-ah-msg" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
                                <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--muted)" />
                            </marker>
                            <marker id="concos-ah-hot" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                                <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--accent)" />
                            </marker>
                        </defs>
                    </svg>

                    <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
                    {showMinimap && (
                        <MiniMap
                            pannable
                            zoomable
                            style={{ width: 148, height: 92 }}
                            nodeColor={minimapNodeColor}
                            nodeStrokeWidth={0}
                            maskColor="color-mix(in oklab, var(--background) 72%, transparent)"
                        />
                    )}

                    <LivePulseLayer
                        agents={agents}
                        messages={messages}
                        messageLinks={built.messageLinks}
                        playing={playing}
                        reducedMotion={reducedMotion}
                        problemsOnly={problemsOnly}
                        problemIds={built.problemIds}
                        onSelectAgent={onSelectAgent}
                        onSelectMessage={onSelectMessage}
                        dockSlotId="concos-graph-live-footer"
                    />
                </ReactFlow>
            </div>
            <div id="concos-graph-live-footer" className={styles.footer_slot} />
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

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
    type MessageEdgeData,
    type SavedPositions,
} from "./graph-layout";
import { GRAPH_EDGE_TYPES, GRAPH_NODE_TYPES } from "./GraphNodes";
import { roomShape, routeLines, type RouteLink } from "./graph-routes";
import { LivePulseLayer } from "./LivePulseLayer";
import styles from "./AgentsGraph.module.scss";

export interface AgentsGraphProps {
    agents: AgentSummary[];
    tasks: TaskSummary[];
    messages: MessageSummary[];
    activitySeries: number[];
    selectedProject: string;
    selectedKey: string | null;
    onSelectAgent: (agentId: string) => void;
    onSelectTask: (taskId: number) => void;
    onSelectMessage: (messageId: number) => void;
    onSelectFile: (file: FileSelection) => void;
    onClearSelection: () => void;
}

const FIT_PADDING_PX = 24;
const FIT_MAX_ZOOM = 1.05;
/** Below this the cards cannot be read, so a crowded room opens at its top instead of whole. */
const READABLE_ZOOM = 0.6;
const MIN_ZOOM = 0.2;
const NARROW_CANVAS_PX = 640;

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
    selectedKey,
    onSelectAgent,
    onSelectTask,
    onSelectMessage,
    onSelectFile,
    onClearSelection,
}: AgentsGraphProps) {
    const { setViewport, zoomIn, zoomOut } = useReactFlow();
    const canvasRef = useRef<HTMLDivElement>(null);
    const colorMode = useDocumentColorMode();
    const reducedMotion = usePrefersReducedMotion();

    const [problemsOnly, setProblemsOnly] = useState(false);
    const [playing, setPlaying] = useState<boolean>(() => reducedMotion == false);
    const [showMinimap, setShowMinimap] = useState(false);
    // on once something is picked here, so the agent the page selects by itself does not fade the rest
    const [spotlight, setSpotlight] = useState(false);
    const draggingRef = useRef(false);
    const [canvasSize, setCanvasSize] = useState<{ width: number; height: number } | null>(null);
    const colsRef = useRef<number | null>(null);
    /** The view follows the room's size until the user moves it. */
    const followRef = useRef(true);
    const [savedPositions, setSavedPositions] = useState<SavedPositions>(() => loadSavedPositions(selectedProject));
    const savedPositionsRef = useRef(savedPositions);
    savedPositionsRef.current = savedPositions;

    useEffect(() => {
        setSavedPositions(loadSavedPositions(selectedProject));
        setSpotlight(false);
    }, [selectedProject]);

    useEffect(() => {
        if(selectedKey == null) {
            setSpotlight(false);
        }
    }, [selectedKey]);

    const selectedKeyRef = useRef(selectedKey);
    selectedKeyRef.current = selectedKey;
    /** Singles an item out, or ends it when that item is picked again. */
    const pick = useCallback((key: string) => {
        setSpotlight((on) => on == false || selectedKeyRef.current !== key);
    }, []);

    const handleSelectAgent = useCallback((agentId: string) => {
        pick(`a:${agentId}`);
        onSelectAgent(agentId);
    }, [pick, onSelectAgent]);

    const handleSelectTask = useCallback((taskId: number) => {
        pick(`t:${taskId}`);
        onSelectTask(taskId);
    }, [pick, onSelectTask]);

    const handleSelectMessage = useCallback((messageId: number) => {
        pick(`m:${messageId}`);
        onSelectMessage(messageId);
    }, [pick, onSelectMessage]);

    const handleSelectFile = useCallback((file: FileSelection) => {
        pick(`f:${file.path}`);
        onSelectFile(file);
    }, [pick, onSelectFile]);

    const built = useMemo(
        () =>
            buildAgentsGraph({
                agents,
                tasks,
                messages,
                savedPositions,
                canvas: canvasSize == null ? undefined : { ...canvasSize, cols: colsRef.current },
                problemsOnly,
                spotlight,
                animatePulse: playing && reducedMotion == false,
                selectedKey,
                onSelectAgent: handleSelectAgent,
                onSelectTask: handleSelectTask,
                onSelectMessage: handleSelectMessage,
                onSelectFile: handleSelectFile,
            }),
        [
            agents,
            tasks,
            messages,
            savedPositions,
            canvasSize,
            problemsOnly,
            spotlight,
            playing,
            reducedMotion,
            selectedKey,
            handleSelectAgent,
            handleSelectTask,
            handleSelectMessage,
            handleSelectFile,
        ],
    );

    const originsRef = useRef(built.origins);
    originsRef.current = built.origins;
    colsRef.current = canvasSize == null ? null : built.cols;

    const [nodes, setNodes] = useState<Node[]>(built.nodes);
    // from the cards on screen, so the lines follow a card while it is dragged
    const room = useMemo(() => roomShape(nodes), [nodes]);
    const lines = useMemo(() => routeLines(built.edges.map((edge): RouteLink => ({
        id: edge.id,
        from: edge.source,
        to: edge.target,
        labelled: (edge.data as MessageEdgeData).hot,
    })), room), [built.edges, room]);
    const edges = useMemo(
        () => built.edges.map((edge) => ({ ...edge, data: { ...edge.data, line: lines.get(edge.id) } })),
        [built.edges, lines],
    );
    /** The way a message travels: along the line between the two when there is one. */
    const pathBetween = useCallback((from: string, to: string): { path: string; backwards: boolean } | null => {
        const shown = built.edges.find((edge) => (edge.source === from && edge.target === to) || (edge.source === to && edge.target === from));
        if(shown != null) {
            const line = lines.get(shown.id);
            return line == null ? null : { path: line.path, backwards: shown.source !== from };
        }
        const line = routeLines([{ id: "message", from, to, labelled: false }], room).get("message");
        return line == null ? null : { path: line.path, backwards: false };
    }, [built.edges, lines, room]);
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

    useEffect(() => {
        const canvas = canvasRef.current;
        if(canvas == null) return;
        const observer = new ResizeObserver(() => {
            setCanvasSize({ width: canvas.clientWidth, height: canvas.clientHeight });
        });
        observer.observe(canvas);
        return () => observer.disconnect();
    }, []);

    const { width: boundsW, height: boundsH } = built.bounds;
    const fitRoom = useCallback((duration: number, minZoom: number) => {
        if(canvasSize == null || boundsW === 0) return;
        if(canvasSize.width < NARROW_CANVAS_PX && minZoom > MIN_ZOOM) {
            // the whole room would be too small to read here, so it opens at the first project
            void setViewport({ x: -12, y: -12, zoom: 0.85 });
            return;
        }
        // the layout starts 28 from the corner
        const roomW = boundsW - 28;
        const roomH = boundsH - 28;
        const fitting = Math.min((canvasSize.width - FIT_PADDING_PX * 2) / roomW, (canvasSize.height - FIT_PADDING_PX * 2) / roomH);
        const zoom = Math.min(FIT_MAX_ZOOM, Math.max(minZoom, fitting));
        const spaceX = canvasSize.width - roomW * zoom;
        const spaceY = canvasSize.height - roomH * zoom;
        void setViewport({
            x: Math.max(FIT_PADDING_PX, spaceX / 2) - 28 * zoom,
            y: Math.max(FIT_PADDING_PX, spaceY / 2) - 28 * zoom,
            zoom,
        }, { duration });
    }, [canvasSize, boundsW, boundsH, setViewport]);

    useEffect(() => {
        followRef.current = true;
        colsRef.current = null;
    }, [selectedProject]);

    useEffect(() => {
        if(followRef.current && nodesScope === selectedProject && draggingRef.current == false) {
            fitRoom(0, READABLE_ZOOM);
        }
    }, [fitRoom, nodesScope, selectedProject]);

    const handleNodesChange: OnNodesChange<Node> = useCallback((changes) => {
        setNodes((prev) => changes.applyTo(prev));
    }, []);

    const handleNodeDragStart: OnNodeDrag<Node> = useCallback(() => {
        draggingRef.current = true;
    }, []);

    const handleNodeDragStop: OnNodeDrag<Node> = useCallback(
        (_event, node, draggedNodes) => {
            draggingRef.current = false;
            // the view stays where the card was dropped
            followRef.current = false;
            const movedList = draggedNodes.length > 0 ? draggedNodes : [node];
            const next: SavedPositions = { ...savedPositionsRef.current };
            for(const dragged of movedList) {
                if(dragged.type === "projectLane" || dragged.type === "taskFrame") continue;
                const origin = originsRef.current[dragged.id] ?? { x: 0, y: 0 };
                next[dragged.id] = {
                    x: Math.round(dragged.position.x - origin.x),
                    y: Math.round(dragged.position.y - origin.y),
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
        colsRef.current = null;
        followRef.current = true;
        fitRoom(220, READABLE_ZOOM);
    }, [selectedProject, fitRoom]);

    const handleEdgeClick = useCallback((_event: React.MouseEvent, edge: Edge) => {
        if(edge.type !== "messageLine" || edge.data == null) return;
        const d = edge.data as unknown as MessageEdgeData;
        d.onSelectMessage(d.message.id);
    }, []);

    const hasCustomLayout = Object.keys(savedPositions).length > 0;

    return (
        <div className={styles.graph_shell} data-testid="agents-graph">
            <div className={styles.toolbar} role="toolbar" aria-label="관계도 도구">
                <div className={styles.legend}>
                    <span className={styles.lg_item}>
                        <i className={styles.lg_frame} />
                        공동 작업 영역
                    </span>
                    <span className={styles.lg_item}>
                        <i className={styles.lg_line} />
                        답을 기다리는 질문
                    </span>
                </div>

                <div className={styles.toolbar_controls}>
                    {spotlight && (
                        <Button
                            size="sm"
                            variant="secondary"
                            className={styles.tb_btn}
                            onPress={() => setSpotlight(false)}
                        >
                            강조 해제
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
                        {hasCustomLayout && <span className={styles.tb_dot} role="img" aria-label="직접 옮긴 카드 있음" title="직접 옮긴 카드가 있습니다" />}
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
                            followRef.current = false;
                            fitRoom(180, MIN_ZOOM);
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
                                followRef.current = false;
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
                                followRef.current = false;
                                void zoomIn({ duration: 150 });
                            }}
                        >
                            <Icon icon={ICONS.plus} width={13} height={13} />
                        </Button>
                    </div>
                </div>
            </div>

            <div ref={canvasRef} className={styles.canvas_wrap}>
                <ReactFlow
                    nodes={nodes}
                    edges={edges}
                    nodeTypes={GRAPH_NODE_TYPES}
                    edgeTypes={GRAPH_EDGE_TYPES}
                    forceColorMode={colorMode}
                    minZoom={MIN_ZOOM}
                    onMoveStart={(event) => {
                        // null when the view was moved from code
                        if(event != null) {
                            followRef.current = false;
                        }
                    }}
                    maxZoom={2.0}
                    nodesConnectable={false}
                    elementsSelectable
                    zIndexMode="manual"
                    deleteKeyCode={null}
                    onNodesChange={handleNodesChange}
                    onPaneClick={onClearSelection}
                    onNodeDragStart={handleNodeDragStart}
                    onNodeDragStop={handleNodeDragStop}
                    onEdgeClick={handleEdgeClick}
                    proOptions={{ hideAttribution: true }}
                >
                    <svg width={0} height={0} aria-hidden="true">
                        <defs>
                            <marker id="concos-ah-msg" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
                                <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--muted)" />
                            </marker>
                            <marker id="concos-ah-hot" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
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
                        pathBetween={pathBetween}
                        playing={playing}
                        reducedMotion={reducedMotion}
                        problemsOnly={problemsOnly}
                        problemIds={built.problemIds}
                        onSelectAgent={handleSelectAgent}
                        onSelectMessage={handleSelectMessage}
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

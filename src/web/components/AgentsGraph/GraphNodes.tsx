import { BaseEdge, EdgeLabelRenderer, Handle, Position, useInternalNode, type EdgeProps, type EdgeTypes, type NodeProps, type NodeTypes } from "@xyflow/react";
import { formatTokens } from "@/_libs/format";
import { AgentStatusTag } from "@/components/StatusTag/StatusTag";
import {
    computeMessageArc,
    type AgentNodeData,
    type FileNodeData,
    type MessageEdgeData,
    type ProjectLaneNodeData,
    type TaskNodeData,
} from "./graph-layout";
import styles from "./AgentsGraph.module.scss";

function ProjectLaneNode({ data }: NodeProps) {
    const lane = data as unknown as ProjectLaneNodeData;
    return (
        <div
            className={`${styles.lane} ${lane.dimmed ? styles.dimmed : ""}`}
            style={{ width: lane.width, height: lane.height }}
        >
            <div className={styles.lane_header}>
                <strong className={styles.lane_title}>{lane.project}</strong>
                <span className={styles.lane_count}>에이전트 {lane.agentCount}</span>
                {lane.blockedCount > 0 && <span className={styles.lane_blocked}>막힘 {lane.blockedCount}</span>}
            </div>
        </div>
    );
}

function FileNode({ data }: NodeProps) {
    const file = data as unknown as FileNodeData;
    return (
        <div
            role="button"
            tabIndex={0}
            data-graph-file={file.path}
            className={`${styles.node_file} ${file.overlap ? styles.node_file_overlap : ""} ${file.selected ? styles.node_selected : ""} ${file.dimmed ? styles.dimmed : ""}`}
            title={file.path}
            onClick={() => file.onSelectFile({ path: file.path, project: file.project, editors: file.editors })}
            onKeyDown={(e) => {
                if(e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    file.onSelectFile({ path: file.path, project: file.project, editors: file.editors });
                }
            }}
        >
            <span className={`${styles.file_name} mono`}>{file.basename}</span>
            {file.overlap && <span className={styles.file_badge}>겹침 {file.editors.length}</span>}
            <Handle id="file-out" type="source" position={Position.Right} className={styles.handle_hidden} />
        </div>
    );
}

function AgentNode({ data }: NodeProps) {
    const item = data as unknown as AgentNodeData;
    const { agent } = item;
    const isBlocked = Boolean(agent.blocker);
    const pending = agent.pending_count ?? 0;

    return (
        <div
            role="button"
            tabIndex={0}
            data-graph-agent={agent.agent_id}
            className={[
                styles.node_agent,
                isBlocked ? styles.node_agent_blocked : "",
                item.hasUnreadQuestion ? styles.node_agent_question : "",
                item.hasUnreadQuestion && item.animatePulse ? styles.node_agent_pulse : "",
                item.selected ? styles.node_selected : "",
                item.dimmed ? styles.dimmed : "",
            ].filter(Boolean).join(" ")}
            onClick={() => item.onSelectAgent(agent.agent_id)}
            onKeyDown={(e) => {
                if(e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    item.onSelectAgent(agent.agent_id);
                }
            }}
        >
            <Handle id="agent-left" type="target" position={Position.Left} className={styles.handle_hidden} />
            <div className={styles.agent_top}>
                <strong className={styles.agent_name}>{agent.name}</strong>
                <AgentStatusTag agent={agent} />
            </div>
            <div className={styles.agent_meta}>
                <span>{agent.client}</span>
                {pending > 0 && <span className={styles.agent_pending}>대기 {pending}</span>}
                {agent.context != null && <span className="tabular">{formatTokens(agent.context)}</span>}
            </div>
            <Handle id="agent-msg-out" type="source" position={Position.Right} style={{ top: "32%" }} className={styles.handle_hidden} />
            <Handle id="agent-msg-in" type="target" position={Position.Right} style={{ top: "48%" }} className={styles.handle_hidden} />
            <Handle id="agent-task" type="source" position={Position.Right} style={{ top: "68%" }} className={styles.handle_hidden} />
        </div>
    );
}

function TaskNode({ data }: NodeProps) {
    const item = data as unknown as TaskNodeData;
    const { task } = item;
    const isWaiting = task.status === "waiting";
    const isUnassigned = (task.on?.length ?? 0) === 0;

    return (
        <div
            role="button"
            tabIndex={0}
            data-graph-task={task.id}
            className={[
                styles.node_task,
                isWaiting ? styles.node_task_waiting : "",
                isUnassigned ? styles.node_task_unassigned : "",
                item.selected ? styles.node_selected : "",
                item.dimmed ? styles.dimmed : "",
            ].filter(Boolean).join(" ")}
            onClick={() => item.onSelectTask(task.id)}
            onKeyDown={(e) => {
                if(e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    item.onSelectTask(task.id);
                }
            }}
        >
            <Handle id="task-in" type="target" position={Position.Left} className={styles.handle_hidden} />
            <div className={styles.task_sub}>
                <span className="tabular">#{task.id}</span>
                {isWaiting && <span className={styles.task_wait_tag}>대기 중</span>}
                {isUnassigned && <span>배정 없음</span>}
            </div>
            <div className={styles.task_title}>{task.title}</div>
        </div>
    );
}

function MessageArcEdge({ id, source, target, data }: EdgeProps) {
    const edgeData = data as unknown as MessageEdgeData | undefined;
    const sourceNode = useInternalNode(source);
    const targetNode = useInternalNode(target);

    if(edgeData == null || sourceNode == null || targetNode == null) {
        return null;
    }

    const arc = computeMessageArc(
        sourceNode.internals.positionAbsolute,
        targetNode.internals.positionAbsolute,
        edgeData.arcIndex,
    );
    const path = `M ${arc.x0} ${arc.y0} C ${arc.x1} ${arc.y1}, ${arc.x2} ${arc.y2}, ${arc.x3} ${arc.y3}`;
    const stroke = edgeData.hot || edgeData.selected ? "var(--accent)" : "var(--muted)";
    const markerId = edgeData.hot || edgeData.selected ? "url(#concos-ah-hot)" : "url(#concos-ah-msg)";

    return (
        <>
            <BaseEdge
                id={id}
                path={path}
                interactionWidth={18}
                markerEnd={markerId}
                style={{
                    stroke,
                    strokeWidth: edgeData.hot || edgeData.selected ? 2.4 : 1.35,
                    opacity: edgeData.dimmed ? 0.12 : edgeData.hot || edgeData.selected ? 0.96 : 0.48,
                    cursor: "pointer",
                }}
            />
            {edgeData.hot && (
                <EdgeLabelRenderer>
                    <button
                        type="button"
                        className={`${styles.msg_badge} nodrag nopan ${edgeData.dimmed ? styles.dimmed : ""}`}
                        style={{
                            transform: `translate(-50%, -50%) translate(${arc.midX}px, ${arc.midY}px)`,
                        }}
                        onClick={(e) => {
                            e.stopPropagation();
                            edgeData.onSelectMessage(edgeData.message.id);
                        }}
                    >
                        질문 · 안 읽음
                    </button>
                </EdgeLabelRenderer>
            )}
        </>
    );
}

/** Module-level constant identities so React Flow never remounts nodes/edges on state updates. */
export const GRAPH_NODE_TYPES: NodeTypes = {
    projectLane: ProjectLaneNode,
    fileNode: FileNode,
    agentNode: AgentNode,
    taskNode: TaskNode,
};

export const GRAPH_EDGE_TYPES: EdgeTypes = {
    messageArc: MessageArcEdge,
};

import { Icon } from "@iconify/react";
import { BaseEdge, EdgeLabelRenderer, Handle, Position, useInternalNode, type EdgeProps, type EdgeTypes, type NodeProps, type NodeTypes } from "@xyflow/react";
import { contextPercent, formatAgo, formatTokens } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { AgentStatusTag, TaskStatusTag } from "@/components/StatusTag/StatusTag";
import {
    computeMessageArc,
    type AgentNodeData,
    type FileNodeData,
    type MessageEdgeData,
    type ProjectLaneNodeData,
    type TaskFrameNodeData,
    type TaskToneIndex,
} from "./graph-layout";
import styles from "./AgentsGraph.module.scss";

function toneClassOf(tone: TaskToneIndex): string {
    if(tone === 1) return styles.tone_1;
    if(tone === 2) return styles.tone_2;
    if(tone === 3) return styles.tone_3;
    return styles.tone_0;
}

function ProjectLaneNode({ data }: NodeProps) {
    const lane = data as unknown as ProjectLaneNodeData;
    return (
        <div
            className={`${styles.lane} ${lane.dimmed ? styles.dimmed : ""}`}
            style={{ width: lane.width, height: lane.height }}
        >
            <div className={styles.lane_header}>
                <div className={styles.lane_head_top}>
                    <Icon icon={ICONS.folder} width={14} height={14} className={styles.lane_icon} />
                    <strong className={styles.lane_title}>{lane.project}</strong>
                    <span className={`${styles.lane_pill} tabular`}>에이전트 {lane.agentCount}</span>
                    {lane.workingCount > 0 && (
                        <span className={`${styles.lane_pill} ${styles.lane_pill_accent} tabular`}>작업 중 {lane.workingCount}</span>
                    )}
                    {lane.blockedCount > 0 && (
                        <span className={`${styles.lane_pill} ${styles.lane_pill_danger} tabular`}>막힘 {lane.blockedCount}</span>
                    )}
                    {lane.overlapCount > 0 && (
                        <span className={`${styles.lane_pill} ${styles.lane_pill_danger} tabular`}>겹침 {lane.overlapCount}</span>
                    )}
                </div>

                {lane.headerTasks.length > 0 && (
                    <div className={`${styles.lane_tasks} nodrag nopan`}>
                        {lane.headerTasks.map((task) => {
                            const isActive = lane.focusedTaskId === task.id || lane.selectedTaskId === task.id;
                            const isUnassigned = task.assigneeCount === 0;
                            const shortTitle = task.title.length > 22 ? `${task.title.slice(0, 22)}…` : task.title;
                            return (
                                <button
                                    key={task.id}
                                    type="button"
                                    data-graph-task={task.id}
                                    className={[
                                        styles.lane_task_chip,
                                        toneClassOf(task.tone),
                                        isUnassigned ? styles.lane_task_unassigned : "",
                                        isActive ? styles.lane_task_active : "",
                                        "nodrag nopan",
                                    ].filter(Boolean).join(" ")}
                                    title={`#${task.id} ${task.title}${task.waitingOn ? ` (대기: ${task.waitingOn})` : ""}`}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        lane.onSelectTask(task.id);
                                    }}
                                    onMouseEnter={() => lane.onHoverTask(task.id)}
                                    onMouseLeave={() => lane.onHoverTask(null)}
                                >
                                    <i className={styles.tc_dot} aria-hidden="true" />
                                    <span className="mono tabular">#{task.id}</span>
                                    <span className={styles.lane_task_title}>{shortTitle}</span>
                                    <span className={`${styles.lane_task_meta} tabular`}>
                                        {isUnassigned ? "미배정" : task.status === "waiting" ? "대기" : `${task.assigneeCount}명`}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>

            {lane.standbyDividerY != null && lane.standbyLabel !== "" && (
                <div className={styles.standby_divider} style={{ top: lane.standbyDividerY }}>
                    <span className={styles.standby_label}>{lane.standbyLabel}</span>
                </div>
            )}
        </div>
    );
}

function TaskFrameNode({ data }: NodeProps) {
    const frame = data as unknown as TaskFrameNodeData;
    const { task } = frame;
    const isWaiting = task.status === "waiting";

    return (
        <div
            className={[
                styles.task_frame,
                toneClassOf(frame.tone),
                frame.selected || frame.focused ? styles.task_frame_active : "",
                frame.dimmed ? styles.dimmed : "",
            ].filter(Boolean).join(" ")}
            style={{ width: frame.width, height: frame.height }}
        >
            <button
                type="button"
                data-graph-task={task.id}
                className={`${styles.task_frame_head} nodrag nopan`}
                title={`#${task.id} ${task.title}`}
                onClick={(e) => {
                    e.stopPropagation();
                    frame.onSelectTask(task.id);
                }}
                onMouseEnter={() => frame.onHoverTask(task.id)}
                onMouseLeave={() => frame.onHoverTask(null)}
            >
                <span className={styles.tf_left}>
                    <span className={`${styles.tf_id} mono tabular`}>#{task.id}</span>
                    <strong className={styles.tf_title}>{task.title}</strong>
                </span>
                <span className={styles.tf_right}>
                    {isWaiting && task.waiting_on && (
                        <span className={styles.tf_wait} title={task.waiting_on}>대기: {task.waiting_on}</span>
                    )}
                    <TaskStatusTag status={task.status} />
                    <span className={`${styles.tf_count} tabular`}>공동 {frame.assigneeCount}명</span>
                </span>
            </button>
        </div>
    );
}

function AgentNode({ data }: NodeProps) {
    const item = data as unknown as AgentNodeData;
    const { agent } = item;
    const isBlocked = Boolean(agent.blocker);
    const pending = agent.pending_count ?? 0;
    const pct = contextPercent(agent.context);

    const statusRailClass = isBlocked
        ? styles.rail_danger
        : agent.ended
            ? styles.rail_muted
            : agent.status === "working"
                ? styles.rail_accent
                : agent.status === "waiting"
                    ? styles.rail_warning
                    : agent.status === "finished"
                        ? styles.rail_success
                        : styles.rail_muted;

    const activityText = agent.next_step?.trim() || "";
    const roleText = agent.role?.trim() || "";
    const showDualLines = isBlocked == false && roleText !== "" && activityText !== "" && roleText !== activityText;
    const singleBodyText = activityText || roleText || "진행 중인 작업 없음";

    return (
        <div
            role="button"
            tabIndex={0}
            data-graph-agent={agent.agent_id}
            className={[
                styles.node_agent,
                statusRailClass,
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
            <Handle id="agent-msg-out" type="source" position={Position.Right} className={styles.handle_hidden} />
            <Handle id="agent-msg-in" type="target" position={Position.Left} className={styles.handle_hidden} />

            <div className={styles.agent_top}>
                <strong className={styles.agent_name} title={agent.name}>{agent.name}</strong>
                <AgentStatusTag agent={agent} />
            </div>

            <div className={styles.agent_body}>
                {isBlocked ? (
                    <div className={styles.agent_blocker} title={agent.blocker}>
                        <Icon icon={ICONS.alert} width={12} height={12} className={styles.agent_blocker_icon} />
                        <span>{agent.blocker}</span>
                    </div>
                ) : showDualLines ? (
                    <>
                        <div className={styles.agent_role} title={roleText}>{roleText}</div>
                        <div className={styles.agent_activity} title={activityText}>{activityText}</div>
                    </>
                ) : (
                    <div
                        className={activityText || roleText ? styles.agent_activity : styles.agent_idle_note}
                        title={singleBodyText}
                    >
                        {singleBodyText}
                    </div>
                )}
            </div>

            <div className={styles.agent_footer}>
                <div className={styles.agent_foot_left}>
                    <span className={styles.agent_client} title={agent.client}>{agent.client}</span>
                    {item.taskTags.slice(0, 2).map((tag) => (
                        <button
                            key={tag.id}
                            type="button"
                            data-graph-task-tag={tag.id}
                            className={`${styles.agent_task_tag} ${toneClassOf(tag.tone)} mono tabular nodrag nopan`}
                            title={`#${tag.id} ${tag.title}`}
                            onClick={(e) => {
                                e.stopPropagation();
                                item.onSelectTask(tag.id);
                            }}
                            onMouseEnter={() => item.onHoverTask(tag.id)}
                            onMouseLeave={() => item.onHoverTask(null)}
                        >
                            #{tag.id}
                        </button>
                    ))}
                    {pending > 0 && (
                        <span className={`${styles.agent_chip} ${styles.agent_chip_accent} tabular`}>대기 {pending}</span>
                    )}
                    {item.editingCount > 0 && (
                        <span className={`${styles.agent_chip} ${item.hasOverlap ? styles.agent_chip_danger : ""} tabular`}>
                            파일 {item.editingCount}
                        </span>
                    )}
                </div>

                <div className={`${styles.agent_foot_right} tabular`}>
                    {agent.context != null ? (
                        <span className={styles.ctx_mini} title={`컨텍스트 ${formatTokens(agent.context)}`}>
                            {agent.context.window != null && agent.context.window > 0 && (
                                <span className={styles.ctx_bar} aria-hidden="true">
                                    <span
                                        className={`${styles.ctx_fill} ${pct >= 75 ? styles.ctx_fill_warn : ""}`}
                                        style={{ width: `${pct}%` }}
                                    />
                                </span>
                            )}
                            <span>{Math.round(agent.context.tokens / 1000)}k</span>
                        </span>
                    ) : (
                        <span className={styles.agent_ago}>{formatAgo(agent.updated_at)}</span>
                    )}
                </div>
            </div>

            <Handle id="agent-file-out" type="source" position={Position.Bottom} className={styles.handle_hidden} />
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
            className={[
                styles.node_file,
                file.overlap ? styles.node_file_overlap : "",
                file.selected ? styles.node_selected : "",
                file.dimmed ? styles.dimmed : "",
            ].filter(Boolean).join(" ")}
            title={file.path}
            onClick={() => file.onSelectFile({ path: file.path, project: file.project, editors: file.editors })}
            onKeyDown={(e) => {
                if(e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    file.onSelectFile({ path: file.path, project: file.project, editors: file.editors });
                }
            }}
        >
            <Handle id="file-in" type="target" position={Position.Top} className={styles.handle_hidden} />
            <Icon icon={ICONS.fileCode} width={15} height={15} className={file.overlap ? styles.file_icon_danger : styles.file_icon} />
            <div className={styles.file_text}>
                <span className={`${styles.file_name} mono`}>{file.basename}</span>
                {file.dirname && <span className={`${styles.file_dir} mono`}>{file.dirname}</span>}
            </div>
            {file.overlap && <span className={styles.file_badge}>겹침 {file.editors.length}</span>}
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
                    strokeWidth: edgeData.hot || edgeData.selected ? 2.2 : 1.35,
                    opacity: edgeData.dimmed ? 0.1 : edgeData.hot || edgeData.selected ? 0.96 : 0.46,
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
                        질문 · 미확인
                    </button>
                </EdgeLabelRenderer>
            )}
        </>
    );
}

/** Module-level constant identities so React Flow never remounts nodes/edges on state updates. */
export const GRAPH_NODE_TYPES: NodeTypes = {
    projectLane: ProjectLaneNode,
    taskFrame: TaskFrameNode,
    fileNode: FileNode,
    agentNode: AgentNode,
};

export const GRAPH_EDGE_TYPES: EdgeTypes = {
    messageArc: MessageArcEdge,
};

import { Icon } from "@iconify/react";
import { BaseEdge, EdgeLabelRenderer, Handle, Position, type EdgeProps, type EdgeTypes, type NodeProps, type NodeTypes } from "@xyflow/react";
import { contextPercent, formatAgo, formatTokens } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { AgentStatusTag, TaskStatusTag } from "@/components/StatusTag/StatusTag";
import {
    type AgentNodeData,
    type MessageEdgeData,
    type ProjectLaneNodeData,
    type TaskFrameNodeData,
    type TaskToneIndex,
} from "./graph-layout";
import type { RoutedLine } from "./graph-routes";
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
                    <div
                        className={`${styles.lane_tasks} nodrag nopan`}
                        style={{ width: lane.headerWidth, gridTemplateColumns: `repeat(${lane.headerCols}, minmax(0, 1fr))` }}
                    >
                        {lane.headerTasks.map((task) => {
                            const isActive = lane.selectedTaskId === task.id;
                            const isUnassigned = task.assigneeCount === 0;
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
                                >
                                    <i className={styles.tc_dot} aria-hidden="true" />
                                    <span className="mono tabular">#{task.id}</span>
                                    <span className={styles.lane_task_title}>{task.title}</span>
                                    <span className={`${styles.lane_task_meta} tabular`}>
                                        {task.status === "waiting" ? "대기 중" : isUnassigned ? "미배정" : `${task.assigneeCount}명`}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>

            {lane.standbyDivider != null && lane.standbyLabel !== "" && (
                <div className={styles.standby_divider} style={{ top: lane.standbyDivider.y, left: lane.standbyDivider.x }}>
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
                frame.selected ? styles.task_frame_active : "",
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
            >
                <span className={styles.tf_left}>
                    <span className={`${styles.tf_id} mono tabular`}>#{task.id}</span>
                    <strong className={styles.tf_title}>{task.title}</strong>
                </span>
                <span className={styles.tf_right}>
                    {isWaiting && task.waiting_on && (
                        <span className={styles.tf_wait} title={task.waiting_on}>대기: {task.waiting_on}</span>
                    )}
                    <span className={styles.tf_status}><TaskStatusTag status={task.status} /></span>
                    <span className={`${styles.tf_count} tabular`}>공동 {frame.assigneeCount}명</span>
                </span>
            </button>
        </div>
    );
}

function AgentNode({ data }: NodeProps) {
    const item = data as unknown as AgentNodeData;
    const { agent, sharedFile } = item;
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
                <div className={styles.agent_title}>
                    <strong className={styles.agent_name} title={agent.name}>{agent.name}</strong>
                    {roleText !== "" && <span className={styles.agent_role} title={roleText}>{roleText}</span>}
                </div>
                <AgentStatusTag agent={agent} />
            </div>

            <div className={styles.agent_body}>
                {isBlocked ? (
                    <div className={styles.agent_blocker} title={agent.blocker}>
                        <Icon icon={ICONS.alert} width={12} height={12} className={styles.agent_blocker_icon} />
                        <span>{agent.blocker}</span>
                    </div>
                ) : activityText !== "" ? (
                    <div className={styles.agent_activity} title={activityText}>{activityText}</div>
                ) : (
                    <div className={styles.agent_idle_note}>진행 중인 작업 없음</div>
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
                        >
                            #{tag.id}
                        </button>
                    ))}
                    {pending > 0 && (
                        <span className={`${styles.agent_chip} ${styles.agent_chip_accent} tabular`}>메시지 {pending}</span>
                    )}
                    {sharedFile != null && (
                        <button
                            type="button"
                            data-graph-file={sharedFile.path}
                            className={`${styles.agent_chip} ${styles.agent_chip_danger} nodrag nopan`}
                            title={`${sharedFile.path}\n${sharedFile.editors.map((editor) => editor.name).join(", ")}`}
                            onClick={(e) => {
                                e.stopPropagation();
                                item.onSelectFile(sharedFile);
                            }}
                        >
                            파일 겹침
                        </button>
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

        </div>
    );
}

function MessageLineEdge({ id, data }: EdgeProps) {
    const edgeData = data as unknown as MessageEdgeData & { line?: RoutedLine } | undefined;
    if(edgeData?.line == null) {
        return null;
    }
    const { path, label } = edgeData.line;
    const stroke = edgeData.hot || edgeData.selected ? "var(--accent)" : "var(--muted)";
    const markerId = edgeData.hot || edgeData.selected ? "url(#concos-ah-hot)" : "url(#concos-ah-msg)";

    return (
        <>
            <BaseEdge
                id={id}
                path={path}
                interactionWidth={18}
                markerEnd={markerId}
                markerStart={edgeData.both ? markerId : undefined}
                style={{
                    stroke,
                    strokeWidth: edgeData.hot || edgeData.selected ? 2.2 : 1.35,
                    opacity: edgeData.dimmed ? 0.1 : edgeData.hot || edgeData.selected ? 0.96 : 0.7,
                    cursor: "pointer",
                }}
            />
            {label != null && (
                <EdgeLabelRenderer>
                    <button
                        type="button"
                        className={`${styles.msg_badge} nodrag nopan ${edgeData.dimmed ? styles.dimmed : ""}`}
                        style={{
                            transform: `translate(-50%, -50%) translate(${label.x}px, ${label.y}px)`,
                        }}
                        onClick={(e) => {
                            e.stopPropagation();
                            edgeData.onSelectMessage(edgeData.message.id);
                        }}
                    >
                        답변 대기 질문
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
    agentNode: AgentNode,
};

export const GRAPH_EDGE_TYPES: EdgeTypes = {
    messageLine: MessageLineEdge,
};

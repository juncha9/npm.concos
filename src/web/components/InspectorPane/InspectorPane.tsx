import type { ReactNode } from "react";
import { Icon } from "@iconify/react";
import { Button, Chip } from "@heroui/react";
import type { AgentDetail, AgentSummary, FileSelection, InspectorMode, MessageSummary, TaskDetail } from "@/_defs/types";
import { ICONS } from "@/_libs/icons";
import { useTick } from "@/_libs/use-tick";
import { AgentStatusTag, MessageKindTag, TaskStatusTag } from "@/components/StatusTag/StatusTag";
import { AgentDetails, type AgentDetailsProps } from "./AgentDetails";
import { AgentMessageBox } from "./AgentMessageBox";
import { FileDetails } from "./FileDetails";
import styles from "./InspectorPane.module.scss";
import { DetailCard } from "./InspectorParts";
import { MessageDetails, type MessageDetailsProps } from "./MessageDetails";
import { RecentMessages } from "./RecentMessages";
import { TaskDetails, type TaskDetailsProps } from "./TaskDetails";

interface InspectorPaneProps extends
    Omit<AgentDetailsProps, "detail">,
    Omit<TaskDetailsProps, "task">,
    Omit<MessageDetailsProps, "message"> {
    mode: InspectorMode;
    agentDetail: AgentDetail | null;
    taskDetail: TaskDetail | null;
    messageDetail: MessageSummary | null;
    fileDetail: FileSelection | null;
    agents: AgentSummary[];
    /** What to say while there is no detail to show. */
    emptyState: "none" | "loading" | "missing";
    /** Set after an item was opened from inside this pane: returns to the one before it. */
    onBack?: () => void;
    onClose: () => void;
}

export function InspectorPane({
    mode,
    agentDetail,
    taskDetail,
    messageDetail,
    fileDetail,
    agents,
    emptyState,
    recentMessages,
    onSaveAgentName,
    onSaveAgentRole,
    onRetireAgent,
    onDeleteEndedAgent,
    onMoveTaskStatus,
    onDeleteTask,
    onShowEarlier,
    onSelectAgent,
    onSelectTask,
    onSelectMessage,
    onDeleteMessage,
    onGotoMessages,
    onBack,
    onClose,
}: InspectorPaneProps) {
    useTick();

    // the body is keyed by the item, so another item starts at its top
    const frame = (key: string, title: ReactNode, tag: ReactNode, body: ReactNode, footer?: ReactNode) => (
        <aside id="inspector-pane" className={styles.inspector_pane} aria-label="상세">
            <div className={styles.head}>
                {onBack != null && (
                    <Button variant="ghost" size="sm" isIconOnly className={styles.back} aria-label="이전 항목으로" onPress={onBack}>
                        <Icon icon={ICONS.chevronRight} width={16} height={16} />
                    </Button>
                )}
                {title}
                {tag}
                <Button id="inspector-close" variant="ghost" size="sm" isIconOnly aria-label="상세 패널 닫기" onPress={onClose}>
                    <Icon icon={ICONS.x} width={16} height={16} />
                </Button>
            </div>
            <div key={key} className={styles.body}>{body}</div>
            {footer != null && <div key={`${key}:footer`} className={styles.footer}>{footer}</div>}
        </aside>
    );

    if(mode === "agent" && agentDetail != null) {
        const { agent } = agentDetail;
        return frame(
            `a:${agent.agent_id}`,
            <strong title={agent.name}>{agent.name}</strong>,
            <AgentStatusTag agent={agent} />,
            <AgentDetails
                detail={agentDetail}
                recentMessages={recentMessages}
                onSaveAgentName={onSaveAgentName}
                onSaveAgentRole={onSaveAgentRole}
                onRetireAgent={onRetireAgent}
                onDeleteEndedAgent={onDeleteEndedAgent}
                onSelectTask={onSelectTask}
                onSelectMessage={onSelectMessage}
                onGotoMessages={onGotoMessages}
            />,
            agent.ended !== true && agent.human !== true ? <AgentMessageBox agent={agent} /> : undefined,
        );
    }

    if(mode === "task" && taskDetail != null) {
        return frame(
            `t:${taskDetail.id}`,
            <strong>작업 #{taskDetail.id}</strong>,
            <TaskStatusTag status={taskDetail.status} />,
            <TaskDetails
                task={taskDetail}
                agents={agents}
                onMoveTaskStatus={onMoveTaskStatus}
                onDeleteTask={onDeleteTask}
                onShowEarlier={onShowEarlier}
                onSelectAgent={onSelectAgent}
            />,
        );
    }

    if(mode === "message" && messageDetail != null) {
        return frame(
            `m:${messageDetail.id}`,
            <strong>메시지 #{messageDetail.id}</strong>,
            <MessageKindTag kind={messageDetail.kind} posted={messageDetail.posted} />,
            <MessageDetails
                message={messageDetail}
                agents={agents}
                recentMessages={recentMessages}
                onSelectAgent={onSelectAgent}
                onSelectMessage={onSelectMessage}
                onDeleteMessage={onDeleteMessage}
            />,
        );
    }

    if(mode === "file" && fileDetail != null) {
        return frame(
            `f:${fileDetail.path}`,
            <strong className="mono">{fileDetail.path.split(/[\\/]/).filter(Boolean).pop() ?? fileDetail.path}</strong>,
            fileDetail.editors.length > 1 && <Chip variant="soft" size="sm" color="danger">겹침 {fileDetail.editors.length}</Chip>,
            <FileDetails file={fileDetail} agents={agents} onSelectAgent={onSelectAgent} />,
        );
    }

    if(emptyState === "loading") {
        return frame("loading", <strong>상세</strong>, null, <small className={styles.muted}>불러오는 중입니다.</small>);
    }

    if(emptyState === "missing") {
        return frame(
            "missing",
            <strong>상세</strong>,
            null,
            <DetailCard title="내용을 불러오지 못했습니다">
                <small className={styles.muted}>지워졌거나 보관 기간이 지난 항목일 수 있습니다.</small>
            </DetailCard>,
        );
    }

    return frame(
        "none",
        <strong>상세</strong>,
        null,
        <>
            <DetailCard title="선택한 항목 없음">
                <small className={styles.muted}>에이전트, 작업, 메시지, 파일을 누르면 자세한 내용이 여기에 표시됩니다.</small>
            </DetailCard>
            {onGotoMessages != null && (
                <RecentMessages
                    title="최근 메시지"
                    emptyText="최근 메시지가 없습니다."
                    messages={recentMessages}
                    onSelectMessage={onSelectMessage}
                    onGotoMessages={onGotoMessages}
                />
            )}
        </>,
    );
}

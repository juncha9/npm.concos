import { useEffect, useState } from "react";
import { Icon } from "@iconify/react";
import { Alert, Button, Card, Chip, Input, Label } from "@heroui/react";
import type { AgentDetail, FileSelection, InspectorMode, MessageSummary, TaskDetail, TaskStatus } from "@/_defs/types";
import { formatAgo, formatDateTime, formatTokens, projectName } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { useTick } from "@/_libs/use-tick";
import { ActionConfirmPopover } from "@/components/ActionConfirmPopover/ActionConfirmPopover";
import { AgentStatusTag, MessageKindTag, TaskStatusTag } from "@/components/StatusTag/StatusTag";
import { CurrentWork } from "./CurrentWork";
import styles from "./InspectorPane.module.scss";
import { RecentMessages } from "./RecentMessages";

interface InspectorPaneProps {
    mode: InspectorMode;
    showRecentStream?: boolean;
    agentDetail: AgentDetail | null;
    taskDetail: TaskDetail | null;
    messageDetail: MessageSummary | null;
    fileDetail: FileSelection | null;
    recentMessages: MessageSummary[];
    onSaveAgentName: (agentId: string, name: string) => Promise<void>;
    onSaveAgentRole: (agentId: string, role: string) => Promise<void>;
    onRetireAgent: (agentId: string) => Promise<void>;
    onDeleteEndedAgent: (agentId: string) => Promise<void>;
    onMoveTaskStatus: (task: TaskDetail, nextStatus: TaskStatus) => void;
    onDeleteTask: (taskId: number) => Promise<void>;
    onShowEarlierWork: (taskId: number) => void;
    onSelectAgent: (agentId: string) => void;
    onSelectTask: (taskId: number) => void;
    onSelectMessage: (messageId: number) => void;
    onDeleteMessage: (messageId: number) => Promise<void>;
    onGotoMessages: () => void;
    onClose: () => void;
}

export function InspectorPane({
    mode,
    showRecentStream = true,
    agentDetail,
    taskDetail,
    messageDetail,
    fileDetail,
    recentMessages,
    onSaveAgentName,
    onSaveAgentRole,
    onRetireAgent,
    onDeleteEndedAgent,
    onMoveTaskStatus,
    onDeleteTask,
    onShowEarlierWork,
    onSelectAgent,
    onSelectTask,
    onSelectMessage,
    onDeleteMessage,
    onGotoMessages,
    onClose,
}: InspectorPaneProps) {
    const [nameDraft, setNameDraft] = useState("");
    const [roleDraft, setRoleDraft] = useState("");
    useTick();

    const currentAgentId = agentDetail?.agent.agent_id ?? null;
    const currentAgentName = agentDetail?.agent.name ?? "";
    const currentAgentRole = agentDetail?.agent.role ?? "";

    useEffect(() => {
        setNameDraft(currentAgentName);
        setRoleDraft(currentAgentRole);
    }, [currentAgentId, currentAgentName, currentAgentRole]);

    const nameDirty = nameDraft.trim().length > 0 && nameDraft.trim() !== currentAgentName.trim();
    const roleDirty = roleDraft.trim() !== currentAgentRole.trim();

    const closeButton = (
        <Button id="inspector-close" variant="ghost" size="sm" isIconOnly aria-label="상세 패널 닫기" onPress={onClose}>
            <Icon icon={ICONS.x} width={16} height={16} />
        </Button>
    );

    const streamCard = showRecentStream == true ? (
        <RecentMessages messages={recentMessages} onSelectMessage={onSelectMessage} onGotoMessages={onGotoMessages} />
    ) : null;

    if(mode === "agent" && agentDetail != null) {
        const { agent, pending, checkpoints } = agentDetail;
        const folder = agent.current_directory || agent.working_directory || "";

        return (
            <aside id="inspector-pane" className={styles.inspector_pane} aria-label="상세 인스펙터 및 실시간 피드">
                <div className={styles.head}>
                    <strong>{agent.name}</strong>
                    <AgentStatusTag agent={agent} />
                    {closeButton}
                </div>

                <div className={styles.body}>
                    <CurrentWork key={agent.agent_id} detail={agentDetail} onSelectTask={onSelectTask} />

                    <Card className={styles.card}>
                        <Card.Header className={styles.card_header}>
                            <Card.Title className={styles.card_title}>세션 요약</Card.Title>
                        </Card.Header>
                        <Card.Content className={styles.card_content}>
                            <div className={styles.chip_row}>
                                <Chip variant="soft" size="sm">{agent.client}</Chip>
                                <Chip variant="soft" size="sm">{projectName(agent.workspace_path)}</Chip>
                                <Chip variant="soft" size="sm" className="tabular">ctx {formatTokens(agent.context)}</Chip>
                            </div>
                            <small className={`${styles.mono_small} mono`}>{agent.agent_id}</small>

                            {folder && (
                                <dl className={styles.kv_dl}>
                                    <div>
                                        <dt>폴더</dt>
                                        <dd><code>{folder}</code></dd>
                                    </div>
                                </dl>
                            )}

                            <form
                                className={styles.labeled_form}
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    if(nameDirty) {
                                        void onSaveAgentName(agent.agent_id, nameDraft.trim());
                                    }
                                }}
                            >
                                <Label htmlFor="inspector-agent-name" className={styles.form_label}>이름</Label>
                                <div className={styles.inline_form}>
                                    <Input
                                        id="inspector-agent-name"
                                        value={nameDraft}
                                        onChange={(e) => setNameDraft(e.target.value)}
                                        placeholder="에이전트 이름"
                                        className={styles.flex_input}
                                    />
                                    <Button variant="secondary" size="sm" type="submit" isDisabled={!nameDirty}>저장</Button>
                                </div>
                            </form>

                            <form
                                className={styles.labeled_form}
                                onSubmit={(e) => {
                                    e.preventDefault();
                                    if(roleDirty) {
                                        void onSaveAgentRole(agent.agent_id, roleDraft.trim());
                                    }
                                }}
                            >
                                <Label htmlFor="inspector-agent-role" className={styles.form_label}>역할</Label>
                                <div className={styles.inline_form}>
                                    <Input
                                        id="inspector-agent-role"
                                        value={roleDraft}
                                        onChange={(e) => setRoleDraft(e.target.value)}
                                        placeholder="담당 역할"
                                        className={styles.flex_input}
                                    />
                                    <Button variant="secondary" size="sm" type="submit" isDisabled={!roleDirty}>저장</Button>
                                </div>
                            </form>

                            <div className={styles.end_row}>
                                {agent.ended ? (
                                    <ActionConfirmPopover
                                        triggerLabel="삭제"
                                        triggerVariant="danger-soft"
                                        title="종료 카드 삭제"
                                        description={`${agent.name} 종료 카드를 대기실 기록에서 삭제합니다.`}
                                        confirmLabel="삭제"
                                        danger
                                        onConfirm={() => onDeleteEndedAgent(agent.agent_id)}
                                    />
                                ) : (
                                    <ActionConfirmPopover
                                        triggerLabel="내리기"
                                        triggerVariant="danger-soft"
                                        title="에이전트 카드 내리기"
                                        description={`${agent.name} 카드를 대기실에서 내립니다.`}
                                        confirmLabel="내리기"
                                        danger
                                        onConfirm={() => onRetireAgent(agent.agent_id)}
                                    />
                                )}
                            </div>
                        </Card.Content>
                    </Card>

                    <Card className={styles.card}>
                        <Card.Header className={styles.card_header}>
                            <Card.Title className={styles.card_title}>대기 메시지 ({pending.length}) · 체크포인트 ({checkpoints.length})</Card.Title>
                        </Card.Header>
                        <Card.Content className={styles.card_content}>
                            {pending.length === 0 ? (
                                <small className={styles.muted}>대기 중인 메시지가 없습니다.</small>
                            ) : (
                                pending.slice(0, 4).map((item) => (
                                    <div key={item.id} className={styles.static_item}>
                                        <div className={styles.stream_head}>
                                            <span>#{item.id} {item.from_name}</span>
                                            <span className="tabular">{formatAgo(item.created_at)}</span>
                                        </div>
                                        <p className={styles.pre_wrap}>{item.preview}</p>
                                    </div>
                                ))
                            )}
                            {checkpoints.slice(0, 3).map((cp) => (
                                <div key={cp.id} className={styles.static_item}>
                                    <div className={styles.stream_head}>
                                        <span>체크포인트 #{cp.id}</span>
                                        <span className="tabular">{formatAgo(cp.created_at)}</span>
                                    </div>
                                    <p className={styles.pre_wrap}>{cp.body}</p>
                                </div>
                            ))}
                        </Card.Content>
                    </Card>

                    {streamCard}
                </div>
            </aside>
        );
    }

    if(mode === "task" && taskDetail != null) {
        return (
            <aside id="inspector-pane" className={styles.inspector_pane} aria-label="상세 인스펙터 및 실시간 피드">
                <div className={styles.head}>
                    <strong>#{taskDetail.id} {taskDetail.title}</strong>
                    <TaskStatusTag status={taskDetail.status} />
                    {closeButton}
                </div>

                <div className={styles.body}>
                    <Card className={styles.card}>
                        <Card.Header className={styles.card_header}>
                            <Card.Title className={styles.card_title}>상태 관리</Card.Title>
                        </Card.Header>
                        <Card.Content className={styles.card_content}>
                            <div className={styles.between_row}>
                                <div className={styles.chip_row}>
                                    {taskDetail.status !== "open" && (
                                        <Button variant="secondary" size="sm" onPress={() => onMoveTaskStatus(taskDetail, "open")}>진행</Button>
                                    )}
                                    {taskDetail.status !== "waiting" && (
                                        <Button variant="secondary" size="sm" onPress={() => onMoveTaskStatus(taskDetail, "waiting")}>대기</Button>
                                    )}
                                    {taskDetail.status !== "done" && (
                                        <Button variant="primary" size="sm" onPress={() => onMoveTaskStatus(taskDetail, "done")}>완료</Button>
                                    )}
                                </div>
                                <ActionConfirmPopover
                                    triggerLabel="삭제"
                                    triggerVariant="danger-soft"
                                    title={`작업 #${taskDetail.id} 삭제`}
                                    description="작업과 기록을 모두 삭제합니다."
                                    confirmLabel="삭제"
                                    danger
                                    onConfirm={() => onDeleteTask(taskDetail.id)}
                                />
                            </div>
                            {taskDetail.waiting_on && (
                                <Alert status="warning" className={styles.inline_alert}>
                                    <Alert.Indicator />
                                    <Alert.Content>
                                        <Alert.Title>대기 사유</Alert.Title>
                                        <Alert.Description>{taskDetail.waiting_on}</Alert.Description>
                                    </Alert.Content>
                                </Alert>
                            )}
                        </Card.Content>
                    </Card>

                    <Card className={styles.card}>
                        <Card.Header className={styles.card_header}>
                            <Card.Title className={styles.card_title}>지시 내역 ({(taskDetail.instructions ?? []).length})</Card.Title>
                        </Card.Header>
                        <Card.Content className={styles.card_content}>
                            {(taskDetail.instructions ?? []).map((entry, idx) => (
                                <div key={idx} className={styles.static_item}>
                                    <div className={styles.stream_head}>
                                        <span>{entry.by}</span>
                                        <span className="tabular">{formatAgo(entry.at)}</span>
                                    </div>
                                    <p className={styles.pre_wrap}>{entry.text}</p>
                                </div>
                            ))}
                        </Card.Content>
                    </Card>

                    {taskDetail.work_done != null && (
                        <Card className={styles.card}>
                            <Card.Header className={styles.card_header}>
                                <Card.Title className={styles.card_title}>
                                    한 일 ({taskDetail.work_done.length + (taskDetail.earlier_work_done ?? 0)})
                                </Card.Title>
                            </Card.Header>
                            <Card.Content className={styles.card_content}>
                                {taskDetail.earlier_work_done != null && (
                                    <Button variant="secondary" size="sm" onPress={() => onShowEarlierWork(taskDetail.id)}>
                                        이전 기록 더보기 ({taskDetail.earlier_work_done}건 남음)
                                    </Button>
                                )}
                                {taskDetail.work_done.length === 0 ? (
                                    <small className={styles.muted}>아직 기록된 한 일이 없습니다.</small>
                                ) : (
                                    <ol className={styles.work_list}>
                                        {taskDetail.work_done.map((entry, idx, entries) => (
                                            <li key={entry.id} className={styles.work_item}>
                                                <div className={styles.stream_head}>
                                                    <span>{entries[idx - 1]?.by === entry.by ? "" : entry.by}</span>
                                                    <time className="tabular" dateTime={entry.at}>{formatDateTime(entry.at)}</time>
                                                </div>
                                                <p className={styles.pre_wrap}>{entry.text}</p>
                                            </li>
                                        ))}
                                    </ol>
                                )}
                            </Card.Content>
                        </Card>
                    )}

                    <Card className={styles.card}>
                        <Card.Header className={styles.card_header}>
                            <Card.Title className={styles.card_title}>진행 기록 ({(taskDetail.progress ?? []).length})</Card.Title>
                        </Card.Header>
                        <Card.Content className={styles.card_content}>
                            {(taskDetail.progress ?? []).length === 0 ? (
                                <small className={styles.muted}>진행 기록이 없습니다.</small>
                            ) : (
                                (taskDetail.progress ?? []).map((entry, idx) => (
                                    <div key={idx} className={styles.static_item}>
                                        <div className={styles.stream_head}>
                                            <span>{entry.by}</span>
                                            <span className="tabular">{formatAgo(entry.at)}</span>
                                        </div>
                                        <p className={styles.pre_wrap}>{entry.text}</p>
                                    </div>
                                ))
                            )}
                        </Card.Content>
                    </Card>

                    {streamCard}
                </div>
            </aside>
        );
    }

    if(mode === "message" && messageDetail != null) {
        return (
            <aside id="inspector-pane" className={styles.inspector_pane} aria-label="상세 인스펙터 및 실시간 피드">
                <div className={styles.head}>
                    <strong>메시지 #{messageDetail.id}</strong>
                    <MessageKindTag kind={messageDetail.kind} posted={messageDetail.posted} />
                    {closeButton}
                </div>

                <div className={styles.body}>
                    <Card className={styles.card}>
                        <Card.Content className={styles.card_content}>
                            <div className={styles.stream_head}>
                                <span className={styles.sender_pair}>
                                    <strong>{messageDetail.from_name}</strong>
                                    <Icon icon={ICONS.chevronRight} width={12} height={12} />
                                    <span>{messageDetail.to_name || "전체"}</span>
                                </span>
                                <span className="tabular">{formatAgo(messageDetail.at)}</span>
                            </div>
                            <p className={styles.pre_wrap}>{messageDetail.text}</p>
                            {(messageDetail.topics ?? []).length > 0 && (
                                <div className={styles.chip_row}>
                                    {(messageDetail.topics ?? []).map((topic) => (
                                        <Chip key={topic} variant="soft" size="sm">{topic}</Chip>
                                    ))}
                                </div>
                            )}
                            <div className={styles.end_row}>
                                <ActionConfirmPopover
                                    triggerLabel="삭제"
                                    triggerVariant="danger-soft"
                                    title={`메시지 #${messageDetail.id} 삭제`}
                                    description="이 메시지를 대기실 기록에서 삭제합니다."
                                    confirmLabel="삭제"
                                    danger
                                    onConfirm={() => onDeleteMessage(messageDetail.id)}
                                />
                            </div>
                        </Card.Content>
                    </Card>

                    {streamCard}
                </div>
            </aside>
        );
    }

    if(mode === "file" && fileDetail != null) {
        const isOverlap = fileDetail.editors.length > 1;
        const normalized = fileDetail.path.replace(/\\/g, "/");
        const baseName = normalized.split("/").pop() || fileDetail.path;

        return (
            <aside id="inspector-pane" className={styles.inspector_pane} aria-label="상세 인스펙터 및 실시간 피드">
                <div className={styles.head}>
                    <strong className="mono">{baseName}</strong>
                    {isOverlap && <Chip variant="soft" size="sm" color="danger">겹침 {fileDetail.editors.length}</Chip>}
                    {closeButton}
                </div>

                <div className={styles.body}>
                    <Card className={styles.card}>
                        <Card.Header className={styles.card_header}>
                            <Card.Title className={styles.card_title}>파일 경로</Card.Title>
                        </Card.Header>
                        <Card.Content className={styles.card_content}>
                            <code className={styles.mono_small}>{fileDetail.path}</code>
                            <div className={styles.chip_row}>
                                <Chip variant="soft" size="sm">{fileDetail.project}</Chip>
                            </div>
                        </Card.Content>
                    </Card>

                    <Card className={styles.card}>
                        <Card.Header className={styles.card_header}>
                            <Card.Title className={styles.card_title}>편집 중인 에이전트 ({fileDetail.editors.length})</Card.Title>
                        </Card.Header>
                        <Card.Content className={styles.card_content}>
                            {isOverlap && (
                                <Alert status="danger" className={styles.inline_alert}>
                                    <Alert.Indicator />
                                    <Alert.Content>
                                        <Alert.Description>
                                            둘 이상의 에이전트가 같은 파일을 편집하고 있습니다. 충돌을 피하려면 한쪽 작업을 먼저 마무리하도록 조율하세요.
                                        </Alert.Description>
                                    </Alert.Content>
                                </Alert>
                            )}
                            <div className={styles.chip_row}>
                                {fileDetail.editors.map((editor) => (
                                    <Button
                                        key={editor.agent_id}
                                        size="sm"
                                        variant={editor.blocker ? "danger-soft" : "secondary"}
                                        onPress={() => onSelectAgent(editor.agent_id)}
                                    >
                                        {editor.name}
                                    </Button>
                                ))}
                            </div>
                        </Card.Content>
                    </Card>

                    {streamCard}
                </div>
            </aside>
        );
    }

    return (
        <aside id="inspector-pane" className={styles.inspector_pane} aria-label="상세 인스펙터 및 실시간 피드">
            <div className={styles.head}>
                <strong>상세 인스펙터</strong>
                <Chip variant="soft" size="sm">대기</Chip>
                {closeButton}
            </div>
            <div className={styles.body}>
                <Card className={styles.card}>
                    <Card.Header className={styles.card_header}>
                        <Card.Title className={styles.card_title}>선택된 항목 없음</Card.Title>
                    </Card.Header>
                    <Card.Content className={styles.card_content}>
                        <small className={styles.muted}>
                            가운데 목록에서 에이전트, 작업 카드 또는 메시지를 클릭하면 상세 정보와 빠른 조작 도구가 여기에 표시됩니다.
                        </small>
                    </Card.Content>
                </Card>
                {streamCard}
            </div>
        </aside>
    );
}

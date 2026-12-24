import { Button } from "@heroui/react";
import type { AgentSummary, TaskDetail, TaskStatus } from "@/_defs/types";
import { formatAgo, formatDateTime, projectName } from "@/_libs/format";
import { ActionConfirmPopover } from "@/components/ActionConfirmPopover/ActionConfirmPopover";
import { InlineNotice } from "@/components/InlineNotice/InlineNotice";
import styles from "./InspectorPane.module.scss";
import { AgentLink, DangerRow, DetailCard, EarlierButton, EntryItem, InfoRow, LongText, newestFirst } from "./InspectorParts";

export type TaskRecordKind = "progress" | "work";

export interface TaskDetailsProps {
    task: TaskDetail;
    agents: AgentSummary[];
    onMoveTaskStatus: (task: TaskDetail, nextStatus: TaskStatus) => void;
    onDeleteTask: (taskId: number) => Promise<void>;
    onShowEarlier: (taskId: number, kind: TaskRecordKind) => void;
    onSelectAgent: (agentId: string) => void;
}

/** Key it by task. */
export function TaskDetails({ task, agents, onMoveTaskStatus, onDeleteTask, onShowEarlier, onSelectAgent }: TaskDetailsProps) {
    const people = task.on ?? [];
    const instructions = task.instructions ?? [];
    const progress = newestFirst(task.progress);
    const work = newestFirst(task.work_done);
    const references = task.references ?? [];

    return (
        <>
            <DetailCard title="작업 개요">
                <p className={styles.lead}>{task.title}</p>
                {task.waiting_on && (
                    <InlineNotice tone="warning" title="대기 사유">{task.waiting_on}</InlineNotice>
                )}
                <dl className={styles.info_list}>
                    <InfoRow label="담당">
                        {people.length === 0 ? "담당 에이전트가 없습니다." : (
                            <span className={styles.chip_row}>
                                {people.map((name) => (
                                    <AgentLink key={name} name={name} agents={agents} working={task.working?.includes(name)} onSelectAgent={onSelectAgent} />
                                ))}
                            </span>
                        )}
                    </InfoRow>
                    <InfoRow label="프로젝트">{projectName(task.workspace_path)}</InfoRow>
                    <InfoRow label="최근 변경"><span className="tabular">{formatAgo(task.updated_at)}</span></InfoRow>
                </dl>
                <div className={styles.status_row}>
                    <span className={styles.form_label}>상태 변경</span>
                    {task.status !== "open" && (
                        <Button variant="secondary" size="sm" onPress={() => onMoveTaskStatus(task, "open")}>진행 중으로</Button>
                    )}
                    {task.status !== "waiting" && (
                        <Button variant="secondary" size="sm" onPress={() => onMoveTaskStatus(task, "waiting")}>대기 중으로</Button>
                    )}
                    {task.status !== "done" && (
                        <Button variant="secondary" size="sm" onPress={() => onMoveTaskStatus(task, "done")}>완료로</Button>
                    )}
                </div>
            </DetailCard>

            <DetailCard title="지시 내용" count={instructions.length}>
                {instructions.length === 0 && <small className={styles.muted}>기록된 지시가 없습니다.</small>}
                {instructions.map((entry, index) => (
                    <EntryItem key={entry.id ?? index} heading={`${index === 0 ? "처음 지시" : "추가 지시"} · ${entry.by}`} at={entry.at} text={entry.text} />
                ))}
            </DetailCard>

            <DetailCard title="진행 기록" count={progress.length + (task.earlier_progress ?? 0)} help="progress">
                {progress.length === 0 && <small className={styles.muted}>아직 진행 기록이 없습니다.</small>}
                {progress.map((entry, index) => (
                    <EntryItem key={entry.id ?? index} heading={entry.by} at={entry.at} text={entry.text} />
                ))}
                <EarlierButton count={task.earlier_progress} onPress={() => onShowEarlier(task.id, "progress")} />
            </DetailCard>

            {task.work_done != null && (
                <DetailCard title="한 일" count={work.length + (task.earlier_work_done ?? 0)} help="workDone">
                    {work.length === 0 ? (
                        <small className={styles.muted}>아직 기록된 한 일이 없습니다.</small>
                    ) : (
                        <ol className={styles.work_list}>
                            {work.map((entry) => (
                                <li key={entry.id} className={styles.work_item}>
                                    <div className={styles.stream_head}>
                                        <span>{entry.by}</span>
                                        <time className="tabular" dateTime={entry.at}>{formatDateTime(entry.at)}</time>
                                    </div>
                                    <LongText text={entry.text} />
                                </li>
                            ))}
                        </ol>
                    )}
                    <EarlierButton count={task.earlier_work_done} onPress={() => onShowEarlier(task.id, "work")} />
                </DetailCard>
            )}

            {references.length > 0 && (
                <DetailCard title="관련 자료" count={references.length}>
                    <ul className={styles.reference_list}>
                        {references.map((reference) => <li key={reference}>{reference}</li>)}
                    </ul>
                </DetailCard>
            )}

            <DetailCard title="작업 관리">
                <DangerRow title="작업 삭제" description="지시와 기록까지 모두 지웁니다. 되돌릴 수 없습니다.">
                    <ActionConfirmPopover
                        triggerLabel="삭제"
                        triggerVariant="danger-soft"
                        title={`작업 #${task.id} 삭제`}
                        description="작업과 기록을 모두 삭제합니다. 되돌릴 수 없습니다."
                        confirmLabel="삭제"
                        danger
                        onConfirm={() => onDeleteTask(task.id)}
                    />
                </DangerRow>
            </DetailCard>
        </>
    );
}

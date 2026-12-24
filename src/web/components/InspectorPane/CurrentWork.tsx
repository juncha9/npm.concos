import { useState } from "react";
import { Icon } from "@iconify/react";
import { Button, Card, Chip } from "@heroui/react";
import type { AgentDetail, TaskEntry } from "@/_defs/types";
import { describeIssue, formatAgo } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { InlineNotice } from "@/components/InlineNotice/InlineNotice";
import { ChangingText, TypedText } from "@/components/LiveText/LiveText";
import styles from "./CurrentWork.module.scss";
import paneStyles from "./InspectorPane.module.scss";

/** A longer summary starts cut to a few lines. */
const LONG_SUMMARY_LENGTH = 220;
const FILE_LIMIT = 5;

interface CurrentWorkProps {
    detail: AgentDetail;
    onSelectTask: (taskId: number) => void;
}

/**
 * What an agent is doing, changing in place as its card and its task's work record change.
 * Key it by agent: the first render of an agent is its state, not a change.
 */
export function CurrentWork({ detail, onSelectTask }: CurrentWorkProps) {
    const { agent, current_task: task } = detail;
    const summary = detail.summary ?? "";
    const editing = agent.editing ?? [];
    const [expanded, setExpanded] = useState(false);
    const [initialFiles] = useState(() => new Set(editing));
    const summaryLong = summary.length > LONG_SUMMARY_LENGTH;

    return (
        <Card className={paneStyles.card}>
            <Card.Header className={paneStyles.card_top}>
                <Card.Title className={paneStyles.card_title}>현재 작업</Card.Title>
                <span className={`${styles.updated} tabular`}>{formatAgo(agent.updated_at)} 갱신</span>
            </Card.Header>
            <Card.Content className={paneStyles.card_content}>
                <p className={styles.task}><ChangingText text={agent.task || "맡은 작업이 없습니다."} /></p>

                {agent.blocker && (
                    <InlineNotice tone="danger" title={`막힘 (${formatAgo(agent.blocker_since)})`}>{agent.blocker}</InlineNotice>
                )}
                {(agent.issues ?? []).length > 0 && (
                    <InlineNotice tone="warning" title="확인 필요">
                        <div className={styles.issues}>
                            {(agent.issues ?? []).map((issue) => <span key={issue.kind}>{describeIssue(issue)}</span>)}
                        </div>
                    </InlineNotice>
                )}

                {summary !== "" && (
                    <div className={styles.section}>
                        <span className={styles.label}>지금까지</span>
                        <p className={`${styles.text} ${summaryLong && expanded === false ? styles.clamped : ""}`}>
                            <ChangingText text={summary} />
                        </p>
                        {summaryLong && (
                            <Button variant="ghost" size="sm" className={styles.more} aria-expanded={expanded} onPress={() => setExpanded((value) => !value)}>
                                {expanded ? "접기" : "더보기"}
                            </Button>
                        )}
                    </div>
                )}

                {agent.next_step && (
                    <div className={styles.section}>
                        <span className={styles.label}>다음 단계</span>
                        <p className={styles.text}><ChangingText text={agent.next_step} /></p>
                    </div>
                )}

                {editing.length > 0 && (
                    <div className={styles.section}>
                        <span className={styles.label}>수정 중인 파일 ({editing.length})</span>
                        <div className={paneStyles.chip_row}>
                            {editing.slice(0, FILE_LIMIT).map((file) => (
                                <span key={file} title={file} className={initialFiles.has(file) ? styles.file : `${styles.file} ${styles.file_new}`}>
                                    <Chip variant="soft" size="sm">{file.split(/[\\/]/).filter(Boolean).pop()}</Chip>
                                </span>
                            ))}
                            {editing.length > FILE_LIMIT && <small className={paneStyles.muted}>외 {editing.length - FILE_LIMIT}개</small>}
                        </div>
                    </div>
                )}

                {task != null && (
                    <div className={styles.section}>
                        <div className={paneStyles.between_row}>
                            <span className={styles.label}>한 일 ({task.work_done.length + (task.earlier_work_done ?? 0)})</span>
                            <Button variant="ghost" size="sm" className={paneStyles.end_link} onPress={() => onSelectTask(task.id)}>
                                작업 상세
                                <Icon icon={ICONS.chevronRight} width={13} height={13} />
                            </Button>
                        </div>
                        <RecentWork key={task.id} entries={task.work_done} />
                    </div>
                )}
            </Card.Content>
        </Card>
    );
}

/** Newest first, so a new entry appears where the reader looks. `entries` come oldest first. */
function RecentWork({ entries }: { entries: TaskEntry[] }) {
    const [initialNewestId] = useState(() => entries[entries.length - 1]?.id ?? 0);

    if(entries.length === 0) {
        return <small className={paneStyles.muted}>아직 기록된 한 일이 없습니다.</small>;
    }
    return (
        <ol className={paneStyles.work_list}>
            {[...entries].reverse().map((entry, index) => {
                const arrived = entry.id > initialNewestId;
                return (
                    <li key={entry.id} className={arrived ? `${styles.entry} ${styles.entry_new}` : styles.entry}>
                        <div className={styles.entry_clip}>
                            <div className={`${styles.entry_body} ${index === entries.length - 1 ? styles.entry_last : ""}`}>
                                <div className={paneStyles.stream_head}>
                                    <span>{entry.by}</span>
                                    <time className="tabular" dateTime={entry.at}>{formatAgo(entry.at)}</time>
                                </div>
                                <p className={styles.text}>{arrived ? <TypedText text={entry.text} /> : entry.text}</p>
                            </div>
                        </div>
                    </li>
                );
            })}
        </ol>
    );
}

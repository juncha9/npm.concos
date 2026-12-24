import { Button, Chip } from "@heroui/react";
import type { AgentSummary, MessageSummary } from "@/_defs/types";
import { formatAgo, formatDateTime } from "@/_libs/format";
import { ActionConfirmPopover } from "@/components/ActionConfirmPopover/ActionConfirmPopover";
import styles from "./InspectorPane.module.scss";
import { AgentLink, DangerRow, DetailCard, InfoRow } from "./InspectorParts";

export interface MessageDetailsProps {
    message: MessageSummary;
    agents: AgentSummary[];
    recentMessages: MessageSummary[];
    onSelectAgent: (agentId: string) => void;
    onSelectMessage: (messageId: number) => void;
    onDeleteMessage: (messageId: number) => Promise<void>;
}

export function MessageDetails({ message, agents, recentMessages, onSelectAgent, onSelectMessage, onDeleteMessage }: MessageDetailsProps) {
    const recipients = message.recipients ?? [];
    const unread = message.waiting_on ?? [];
    const topics = message.topics ?? [];
    const original = message.reply_to != null ? recentMessages.find((candidate) => candidate.id === message.reply_to) : undefined;

    return (
        <>
            <DetailCard title="메시지 내용">
                <p className={`${styles.pre_wrap} ${styles.message_text}`}>{message.text}</p>
            </DetailCard>

            <DetailCard title="보낸 정보">
                <dl className={styles.info_list}>
                    <InfoRow label="보낸 이"><AgentLink name={message.from_name} agents={agents} onSelectAgent={onSelectAgent} /></InfoRow>
                    <InfoRow label="받는 이">
                        {recipients.length === 0 ? (message.to_name || "전체") : (
                            <span className={styles.chip_row}>
                                {recipients.map((recipient, index) => (
                                    <AgentLink key={index} name={recipient.name} agents={agents} onSelectAgent={onSelectAgent} />
                                ))}
                            </span>
                        )}
                    </InfoRow>
                    {unread.length > 0 && <InfoRow label="안 읽음">{unread.join(", ")}</InfoRow>}
                    <InfoRow label="보낸 시각"><span className="tabular">{formatDateTime(message.at)} ({formatAgo(message.at)})</span></InfoRow>
                    {topics.length > 0 && (
                        <InfoRow label="주제">
                            <span className={styles.chip_row}>
                                {topics.map((topic) => <Chip key={topic} variant="soft" size="sm">{topic}</Chip>)}
                            </span>
                        </InfoRow>
                    )}
                </dl>
            </DetailCard>

            {message.reply_to != null && (
                <DetailCard
                    title="답장한 원래 메시지"
                    action={original == null && (
                        <Button variant="ghost" size="sm" className={styles.end_link} onPress={() => onSelectMessage(message.reply_to as number)}>#{message.reply_to} 보기</Button>
                    )}
                >
                    {original != null && (
                        <button type="button" className={`${styles.static_item} ${styles.item_button}`} onClick={() => onSelectMessage(original.id)}>
                            <span className={styles.stream_head}>
                                <span>{original.from_name}</span>
                                <span className="tabular">{formatAgo(original.at)}</span>
                            </span>
                            <span className={`${styles.pre_wrap} ${styles.preview}`}>{original.text}</span>
                        </button>
                    )}
                </DetailCard>
            )}

            <DetailCard title="메시지 관리">
                <DangerRow title="메시지 삭제" description="대기실 기록에서 지웁니다. 되돌릴 수 없습니다.">
                    <ActionConfirmPopover
                        triggerLabel="삭제"
                        triggerVariant="danger-soft"
                        title={`메시지 #${message.id} 삭제`}
                        description="이 메시지를 대기실 기록에서 삭제합니다."
                        confirmLabel="삭제"
                        danger
                        onConfirm={() => onDeleteMessage(message.id)}
                    />
                </DangerRow>
            </DetailCard>
        </>
    );
}

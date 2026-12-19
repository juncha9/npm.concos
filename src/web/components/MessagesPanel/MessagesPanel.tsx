import { Icon } from "@iconify/react";
import type { MessageSummary } from "@/_defs/types";
import { formatAgo } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { ActionConfirmPopover } from "@/components/ActionConfirmPopover/ActionConfirmPopover";
import { MessageKindTag } from "@/components/StatusTag/StatusTag";
import styles from "./MessagesPanel.module.scss";

interface MessagesPanelProps {
    messages: MessageSummary[];
    loading: boolean;
    searchQuery: string;
    selectedMessageId: number | null;
    onSelectMessage: (id: number) => void;
    onDeleteMessage: (id: number) => Promise<void>;
}

export function MessagesPanel({
    messages,
    loading,
    searchQuery,
    selectedMessageId,
    onSelectMessage,
    onDeleteMessage,
}: MessagesPanelProps) {
    if(loading) {
        return <div className={styles.messages_panel}><div className={styles.empty}>메시지를 불러오는 중입니다.</div></div>;
    }

    return (
        <div className={styles.messages_panel}>
            <div className={styles.policy_note}>
                <Icon icon={ICONS.messages} width={15} height={15} />
                <span>보안을 위해 웹에서는 메시지 조회와 정리만 지원합니다. 메시지 전송은 터미널의 <code>concos</code> CLI를 사용하세요.</span>
            </div>

            <section className={styles.feed_card}>
                <div className={styles.feed_head}>
                    <h2>
                        메시지 기록
                        <span className={`${styles.count} tabular`}>{messages.length}</span>
                    </h2>
                    {searchQuery.trim() && (
                        <small>검색어: &quot;{searchQuery.trim()}&quot;</small>
                    )}
                </div>

                {messages.length === 0 ? (
                    <div className={styles.empty}>
                        <div className={styles.empty_icon}><Icon icon={ICONS.messages} width={22} height={22} /></div>
                        <h3>표시할 메시지가 없습니다</h3>
                        <p>검색어 또는 종류 필터를 조정하면 다른 메시지를 확인할 수 있습니다.</p>
                    </div>
                ) : (
                    messages.map((msg) => {
                        const selected = selectedMessageId === msg.id;
                        const preview = msg.text.length > 260 ? `${msg.text.slice(0, 260)}...` : msg.text;
                        return (
                            <article
                                key={msg.id}
                                className={`${styles.msg_row} ${selected ? styles.selected : ""}`}
                                data-message-id={msg.id}
                                onClick={() => onSelectMessage(msg.id)}
                            >
                                <div className={styles.msg_top}>
                                    <div className={styles.sender_line}>
                                        <span>#{msg.id} {msg.from_name}</span>
                                        <Icon icon={ICONS.chevronRight} width={13} height={13} className={styles.muted_icon} />
                                        <span>{msg.to_name || "전체"}</span>
                                    </div>
                                    <div className={styles.meta_right}>
                                        <MessageKindTag kind={msg.kind} posted={msg.posted} />
                                        <small className="tabular">{formatAgo(msg.at)}</small>
                                    </div>
                                </div>

                                <p className={styles.msg_text}>{preview}</p>

                                <div className={styles.msg_foot} onClick={(e) => e.stopPropagation()}>
                                    <div className={styles.topics}>
                                        {(msg.topics || []).map((topic) => (
                                            <span key={topic} className={styles.topic_chip}>{topic}</span>
                                        ))}
                                    </div>
                                    <div className={styles.row_actions}>
                                        <ActionConfirmPopover
                                            triggerLabel="삭제"
                                            triggerVariant="danger-soft"
                                            title={`메시지 #${msg.id} 삭제`}
                                            description="이 메시지를 대기실 기록에서 삭제합니다."
                                            confirmLabel="삭제"
                                            danger
                                            onConfirm={() => onDeleteMessage(msg.id)}
                                        />
                                    </div>
                                </div>
                            </article>
                        );
                    })
                )}
            </section>
        </div>
    );
}

import { useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { Button, Card, ListBox, Select, TextArea } from "@heroui/react";
import type { Key } from "@heroui/react";
import type { AgentSummary, MessageSummary } from "@/_defs/types";
import { formatAgo } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { MessageKindTag, StatusTag } from "@/components/StatusTag/StatusTag";
import styles from "./MessagesPanel.module.scss";

interface MessagesPanelProps {
    liveAgents: AgentSummary[];
    messages: MessageSummary[];
    loading: boolean;
    searchQuery: string;
    selectedMessageId: number | null;
    replyTo: { id: number; fromName: string } | null;
    onClearReply: () => void;
    onSelectMessage: (id: number) => void;
    onReplyMessage: (id: number, fromName: string) => void;
    onDeleteMessage: (id: number) => void;
    onSendMessage: (payload: { to: "all" | string[]; kind: string; text: string; replyTo: number | null }) => Promise<void>;
    composeRef: React.RefObject<HTMLTextAreaElement | null>;
}

const KIND_OPTIONS = [
    { id: "note", label: "메모 (note)" },
    { id: "question", label: "질문 (question)" },
    { id: "reply", label: "답변 (reply)" },
    { id: "notice", label: "공지 (notice)" },
];

export function MessagesPanel({
    liveAgents,
    messages,
    loading,
    searchQuery,
    selectedMessageId,
    replyTo,
    onClearReply,
    onSelectMessage,
    onReplyMessage,
    onDeleteMessage,
    onSendMessage,
    composeRef,
}: MessagesPanelProps) {
    const [recipient, setRecipient] = useState<Key>("all");
    const [kind, setKind] = useState<Key>("note");
    const [text, setText] = useState("");
    const sendingRef = useRef(false);
    const [sending, setSending] = useState(false);

    const recipientOptions = [
        { id: "all", label: "전체 공지 (all)" },
        ...liveAgents.map((agent) => ({ id: agent.agent_id, label: `${agent.name} (${agent.client})` })),
    ];

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = text.trim();
        if(!trimmed || sendingRef.current) {
            return;
        }
        sendingRef.current = true;
        setSending(true);
        try {
            const toVal = String(recipient);
            await onSendMessage({
                to: toVal === "all" ? "all" : [toVal],
                kind: String(kind),
                text: trimmed,
                replyTo: replyTo ? replyTo.id : null,
            });
            setText("");
        }
        finally {
            sendingRef.current = false;
            setSending(false);
        }
    };

    if(loading) {
        return <div className={styles.messages_panel}><div className={styles.empty}>메시지를 불러오는 중입니다.</div></div>;
    }

    return (
        <div className={styles.messages_panel}>
            <Card className={styles.box}>
                <Card.Header className={styles.box_head}>
                    <Card.Title>새 메시지 보내기</Card.Title>
                    {replyTo && (
                        <div className={styles.reply_badge}>
                            <StatusTag label={`#${replyTo.id} ${replyTo.fromName} 답장`} tone="accent" />
                            <Button variant="ghost" size="sm" onPress={onClearReply}>취소</Button>
                        </div>
                    )}
                </Card.Header>
                <Card.Content>
                    <form className={styles.compose_form} onSubmit={handleSubmit}>
                        <div className={styles.select_row}>
                            <Select
                                aria-label="받는 대상"
                                value={recipient}
                                onChange={(val) => { if(val != null) setRecipient(val); }}
                                className={styles.recipient_select}
                            >
                                <Select.Trigger>
                                    <Select.Value />
                                    <Select.Indicator />
                                </Select.Trigger>
                                <Select.Popover>
                                    <ListBox>
                                        {recipientOptions.map((opt) => (
                                            <ListBox.Item key={opt.id} id={opt.id} textValue={opt.label}>
                                                {opt.label}
                                                <ListBox.ItemIndicator />
                                            </ListBox.Item>
                                        ))}
                                    </ListBox>
                                </Select.Popover>
                            </Select>

                            <Select
                                aria-label="메시지 종류"
                                value={kind}
                                onChange={(val) => { if(val != null) setKind(val); }}
                                className={styles.kind_select}
                            >
                                <Select.Trigger>
                                    <Select.Value />
                                    <Select.Indicator />
                                </Select.Trigger>
                                <Select.Popover>
                                    <ListBox>
                                        {KIND_OPTIONS.map((opt) => (
                                            <ListBox.Item key={opt.id} id={opt.id} textValue={opt.label}>
                                                {opt.label}
                                                <ListBox.ItemIndicator />
                                            </ListBox.Item>
                                        ))}
                                    </ListBox>
                                </Select.Popover>
                            </Select>
                        </div>

                        <TextArea
                            ref={composeRef}
                            value={text}
                            onChange={(e) => setText(e.target.value)}
                            placeholder="보낼 메시지 내용을 입력합니다"
                            aria-label="메시지 내용"
                            className={styles.compose_area}
                        />

                        <div className={styles.compose_actions}>
                            <Button variant="primary" size="sm" type="submit" isDisabled={sending || !text.trim()}>
                                <Icon icon={ICONS.send} width={14} height={14} />
                                전송
                            </Button>
                        </div>
                    </form>
                </Card.Content>
            </Card>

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
                        <p>검색어 또는 종류 필터를 조정하거나 새 메시지를 보낼 수 있습니다.</p>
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
                                        <Button
                                            variant="secondary"
                                            size="sm"
                                            onPress={() => onReplyMessage(msg.id, msg.from_name)}
                                        >
                                            답장
                                        </Button>
                                        <Button
                                            variant="danger-soft"
                                            size="sm"
                                            onPress={() => onDeleteMessage(msg.id)}
                                        >
                                            삭제
                                        </Button>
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

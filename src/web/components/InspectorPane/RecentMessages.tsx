import { Icon } from "@iconify/react";
import { Button, Card } from "@heroui/react";
import type { MessageSummary } from "@/_defs/types";
import { ICONS } from "@/_libs/icons";
import { MessageList, MessageRow } from "@/components/MessageFeed/MessageRow";
import { useLiveMessages } from "@/components/MessageFeed/useLiveMessages";
import styles from "./InspectorPane.module.scss";

const RECENT_LIMIT = 6;

interface RecentMessagesProps {
    messages: MessageSummary[];
    onSelectMessage: (messageId: number) => void;
    onGotoMessages: () => void;
}

export function RecentMessages({ messages, onSelectMessage, onGotoMessages }: RecentMessagesProps) {
    const { shown, openIds, setHoveredId } = useLiveMessages(messages);

    return (
        <Card className={styles.card}>
            <Card.Header className={styles.card_top}>
                <Card.Title className={styles.card_title}>최근 메시지</Card.Title>
                <Button variant="ghost" size="sm" className={styles.end_link} onPress={onGotoMessages}>
                    전체 보기
                    <Icon icon={ICONS.chevronRight} width={13} height={13} />
                </Button>
            </Card.Header>
            {shown.length === 0 ? (
                <Card.Content className={styles.card_content}>
                    <small className={styles.muted}>최근 메시지가 없습니다.</small>
                </Card.Content>
            ) : (
                <Card.Content className={styles.stream_list}>
                    <MessageList>
                        {shown.slice(0, RECENT_LIMIT).map((message) => (
                            <MessageRow
                                key={message.id}
                                message={message}
                                open={openIds.includes(message.id)}
                                onSelect={onSelectMessage}
                                onHover={setHoveredId}
                            />
                        ))}
                    </MessageList>
                </Card.Content>
            )}
        </Card>
    );
}

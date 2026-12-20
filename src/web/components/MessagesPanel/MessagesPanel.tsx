import { useEffect, useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { Alert, Button, Card, Chip, Spinner } from "@heroui/react";
import type { MessageSummary, WsStatus } from "@/_defs/types";
import { ICONS } from "@/_libs/icons";
import { useTick } from "@/_libs/use-tick";
import { MessageList, MessageRow } from "@/components/MessageFeed/MessageRow";
import { useLiveMessages } from "@/components/MessageFeed/useLiveMessages";
import { StatusTag } from "@/components/StatusTag/StatusTag";
import styles from "./MessagesPanel.module.scss";

/** Scrolled further than this, the reader is on older messages. */
const AWAY_SCROLL_PX = 48;

interface MessagesPanelProps {
    messages: MessageSummary[];
    loading: boolean;
    searchQuery: string;
    /** Changes with the project, search and kind filter. */
    filterResetKey: string;
    wsStatus: WsStatus;
    selectedMessageId: number | null;
    onSelectMessage: (id: number) => void;
}

export function MessagesPanel({ loading, ...historyProps }: MessagesPanelProps) {
    if(loading) {
        return (
            <div className={styles.messages_panel}>
                <div className={styles.empty_loading}>
                    <Spinner size="sm" color="accent" />
                    <span>메시지를 불러오는 중입니다.</span>
                </div>
            </div>
        );
    }
    return <MessageHistory {...historyProps} />;
}

function MessageHistory({
    messages,
    searchQuery,
    filterResetKey,
    wsStatus,
    selectedMessageId,
    onSelectMessage,
}: Omit<MessagesPanelProps, "loading">) {
    const panelRef = useRef<HTMLDivElement>(null);
    const [away, setAway] = useState(false);
    const { shown, openIds, unseenCount, lastArrived, setHoveredId } = useLiveMessages(messages, { resetKey: filterResetKey, away: away });
    useTick();

    useEffect(() => {
        // <main> scrolls on a wide window and the page on a narrow one; the other stays at 0
        const onScroll = () => {
            const mainScroll = panelRef.current?.closest("main")?.scrollTop ?? 0;
            setAway(mainScroll + window.scrollY > AWAY_SCROLL_PX);
        };
        onScroll();
        // capture: the scroll event of an element does not bubble
        window.addEventListener("scroll", onScroll, { passive: true, capture: true });
        return () => window.removeEventListener("scroll", onScroll, { capture: true });
    }, []);

    return (
        <div ref={panelRef} className={styles.messages_panel}>
            <Alert status="default" className={styles.policy_note}>
                <Alert.Indicator />
                <Alert.Content>
                    <Alert.Description>
                        보안을 위해 웹에서는 메시지 조회와 정리만 지원합니다. 메시지 전송은 터미널의 <code>concos</code> CLI를 사용하세요.
                    </Alert.Description>
                </Alert.Content>
            </Alert>

            <div className={styles.jump_slot}>
                {unseenCount > 0 && (
                    <Button
                        variant="primary"
                        size="sm"
                        className={styles.jump}
                        onPress={() => {
                            const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
                            const toTop: ScrollToOptions = { top: 0, behavior: reducedMotion ? "auto" : "smooth" };
                            panelRef.current?.closest("main")?.scrollTo(toTop);
                            window.scrollTo(toTop);
                        }}
                    >
                        <Icon icon={ICONS.chevronRight} width={14} height={14} className={styles.jump_icon} />
                        새 메시지 {unseenCount}개
                    </Button>
                )}
            </div>

            <Card className={styles.feed_card}>
                <Card.Header className={styles.feed_head}>
                    <Card.Title className={styles.feed_title}>
                        메시지 기록
                        <Chip variant="soft" size="sm" className="tabular">{shown.length}</Chip>
                        {wsStatus === "connected"
                            ? <StatusTag label="실시간" tone="success" pulse />
                            : <StatusTag label="연결 중" tone="warning" />}
                    </Card.Title>
                    {searchQuery.trim() && (
                        <small>검색어: &quot;{searchQuery.trim()}&quot;</small>
                    )}
                </Card.Header>

                <Card.Content className={styles.feed_body}>
                    {shown.length === 0 ? (
                        <div className={styles.empty}>
                            <div className={styles.empty_icon}><Icon icon={ICONS.messages} width={22} height={22} /></div>
                            <h3>표시할 메시지가 없습니다</h3>
                            <p>검색어 또는 종류 필터를 조정하면 다른 메시지를 확인할 수 있습니다.</p>
                        </div>
                    ) : (
                        <MessageList>
                            {shown.map((message) => (
                                <MessageRow
                                    key={message.id}
                                    message={message}
                                    open={openIds.includes(message.id)}
                                    selected={selectedMessageId === message.id}
                                    onSelect={onSelectMessage}
                                    onHover={setHoveredId}
                                />
                            ))}
                        </MessageList>
                    )}
                </Card.Content>
            </Card>

            <span className="sr-only" role="status">
                {lastArrived != null && `${lastArrived.from_name}의 새 메시지`}
            </span>
        </div>
    );
}

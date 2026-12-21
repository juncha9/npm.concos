import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@iconify/react";
import type { MessageSummary } from "@/_defs/types";
import { formatAgo } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { useTick } from "@/_libs/use-tick";
import { TypedText } from "@/components/LiveText/LiveText";
import { MessageKindTag } from "@/components/StatusTag/StatusTag";
import styles from "./MessageTicker.module.scss";

/** Same pace as TypedText, so the slide starts once the text is written out. */
const TYPING_MAX_MS = 1400;
const TYPING_MS_PER_CHARACTER = 16;
/** How long a new message stays lit after it is written out (and slid through). */
const HOLD_MS = 2600;
/** Of a longer backlog (a tab left in the background) only the last few are shown one by one. */
const MAX_QUEUE = 4;
/** Sliding speed of a text that does not fit, in pixels per second. */
const SLIDE_PX_PER_SECOND = 45;

function newestId(messages: MessageSummary[]): number {
    return messages.reduce((newest, message) => Math.max(newest, message.id), 0);
}

function newestMessage(messages: MessageSummary[]): MessageSummary | null {
    let newest: MessageSummary | null = null;
    for(const message of messages) {
        if(newest == null || message.id > newest.id) {
            newest = message;
        }
    }
    return newest;
}

interface MessageTickerProps {
    /** null until the room is loaded: what is there then did not just arrive. */
    messages: MessageSummary[] | null;
    onOpenMessage: (messageId: number) => void;
    /** slot: a card in the left menu, wrapping to three lines. band: a strip under the top bar, one line that slides. */
    layout: "slot" | "band";
}

/**
 * One message at a time, in a place of its own. A new one lights up and is typed out; in the band a
 * text too long for the line slides to its end. Messages that arrive meanwhile wait and are counted.
 * With nothing new, the latest message stays, grey and labelled as the latest.
 */
export function MessageTicker({ messages, onOpenMessage, layout }: MessageTickerProps) {
    const [shownId, setShownId] = useState<number | null>(null);
    const [current, setCurrent] = useState<{ message: MessageSummary; fresh: boolean } | null>(null);
    const lineRef = useRef<HTMLSpanElement>(null);
    useTick();

    if(shownId == null && messages != null) {
        setShownId(newestId(messages));
        const latest = newestMessage(messages);
        if(latest != null) {
            setCurrent({ message: latest, fresh: false });
        }
    }

    const queue = useMemo(() => {
        if(messages == null || shownId == null) {
            return [];
        }
        const waiting = messages.filter((message) => message.id > shownId).sort((a, b) => a.id - b.id);
        return waiting.slice(-MAX_QUEUE);
    }, [messages, shownId]);

    const fresh = current?.fresh === true;
    useEffect(() => {
        if(fresh == true || queue.length === 0) {
            return;
        }
        const next = queue[0];
        setShownId(next.id);
        setCurrent({ message: next, fresh: true });
    }, [queue, fresh]);

    const currentId = current?.message.id;
    useEffect(() => {
        if(fresh == false || current == null) {
            return;
        }
        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        let typingMs = Math.min(TYPING_MAX_MS, current.message.text.length * TYPING_MS_PER_CHARACTER);
        if(reducedMotion == true) {
            typingMs = 0;
        }
        let holdTimer = 0;
        let slide: Animation | null = null;
        const typedTimer = window.setTimeout(() => {
            const line = lineRef.current;
            const inner = line?.firstElementChild as HTMLElement | null;
            let slideMs = 0;
            // the slot wraps instead of sliding
            if(line != null && inner != null && reducedMotion == false && layout === "band") {
                const overflow = inner.scrollWidth - line.clientWidth;
                if(overflow > 4) {
                    slideMs = Math.max(1500, (overflow / SLIDE_PX_PER_SECOND) * 1000);
                    const end = `translateX(${-overflow - 8}px)`;
                    slide = inner.animate(
                        [{ transform: "none" }, { transform: "none", offset: 0.1 }, { transform: end, offset: 0.85 }, { transform: end }],
                        { duration: slideMs, easing: "ease-in-out" },
                    );
                }
            }
            holdTimer = window.setTimeout(() => {
                setCurrent((shown) => (shown == null ? shown : { ...shown, fresh: false }));
            }, Math.max(HOLD_MS, slideMs + 600));
        }, typingMs + 200);
        return () => {
            window.clearTimeout(typedTimer);
            window.clearTimeout(holdTimer);
            slide?.cancel();
        };
        // a new message restarts it; the message object itself is replaced on every refetch
    }, [currentId, fresh, layout]);

    const stateLabel = fresh ? "새 메시지" : "최근 메시지";
    let body;
    if(current == null) {
        body = (
            <div className={`${styles.message_ticker} ${styles[layout]} ${styles.empty}`}>
                <Icon icon={ICONS.messages} width={14} height={14} />
                새 메시지가 오면 여기에 표시됩니다.
            </div>
        );
    }
    else {
        const { message } = current;
        const sender = (
            <span className={styles.sender}>
                <span>{message.from_name}</span>
                <Icon icon={ICONS.chevronRight} width={12} height={12} className={styles.arrow} />
                <span>{message.to_name || "전체"}</span>
            </span>
        );
        body = (
            <>
                <button
                    type="button"
                    className={`${styles.message_ticker} ${styles[layout]} ${fresh ? styles.fresh : styles.idle}`}
                    aria-label={`${message.from_name}의 메시지 열기`}
                    onClick={() => onOpenMessage(message.id)}
                >
                    <span className={styles.head}>
                        {layout === "band" && <span className={styles.state}>{stateLabel}</span>}
                        <MessageKindTag kind={message.kind} posted={message.posted} muted={fresh == false} />
                        {layout === "band" && sender}
                        <span className={`${styles.time} tabular`}>{fresh ? "방금" : formatAgo(message.at)}</span>
                        {queue.length > 0 && <span className={`${styles.more} tabular`}>+{queue.length}</span>}
                    </span>
                    {/* the slot is narrow: the names get a line of their own instead of being cut */}
                    {layout === "slot" && sender}
                    <span ref={lineRef} className={styles.line}>
                        <span key={message.id} className={styles.text}>
                            {fresh ? <TypedText text={message.text} /> : message.text}
                        </span>
                    </span>
                    {layout === "band" && <Icon icon={ICONS.chevronRight} width={16} height={16} className={styles.go} />}
                </button>
                <span className="sr-only" role="status">
                    {fresh && `${message.from_name}의 새 메시지: ${message.text}`}
                </span>
            </>
        );
    }

    if(layout === "band") {
        return body;
    }
    return (
        <div className={styles.slot_wrap}>
            <div className={`${styles.slot_label} ${fresh ? styles.slot_label_fresh : ""}`}>
                {current == null ? "새 메시지" : stateLabel}
            </div>
            {body}
        </div>
    );
}

import { useState, type ReactNode } from "react";
import { Icon } from "@iconify/react";
import { Chip } from "@heroui/react";
import type { MessageSummary } from "@/_defs/types";
import { formatAgo } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { TypedText } from "@/components/LiveText/LiveText";
import { MessageKindTag } from "@/components/StatusTag/StatusTag";
import type { NewMark } from "./useNewMessages";
import styles from "./MessageRow.module.scss";

const BODY_MAX_LENGTH = 260;

/** Rows take their layout from the width of this list, not of the window. */
export function MessageList({ children }: { children: ReactNode }) {
    return <div className={styles.message_list}>{children}</div>;
}

interface MessageRowProps {
    message: MessageSummary;
    /** A message that just arrived: tall, with its text typed out. */
    open: boolean;
    selected?: boolean;
    /** Set for a message that came since the user last looked. */
    newMark?: NewMark;
    onSelect: (id: number) => void;
    onHover: (id: number | null) => void;
}

export function MessageRow({ message, open, selected = false, newMark, onSelect, onHover }: MessageRowProps) {
    // stays true after folding, so the entrance does not play again
    const [arrived] = useState(open);
    const body = message.text.length > BODY_MAX_LENGTH ? `${message.text.slice(0, BODY_MAX_LENGTH)}...` : message.text;

    return (
        <article
            className={`${styles.message_row} ${arrived ? styles.arrived : ""} ${open ? styles.open : ""} ${selected ? styles.selected : ""} ${newMark != null ? styles[newMark] : ""}`}
            data-message-id={message.id}
            onPointerEnter={() => onHover(message.id)}
            onPointerLeave={() => onHover(null)}
        >
            <button type="button" className={styles.button} aria-pressed={selected} onClick={() => onSelect(message.id)}>
                <span className={styles.line}>
                    <span className={styles.kind}><MessageKindTag kind={message.kind} posted={message.posted} /></span>
                    <span className={styles.sender}>
                        <span>{message.from_name}</span>
                        <Icon icon={ICONS.chevronRight} width={13} height={13} className={styles.arrow} />
                        <span>{message.to_name || "전체"}</span>
                        {newMark != null && <em className={styles.new_tag}>새 메시지</em>}
                    </span>
                    <span className={styles.topics}>
                        {(message.topics ?? []).slice(0, 1).map((topic) => (
                            <Chip key={topic} variant="soft" size="sm">{topic}</Chip>
                        ))}
                        {(message.topics?.length ?? 0) > 1 && (
                            <Chip variant="soft" size="sm" className="tabular">+{(message.topics?.length ?? 1) - 1}</Chip>
                        )}
                    </span>
                    <span className={`${styles.time} tabular`}>{formatAgo(message.at)}</span>
                    {open === false && <span className={styles.preview}>{message.text}</span>}
                </span>
                {arrived && (
                    <span className={styles.body} aria-hidden={open === false}>
                        <span className={styles.body_clip}>
                            <span className={styles.text}><TypedText text={body} /></span>
                        </span>
                    </span>
                )}
            </button>
        </article>
    );
}

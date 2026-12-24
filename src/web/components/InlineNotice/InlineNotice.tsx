import type { ReactNode } from "react";
import { Icon } from "@iconify/react";
import { ICONS } from "@/_libs/icons";
import styles from "./InlineNotice.module.scss";

interface InlineNoticeProps {
    tone: "danger" | "warning";
    title?: string;
    children: ReactNode;
}

/** A tinted notice inside a card or dialog, where a white one would not show against its parent. */
export function InlineNotice({ tone, title, children }: InlineNoticeProps) {
    return (
        <div className={`${styles.inline_notice} ${styles[tone]}`}>
            <Icon icon={ICONS.alert} width={14} height={14} className={styles.icon} />
            <div className={styles.content}>
                {title != null && <strong className={styles.title}>{title}</strong>}
                {children}
            </div>
        </div>
    );
}

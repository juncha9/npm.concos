import { Icon } from "@iconify/react";
import { Button, Chip, Popover } from "@heroui/react";
import { HELP_COPY } from "@/_defs/labels";
import type { AgentSummary, TaskStatus } from "@/_defs/types";
import { ICONS } from "@/_libs/icons";
import styles from "./StatusTag.module.scss";

export type TagTone = "default" | "accent" | "success" | "warning" | "danger";

interface StatusTagProps {
    label: string;
    tone?: TagTone;
    pulse?: boolean;
    /** A turning ring in place of the dot, for something at work right now. */
    spinner?: boolean;
}

export function StatusTag({ label, tone = "default", pulse = false, spinner = false }: StatusTagProps) {
    return (
        <Chip variant="soft" size="sm" color={tone} className={`${styles.status_tag} ${tone === "default" ? styles.neutral : ""} ${pulse ? styles.pulse : ""}`}>
            <span className={spinner ? styles.spinner : styles.dot} aria-hidden="true" />
            <Chip.Label className={styles.label}>{label}</Chip.Label>
        </Chip>
    );
}

export function AgentStatusTag({ agent }: { agent: AgentSummary }) {
    if(agent.ended) {
        return <StatusTag label="종료됨" tone="default" />;
    }
    if(agent.blocker) {
        return <StatusTag label="막힘" tone="danger" />;
    }
    if(agent.status === "working") {
        return <StatusTag label="작업 중" tone="accent" spinner />;
    }
    if(agent.status === "waiting") {
        return <StatusTag label="대기 중" tone="warning" />;
    }
    if(agent.status === "finished") {
        return <StatusTag label="완료" tone="success" />;
    }
    return <StatusTag label="유휴" tone="default" />;
}

export function TaskStatusTag({ status }: { status: TaskStatus }) {
    if(status === "open") {
        return <StatusTag label="진행 중" tone="accent" />;
    }
    if(status === "waiting") {
        return <StatusTag label="대기 중" tone="warning" />;
    }
    return <StatusTag label="완료" tone="success" />;
}

/** muted: grey regardless of kind, for a message shown as the latest rather than as new. */
export function MessageKindTag({ kind, posted, muted = false }: { kind: string; posted?: boolean; muted?: boolean }) {
    if(posted || kind === "notice") {
        return <StatusTag label="공지" tone={muted ? "default" : "accent"} />;
    }
    if(kind === "question") {
        return <StatusTag label="질문" tone={muted ? "default" : "warning"} />;
    }
    if(kind === "reply") {
        return <StatusTag label="답변" tone={muted ? "default" : "success"} />;
    }
    return <StatusTag label="메모" tone="default" />;
}

export function HelpPopover({ topic }: { topic: keyof typeof HELP_COPY }) {
    const copy = HELP_COPY[topic];
    return (
        <Popover>
            <Button
                variant="ghost"
                size="sm"
                isIconOnly
                className={styles.help_btn}
                aria-label={`${copy.title} 설명`}
            >
                <Icon icon={ICONS.help} width={15} height={15} />
            </Button>
            <Popover.Content placement="bottom start">
                <Popover.Dialog className={styles.help_dialog}>
                    <strong className={styles.help_title}>{copy.title}</strong>
                    <p className={styles.help_body}>{copy.body}</p>
                </Popover.Dialog>
            </Popover.Content>
        </Popover>
    );
}

import { useState, type ReactNode } from "react";
import { Button, Card } from "@heroui/react";
import type { HELP_COPY } from "@/_defs/labels";
import type { AgentSummary, TaskEntry } from "@/_defs/types";
import { formatDateTime } from "@/_libs/format";
import { HelpPopover, StatusTag } from "@/components/StatusTag/StatusTag";
import styles from "./InspectorPane.module.scss";

/** Text longer than this starts cut to a few lines. */
const LONG_TEXT_LENGTH = 220;
const LONG_TEXT_LINES = 6;

interface DetailCardProps {
    title: string;
    count?: number;
    help?: keyof typeof HELP_COPY;
    /** At the right end of the title row. */
    action?: ReactNode;
    children: ReactNode;
}

export function DetailCard({ title, count, help, action, children }: DetailCardProps) {
    return (
        <Card className={styles.card}>
            <Card.Header className={styles.card_top}>
                <span className={styles.title_group}>
                    <Card.Title className={`${styles.card_title} tabular`}>{count == null ? title : `${title} (${count})`}</Card.Title>
                    {help != null && <HelpPopover topic={help} />}
                </span>
                {action}
            </Card.Header>
            <Card.Content className={styles.card_content}>{children}</Card.Content>
        </Card>
    );
}

export function InfoRow({ label, children }: { label: ReactNode; children: ReactNode }) {
    return (
        <div className={styles.info_row}>
            <dt>{label}</dt>
            <dd>{children}</dd>
        </div>
    );
}

/** `children` is how the text is drawn when that is not the plain string. */
export function LongText({ text, className = styles.pre_wrap, children }: { text: string; className?: string; children?: ReactNode }) {
    const [expanded, setExpanded] = useState(false);
    const isLong = text.length > LONG_TEXT_LENGTH || text.split("\n").length > LONG_TEXT_LINES;

    return (
        <>
            <p className={`${className} ${isLong && expanded === false ? styles.clamped : ""}`}>{children ?? text}</p>
            {isLong && (
                <Button variant="ghost" size="sm" className={styles.more} aria-expanded={expanded} onPress={() => setExpanded((value) => !value)}>
                    {expanded ? "접기" : "더보기"}
                </Button>
            )}
        </>
    );
}

/** One record of a task or an agent. */
export function EntryItem({ heading, at, text }: { heading?: string; at: string; text: string }) {
    return (
        <div className={styles.static_item}>
            <div className={styles.stream_head}>
                <span>{heading}</span>
                <time className="tabular" dateTime={at}>{formatDateTime(at)}</time>
            </div>
            <LongText text={text} />
        </div>
    );
}

/** Newest first. `entries` come oldest first, as the server sends them. */
export function newestFirst(entries: TaskEntry[] | undefined): TaskEntry[] {
    return [...(entries ?? [])].reverse();
}

export function EarlierButton({ count, onPress }: { count?: number; onPress: () => void }) {
    if(count == null || count === 0) {
        return null;
    }
    return (
        <Button variant="secondary" size="sm" className={styles.earlier} onPress={onPress}>
            이전 기록 더보기 ({count}건 남음)
        </Button>
    );
}

/**
 * An agent by the name a task or a message carries; pressing it opens the agent.
 * Plain text when no card has that name any more. Of several, the live one.
 */
export function AgentLink({ name, agents, working = false, onSelectAgent }: {
    name: string;
    agents: AgentSummary[];
    working?: boolean;
    onSelectAgent: (agentId: string) => void;
}) {
    const named = agents.filter((agent) => agent.name === name && !agent.human);
    const agent = named.find((candidate) => !candidate.ended) ?? named[0];
    const tag = <StatusTag label={name} tone={working ? "accent" : "default"} spinner={working} />;

    if(agent == null) {
        return tag;
    }
    return (
        <button type="button" className={styles.agent_link} title={`${name} 상세 보기`} onClick={() => onSelectAgent(agent.agent_id)}>
            {tag}
        </button>
    );
}

/** The last row of a detail: what the action does on the left, its button on the right. */
export function DangerRow({ title, description, children }: { title: string; description: string; children: ReactNode }) {
    return (
        <div className={styles.danger_row}>
            <div className={styles.danger_text}>
                <strong>{title}</strong>
                <span>{description}</span>
            </div>
            {children}
        </div>
    );
}

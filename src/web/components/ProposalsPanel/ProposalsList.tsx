import type { ReactNode } from "react";
import { Icon } from "@iconify/react";
import { Button, Spinner } from "@heroui/react";
import type { ProposalList, ProposalSummary } from "@/_defs/types";
import type { HELP_COPY } from "@/_defs/labels";
import { formatAgo, projectName } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { useTick } from "@/_libs/use-tick";
import { InlineNotice } from "@/components/InlineNotice/InlineNotice";
import { HelpPopover } from "@/components/StatusTag/StatusTag";
import styles from "./ProposalsList.module.scss";

interface ProposalsListProps {
    /** null until loaded. */
    list: ProposalList | null;
    /** Why the last load failed. */
    failure: string | null;
    selectedProject: string;
    onOpen: (proposalId: number) => void;
    onShowAllProjects: () => void;
}

/** Something the user has yet to answer or read: what the menu counts. */
export function isWaitingForUser(proposal: ProposalSummary): boolean {
    return proposal.state === "pending" || proposal.state === "unread" || proposal.new_answers > 0;
}

function isPast(proposal: ProposalSummary): boolean {
    return (proposal.state === "decided" || proposal.state === "read") && proposal.new_answers === 0;
}

export function ProposalsList({ list, failure, selectedProject, onOpen, onShowAllProjects }: ProposalsListProps) {
    useTick();

    if(list == null) {
        return (
            <div className={styles.proposals_list}>
                {failure != null
                    ? <InlineNotice tone="danger" title="자료를 불러오지 못했습니다">{failure}</InlineNotice>
                    : <div className={styles.loading}><Spinner size="sm" color="accent" /> 자료를 불러오는 중입니다.</div>}
            </div>
        );
    }

    const scoped = list.proposals.filter((proposal) => selectedProject === "all" || projectName(proposal.workspace_path) === selectedProject);
    const pending = scoped.filter((proposal) => proposal.state === "pending");
    // the agent's turn: a new version or an answer is due
    const awaited = scoped.filter((proposal) => proposal.state === "revising" || proposal.state === "asked");
    // a decided mockup comes back while an answer to the user's message is unseen
    const unread = scoped.filter((proposal) => proposal.state === "unread" || (proposal.state === "decided" && proposal.new_answers > 0));
    const past = scoped.filter(isPast);
    const waitingElsewhere = list.proposals.filter(isWaitingForUser).length - scoped.filter(isWaitingForUser).length;
    const pastShown = list.proposals.filter(isPast).length;

    return (
        <div className={styles.proposals_list}>
            {failure != null && <InlineNotice tone="danger" title="자료를 새로 불러오지 못했습니다">{failure}</InlineNotice>}

            <Group title="답할 것" count={pending.length}>
                {pending.length === 0 && <p className={styles.empty}>답을 기다리는 시안이 없습니다.</p>}
                {pending.map((proposal) => <ProposalRow key={proposal.id} proposal={proposal} onOpen={onOpen} />)}
            </Group>

            <Group title="읽을 것" count={unread.length} help="explanationRead">
                {unread.length === 0 && <p className={styles.empty}>읽을 것이 없습니다.</p>}
                {unread.map((proposal) => <ProposalRow key={proposal.id} proposal={proposal} onOpen={onOpen} />)}
            </Group>

            {awaited.length > 0 && (
                <Group title="기다리는 중" count={awaited.length}>
                    {awaited.map((proposal) => <ProposalRow key={proposal.id} proposal={proposal} onOpen={onOpen} />)}
                </Group>
            )}

            {waitingElsewhere > 0 && (
                <div className={styles.elsewhere}>
                    <span>다른 프로젝트에 답하거나 읽을 것이 {waitingElsewhere}개 있습니다.</span>
                    <Button variant="ghost" size="sm" onPress={onShowAllProjects}>모두 보기</Button>
                </div>
            )}

            {past.length > 0 && (
                <Group title="지난 것" count={selectedProject === "all" ? list.decided_count : past.length}>
                    {past.map((proposal) => <ProposalRow key={proposal.id} proposal={proposal} onOpen={onOpen} />)}
                    {list.decided_count > pastShown && (
                        <p className={styles.more}>지난 것은 최근 {pastShown}개까지 표시합니다.</p>
                    )}
                </Group>
            )}
        </div>
    );
}

function Group({ title, count, help, children }: { title: string; count: number; help?: keyof typeof HELP_COPY; children: ReactNode }) {
    return (
        <section className={styles.group} aria-label={title}>
            <div className={styles.group_head}>
                <h2 className={styles.group_title}>
                    {title} <span className={`${styles.group_count} tabular`}>{count}</span>
                </h2>
                {help != null && <HelpPopover topic={help} />}
            </div>
            <div className={styles.rows}>{children}</div>
        </section>
    );
}

function ProposalRow({ proposal, onOpen }: { proposal: ProposalSummary; onOpen: (proposalId: number) => void }) {
    const answered = proposal.decided + proposal.opinions;
    let state = "정함";
    let detail = proposal.chosen.join(", ");
    if(proposal.state === "pending") {
        state = `답할 것 ${proposal.pending}개`;
        detail = "새 시안";
        if(answered > 0) {
            detail = `${answered}개는 답함`;
        }
        else if(proposal.version > 1) {
            detail = `버전 ${proposal.version}`;
        }
    }
    else if(proposal.state === "revising") {
        state = "고치는 중";
        detail = "새 버전을 기다립니다";
    }
    else if(proposal.kind === "explanation") {
        detail = proposal.questions > 0 ? `질문 ${proposal.questions}개` : "";
        if(proposal.state === "read") {
            state = "읽음";
        }
        else if(proposal.state === "asked") {
            state = "답을 기다리는 중";
        }
        else if(proposal.new_answers > 0) {
            state = "답이 옴";
        }
        else {
            state = proposal.version > 1 ? "새 버전" : "새 설명";
        }
    }
    if(proposal.kind === "mockup" && proposal.new_answers > 0) {
        if(proposal.state === "decided") {
            state = "답이 옴";
        }
        else {
            detail = "메시지에 답이 옴";
        }
    }
    else if(proposal.kind === "mockup" && proposal.unanswered > 0) {
        detail = "메시지의 답을 기다리는 중";
    }
    const meta = [proposal.kind === "mockup" ? "시안" : "설명", proposal.by, proposal.task == null ? null : `#${proposal.task}`, formatAgo(proposal.updated_at)].filter(Boolean).join(" · ");

    return (
        <button
            type="button"
            className={`${styles.row} ${styles[`row_${proposal.state}`]}`}
            data-proposal={proposal.id}
            onClick={() => onOpen(proposal.id)}
        >
            <span className={styles.kind}>
                <Icon icon={proposal.kind === "mockup" ? ICONS.mockup : ICONS.explanation} width={18} height={18} />
            </span>
            <span className={styles.main}>
                <span className={styles.title}>{proposal.title}</span>
                <span className={styles.meta}>{meta}</span>
            </span>
            <span className={styles.side}>
                <b className={styles.state}>{state}</b>
                {detail !== "" && <span className={styles.detail}>{detail}</span>}
            </span>
            <Icon icon={ICONS.chevronRight} width={16} height={16} className={styles.arrow} />
        </button>
    );
}

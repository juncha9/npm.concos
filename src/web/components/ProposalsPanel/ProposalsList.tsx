import type { ReactNode } from "react";
import { Icon } from "@iconify/react";
import { Button, Spinner } from "@heroui/react";
import type { ProposalList, ProposalSummary } from "@/_defs/types";
import { formatAgo, projectName } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { useTick } from "@/_libs/use-tick";
import { InlineNotice } from "@/components/InlineNotice/InlineNotice";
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

export function ProposalsList({ list, failure, selectedProject, onOpen, onShowAllProjects }: ProposalsListProps) {
    useTick();

    if(list == null) {
        return (
            <div className={styles.proposals_list}>
                {failure != null
                    ? <InlineNotice tone="danger" title="시안을 불러오지 못했습니다">{failure}</InlineNotice>
                    : <div className={styles.loading}><Spinner size="sm" color="accent" /> 시안을 불러오는 중입니다.</div>}
            </div>
        );
    }

    const scoped = list.proposals.filter((proposal) => selectedProject === "all" || projectName(proposal.workspace_path) === selectedProject);
    const pending = scoped.filter((proposal) => proposal.state === "pending");
    const revising = scoped.filter((proposal) => proposal.state === "revising");
    const decided = scoped.filter((proposal) => proposal.state === "decided");
    const pendingElsewhere = list.proposals.filter((proposal) => proposal.state === "pending").length - pending.length;
    const decidedShown = list.proposals.filter((proposal) => proposal.state === "decided").length;

    return (
        <div className={styles.proposals_list}>
            {failure != null && <InlineNotice tone="danger" title="시안을 새로 불러오지 못했습니다">{failure}</InlineNotice>}

            <Group title="답할 시안" count={pending.length}>
                {pending.length === 0 && <p className={styles.empty}>답을 기다리는 시안이 없습니다.</p>}
                {pending.map((proposal) => <ProposalRow key={proposal.id} proposal={proposal} onOpen={onOpen} />)}
                {pendingElsewhere > 0 && (
                    <div className={styles.elsewhere}>
                        <span>다른 프로젝트에 답할 시안이 {pendingElsewhere}개 있습니다.</span>
                        <Button variant="ghost" size="sm" onPress={onShowAllProjects}>모두 보기</Button>
                    </div>
                )}
            </Group>

            {revising.length > 0 && (
                <Group title="고치는 중" count={revising.length}>
                    {revising.map((proposal) => <ProposalRow key={proposal.id} proposal={proposal} onOpen={onOpen} />)}
                </Group>
            )}

            {decided.length > 0 && (
                <Group title="정한 시안" count={selectedProject === "all" ? list.decided_count : decided.length}>
                    {decided.map((proposal) => <ProposalRow key={proposal.id} proposal={proposal} onOpen={onOpen} />)}
                    {list.decided_count > decidedShown && (
                        <p className={styles.more}>정한 시안은 최근 {decidedShown}개까지 표시합니다.</p>
                    )}
                </Group>
            )}
        </div>
    );
}

function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
    return (
        <section className={styles.group} aria-label={title}>
            <h2 className={styles.group_head}>
                {title} <span className={`${styles.group_count} tabular`}>{count}</span>
            </h2>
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
    const meta = [proposal.by, proposal.task == null ? null : `#${proposal.task}`, formatAgo(proposal.updated_at)].filter(Boolean).join(" · ");

    return (
        <button
            type="button"
            className={`${styles.row} ${styles[`row_${proposal.state}`]}`}
            data-proposal={proposal.id}
            onClick={() => onOpen(proposal.id)}
        >
            <span className={styles.main}>
                <span className={styles.title}>{proposal.title}</span>
                <span className={styles.meta}>{meta}</span>
            </span>
            <span className={styles.side}>
                <b className={styles.state}>{state}</b>
                <span className={styles.detail}>{detail}</span>
            </span>
            <Icon icon={ICONS.chevronRight} width={16} height={16} className={styles.arrow} />
        </button>
    );
}

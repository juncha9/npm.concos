import { Icon } from "@iconify/react";
import { Button, Chip } from "@heroui/react";
import type { ProposalSummary } from "@/_defs/types";
import { ICONS } from "@/_libs/icons";
import { ActionConfirmPopover } from "@/components/ActionConfirmPopover/ActionConfirmPopover";
import type { OpenProposal } from "./useOpenProposal";
import styles from "./ProposalHeader.module.scss";

interface ProposalHeaderProps {
    open: OpenProposal;
    /** Its row in the list, for the title while the rest loads. */
    summary: ProposalSummary | null;
    onBack: () => void;
    onDelete: (proposalId: number) => Promise<void>;
}

/** The title row while a proposal is open. */
export function ProposalHeader({ open, summary, onBack, onDelete }: ProposalHeaderProps) {
    const { detail } = open;
    const newest = detail?.versions[0] ?? null;
    const shown = detail?.versions.find((version) => version.id === open.shownVersionId) ?? newest;
    const older = detail?.versions.find((version) => shown != null && version.number < shown.number) ?? null;

    return (
        <div className={styles.proposal_header}>
            <Button variant="ghost" size="sm" onPress={onBack} data-action="proposal-back">
                <Icon icon={ICONS.chevronLeft} width={16} height={16} />
                목록
            </Button>
            <h1 className={styles.title}>{detail?.title ?? summary?.title ?? "자료"}</h1>
            {shown != null && (
                <Chip variant="soft" size="sm" className={styles.version}>
                    <Chip.Label>버전 {shown.number}</Chip.Label>
                </Chip>
            )}
            <div className={styles.actions}>
                {shown !== newest && (
                    <Button variant="ghost" size="sm" onPress={() => open.showVersion(null)}>새 버전 보기</Button>
                )}
                {older != null && (
                    <Button variant="ghost" size="sm" onPress={() => open.showVersion(older.id)}>지난 버전 보기</Button>
                )}
                {shown != null && (
                    <Button variant="ghost" size="sm" onPress={() => window.open(shown.url, "_blank", "noopener")}>
                        <Icon icon={ICONS.externalLink} width={14} height={14} />
                        새 창으로
                    </Button>
                )}
                {detail != null && (
                    <ActionConfirmPopover
                        triggerLabel="삭제"
                        triggerVariant="ghost"
                        triggerIcon={ICONS.trash}
                        title={detail.kind === "mockup" ? "시안 삭제" : "설명 삭제"}
                        description={detail.kind === "mockup"
                            ? "이 시안의 모든 버전과 남긴 답을 삭제합니다. 되돌릴 수 없습니다."
                            : "이 설명의 모든 버전과 주고받은 질문을 삭제합니다. 되돌릴 수 없습니다."}
                        confirmLabel="삭제"
                        danger
                        onConfirm={() => onDelete(detail.id)}
                    />
                )}
            </div>
        </div>
    );
}

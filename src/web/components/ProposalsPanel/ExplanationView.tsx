import { useEffect, useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { Button, Spinner, toast } from "@heroui/react";
import type { AgentSummary, ProposalDetail } from "@/_defs/types";
import { apiRequest } from "@/_libs/api";
import { describeFailure } from "@/_libs/failures";
import { ICONS } from "@/_libs/icons";
import { useTick } from "@/_libs/use-tick";
import { InlineNotice } from "@/components/InlineNotice/InlineNotice";
import { AgentStatusTag, HelpPopover } from "@/components/StatusTag/StatusTag";
import { MessageBox } from "./MessageBox";
import { PageFrame } from "./PageFrame";
import { QuestionThread } from "./QuestionThread";
import type { OpenProposal } from "./useOpenProposal";
import { useUnseenAnswers } from "./useUnseenAnswers";
import layout from "./ProposalView.module.scss";
import styles from "./ExplanationView.module.scss";

interface ExplanationViewProps {
    open: OpenProposal;
    detail: ProposalDetail;
    /** The card of the session the questions go to; null when it is gone. */
    poster: AgentSummary | null;
    /** The question being written; kept while other pages are open. */
    question: string;
    onQuestionChange: (question: string) => void;
    onChanged: () => void;
    onBack: () => void;
}

/** An explanation to read, with the questions about it and their answers beside it. */
export function ExplanationView({ open, detail, poster, question, onQuestionChange, onChanged, onBack }: ExplanationViewProps) {
    useTick();
    const [isConfirming, setIsConfirming] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);
    const confirmingRef = useRef(false);
    const threadRef = useRef<HTMLDivElement | null>(null);
    const { marks } = useUnseenAnswers(detail, threadRef);

    const newest = detail.versions[0];
    const shown = detail.versions.find((version) => version.id === open.shownVersionId) ?? newest;
    const questionCount = detail.questions.length;

    useEffect(() => {
        threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight });
    }, [questionCount]);

    const confirm = async () => {
        if(confirmingRef.current === true) {
            return;
        }
        confirmingRef.current = true;
        setIsConfirming(true);
        setFailure(null);
        try {
            await apiRequest(`/api/proposals/${detail.id}/read`, { method: "POST", body: { versionId: newest.id } });
            toast.success("「지난 것」으로 옮겼습니다.");
            onChanged();
            onBack();
        }
        catch(err) {
            setFailure(`읽음으로 표시하지 못했습니다. ${describeFailure(err)}`);
            open.reload();
        }
        finally {
            confirmingRef.current = false;
            setIsConfirming(false);
        }
    };

    let readLine = "읽음 표시를 하면 「지난 것」으로 옮깁니다.";
    if(detail.state === "read") {
        readLine = "읽음으로 표시한 설명입니다.";
    }
    else if(shown !== newest) {
        readLine = "읽음 표시는 새 버전에서 합니다.";
    }

    return (
        <div className={layout.proposal_view}>
            <div className={layout.page}>
                {shown !== newest && (
                    <p className={layout.old_band}>지난 버전입니다. 질문은 새 버전에 남습니다.</p>
                )}
                <PageFrame
                    key={shown.url}
                    url={shown.url}
                    title={`설명: ${detail.title} (버전 ${shown.number})`}
                    onRetry={open.reload}
                />
            </div>

            <aside className={layout.answers} aria-label="질문">
                <div className={layout.sender}>
                    <div className={layout.sender_text}>
                        <b>{detail.by}</b>
                        {detail.task != null && <span>작업 #{detail.task}</span>}
                    </div>
                    {poster != null ? <AgentStatusTag agent={poster} /> : <span className={layout.gone}>지금은 없는 세션</span>}
                </div>

                <div className={layout.cards} ref={threadRef} aria-live="polite">
                    {questionCount === 0 && (
                        <p className={styles.hint}>읽다가 궁금한 점을 적으면<br />이 설명을 올린 세션이 답합니다.</p>
                    )}
                    <QuestionThread questions={detail.questions} newestVersion={newest.number} marks={marks} />
                </div>

                <div className={layout.footer}>
                    {failure != null && <InlineNotice tone="danger">{failure}</InlineNotice>}
                    <div className={layout.footer_line}>
                        <span>{readLine}</span>
                        <HelpPopover topic="explanationRead" />
                    </div>
                    {detail.state !== "read" && shown === newest && (
                        <div className={layout.footer_actions}>
                            <Button variant="primary" size="sm" isDisabled={isConfirming} data-action="confirm-read" onPress={() => { void confirm(); }}>
                                {isConfirming ? <Spinner size="sm" color="current" /> : <Icon icon={ICONS.check} width={14} height={14} />}
                                읽음 표시
                            </Button>
                        </div>
                    )}
                    <MessageBox
                        key={detail.id}
                        proposalId={detail.id}
                        text={question}
                        onTextChange={onQuestionChange}
                        onSent={(proposal) => {
                            open.replace(proposal);
                            onChanged();
                        }}
                        onFailed={open.reload}
                    />
                </div>
            </aside>
        </div>
    );
}

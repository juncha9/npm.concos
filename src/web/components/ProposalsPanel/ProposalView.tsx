import { useEffect, useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { Button, Spinner } from "@heroui/react";
import type { AgentSummary, AnswerDelivery, ProposalDecision, ProposalDetail, ProposalDraft } from "@/_defs/types";
import { apiRequest } from "@/_libs/api";
import { notifyDelivery } from "@/_libs/delivery";
import { describeFailure } from "@/_libs/failures";
import { ICONS } from "@/_libs/icons";
import { useTick } from "@/_libs/use-tick";
import { InlineNotice } from "@/components/InlineNotice/InlineNotice";
import { AgentStatusTag, HelpPopover } from "@/components/StatusTag/StatusTag";
import { DecisionCard } from "./DecisionCard";
import { ExplanationView } from "./ExplanationView";
import { MessageBox } from "./MessageBox";
import { PageFrame } from "./PageFrame";
import { QuestionThread } from "./QuestionThread";
import type { OpenProposal } from "./useOpenProposal";
import { useUnseenAnswers } from "./useUnseenAnswers";
import styles from "./ProposalView.module.scss";

interface ProposalViewProps {
    open: OpenProposal;
    /** The card of the session the answers go to; null when it is gone. */
    poster: AgentSummary | null;
    /** What is picked or written and not sent yet, by draftKey; kept while other pages are open. */
    drafts: Record<string, ProposalDraft>;
    onDraftsChange: (change: (drafts: Record<string, ProposalDraft>) => Record<string, ProposalDraft>) => void;
    onAnswered: () => void;
    onBack: () => void;
}

const NO_DRAFT: ProposalDraft = { choice: null, comment: "" };

/** By title, as versions match their decisions: a draft survives a new version. */
function draftKey(proposalId: number, decision: ProposalDecision): string {
    return `${proposalId}\0${decision.title}`;
}

export function ProposalView({ open, poster, drafts, onDraftsChange, onAnswered, onBack }: ProposalViewProps) {
    useTick();
    const { detail } = open;
    const [editing, setEditing] = useState<string[]>([]);
    const [sending, setSending] = useState<string[]>([]);
    const [failure, setFailure] = useState<string | null>(null);
    const [anchor, setAnchor] = useState("");
    const sendingRef = useRef(false);
    const frameRef = useRef<HTMLIFrameElement | null>(null);
    const cardsRef = useRef<HTMLDivElement | null>(null);
    const justSentRef = useRef(false);
    const outOfView = useUnseenAnswers(detail, cardsRef, (seen) => {
        open.replace(seen);
        onAnswered();
    });

    const proposalId = detail?.id;
    const questionCount = detail?.questions.length;
    useEffect(() => {
        if(justSentRef.current === true) {
            justSentRef.current = false;
            cardsRef.current?.querySelector(`[data-question="${questionCount}"]`)?.scrollIntoView({ block: "center" });
        }
    }, [questionCount]);
    useEffect(() => {
        setEditing([]);
        setFailure(null);
        setAnchor("");
    }, [proposalId]);

    if(detail == null) {
        return (
            <div className={styles.placeholder}>
                {open.failure != null
                    ? (
                        <>
                            <InlineNotice tone="danger" title="자료를 열지 못했습니다">{open.failure}</InlineNotice>
                            <Button variant="secondary" size="sm" onPress={onBack}>목록으로</Button>
                        </>
                    )
                    : <><Spinner size="sm" color="accent" /> 자료를 불러오는 중입니다.</>}
            </div>
        );
    }

    // no decision has an empty title, so this key is the question's own
    const questionKey = `${detail.id}\0`;
    const question = drafts[questionKey]?.comment ?? "";
    const changeQuestion = (comment: string) => onDraftsChange((all) => ({ ...all, [questionKey]: { choice: null, comment } }));

    if(detail.kind === "explanation") {
        return (
            <ExplanationView
                key={detail.id}
                open={open}
                detail={detail}
                poster={poster}
                question={question}
                onQuestionChange={changeQuestion}
                onChanged={onAnswered}
                onBack={onBack}
            />
        );
    }

    const newest = detail.versions[0];
    const shown = detail.versions.find((version) => version.id === open.shownVersionId) ?? newest;
    const items = newest.decisions.map((decision, index) => {
        const key = draftKey(detail.id, decision);
        const draft = drafts[key] ?? NO_DRAFT;
        const isOpen = decision.answer == null || editing.includes(key);
        // a new version may not offer the words picked before
        const picked = draft.choice == null ? -1 : decision.choices.indexOf(draft.choice);
        const choice = picked < 0 ? null : picked;
        const comment = draft.comment.trim();
        const isSame = decision.answer != null && decision.answer.choice === choice && decision.answer.comment === comment;
        return { decision, number: index + 1, key, draft, isOpen, choice, comment, isReady: isOpen && isSame === false && (choice != null || comment !== "") };
    });
    const openItems = items.filter((item) => item.isOpen);
    const readyItems = openItems.filter((item) => item.isReady);
    const pendingCount = items.filter((item) => item.decision.answer == null).length;
    const recommendable = openItems.filter((item) => item.decision.answer == null && item.choice == null && item.comment === "" && item.decision.recommended != null);

    const changeDraft = (key: string, change: Partial<ProposalDraft>) => {
        onDraftsChange((all) => ({ ...all, [key]: { ...(all[key] ?? NO_DRAFT), ...change } }));
    };
    const dropDrafts = (keys: string[]) => {
        onDraftsChange((all) => Object.fromEntries(Object.entries(all).filter(([key]) => keys.includes(key) === false)));
        setEditing((all) => all.filter((key) => keys.includes(key) === false));
    };

    const send = async (chosen: typeof readyItems) => {
        if(sendingRef.current === true || chosen.length === 0) {
            return;
        }
        sendingRef.current = true;
        const keys = chosen.map((item) => item.key);
        setSending(keys);
        setFailure(null);
        try {
            const result = await apiRequest<{ delivery: AnswerDelivery; to: string; proposal: ProposalDetail }>(`/api/proposals/${detail.id}/answers`, {
                method: "POST",
                body: { answers: chosen.map((item) => ({ decisionId: item.decision.id, choice: item.choice, comment: item.comment })) },
            });
            open.replace(result.proposal);
            dropDrafts(keys);
            notifyDelivery(result.delivery, result.to, chosen.length > 1 ? `답 ${chosen.length}개를` : "답을");
            // the pressed button is gone with its card
            window.requestAnimationFrame(() => {
                (cardsRef.current?.querySelector<HTMLElement>("[data-open-decision]") ?? cardsRef.current)?.focus({ preventScroll: true });
            });
            onAnswered();
        }
        catch(err) {
            setFailure(`답을 보내지 못했습니다. ${describeFailure(err)}`);
            open.reload();
        }
        finally {
            sendingRef.current = false;
            setSending([]);
        }
    };

    const jumpTo = (target: string) => {
        const address = `${newest.url}#${encodeURIComponent(target)}`;
        if(shown === newest && anchor === target && frameRef.current != null) {
            // the same place again, after the user scrolled away: React sees no change to make
            frameRef.current.src = address;
            return;
        }
        open.showVersion(null);
        setAnchor(target);
    };

    return (
        <div className={styles.proposal_view}>
            <div className={styles.page}>
                {shown !== newest && (
                    <p className={styles.old_band}>지난 버전입니다. 답과 메시지는 새 버전에 남습니다.</p>
                )}
                <PageFrame
                    key={shown.url}
                    url={shown.url}
                    anchor={shown === newest ? anchor : ""}
                    title={`시안: ${detail.title} (버전 ${shown.number})`}
                    frameRef={frameRef}
                    onRetry={open.reload}
                />
            </div>

            <aside className={styles.answers} aria-label="답하기">
                <div className={styles.sender}>
                    <div className={styles.sender_text}>
                        <b>{detail.by}</b>
                        {detail.task != null && <span>작업 #{detail.task}</span>}
                    </div>
                    {poster != null ? <AgentStatusTag agent={poster} /> : <span className={styles.gone}>지금은 없는 세션</span>}
                </div>

                <div className={styles.cards} ref={cardsRef} tabIndex={-1}>
                    {/* by whether it has an answer, so a card stays put under 답 바꾸기 */}
                    {[...items.filter((item) => item.decision.answer == null), ...items.filter((item) => item.decision.answer != null)].map((item) => (
                        <DecisionCard
                            key={item.key}
                            decision={item.decision}
                            number={item.number}
                            choice={item.choice}
                            comment={item.draft.comment}
                            isOpen={item.isOpen}
                            isReady={item.isReady}
                            isSending={sending.includes(item.key)}
                            isLocked={sending.length > 0}
                            onChoose={(place) => changeDraft(item.key, { choice: place == null ? null : item.decision.choices[place] })}
                            onComment={(comment) => changeDraft(item.key, { comment })}
                            onJump={item.decision.anchor === "" ? undefined : () => jumpTo(item.decision.anchor)}
                            onSend={() => { void send([item]); }}
                            onEdit={() => {
                                const answer = item.decision.answer;
                                changeDraft(item.key, {
                                    choice: answer?.choice == null ? null : item.decision.choices[answer.choice],
                                    comment: answer?.comment ?? "",
                                });
                                setEditing((all) => [...all, item.key]);
                            }}
                            onCancelEdit={() => dropDrafts([item.key])}
                        />
                    ))}
                    {detail.questions.length > 0 && (
                        <section className={styles.talk} aria-label="주고받은 메시지" aria-live="polite">
                            <h2 className={styles.talk_title}>주고받은 메시지</h2>
                            <QuestionThread questions={detail.questions} newestVersion={newest.number} />
                        </section>
                    )}
                </div>

                <div className={styles.footer}>
                    {outOfView.length > 0 && (
                        <Button
                            variant="secondary"
                            size="sm"
                            className={styles.new_answer}
                            data-action="show-answer"
                            onPress={() => cardsRef.current?.querySelector(`[data-answer="${outOfView[0]}"]`)?.scrollIntoView({ block: "center" })}
                        >
                            <Icon icon={ICONS.messages} width={14} height={14} />
                            메시지에 답이 왔습니다
                        </Button>
                    )}
                    {failure != null && <InlineNotice tone="danger">{failure}</InlineNotice>}
                    <div className={styles.footer_line}>
                        <span role="status">{pendingCount === 0 ? "모두 답했습니다." : `답할 것 ${pendingCount}개 남음`}</span>
                        <HelpPopover topic="proposalScope" />
                    </div>
                    {(recommendable.length > 1 || readyItems.length > 1) && (
                        <div className={styles.footer_actions}>
                            {recommendable.length > 1 && (
                                <Button
                                    variant="secondary"
                                    size="sm"
                                    isDisabled={sending.length > 0}
                                    onPress={() => {
                                        for(const item of recommendable) {
                                            changeDraft(item.key, { choice: item.decision.choices[item.decision.recommended!] });
                                        }
                                    }}
                                >
                                    모두 추천대로
                                </Button>
                            )}
                            {readyItems.length > 1 && (
                                <Button
                                    variant="primary"
                                    size="sm"
                                    isDisabled={sending.length > 0}
                                    data-action="send-all"
                                    onPress={() => { void send(readyItems); }}
                                >
                                    <Icon icon={ICONS.send} width={14} height={14} />
                                    고른 것 모두 보내기 ({readyItems.length})
                                </Button>
                            )}
                        </div>
                    )}
                    {pendingCount === 0 && readyItems.length === 0 && (
                        <div className={styles.footer_actions}>
                            <Button variant="primary" size="sm" data-action="proposal-done" onPress={onBack}>
                                <Icon icon={ICONS.chevronLeft} width={14} height={14} />
                                목록으로
                            </Button>
                        </div>
                    )}
                    <MessageBox
                        key={detail.id}
                        proposalId={detail.id}
                        text={question}
                        onTextChange={changeQuestion}
                        onSent={(proposal) => {
                            justSentRef.current = true;
                            open.replace(proposal);
                            onAnswered();
                        }}
                        onFailed={open.reload}
                    />
                </div>
            </aside>
        </div>
    );
}

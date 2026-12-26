import { useEffect, useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { Button, Spinner, TextArea, toast } from "@heroui/react";
import type { AgentSummary, AnswerDelivery, ProposalDetail } from "@/_defs/types";
import { apiRequest } from "@/_libs/api";
import { describeFailure } from "@/_libs/failures";
import { formatAgo } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { useTick } from "@/_libs/use-tick";
import { InlineNotice } from "@/components/InlineNotice/InlineNotice";
import { AgentStatusTag } from "@/components/StatusTag/StatusTag";
import { MAX_QUESTION_LENGTH } from "../../../modules/proposals/limits";
import { notifyDelivery } from "./delivery";
import type { OpenProposal } from "./useOpenProposal";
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
    const [busy, setBusy] = useState<"asking" | "confirming" | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const busyRef = useRef(false);
    const threadRef = useRef<HTMLDivElement | null>(null);

    const newest = detail.versions[0];
    const shown = detail.versions.find((version) => version.id === open.shownVersionId) ?? newest;
    const questionCount = detail.questions.length;

    useEffect(() => {
        threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight });
    }, [questionCount]);

    const run = async (kind: "asking" | "confirming", failed: string, work: () => Promise<void>) => {
        if(busyRef.current === true) {
            return;
        }
        busyRef.current = true;
        setBusy(kind);
        setFailure(null);
        try {
            await work();
            onChanged();
        }
        catch(err) {
            setFailure(`${failed} ${describeFailure(err)}`);
            open.reload();
        }
        finally {
            busyRef.current = false;
            setBusy(null);
        }
    };

    const ask = () => {
        const text = question.trim();
        if(text === "") {
            return;
        }
        void run("asking", "질문을 보내지 못했습니다.", async () => {
            const result = await apiRequest<{ delivery: AnswerDelivery; to: string; proposal: ProposalDetail }>(`/api/proposals/${detail.id}/questions`, {
                method: "POST",
                body: { question: text },
            });
            open.replace(result.proposal);
            onQuestionChange("");
            notifyDelivery(result.delivery, result.to, "질문을");
        });
    };

    const confirm = () => {
        void run("confirming", "읽은 것으로 표시하지 못했습니다.", async () => {
            await apiRequest(`/api/proposals/${detail.id}/read`, { method: "POST", body: { versionId: newest.id } });
            toast.success("읽은 설명은 지난 것으로 옮겼습니다.");
            onBack();
        });
    };

    return (
        <div className={layout.proposal_view}>
            <div className={layout.page}>
                {shown !== newest && (
                    <p className={layout.old_band}>지난 버전입니다. 질문은 새 버전에 남습니다.</p>
                )}
                <iframe
                    key={shown.id}
                    className={layout.frame}
                    title={`설명: ${detail.title} (버전 ${shown.number})`}
                    sandbox="allow-scripts"
                    src={shown.url}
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
                    {detail.questions.map((item) => (
                        <section key={item.number} className={styles.question} data-question={item.number}>
                            <div className={styles.who}>
                                <b>나</b>
                                <span>{item.version === newest.number ? "" : `버전 ${item.version} · `}{formatAgo(item.asked_at)}</span>
                            </div>
                            <p className={styles.text}>{item.body}</p>
                            {item.answer == null
                                ? <p className={styles.waiting}><Spinner size="sm" color="accent" /> 답을 기다립니다.</p>
                                : (
                                    <div className={styles.answer}>
                                        <div className={styles.who}>
                                            <b>{item.answer.by}</b>
                                            <span>{formatAgo(item.answer.at)}</span>
                                        </div>
                                        <p className={styles.text}>{item.answer.text}</p>
                                    </div>
                                )}
                        </section>
                    ))}
                </div>

                <div className={layout.footer}>
                    {failure != null && <InlineNotice tone="danger">{failure}</InlineNotice>}
                    <TextArea
                        rows={2}
                        value={question}
                        onChange={(e) => onQuestionChange(e.target.value)}
                        onKeyDown={(e) => {
                            // Enter also ends a Korean syllable still being composed
                            if(e.key === "Enter" && e.shiftKey === false && e.nativeEvent.isComposing === false) {
                                e.preventDefault();
                                ask();
                            }
                        }}
                        placeholder="궁금한 점을 적으세요"
                        aria-label="질문"
                        maxLength={MAX_QUESTION_LENGTH}
                        disabled={busy === "asking"}
                        className={styles.input}
                    />
                    <div className={styles.actions}>
                        <Button variant="secondary" size="sm" isDisabled={question.trim() === "" || busy != null} data-action="ask" onPress={ask}>
                            {busy === "asking" ? <Spinner size="sm" color="current" /> : <Icon icon={ICONS.send} width={14} height={14} />}
                            질문 보내기
                        </Button>
                        {detail.state === "unread" && (
                            <Button variant="primary" size="sm" isDisabled={busy != null} data-action="confirm-read" onPress={confirm}>
                                <Icon icon={ICONS.check} width={14} height={14} />
                                확인
                            </Button>
                        )}
                    </div>
                </div>
            </aside>
        </div>
    );
}

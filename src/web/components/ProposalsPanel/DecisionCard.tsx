import { useId } from "react";
import { Icon } from "@iconify/react";
import { Button, Spinner, TextArea } from "@heroui/react";
import type { ProposalDecision } from "@/_defs/types";
import { formatAgo } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { MAX_ANSWER_COMMENT_LENGTH } from "../../../modules/proposals/limits";
import styles from "./DecisionCard.module.scss";

interface DecisionCardProps {
    decision: ProposalDecision;
    number: number;
    /** Place of the choice picked now, before sending. */
    choice: number | null;
    comment: string;
    /** Not answered yet, or its answer is being changed. */
    isOpen: boolean;
    isReady: boolean;
    isSending: boolean;
    /** Some answer is on its way. */
    isLocked: boolean;
    onChoose: (choice: number | null) => void;
    onComment: (comment: string) => void;
    onJump?: () => void;
    /** The page beside it was last taken to this decision. */
    isShown: boolean;
    onSend: () => void;
    onEdit: () => void;
    onCancelEdit: () => void;
}

export function DecisionCard({
    decision,
    number,
    choice,
    comment,
    isOpen,
    isReady,
    isSending,
    isLocked,
    onChoose,
    onComment,
    onJump,
    isShown,
    onSend,
    onEdit,
    onCancelEdit,
}: DecisionCardProps) {
    const id = useId();
    const { answer, earlier } = decision;

    const head = (
        <div className={styles.head}>
            <span className={`${styles.number} tabular`} aria-hidden="true">{number}</span>
            <h2 className={styles.title} id={`${id}-title`}>{decision.title}</h2>
            {onJump != null && (
                <Button variant="ghost" size="sm" className={`${styles.jump} ${isShown ? styles.jump_shown : ""}`} aria-label={`시안에서 ${number}번 보기`} aria-current={isShown ? "true" : undefined} onPress={onJump}>
                    <Icon icon={ICONS.eye} width={14} height={14} />
                    보기
                </Button>
            )}
        </div>
    );

    if(isOpen === false && answer != null) {
        const isOpinion = answer.choice == null;
        return (
            <section className={`${styles.decision_card} ${styles.answered}`} aria-labelledby={`${id}-title`}>
                {head}
                <div className={`${styles.result} ${isOpinion ? styles.result_opinion : ""}`}>
                    <Icon icon={isOpinion ? ICONS.refresh : ICONS.check} width={16} height={16} />
                    <b>{answer.choice == null ? "의견을 보냈습니다. 새 버전을 기다립니다." : decision.choices[answer.choice]}</b>
                    <span className={styles.time}>{formatAgo(answer.at)}</span>
                </div>
                {answer.comment !== "" && <p className={styles.quote}>{answer.comment}</p>}
                <Button variant="ghost" size="sm" className={styles.edit} isDisabled={isLocked} onPress={onEdit}>답 바꾸기</Button>
            </section>
        );
    }

    return (
        <section className={styles.decision_card} aria-labelledby={`${id}-title`} tabIndex={-1} data-open-decision={decision.id}>
            {head}
            {decision.reason !== "" && <p className={styles.reason}>{decision.reason}</p>}
            {answer == null && earlier != null && (
                <div className={styles.quote}>
                    <b>버전 {earlier.version}에 남긴 {earlier.comment === "" ? "답" : "의견"}</b>
                    <span>{earlier.comment === "" ? earlier.choice : earlier.comment}</span>
                </div>
            )}

            {/* native radios, not HeroUI's group: pressing the picked one again takes the pick back */}
            <div className={styles.choices} role="radiogroup" aria-labelledby={`${id}-title`}>
                {decision.choices.map((text, place) => (
                    <label key={text} className={styles.choice}>
                        <input
                            type="radio"
                            name={`${id}-choice`}
                            checked={choice === place}
                            disabled={isLocked}
                            onChange={() => onChoose(place)}
                            onClick={() => {
                                if(choice === place) {
                                    onChoose(null);
                                }
                            }}
                        />
                        <span className={styles.choice_text}>{text}</span>
                        {decision.recommended === place && <span className={styles.recommended}>추천</span>}
                    </label>
                ))}
            </div>

            <TextArea
                rows={1}
                value={comment}
                onChange={(e) => onComment(e.target.value)}
                placeholder="의견이나 고칠 점 (선택)"
                aria-label={`${decision.title} 의견`}
                maxLength={MAX_ANSWER_COMMENT_LENGTH}
                disabled={isLocked}
                className={styles.comment}
            />

            <div className={styles.actions}>
                {choice != null && (
                    <Button variant="ghost" size="sm" className={styles.unpick} isDisabled={isLocked} data-action="unpick" onPress={() => onChoose(null)}>
                        <Icon icon={ICONS.x} width={14} height={14} />
                        선택 해제
                    </Button>
                )}
                {answer != null && (
                    <Button variant="secondary" size="sm" isDisabled={isLocked} onPress={onCancelEdit}>취소</Button>
                )}
                <Button
                    variant="primary"
                    size="sm"
                    isDisabled={isReady === false || isLocked}
                    aria-label={`${number}번 답 보내기`}
                    data-action="send-one"
                    onPress={onSend}
                >
                    {isSending ? <Spinner size="sm" color="current" /> : <Icon icon={ICONS.send} width={14} height={14} />}
                    보내기
                </Button>
            </div>
        </section>
    );
}

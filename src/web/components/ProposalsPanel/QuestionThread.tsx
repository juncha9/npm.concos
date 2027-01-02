import { Spinner } from "@heroui/react";
import type { ProposalQuestion } from "@/_defs/types";
import { formatAgo } from "@/_libs/format";
import type { AnswerMarks } from "./useUnseenAnswers";
import styles from "./QuestionThread.module.scss";

interface QuestionThreadProps {
    questions: ProposalQuestion[];
    /** The newest version's number; a question asked on an older one names its version. */
    newestVersion: number;
    marks: AnswerMarks;
}

/** What the user wrote to the posting session, oldest first, each with its answer under it. */
export function QuestionThread({ questions, newestVersion, marks }: QuestionThreadProps) {
    return questions.map((item) => (
        <section key={item.number} className={styles.question} data-question={item.number}>
            <div className={styles.who}>
                <b>나</b>
                <span>{item.version === newestVersion ? "" : `버전 ${item.version} · `}{formatAgo(item.asked_at)}</span>
            </div>
            <p className={styles.text}>{item.body}</p>
            {item.answer == null
                ? <p className={styles.waiting}><Spinner size="sm" color="accent" /> 답을 기다립니다.</p>
                : (
                    <div className={`${styles.answer} ${marks[item.number] != null ? styles[marks[item.number]] : ""}`}>
                        <div className={styles.who} data-answer={item.number}>
                            <b>{item.answer.by}</b>
                            {marks[item.number] != null && <em className={styles.new_tag}>새 답</em>}
                            <span>{formatAgo(item.answer.at)}</span>
                        </div>
                        <p className={styles.text}>{item.answer.text}</p>
                    </div>
                )}
        </section>
    ));
}

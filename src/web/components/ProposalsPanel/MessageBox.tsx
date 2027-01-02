import type { AnswerDelivery, ProposalDetail } from "@/_defs/types";
import { apiRequest } from "@/_libs/api";
import { notifyDelivery } from "@/_libs/delivery";
import { MessageLine } from "@/components/MessageLine/MessageLine";
import { MAX_QUESTION_LENGTH } from "../../../modules/proposals/limits";
import styles from "./MessageBox.module.scss";

interface MessageBoxProps {
    proposalId: number;
    /** What is written and not sent yet; kept while other pages are open. */
    text: string;
    onTextChange: (text: string) => void;
    onSent: (proposal: ProposalDetail) => void;
    onFailed: () => void;
}

/** One line to write to the session that posted a page. */
export function MessageBox({ proposalId, text, onTextChange, onSent, onFailed }: MessageBoxProps) {
    const send = async (question: string) => {
        try {
            const result = await apiRequest<{ delivery: AnswerDelivery; to: string; proposal: ProposalDetail }>(`/api/proposals/${proposalId}/questions`, {
                method: "POST",
                body: { question },
            });
            onSent(result.proposal);
            notifyDelivery(result.delivery, result.to, "메시지를");
        }
        catch(err) {
            onFailed();
            throw err;
        }
    };

    return (
        <div className={styles.message_box}>
            <MessageLine
                text={text}
                onTextChange={onTextChange}
                label="올린 세션에 보낼 메시지"
                placeholder="궁금한 점이나 요청을 적으세요"
                maxLength={MAX_QUESTION_LENGTH}
                onSend={send}
            />
        </div>
    );
}

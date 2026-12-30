import { useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { Button, Spinner, TextArea } from "@heroui/react";
import type { AnswerDelivery, ProposalDetail } from "@/_defs/types";
import { apiRequest } from "@/_libs/api";
import { describeFailure } from "@/_libs/failures";
import { ICONS } from "@/_libs/icons";
import { InlineNotice } from "@/components/InlineNotice/InlineNotice";
import { MAX_QUESTION_LENGTH } from "../../../modules/proposals/limits";
import { notifyDelivery } from "./delivery";
import styles from "./MessageBox.module.scss";

interface MessageBoxProps {
    proposalId: number;
    /** What is written and not sent yet; kept while other pages are open. */
    text: string;
    onTextChange: (text: string) => void;
    onSent: (proposal: ProposalDetail) => void;
    onFailed: () => void;
}

/** One line to write to the session that posted a mockup, besides answering its decisions. */
export function MessageBox({ proposalId, text, onTextChange, onSent, onFailed }: MessageBoxProps) {
    const [isSending, setIsSending] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);
    const sendingRef = useRef(false);

    const send = async () => {
        const question = text.trim();
        if(sendingRef.current === true || question === "") {
            return;
        }
        sendingRef.current = true;
        setIsSending(true);
        setFailure(null);
        try {
            const result = await apiRequest<{ delivery: AnswerDelivery; to: string; proposal: ProposalDetail }>(`/api/proposals/${proposalId}/questions`, {
                method: "POST",
                body: { question },
            });
            onTextChange("");
            onSent(result.proposal);
            notifyDelivery(result.delivery, result.to, "메시지를");
        }
        catch(err) {
            setFailure(`메시지를 보내지 못했습니다. ${describeFailure(err)}`);
            onFailed();
        }
        finally {
            sendingRef.current = false;
            setIsSending(false);
        }
    };

    return (
        <div className={styles.message_box}>
            {failure != null && <InlineNotice tone="danger">{failure}</InlineNotice>}
            <div className={styles.line}>
                <TextArea
                    rows={1}
                    value={text}
                    onChange={(e) => onTextChange(e.target.value)}
                    onKeyDown={(e) => {
                        // Enter also ends a Korean syllable still being composed
                        if(e.key === "Enter" && e.shiftKey === false && e.nativeEvent.isComposing === false) {
                            e.preventDefault();
                            void send();
                        }
                    }}
                    placeholder="궁금한 점이나 요청을 적으세요"
                    aria-label="올린 세션에 보낼 메시지"
                    maxLength={MAX_QUESTION_LENGTH}
                    disabled={isSending}
                    className={styles.input}
                />
                <Button
                    isIconOnly
                    variant="secondary"
                    aria-label="메시지 보내기"
                    isDisabled={text.trim() === "" || isSending}
                    data-action="send-message"
                    className={styles.send}
                    onPress={() => { void send(); }}
                >
                    {isSending ? <Spinner size="sm" color="current" /> : <Icon icon={ICONS.send} width={16} height={16} />}
                </Button>
            </div>
        </div>
    );
}

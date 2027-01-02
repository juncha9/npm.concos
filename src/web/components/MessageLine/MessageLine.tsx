import { useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { Button, Spinner, TextArea } from "@heroui/react";
import { describeFailure } from "@/_libs/failures";
import { ICONS } from "@/_libs/icons";
import { InlineNotice } from "@/components/InlineNotice/InlineNotice";
import styles from "./MessageLine.module.scss";

interface MessageLineProps {
    /** What is written and not sent yet. */
    text: string;
    onTextChange: (text: string) => void;
    /** Who it goes to, for a screen reader. */
    label: string;
    placeholder: string;
    maxLength: number;
    /** Rejects when it was not sent, and the text stays. */
    onSend: (text: string) => Promise<void>;
}

/** One line to write to an agent; Enter sends it, Shift+Enter starts a new line. */
export function MessageLine({ text, onTextChange, label, placeholder, maxLength, onSend }: MessageLineProps) {
    const [isSending, setIsSending] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);
    const sendingRef = useRef(false);

    const send = async () => {
        const trimmed = text.trim();
        if(sendingRef.current === true || trimmed === "") {
            return;
        }
        sendingRef.current = true;
        setIsSending(true);
        setFailure(null);
        try {
            await onSend(trimmed);
            onTextChange("");
        }
        catch(err) {
            setFailure(`메시지를 보내지 못했습니다. ${describeFailure(err)}`);
        }
        finally {
            sendingRef.current = false;
            setIsSending(false);
        }
    };

    return (
        <div className={styles.message_line}>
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
                    placeholder={placeholder}
                    aria-label={label}
                    maxLength={maxLength}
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

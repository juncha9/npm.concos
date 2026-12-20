import { useEffect, useState } from "react";
import styles from "./LiveText.module.scss";

const TYPING_MAX_MS = 1400;
const TYPING_MS_PER_CHARACTER = 16;

/**
 * Writes `text` out character by character from `from` on. The unwritten rest is laid out but
 * invisible, so the box around it has its final height from the start.
 */
export function TypedText({ text, from = 0 }: { text: string; from?: number }) {
    const [count, setCount] = useState(from);

    useEffect(() => {
        if(window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
            setCount(text.length);
            return;
        }
        const length = text.length - from;
        const duration = Math.max(1, Math.min(TYPING_MAX_MS, length * TYPING_MS_PER_CHARACTER));
        const startedAt = performance.now();
        let frame = 0;
        const step = () => {
            const progress = Math.min(1, (performance.now() - startedAt) / duration);
            setCount(from + Math.round(length * progress));
            if(progress < 1) {
                frame = window.requestAnimationFrame(step);
            }
        };
        frame = window.requestAnimationFrame(step);
        return () => window.cancelAnimationFrame(frame);
    }, [text, from]);

    return (
        <>
            <span className="sr-only">{text}</span>
            <span aria-hidden="true">
                {text.slice(0, count)}
                {count < text.length && <span className={styles.caret} />}
                <span className={styles.unwritten}>{text.slice(count)}</span>
            </span>
        </>
    );
}

/** Plain text until it changes. Then the part that differs is typed over a tint that fades. */
export function ChangingText({ text }: { text: string }) {
    const [shown, setShown] = useState({ text: text, from: 0, changes: 0 });
    if(shown.text !== text) {
        let from = 0;
        while(from < text.length && text[from] === shown.text[from]) {
            from += 1;
        }
        setShown({ text: text, from: from, changes: shown.changes + 1 });
    }

    if(shown.changes === 0) {
        return <>{text}</>;
    }
    return (
        <span key={shown.changes} className={styles.changed}>
            <TypedText text={shown.text} from={shown.from} />
        </span>
    );
}

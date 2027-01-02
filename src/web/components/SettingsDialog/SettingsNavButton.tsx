import { useEffect, useRef } from "react";
import { Icon } from "@iconify/react";
import type { UIIconData } from "@akms/ui-kit";
import styles from "./SettingsDialog.module.scss";

interface SettingsNavButtonProps {
    label: string;
    icon: UIIconData;
    isCurrent: boolean;
    /** What the dot at the end says, e.g. "업데이트 가능"; no dot without it. */
    dotLabel?: string;
    /** The parent folder's name under the label, for projects of the same name. */
    folder?: string;
    /** Short text at the end, e.g. "2일 전", and the whole sentence a screen reader says for it. */
    note?: { text: string; sentence: string };
    onPress: () => void;
}

export function SettingsNavButton({ label, icon, isCurrent, dotLabel, folder, note, onPress }: SettingsNavButtonProps) {
    const buttonRef = useRef<HTMLButtonElement>(null);

    // the picked page may lie outside the scrolled list when the window opens
    useEffect(() => {
        if(isCurrent === true) {
            buttonRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
    }, [isCurrent]);

    return (
        <button ref={buttonRef} type="button" className={styles.nav_button} aria-current={isCurrent ? "page" : undefined} onClick={onPress}>
            <Icon icon={icon} width={16} height={16} />
            <span className={styles.nav_text}>
                <span className={styles.nav_label} title={label}>{label}</span>
                {folder != null && <small>{folder}</small>}
            </span>
            {note != null && (
                <>
                    <em aria-hidden="true" title={note.sentence}>{note.text}</em>
                    <span className="sr-only">{note.sentence}</span>
                </>
            )}
            {dotLabel != null && <i className={styles.nav_dot} role="img" aria-label={dotLabel} title={dotLabel} />}
        </button>
    );
}

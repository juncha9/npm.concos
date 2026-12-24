import { useRef, useState } from "react";
import { Icon, type IconifyIcon } from "@iconify/react";
import { Button, Popover } from "@heroui/react";
import type { ButtonProps } from "@heroui/react";
import styles from "./ActionConfirmPopover.module.scss";

export interface ConfirmPreviewItem {
    id: string;
    title: string;
    detail?: string;
    detailTone?: "danger" | "muted";
}

interface ActionConfirmPopoverProps {
    triggerLabel: string;
    triggerVariant?: ButtonProps["variant"];
    triggerIcon?: IconifyIcon;
    isTriggerDisabled?: boolean;
    title: string;
    description: string;
    items?: ConfirmPreviewItem[];
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void> | void;
}

export function ActionConfirmPopover({
    triggerLabel,
    triggerVariant = "secondary",
    triggerIcon,
    isTriggerDisabled = false,
    title,
    description,
    items,
    confirmLabel,
    danger = true,
    onConfirm,
}: ActionConfirmPopoverProps) {
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);

    const handleConfirm = async () => {
        if(busyRef.current == true) {
            return;
        }
        busyRef.current = true;
        setBusy(true);
        try {
            await onConfirm();
            setOpen(false);
        }
        finally {
            busyRef.current = false;
            setBusy(false);
        }
    };

    const previewItems = (items ?? []).slice(0, 5);
    const hiddenCount = Math.max(0, (items?.length ?? 0) - previewItems.length);

    return (
        <Popover isOpen={open} onOpenChange={setOpen}>
            <Button variant={triggerVariant} size="sm" isDisabled={isTriggerDisabled}>
                {triggerIcon != null && <Icon icon={triggerIcon} width={14} height={14} />}
                {triggerLabel}
            </Button>
            <Popover.Content placement="bottom end">
                <Popover.Dialog className={styles.confirm_dialog}>
                    <strong className={styles.confirm_title}>{title}</strong>
                    <p className={styles.confirm_desc}>{description}</p>
                    {previewItems.length > 0 && (
                        <ul className={styles.confirm_list}>
                            {previewItems.map((item) => (
                                <li key={item.id}>
                                    <span className={styles.confirm_item_name}>{item.title}</span>
                                    {item.detail && (
                                        <span className={item.detailTone === "muted" ? styles.confirm_item_muted : styles.confirm_item_detail}>
                                            {item.detail}
                                        </span>
                                    )}
                                </li>
                            ))}
                            {hiddenCount > 0 && (
                                <li className={styles.confirm_more}>외 {hiddenCount}개</li>
                            )}
                        </ul>
                    )}
                    <div className={styles.confirm_actions}>
                        <Button variant="secondary" size="sm" isDisabled={busy} onPress={() => setOpen(false)}>
                            취소
                        </Button>
                        <Button
                            variant={danger ? "danger" : "primary"}
                            size="sm"
                            isDisabled={busy}
                            onPress={() => { void handleConfirm(); }}
                        >
                            {confirmLabel}
                        </Button>
                    </div>
                </Popover.Dialog>
            </Popover.Content>
        </Popover>
    );
}

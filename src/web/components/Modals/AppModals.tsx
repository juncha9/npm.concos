import { useEffect, useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { UIPasswordField } from "@akms/ui-kit";
import { Button, Card, Chip, Input, Label, Modal, TextArea } from "@heroui/react";
import { ACTION_LABELS } from "@/_defs/labels";
import type { ConfirmModalState, PendingSecretItem, PreviewModalState, WaitingModalState } from "@/_defs/types";
import { describeFailureText } from "@/_libs/failures";
import { describeSetupNote, formatAgo, projectName, secretValueName } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { StatusTag } from "@/components/StatusTag/StatusTag";
import { InlineNotice } from "@/components/InlineNotice/InlineNotice";
import styles from "./AppModals.module.scss";

interface AppModalsProps {
    secretModalOpen: boolean;
    pendingSecrets: PendingSecretItem[];
    onCloseSecretModal: () => void;
    // these three resolve to why it failed, or null
    onSubmitSecret: (id: string, value: string) => Promise<string | null>;
    onDismissSecret: (id: string) => Promise<string | null>;
    waitingModal: WaitingModalState | null;
    onCloseWaitingModal: () => void;
    onConfirmWaiting: (taskId: number, waitingOn: string) => Promise<string | null>;
    previewModal: PreviewModalState | null;
    onClosePreviewModal: () => void;
    onConfirmClientApply: () => Promise<void>;
    confirmModal: ConfirmModalState | null;
    onCloseConfirmModal: () => void;
    onConfirmDanger: () => Promise<void>;
}

function SecretItemForm({
    item,
    onSubmit,
    onDismiss,
}: {
    item: PendingSecretItem;
    onSubmit: (id: string, value: string) => Promise<string | null>;
    onDismiss: (id: string) => Promise<string | null>;
}) {
    const [value, setValue] = useState("");
    const [multilineRevealed, setMultilineRevealed] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if(!value || busyRef.current == true) {
            return;
        }
        busyRef.current = true;
        setBusy(true);
        try {
            const failed = await onSubmit(item.id, value);
            setFailure(failed);
            if(failed == null) {
                setValue("");
                setMultilineRevealed(false);
            }
        }
        finally {
            busyRef.current = false;
            setBusy(false);
        }
    };

    // the server keeps the last failure too, for a page opened after it
    const shownFailure = failure ?? (item.failed && item.error ? `저장하지 못했습니다. ${describeFailureText(item.error)}` : null);

    return (
        <Card className={styles.secret_card}>
            <form className={styles.secret_form} onSubmit={handleSubmit}>
                <div className={styles.secret_top}>
                    <div className={styles.inline_group}>
                        <strong><code>{item.multiline ? projectName(item.file) : item.key}</code></strong>
                        <Chip variant="soft" size="sm">{item.projectName}</Chip>
                        {item.agentName && <StatusTag label={item.agentName} tone="accent" />}
                    </div>
                    <small className={styles.muted}>
                        <code>{item.file}</code> · {formatAgo(item.createdAt)}
                    </small>
                </div>

                {shownFailure != null && <InlineNotice tone="danger">{shownFailure}</InlineNotice>}

                {item.multiline ? (
                    <div className={styles.field_stack}>
                        <Label htmlFor={`secret-${item.id}`} isRequired>{secretValueName(item)}</Label>
                        <div className={styles.multiline_wrap}>
                            <TextArea
                                id={`secret-${item.id}`}
                                value={value}
                                onChange={(e) => setValue(e.target.value)}
                                autoComplete="off"
                                spellCheck={false}
                                rows={6}
                                placeholder="파일에 넣을 내용을 줄바꿈까지 그대로 붙여 넣습니다"
                                className={`${styles.multiline_input} ${multilineRevealed ? styles.revealed : styles.masked}`}
                                required
                            />
                            <Button
                                variant="secondary"
                                size="sm"
                                isIconOnly
                                type="button"
                                aria-label="누르는 동안 값 보기"
                                onPointerDown={(e) => {
                                    e.preventDefault();
                                    setMultilineRevealed(true);
                                }}
                                onPointerUp={() => setMultilineRevealed(false)}
                                onPointerLeave={() => setMultilineRevealed(false)}
                                onPointerCancel={() => setMultilineRevealed(false)}
                                onBlur={() => setMultilineRevealed(false)}
                                onKeyDown={(e) => {
                                    if(e.key === " " || e.key === "Enter") {
                                        e.preventDefault();
                                        setMultilineRevealed(true);
                                    }
                                }}
                                onKeyUp={(e) => {
                                    if(e.key === " " || e.key === "Enter") {
                                        setMultilineRevealed(false);
                                    }
                                }}
                            >
                                <Icon icon={ICONS.eye} width={16} height={16} />
                            </Button>
                        </div>
                    </div>
                ) : (
                    <UIPasswordField
                        name={`secret-${item.id}`}
                        label={`${item.key} 값`}
                        isRequired
                        inputProps={{
                            autoComplete: "off",
                            spellCheck: false,
                            placeholder: "비밀 값을 입력합니다",
                            value,
                            onChange: (e) => setValue(e.target.value),
                        }}
                    />
                )}

                <div className={styles.card_actions}>
                    <Button
                        variant="danger-soft"
                        size="sm"
                        type="button"
                        isDisabled={busy}
                        onPress={async () => { setFailure(await onDismiss(item.id)); }}
                    >
                        무시
                    </Button>
                    <Button variant="primary" size="sm" type="submit" isDisabled={busy || !value}>
                        저장
                    </Button>
                </div>
            </form>
        </Card>
    );
}

export function AppModals({
    secretModalOpen,
    pendingSecrets,
    onCloseSecretModal,
    onSubmitSecret,
    onDismissSecret,
    waitingModal,
    onCloseWaitingModal,
    onConfirmWaiting,
    previewModal,
    onClosePreviewModal,
    onConfirmClientApply,
    confirmModal,
    onCloseConfirmModal,
    onConfirmDanger,
}: AppModalsProps) {
    const [waitingReason, setWaitingReason] = useState("");
    const [waitingFailure, setWaitingFailure] = useState<string | null>(null);
    const [submittingWaiting, setSubmittingWaiting] = useState(false);
    const submittingWaitingRef = useRef(false);

    useEffect(() => {
        if(waitingModal) {
            setWaitingReason(waitingModal.currentReason || "");
            setWaitingFailure(null);
        }
    }, [waitingModal]);

    return (
        <>
            {/* 1. Secret Input Modal (always mounted, controlled isOpen) */}
            <Modal.Backdrop
                isOpen={secretModalOpen}
                onOpenChange={(open) => { if(!open) onCloseSecretModal(); }}
                isDismissable
            >
                <Modal.Container size="lg">
                    <Modal.Dialog>
                        <Modal.CloseTrigger />
                        <Modal.Header>
                            <Modal.Heading>비밀 입력 ({pendingSecrets.length}건)</Modal.Heading>
                        </Modal.Header>
                        <Modal.Body className={styles.modal_body}>
                            <p className={styles.helper_copy}>
                                입력한 값은 서버가 대상 파일에 직접 기록합니다. 대화 기록, 데이터베이스, 로그에는 남지 않습니다.
                            </p>
                            {pendingSecrets.length === 0 ? (
                                <div className={styles.empty}>
                                    <p>대기 중인 비밀 입력 요청이 없습니다.</p>
                                </div>
                            ) : (
                                pendingSecrets.map((item) => (
                                    <SecretItemForm
                                        key={item.id}
                                        item={item}
                                        onSubmit={onSubmitSecret}
                                        onDismiss={onDismissSecret}
                                    />
                                ))
                            )}
                        </Modal.Body>
                        <Modal.Footer>
                            <Button variant="secondary" size="sm" onPress={onCloseSecretModal}>닫기</Button>
                        </Modal.Footer>
                    </Modal.Dialog>
                </Modal.Container>
            </Modal.Backdrop>

            {/* 2. Waiting Reason Modal */}
            <Modal.Backdrop
                isOpen={waitingModal != null}
                onOpenChange={(open) => { if(!open) onCloseWaitingModal(); }}
                isDismissable
            >
                <Modal.Container size="md">
                    <Modal.Dialog>
                        <Modal.CloseTrigger />
                        <Modal.Header>
                            <Modal.Heading>대기 중으로 전환 (#{waitingModal?.taskId ?? ""})</Modal.Heading>
                        </Modal.Header>
                        <form
                            id="waiting-modal-form"
                            onSubmit={async (e) => {
                                e.preventDefault();
                                const trimmed = waitingReason.trim();
                                if(!waitingModal || !trimmed || submittingWaitingRef.current == true) return;
                                submittingWaitingRef.current = true;
                                setSubmittingWaiting(true);
                                try {
                                    setWaitingFailure(await onConfirmWaiting(waitingModal.taskId, trimmed));
                                }
                                finally {
                                    submittingWaitingRef.current = false;
                                    setSubmittingWaiting(false);
                                }
                            }}
                        >
                            <Modal.Body className={styles.modal_body}>
                                <p className={styles.strong_copy}>{waitingModal?.title ?? ""}</p>
                                {waitingFailure != null && <InlineNotice tone="danger">{waitingFailure}</InlineNotice>}
                                <div className={styles.field_stack}>
                                    <Label htmlFor="waiting-modal-input">대기 사유</Label>
                                    <Input
                                        id="waiting-modal-input"
                                        value={waitingReason}
                                        onChange={(e) => setWaitingReason(e.target.value)}
                                        placeholder="예: 사용자 리뷰 대기, 외부 API 키 발급 대기"
                                        maxLength={200}
                                        required
                                    />
                                </div>
                            </Modal.Body>
                            <Modal.Footer>
                                <Button variant="secondary" size="sm" type="button" onPress={onCloseWaitingModal}>취소</Button>
                                <Button variant="primary" size="sm" type="submit" isDisabled={submittingWaiting || !waitingReason.trim()}>저장</Button>
                            </Modal.Footer>
                        </form>
                    </Modal.Dialog>
                </Modal.Container>
            </Modal.Backdrop>

            {/* 3. Client Diff Preview Modal */}
            <Modal.Backdrop
                isOpen={previewModal != null}
                onOpenChange={(open) => { if(!open) onClosePreviewModal(); }}
                isDismissable
            >
                <Modal.Container size="lg">
                    <Modal.Dialog>
                        <Modal.CloseTrigger />
                        <Modal.Header>
                            <Modal.Heading>
                                {previewModal ? `${previewModal.label} · ${ACTION_LABELS[previewModal.action] || previewModal.action} 미리보기` : ""}
                            </Modal.Heading>
                        </Modal.Header>
                        <Modal.Body className={styles.modal_body}>
                            {(previewModal?.data.notes ?? []).length > 0 && (
                                <InlineNotice tone="warning">{(previewModal?.data.notes ?? []).map(describeSetupNote).join(" ")}</InlineNotice>
                            )}
                            {(previewModal?.data.files ?? []).length === 0 ? (
                                <small className={styles.muted}>표시할 변경 내역이 없습니다.</small>
                            ) : (
                                (previewModal?.data.files ?? []).map((file) => (
                                    <div key={file.path} className={styles.diff_file}>
                                        <div className={`${styles.diff_path} mono`}>{file.path}</div>
                                        {(file.hunks ?? []).map((hunk, hIdx) => (
                                            <div key={hIdx}>
                                                <div className={`${styles.diff_hunk} mono`}>{hunk.header}</div>
                                                <div className={`${styles.diff_lines} mono`}>
                                                    {(hunk.lines ?? []).map((line, lIdx) => (
                                                        <div
                                                            key={lIdx}
                                                            className={`${styles.diff_line} ${line.kind === "add" ? styles.diff_add : styles.diff_remove}`}
                                                        >
                                                            {line.kind === "add" ? "+" : "-"} {line.text}
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                ))
                            )}
                        </Modal.Body>
                        <Modal.Footer>
                            <Button variant="secondary" size="sm" onPress={onClosePreviewModal}>취소</Button>
                            <Button variant="primary" size="sm" onPress={() => { void onConfirmClientApply(); }}>적용</Button>
                        </Modal.Footer>
                    </Modal.Dialog>
                </Modal.Container>
            </Modal.Backdrop>

            {/* 4. Confirm Danger Modal */}
            <Modal.Backdrop
                isOpen={confirmModal != null}
                onOpenChange={(open) => { if(!open) onCloseConfirmModal(); }}
                isDismissable
            >
                <Modal.Container size="sm">
                    <Modal.Dialog>
                        <Modal.CloseTrigger />
                        <Modal.Header>
                            <Modal.Heading>{confirmModal?.title ?? ""}</Modal.Heading>
                        </Modal.Header>
                        <Modal.Body className={styles.modal_body}>
                            <p className={styles.pre_wrap}>{confirmModal?.message ?? ""}</p>
                        </Modal.Body>
                        <Modal.Footer>
                            <Button variant="secondary" size="sm" onPress={onCloseConfirmModal}>취소</Button>
                            <Button
                                variant={confirmModal?.danger ? "danger" : "primary"}
                                size="sm"
                                onPress={() => { void onConfirmDanger(); }}
                            >
                                {confirmModal?.confirmLabel ?? "확인"}
                            </Button>
                        </Modal.Footer>
                    </Modal.Dialog>
                </Modal.Container>
            </Modal.Backdrop>
        </>
    );
}

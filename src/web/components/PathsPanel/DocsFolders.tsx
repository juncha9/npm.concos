import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { Button, Chip, Input, Label } from "@heroui/react";
import { DOCS_SOURCE_LABELS } from "@/_defs/labels";
import type { DocsLibraryView } from "@/_defs/types";
import { ApiError, apiRequest } from "@/_libs/api";
import { ICONS } from "@/_libs/icons";
import { ActionConfirmPopover } from "@/components/ActionConfirmPopover/ActionConfirmPopover";
import { StatusTag } from "@/components/StatusTag/StatusTag";
import styles from "./PathsSettings.module.scss";

export interface DocsActions {
    /** Resolves to why it failed, in words for the form, or null once connected. */
    onAddDocs: (payload: { scope: "workspace" | "shared"; workspacePath?: string; name: string; root: string; exclude?: string[] }) => Promise<string | null>;
    onRemoveDocs: (scope: "workspace" | "shared", name: string, workspacePath?: string) => Promise<void>;
}

export function DocsRow({ lib, onRemove }: { lib: DocsLibraryView; onRemove?: () => Promise<void> }) {
    let state = "연결됨";
    if(lib.available === false) {
        state = "폴더 없음";
    }
    else if(lib.fileCount != null) {
        state = `${lib.fileCount}개 파일`;
    }
    return (
        <div className={styles.docs_row}>
            <div className={styles.docs_main}>
                <div className={styles.docs_name}>
                    <Icon icon={ICONS.folder} width={14} height={14} />
                    <strong>{lib.name}</strong>
                    <Chip variant="soft" size="sm">{DOCS_SOURCE_LABELS[lib.source] ?? lib.source}</Chip>
                    <StatusTag label={state} tone={lib.available ? "success" : "danger"} />
                </div>
                <span className={`${styles.path} mono`}>{lib.root}</span>
            </div>
            {onRemove != null && (
                <ActionConfirmPopover
                    triggerLabel="제거"
                    triggerVariant="danger-soft"
                    title="문서 폴더 제거"
                    description={`${lib.name} 문서 폴더 연결을 제거합니다. 실제 파일은 삭제되지 않습니다.`}
                    confirmLabel="제거"
                    danger
                    onConfirm={onRemove}
                />
            )}
        </div>
    );
}

/** A library name as the server takes it (a-z, 0-9, _), from the folder's own name, not yet used by `taken`. */
function suggestName(root: string, taken: string[]): string {
    const folder = root.trim().replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? "";
    let base = folder.toLowerCase().replace(/\.docs$/, "").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 20);
    if(base === "") {
        base = "docs";
    }
    else if(/^[a-z]/.test(base) === false) {
        base = `d_${base}`;
    }
    let name = base;
    for(let number = 2; taken.includes(name); number++) {
        name = `${base}_${number}`;
    }
    return name;
}

/** One spelling per folder: forward slashes, no `.` or `..`, no slash at the end, and no letter case on Windows. */
function folderKey(root: string): string {
    const path = root.trim().replace(/\\/g, "/").replace(/[%#?]/g, encodeURIComponent);
    const key = new URL(`file:///${path.replace(/^\/+/, "")}`).pathname.replace(/\/+$/, "");
    return /^[a-z]:/i.test(path) ? key.toLowerCase() : key;
}

function isFullPath(root: string): boolean {
    return /^([a-z]:[\\/]|[\\/])/i.test(root);
}

/** Connects one more docs folder, to the project given or, without one, to every project. */
export function AddDocsForm({ workspacePath, takenNames, connected, onAdd }: {
    workspacePath?: string;
    takenNames: string[];
    /** Folders this form's project, or every project, already reads. */
    connected: DocsLibraryView[];
    onAdd: DocsActions["onAddDocs"];
}) {
    const id = useId();
    const [open, setOpen] = useState(false);
    const [root, setRoot] = useState("");
    const [editedName, setEditedName] = useState<string | null>(null);
    const [excludeText, setExcludeText] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const savingRef = useRef(false);
    const [picking, setPicking] = useState(false);
    const pickRef = useRef<AbortController | null>(null);

    // the folder window closes with the form that asked for it
    useEffect(() => () => pickRef.current?.abort(), []);

    const name = editedName ?? (root.trim() === "" ? "" : suggestName(root, takenNames));

    const close = () => {
        pickRef.current?.abort();
        setOpen(false);
        setRoot("");
        setEditedName(null);
        setExcludeText("");
        setError(null);
    };

    const handlePick = async () => {
        const abort = new AbortController();
        pickRef.current = abort;
        setPicking(true);
        setError(null);
        try {
            const picked = await apiRequest<{ path: string | null }>("/api/folder-picker", {
                method: "POST",
                body: { startPath: isFullPath(root.trim()) ? root.trim() : workspacePath },
                signal: abort.signal,
            });
            if(picked.path != null) {
                setRoot(picked.path);
            }
        }
        catch(err) {
            if(abort.signal.aborted === false) {
                // a server older than this page has no such address
                setError(err instanceof ApiError && err.status === 404
                    ? "실행 중인 concos가 이전 버전이라 폴더 선택 창을 띄울 수 없습니다. concos를 업데이트하거나 경로를 직접 입력해 주세요."
                    : "폴더 선택 창을 띄우지 못했습니다. 경로를 직접 입력해 주세요.");
            }
        }
        setPicking(false);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if(savingRef.current == true) {
            return;
        }
        let folder = root.trim();
        if(isFullPath(folder) === false) {
            if(workspacePath == null) {
                setError("드라이브부터 시작하는 전체 경로를 입력해 주세요.");
                return;
            }
            folder = `${workspacePath}/${folder}`;
        }
        const same = connected.find((lib) => folderKey(lib.root) === folderKey(folder));
        if(same != null) {
            setError(`이미 연결된 폴더입니다. 목록에 있는 이름은 ${same.name}입니다.`);
            return;
        }
        if(/^[a-z][a-z0-9_]{0,23}$/.test(name.trim()) === false) {
            setError("이름은 영문 소문자로 시작하고 소문자, 숫자, 밑줄만 쓸 수 있습니다. 24자까지 가능합니다.");
            return;
        }
        if(takenNames.includes(name.trim())) {
            setError(`이미 쓰는 이름입니다: ${name.trim()}. 다른 이름을 입력해 주세요.`);
            return;
        }
        const exclude = excludeText.split(",").map((item) => item.trim()).filter(Boolean);
        savingRef.current = true;
        setSaving(true);
        setError(null);
        let failure: string | null = null;
        try {
            failure = await onAdd({
                scope: workspacePath == null ? "shared" : "workspace",
                workspacePath,
                name: name.trim(),
                root: folder,
                exclude: exclude.length > 0 ? exclude : undefined,
            });
        }
        finally {
            savingRef.current = false;
            setSaving(false);
        }
        if(failure != null) {
            setError(failure);
            return;
        }
        close();
    };

    if(open === false) {
        return (
            <Button variant="secondary" size="sm" className={styles.more} onPress={() => setOpen(true)}>
                <Icon icon={ICONS.plus} width={14} height={14} />
                문서 폴더 추가
            </Button>
        );
    }

    return (
        <form className={styles.add_form} onSubmit={handleSubmit}>
            <div className={styles.field}>
                <Label htmlFor={`${id}-root`}>폴더 경로</Label>
                <div className={styles.path_input}>
                    <Input
                        id={`${id}-root`}
                        value={root}
                        onChange={(e) => setRoot(e.target.value)}
                        placeholder="예: D:\projects\manual"
                        autoFocus
                        required
                    />
                    <Button variant="secondary" size="sm" type="button" isDisabled={picking} onPress={() => { void handlePick(); }}>
                        <Icon icon={ICONS.folder} width={14} height={14} />
                        {picking ? "선택 중" : "찾아보기"}
                    </Button>
                </div>
                <small className={styles.hint}>
                    {workspacePath == null
                        ? "마크다운 문서가 있는 폴더의 전체 경로입니다. 모든 프로젝트의 에이전트가 읽습니다."
                        : "마크다운 문서가 있는 폴더입니다. 전체 경로나 이 프로젝트 기준 경로를 입력합니다."}
                </small>
            </div>
            <div className={styles.field_row}>
                <div className={styles.field}>
                    <Label htmlFor={`${id}-name`}>이름</Label>
                    <Input id={`${id}-name`} value={name} onChange={(e) => setEditedName(e.target.value)} placeholder="경로를 입력하면 채워집니다" required />
                    <small className={styles.hint}>에이전트가 이 폴더를 가리킬 때 쓰는 이름입니다.</small>
                </div>
                <div className={styles.field}>
                    <Label htmlFor={`${id}-exclude`}>제외할 하위 폴더 (선택)</Label>
                    <Input id={`${id}-exclude`} value={excludeText} onChange={(e) => setExcludeText(e.target.value)} placeholder="예: archive, drafts" />
                    <small className={styles.hint}>여러 개는 쉼표로 구분합니다.</small>
                </div>
            </div>
            {error != null && <p className={styles.form_error} role="alert">{error}</p>}
            <div className={styles.form_end}>
                <Button variant="secondary" size="sm" type="button" onPress={close}>취소</Button>
                <Button variant="primary" size="sm" type="submit" isDisabled={saving}>{saving ? "확인 중" : "추가"}</Button>
            </div>
        </form>
    );
}

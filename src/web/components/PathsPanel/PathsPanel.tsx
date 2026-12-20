import { useEffect, useState } from "react";
import { Icon } from "@iconify/react";
import { Alert, Button, Card, Chip, Input, ListBox, Select, Spinner } from "@heroui/react";
import type { Key } from "@heroui/react";
import { DOCS_SOURCE_LABELS } from "@/_defs/labels";
import type { DocsFolderCheckResult, DocsLibraryView, SecretFilesResponse, WorkspacesResponse } from "@/_defs/types";
import { ApiError, apiRequest } from "@/_libs/api";
import { formatBytes } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { ActionConfirmPopover } from "@/components/ActionConfirmPopover/ActionConfirmPopover";
import { HelpPopover, StatusTag } from "@/components/StatusTag/StatusTag";
import styles from "./PathsPanel.module.scss";

const FOLDERS_SHOWN = 12;

type SecretFilesState = SecretFilesResponse | "unsupported" | "failed";

interface PathsPanelProps {
    workspacesInfo: WorkspacesResponse | null;
    selectedProject: string;
    searchQuery: string;
    /** Changes when the user asks for a refresh; secret files are read again. */
    refreshCount: number;
    docsCheckResult: DocsFolderCheckResult | null;
    onCheckDocsFolder: (root: string, exclude?: string[]) => void;
    onAddDocs: (payload: { scope: "workspace" | "shared"; workspacePath?: string; name: string; root: string; exclude?: string[] }) => Promise<boolean>;
    onRemoveDocs: (scope: "workspace" | "shared", name: string, workspacePath?: string) => Promise<void>;
}

export function PathsPanel({
    workspacesInfo,
    selectedProject,
    searchQuery,
    refreshCount,
    docsCheckResult,
    onCheckDocsFolder,
    onAddDocs,
    onRemoveDocs,
}: PathsPanelProps) {
    const [secretFiles, setSecretFiles] = useState<Record<string, SecretFilesState>>({});
    const [expanded, setExpanded] = useState<Record<string, boolean>>({});

    const scopedWorkspaces = (workspacesInfo?.workspaces ?? []).filter(
        (ws) => selectedProject === "all" || ws.projectName === selectedProject,
    );
    const scopedPathsKey = scopedWorkspaces.map((ws) => ws.workspacePath).join("\n");

    useEffect(() => {
        if(scopedPathsKey === "") {
            return;
        }
        let disposed = false;
        for(const workspacePath of scopedPathsKey.split("\n")) {
            void (async () => {
                let next: SecretFilesState;
                try {
                    next = await apiRequest<SecretFilesResponse>(`/api/workspaces/secret-files?workspacePath=${encodeURIComponent(workspacePath)}`);
                }
                catch(err) {
                    // a server older than this page has no such address
                    next = err instanceof ApiError && err.status === 404 ? "unsupported" : "failed";
                }
                if(disposed === false) {
                    setSecretFiles((prev) => ({ ...prev, [workspacePath]: next }));
                }
            })();
        }
        return () => {
            disposed = true;
        };
    }, [scopedPathsKey, refreshCount]);

    if(workspacesInfo == null) {
        return (
            <div className={styles.paths_panel}>
                <div className={styles.loading}>
                    <Spinner size="sm" color="accent" />
                    <small>경로 정보를 불러오는 중입니다.</small>
                </div>
            </div>
        );
    }

    const query = searchQuery.trim().toLowerCase();
    const matches = (text: string) => text.toLowerCase().includes(query);
    const matchesDocs = (lib: DocsLibraryView) => matches(lib.name) || matches(lib.root);

    // A project found by its own name or path shows everything; otherwise only the paths that matched.
    const visibleWorkspaces = scopedWorkspaces.flatMap((ws) => {
        const secrets = secretFiles[ws.workspacePath];
        const files = secrets != null && typeof secrets === "object" ? secrets.files : [];
        const docs = (ws.docs ?? []).filter((lib) => lib.source !== "shared");
        if(matches(ws.projectName) || matches(ws.workspacePath)) {
            return [{ ws, secrets, files, docs, filtered: false }];
        }
        const matchedFiles = files.filter((file) => matches(file.path));
        const matchedDocs = docs.filter(matchesDocs);
        if(matchedFiles.length === 0 && matchedDocs.length === 0) {
            return [];
        }
        return [{ ws, secrets, files: matchedFiles, docs: matchedDocs, filtered: true }];
    });
    const sharedDocs = (workspacesInfo.sharedDocs ?? []).filter(matchesDocs);

    return (
        <div className={styles.paths_panel}>
            {visibleWorkspaces.length === 0 && (
                <p className={styles.empty}>
                    {query ? "검색한 경로가 없습니다." : "표시할 프로젝트가 없습니다. 에이전트가 참여한 프로젝트가 여기에 나타납니다."}
                </p>
            )}

            {visibleWorkspaces.map(({ ws, secrets, files, docs, filtered }) => {
                const warnings = ws.secrets?.gitignoreWarnings ?? [];
                const folders = new Map<string, string[]>();
                for(const file of files) {
                    const slash = file.path.lastIndexOf("/");
                    const folder = slash === -1 ? "./" : file.path.slice(0, slash + 1);
                    folders.set(folder, [...(folders.get(folder) ?? []), file.path.slice(slash + 1)]);
                }
                // hidden folders such as .worktrees hold copies of the project, so they go after its own folders
                const isHidden = (folder: string) => /^\.(?!\/|creds\/|credentials\/)/.test(folder);
                const orderedFolders = [...folders].sort(([left], [right]) => Number(isHidden(left)) - Number(isHidden(right)));
                const isExpanded = expanded[ws.workspacePath] === true;
                const shownFolders = isExpanded ? orderedFolders : orderedFolders.slice(0, FOLDERS_SHOWN);

                return (
                    <Card key={ws.workspacePath} className={styles.card} data-workspace={ws.projectName}>
                        <Card.Header className={styles.card_head}>
                            <Card.Title className={styles.card_title}>{ws.projectName}</Card.Title>
                            <span className={`${styles.path} mono`}>{ws.workspacePath}</span>
                        </Card.Header>
                        <Card.Content className={styles.card_content}>
                            <section className={styles.section}>
                                <h3 className={styles.section_title}>
                                    문서 폴더 <HelpPopover topic="docsPaths" />
                                    {ws.hasConcosJson && <Chip variant="soft" size="sm">.concos.json 사용</Chip>}
                                </h3>
                                {ws.concosJsonError != null && (
                                    <Alert status="danger" className={styles.inline_alert}>
                                        <Alert.Indicator />
                                        <Alert.Content>
                                            <Alert.Title>.concos.json을 읽지 못했습니다</Alert.Title>
                                            <Alert.Description>{ws.concosJsonError}</Alert.Description>
                                        </Alert.Content>
                                    </Alert>
                                )}
                                {docs.length === 0 ? (
                                    <p className={styles.none}>{filtered ? "검색과 일치하는 문서 폴더가 없습니다." : "연결된 문서 폴더가 없습니다."}</p>
                                ) : docs.map((lib) => (
                                    <DocsRow
                                        key={lib.root}
                                        lib={lib}
                                        onRemove={lib.source === "workspace" ? () => onRemoveDocs("workspace", lib.name, ws.workspacePath) : undefined}
                                    />
                                ))}
                            </section>

                            <section className={styles.section}>
                                <h3 className={styles.section_title}>
                                    env · 비밀 파일 <HelpPopover topic="secretPaths" />
                                    {files.length > 0 && <span className={`${styles.count} tabular`}>{files.length}개</span>}
                                </h3>
                                {warnings.length > 0 && (
                                    <Alert status="warning" className={styles.inline_alert}>
                                        <Alert.Indicator />
                                        <Alert.Content>
                                            <Alert.Title>.gitignore 점검</Alert.Title>
                                            <Alert.Description>{warnings.join(" ")}</Alert.Description>
                                        </Alert.Content>
                                    </Alert>
                                )}
                                {secrets == null && (
                                    <div className={styles.loading}>
                                        <Spinner size="sm" color="accent" />
                                        <small>파일을 찾는 중입니다.</small>
                                    </div>
                                )}
                                {secrets === "unsupported" && (
                                    <p className={styles.none}>
                                        실행 중인 concos가 이전 버전이라 파일 경로를 볼 수 없습니다. concos를 업데이트하면 표시됩니다.
                                        {" "}프로젝트 폴더 바로 아래: .env {ws.secrets?.hasEnvFile ? "있음" : "없음"} · .creds {ws.secrets?.hasCredsDir ? "있음" : "없음"}
                                    </p>
                                )}
                                {secrets === "failed" && (
                                    <p className={styles.none}>파일 목록을 불러오지 못했습니다. 위쪽 새로고침을 눌러 다시 시도해 주세요.</p>
                                )}
                                {secrets != null && typeof secrets === "object" && (
                                    <>
                                        {folders.size === 0 && <p className={styles.none}>{filtered ? "검색과 일치하는 파일이 없습니다." : "env · 비밀 파일이 없습니다."}</p>}
                                        {shownFolders.length > 0 && (
                                            <dl className={styles.folder_list}>
                                                {shownFolders.map(([folder, names]) => (
                                                    <div key={folder} className={styles.folder_row}>
                                                        <dt className="mono">{folder}</dt>
                                                        <dd>
                                                            {names.map((name) => <code key={name} className={styles.file}>{name}</code>)}
                                                        </dd>
                                                    </div>
                                                ))}
                                            </dl>
                                        )}
                                        {folders.size > FOLDERS_SHOWN && (
                                            <Button
                                                variant="ghost"
                                                size="sm"
                                                className={styles.more}
                                                onPress={() => setExpanded((prev) => ({ ...prev, [ws.workspacePath]: isExpanded === false }))}
                                            >
                                                {isExpanded ? "접기" : `폴더 ${folders.size - FOLDERS_SHOWN}개 더보기`}
                                            </Button>
                                        )}
                                        {secrets.otherConfigCount > 0 && (
                                            <small className={styles.none}>JSON · YAML 파일 {secrets.otherConfigCount}개는 대부분 일반 설정이라 목록에서 뺐습니다.</small>
                                        )}
                                    </>
                                )}
                            </section>
                        </Card.Content>
                    </Card>
                );
            })}

            {sharedDocs.length > 0 && (
                <Card className={styles.card}>
                    <Card.Header className={styles.card_head}>
                        <Card.Title className={styles.card_title}>모든 프로젝트가 공유하는 문서 폴더</Card.Title>
                    </Card.Header>
                    <Card.Content className={styles.card_content}>
                        <section className={styles.section}>
                            {sharedDocs.map((lib) => (
                                <DocsRow key={lib.root} lib={lib} onRemove={() => onRemoveDocs("shared", lib.name)} />
                            ))}
                        </section>
                    </Card.Content>
                </Card>
            )}

            <AddDocsCard
                defaultWorkspacePath={scopedWorkspaces[0]?.workspacePath ?? ""}
                checkResult={docsCheckResult}
                onCheck={onCheckDocsFolder}
                onAdd={onAddDocs}
            />
        </div>
    );
}

function DocsRow({ lib, onRemove }: { lib: DocsLibraryView; onRemove?: () => Promise<void> }) {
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

function AddDocsCard({ defaultWorkspacePath, checkResult, onCheck, onAdd }: {
    defaultWorkspacePath: string;
    checkResult: DocsFolderCheckResult | null;
    onCheck: PathsPanelProps["onCheckDocsFolder"];
    onAdd: PathsPanelProps["onAddDocs"];
}) {
    const [scope, setScope] = useState<Key>("workspace");
    const [editedWorkspacePath, setEditedWorkspacePath] = useState<string | null>(null);
    const [name, setName] = useState("");
    const [root, setRoot] = useState("");
    const [excludeText, setExcludeText] = useState("");

    const workspacePath = editedWorkspacePath ?? defaultWorkspacePath;
    const excludeList = excludeText.split(",").map((item) => item.trim()).filter(Boolean);
    const exclude = excludeList.length > 0 ? excludeList : undefined;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const ok = await onAdd({
            scope: scope === "shared" ? "shared" : "workspace",
            workspacePath: scope === "shared" ? undefined : workspacePath.trim(),
            name: name.trim(),
            root: root.trim(),
            exclude,
        });
        if(ok) {
            setName("");
            setRoot("");
            setExcludeText("");
        }
    };

    return (
        <Card className={styles.card}>
            <Card.Header className={styles.card_head}>
                <Card.Title className={styles.card_title}>문서 폴더 추가</Card.Title>
            </Card.Header>
            <Card.Content className={styles.card_content}>
                <form className={styles.section} onSubmit={handleSubmit}>
                    <div className={styles.form_row}>
                        <Select
                            aria-label="적용 범위"
                            value={scope}
                            onChange={(value) => { if(value != null) setScope(value); }}
                            className={styles.scope_select}
                        >
                            <Select.Trigger>
                                <Select.Value />
                                <Select.Indicator />
                            </Select.Trigger>
                            <Select.Popover>
                                <ListBox>
                                    <ListBox.Item id="workspace" textValue="한 프로젝트">한 프로젝트<ListBox.ItemIndicator /></ListBox.Item>
                                    <ListBox.Item id="shared" textValue="모든 프로젝트">모든 프로젝트<ListBox.ItemIndicator /></ListBox.Item>
                                </ListBox>
                            </Select.Popover>
                        </Select>
                        {scope === "workspace" && (
                            <Input
                                value={workspacePath}
                                onChange={(e) => setEditedWorkspacePath(e.target.value)}
                                placeholder="프로젝트 경로"
                                aria-label="프로젝트 경로"
                                className={styles.flex_input}
                            />
                        )}
                    </div>
                    <div className={styles.form_row}>
                        <Input
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder="별칭 (예: spec)"
                            aria-label="문서 별칭"
                            className={styles.short_input}
                            required
                        />
                        <Input
                            value={root}
                            onChange={(e) => setRoot(e.target.value)}
                            placeholder="문서 폴더 경로"
                            aria-label="문서 폴더 경로"
                            className={styles.flex_input}
                            required
                        />
                        <Input
                            value={excludeText}
                            onChange={(e) => setExcludeText(e.target.value)}
                            placeholder="제외 폴더 (쉼표 구분)"
                            aria-label="제외 폴더"
                            className={styles.short_input}
                        />
                    </div>

                    {checkResult != null && (
                        <Alert status={checkResult.ok === false ? "danger" : "success"} className={styles.inline_alert}>
                            <Alert.Indicator />
                            <Alert.Content>
                                <Alert.Description>
                                    {checkResult.ok === false
                                        ? (checkResult.message || "폴더를 확인할 수 없습니다.")
                                        : `마크다운 파일 ${checkResult.files ?? 0}개${checkResult.truncated ? "+" : ""} · 총 ${formatBytes(checkResult.totalBytes)}`}
                                    {checkResult.ok !== false && (checkResult.largest ?? []).length > 0
                                        ? ` · 큰 파일: ${(checkResult.largest ?? []).map((item) => `${item.path} (${formatBytes(item.bytes)})`).join(", ")}`
                                        : ""}
                                </Alert.Description>
                            </Alert.Content>
                        </Alert>
                    )}

                    <div className={styles.form_end}>
                        <Button variant="secondary" size="sm" type="button" onPress={() => onCheck(root.trim(), exclude)}>폴더 검사</Button>
                        <Button variant="secondary" size="sm" type="submit">추가</Button>
                    </div>
                </form>
            </Card.Content>
        </Card>
    );
}

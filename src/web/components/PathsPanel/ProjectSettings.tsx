import { useEffect, useState } from "react";
import { Button, Chip, Input, Spinner } from "@heroui/react";
import type { DocsLibraryView, SecretFilesResponse, WorkspaceView } from "@/_defs/types";
import { ApiError, apiRequest } from "@/_libs/api";
import { InlineNotice } from "@/components/InlineNotice/InlineNotice";
import { HelpPopover } from "@/components/StatusTag/StatusTag";
import { AddDocsForm, DocsRow, type DocsActions } from "./DocsFolders";
import styles from "./PathsSettings.module.scss";

const FOLDERS_SHOWN = 12;
/** A list only this much longer is shown whole: a button would take the place of the rows it hides. */
const FOLDERS_SPARE = 4;

type SecretFilesState = SecretFilesResponse | "unsupported" | "failed";

interface ProjectSettingsProps extends DocsActions {
    workspace: WorkspaceView;
    /** Their names cannot be used again in a project. */
    sharedDocs: DocsLibraryView[];
    /** Changes when the user asks for a refresh; secret files are read again. */
    refreshCount: number;
}

/** The docs folders and secret files of one project, without its name and path. Another project starts afresh. */
export function ProjectSettings(props: ProjectSettingsProps) {
    return <ProjectPaths key={props.workspace.workspacePath} {...props} />;
}

function ProjectPaths({ workspace, sharedDocs, refreshCount, onAddDocs, onRemoveDocs }: ProjectSettingsProps) {
    const { workspacePath } = workspace;
    const docs = workspace.docs ?? [];
    const ownDocs = docs.filter((lib) => lib.source !== "shared");
    return (
        <div className={styles.paths_settings} data-workspace={workspace.projectName}>
            <section className={styles.section}>
                <h3 className={styles.section_title}>
                    문서 폴더 <HelpPopover topic="docsPaths" />
                    {workspace.hasConcosJson && <Chip variant="soft" size="sm">.concos.json 사용</Chip>}
                </h3>
                {workspace.concosJsonError != null && (
                    <InlineNotice tone="danger" title=".concos.json을 읽지 못했습니다">{workspace.concosJsonError}</InlineNotice>
                )}
                {ownDocs.length === 0 && <p className={styles.none}>연결된 문서 폴더가 없습니다.</p>}
                {ownDocs.map((lib) => (
                    <DocsRow
                        key={lib.root}
                        lib={lib}
                        onRemove={lib.source === "workspace" ? () => onRemoveDocs("workspace", lib.name, workspacePath) : undefined}
                    />
                ))}
                <AddDocsForm
                    workspacePath={workspacePath}
                    takenNames={[...docs, ...sharedDocs].map((lib) => lib.name)}
                    connected={docs}
                    onAdd={onAddDocs}
                />
            </section>
            <SecretFilesSection workspace={workspace} refreshCount={refreshCount} />
        </div>
    );
}

function SecretFilesSection({ workspace, refreshCount }: { workspace: WorkspaceView; refreshCount: number }) {
    const { workspacePath } = workspace;
    const [secrets, setSecrets] = useState<SecretFilesState | null>(null);
    const [isExpanded, setIsExpanded] = useState(false);
    const [search, setSearch] = useState("");

    useEffect(() => {
        let disposed = false;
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
                setSecrets(next);
            }
        })();
        return () => {
            disposed = true;
        };
    }, [workspacePath, refreshCount]);

    const files = secrets != null && typeof secrets === "object" ? secrets.files : [];
    const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1) || "./";
    const hasSearch = new Set(files.map((file) => folderOf(file.path))).size > FOLDERS_SHOWN;
    const query = hasSearch ? search.trim().toLowerCase() : "";

    const folders = new Map<string, string[]>();
    for(const { path } of files.filter((file) => file.path.toLowerCase().includes(query))) {
        const folder = folderOf(path);
        folders.set(folder, [...(folders.get(folder) ?? []), path.slice(path.lastIndexOf("/") + 1)]);
    }
    // hidden folders such as .worktrees hold copies of the project, so they go after its own folders
    const isHidden = (folder: string) => /^\.(?!\/|creds\/|credentials\/)/.test(folder);
    const orderedFolders = [...folders].sort(([left], [right]) => Number(isHidden(left)) - Number(isHidden(right)));
    const isLong = folders.size > FOLDERS_SHOWN + FOLDERS_SPARE;
    const shownFolders = isExpanded || isLong === false ? orderedFolders : orderedFolders.slice(0, FOLDERS_SHOWN);

    const warnings = workspace.secrets?.gitignoreWarnings ?? [];
    const unignored = [".creds/", ".credentials/", ".env"].filter((name) => warnings.some((warning) => warning.includes(name)));

    return (
        <section className={styles.section}>
            <h3 className={styles.section_title}>
                env · 비밀 파일 <HelpPopover topic="secretPaths" />
                {files.length > 0 && <span className={`${styles.count} tabular`}>{files.length}개</span>}
            </h3>
            {unignored.length > 0 && (
                <InlineNotice tone="warning" title="git에 커밋될 수 있는 비밀 파일이 있습니다">
                    .gitignore에 추가해 주세요: {unignored.join(", ")}
                </InlineNotice>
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
                    {" "}프로젝트 폴더 바로 아래: .env {workspace.secrets?.hasEnvFile ? "있음" : "없음"} · .creds {workspace.secrets?.hasCredsDir ? "있음" : "없음"}
                </p>
            )}
            {secrets === "failed" && (
                <p className={styles.none}>파일 목록을 불러오지 못했습니다. 위쪽 새로고침을 눌러 다시 시도해 주세요.</p>
            )}
            {secrets != null && typeof secrets === "object" && (
                <>
                    {hasSearch && (
                        <Input
                            type="search"
                            className={styles.search}
                            aria-label="env · 비밀 파일 찾기"
                            placeholder="폴더나 파일 이름으로 찾기"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                        />
                    )}
                    {folders.size === 0 && <p className={styles.none}>{query === "" ? "env · 비밀 파일이 없습니다." : "찾는 파일이 없습니다."}</p>}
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
                    {isLong && (
                        <Button
                            variant="ghost"
                            size="sm"
                            className={`${styles.more} ${styles.more_ghost}`}
                            onPress={() => setIsExpanded(isExpanded === false)}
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
    );
}

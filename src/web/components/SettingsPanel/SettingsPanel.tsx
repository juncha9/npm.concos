import { useEffect, useState } from "react";
import { Icon } from "@iconify/react";
import { Alert, Button, Card, Chip, Input, Label, ListBox, Select, Spinner, Switch } from "@heroui/react";
import type { Key } from "@heroui/react";
import { CLIENT_STATE_META } from "@/_defs/labels";
import type { ClientStatusItem, DocsFolderCheckResult, RuntimeInfo, WorkspacesResponse } from "@/_defs/types";
import { formatBytes } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { ActionConfirmPopover } from "@/components/ActionConfirmPopover/ActionConfirmPopover";
import { HelpPopover, StatusTag } from "@/components/StatusTag/StatusTag";
import styles from "./SettingsPanel.module.scss";

interface SettingsPanelProps {
    webUiClosed: boolean;
    clients: ClientStatusItem[] | null;
    runtimeInfo: RuntimeInfo | null;
    workspacesInfo: WorkspacesResponse | null;
    selectedProject: string;
    searchQuery: string;
    docsCheckResult: DocsFolderCheckResult | null;
    onClientPreview: (host: string, label: string, action: string) => void;
    onToggleModule: (moduleName: "docs" | "secrets", nextEnabled: boolean) => void;
    onCheckDocsFolder: (root: string, exclude?: string[]) => void;
    onAddDocs: (payload: { scope: "workspace" | "shared"; workspacePath?: string; name: string; root: string; exclude?: string[] }) => Promise<boolean>;
    onRemoveDocs: (scope: "workspace" | "shared", name: string, workspacePath?: string) => Promise<void>;
    onSaveWebPort: (rawPort: string) => Promise<void>;
    onDisableWebUi: () => void;
    onRestartServer: () => void;
    onStopServer: () => void;
}

export function SettingsPanel({
    webUiClosed,
    clients,
    runtimeInfo,
    workspacesInfo,
    selectedProject,
    searchQuery,
    docsCheckResult,
    onClientPreview,
    onToggleModule,
    onCheckDocsFolder,
    onAddDocs,
    onRemoveDocs,
    onSaveWebPort,
    onDisableWebUi,
    onRestartServer,
    onStopServer,
}: SettingsPanelProps) {
    const [docsScope, setDocsScope] = useState<Key>("workspace");
    const [docsWorkspacePath, setDocsWorkspacePath] = useState("");
    const [docsName, setDocsName] = useState("");
    const [docsRoot, setDocsRoot] = useState("");
    const [docsExclude, setDocsExclude] = useState("");
    const [portInput, setPortInput] = useState("auto");

    const currentPort = runtimeInfo?.settings?.webUi?.port ?? 0;
    useEffect(() => {
        setPortInput(currentPort === 0 ? "auto" : String(currentPort));
    }, [currentPort]);

    const firstWorkspacePath = workspacesInfo?.workspaces?.[0]?.workspacePath ?? "";
    useEffect(() => {
        if(!docsWorkspacePath && firstWorkspacePath) {
            setDocsWorkspacePath(firstWorkspacePath);
        }
    }, [docsWorkspacePath, firstWorkspacePath]);

    if(webUiClosed) {
        return (
            <div className={styles.settings_panel}>
                <Card className={styles.card}>
                    <Card.Content className={styles.card_content}>
                        <div className={styles.empty}>
                            <div className={styles.empty_icon}><Icon icon={ICONS.server} width={22} height={22} /></div>
                            <h3>웹 대시보드가 종료되었습니다</h3>
                            <p>127.0.0.1 TCP 포트가 닫혔습니다. 다시 열려면 터미널에서 <code className={styles.inline_code}>concos web</code>을 실행하세요.</p>
                        </div>
                    </Card.Content>
                </Card>
            </div>
        );
    }

    const query = searchQuery.trim().toLowerCase();
    const visibleClients = (clients ?? []).filter(
        (client) => !query || client.label.toLowerCase().includes(query) || client.id.toLowerCase().includes(query),
    );

    const modules = runtimeInfo?.settings?.modules ?? { docs: { enabled: true }, secrets: { enabled: true } };
    const docsEnabled = Boolean(modules.docs?.enabled);
    const secretsEnabled = Boolean(modules.secrets?.enabled);

    const allWorkspaces = workspacesInfo?.workspaces ?? [];
    const visibleWorkspaces = allWorkspaces.filter((ws) => {
        if(selectedProject !== "all" && ws.projectName !== selectedProject) {
            return false;
        }
        if(query && !ws.projectName.toLowerCase().includes(query) && !ws.workspacePath.toLowerCase().includes(query)) {
            return false;
        }
        return true;
    });
    const sharedDocs = workspacesInfo?.sharedDocs ?? [];

    const server = runtimeInfo?.server;
    const shim = runtimeInfo?.nativeShim ?? { active: false, path: null };
    const data = runtimeInfo?.data ?? {};
    const dbText = data.database
        ? `${formatBytes(data.database.bytes)} · 스키마 v${data.database.schema ?? "?"}`
        : "아직 생성되지 않음";
    const sessionsText = (data.sessions ?? []).length > 0
        ? (data.sessions ?? []).map((item) => `v${item.version} (${item.count})`).join(", ")
        : "연결된 세션 없음";

    const handleAddDocsSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const scope = docsScope === "shared" ? "shared" : "workspace";
        const exclude = docsExclude.trim()
            ? docsExclude.split(",").map((s) => s.trim()).filter(Boolean)
            : undefined;
        const ok = await onAddDocs({
            scope,
            workspacePath: scope === "workspace" ? docsWorkspacePath.trim() : undefined,
            name: docsName.trim(),
            root: docsRoot.trim(),
            exclude,
        });
        if(ok) {
            setDocsName("");
            setDocsRoot("");
            setDocsExclude("");
        }
    };

    const handlePortSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        await onSaveWebPort(portInput);
    };

    return (
        <div className={styles.settings_panel}>
            {/* 1. Clients */}
            <Card className={styles.card}>
                <Card.Header className={styles.card_head}>
                    <Card.Title className={styles.card_title}>클라이언트 연결 (MCP · Hooks)</Card.Title>
                </Card.Header>
                <Card.Content className={styles.card_content}>
                {clients == null ? (
                    <div className={`${styles.card_body} ${styles.loading_inline}`}>
                        <Spinner size="sm" color="accent" />
                        <small>클라이언트 등록 정보를 불러오는 중입니다.</small>
                    </div>
                ) : visibleClients.length === 0 ? (
                    <div className={styles.card_body}><small>표시할 클라이언트가 없습니다.</small></div>
                ) : (
                    visibleClients.map((client) => {
                        const meta = CLIENT_STATE_META[client.state] ?? { label: client.state, tone: "default" as const };
                        return (
                            <div key={client.id} className={styles.row}>
                                <div className={styles.row_top}>
                                    <div className={styles.inline_group}>
                                        <strong>{client.label}</strong>
                                        <StatusTag label={meta.label} tone={meta.tone} />
                                        {client.supportsHooks ? (
                                            <StatusTag
                                                label={`Hooks ${client.hooksState || "off"}`}
                                                tone={client.hooksState === "on" ? "success" : client.hooksState === "partial" ? "warning" : "default"}
                                            />
                                        ) : (
                                            <Chip variant="soft" size="sm">Hooks 미지원</Chip>
                                        )}
                                        {client.supportsWake && (
                                            <StatusTag
                                                label={`Wake ${client.wakeOn ? "켜짐" : "꺼짐"}`}
                                                tone={client.wakeOn ? "success" : "default"}
                                            />
                                        )}
                                    </div>
                                    <div className={styles.inline_group}>
                                        {!client.registered && (
                                            <Button variant="secondary" size="sm" onPress={() => onClientPreview(client.id, client.label, "register")}>등록</Button>
                                        )}
                                        {client.updateAvailable && (
                                            <Button variant="secondary" size="sm" onPress={() => onClientPreview(client.id, client.label, "update")}>업데이트</Button>
                                        )}
                                        {client.supportsHooks && client.hooksState !== "on" && (
                                            <Button variant="secondary" size="sm" onPress={() => onClientPreview(client.id, client.label, "hooks_on")}>Hooks 켜기</Button>
                                        )}
                                        {client.supportsHooks && (client.hooksState === "on" || client.hooksState === "partial") && (
                                            <Button variant="secondary" size="sm" onPress={() => onClientPreview(client.id, client.label, "hooks_off")}>Hooks 끄기</Button>
                                        )}
                                        {client.supportsWake && (
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                onPress={() => onClientPreview(client.id, client.label, client.wakeOn ? "wake_off" : "wake_on")}
                                            >
                                                {client.wakeOn ? "Wake 끄기" : "Wake 켜기"}
                                            </Button>
                                        )}
                                        {(client.registered || client.hooksState === "on" || client.hooksState === "partial") && (
                                            <Button variant="danger-soft" size="sm" onPress={() => onClientPreview(client.id, client.label, "remove")}>해제</Button>
                                        )}
                                    </div>
                                </div>
                                <div className={`${styles.mono_path} mono`}>
                                    MCP: {client.mcpPath}{client.hooksPath ? ` · Hooks: ${client.hooksPath}` : ""}
                                </div>
                                {(client.problems ?? []).length > 0 && (
                                    <ul className={styles.problem_list}>
                                        {(client.problems ?? []).map((problem, idx) => <li key={idx}>{problem}</li>)}
                                    </ul>
                                )}
                            </div>
                        );
                    })
                )}
                </Card.Content>
            </Card>

            {/* 2. Built-in Modules */}
            <Card className={styles.card}>
                <Card.Header className={styles.card_head}>
                    <Card.Title className={styles.card_title}>내장 모듈 <HelpPopover topic="modules" /></Card.Title>
                </Card.Header>
                <Card.Content className={styles.card_content}>
                <div className={styles.row}>
                    <div className={styles.row_top}>
                        <div>
                            <div className={styles.inline_group}>
                                <strong>Docs (librian)</strong>
                                <StatusTag label={docsEnabled ? "켜짐" : "꺼짐"} tone={docsEnabled ? "success" : "default"} />
                            </div>
                            <small className={styles.sub_copy}>*.docs 마크다운 폴더를 인덱싱해 5개 문서 도구를 제공합니다.</small>
                        </div>
                        <Switch
                            aria-label="Docs 모듈 켜기"
                            isSelected={docsEnabled}
                            onChange={(checked) => onToggleModule("docs", checked)}
                        >
                            <Switch.Content>
                                <Switch.Control><Switch.Thumb /></Switch.Control>
                            </Switch.Content>
                        </Switch>
                    </div>
                </div>
                <div className={styles.row}>
                    <div className={styles.row_top}>
                        <div>
                            <div className={styles.inline_group}>
                                <strong>Secrets (env-tweezers)</strong>
                                <StatusTag label={secretsEnabled ? "켜짐" : "꺼짐"} tone={secretsEnabled ? "success" : "default"} />
                            </div>
                            <small className={styles.sub_copy}>.env와 .creds/*.md 파일을 대화에 노출하지 않고 9개 도구로 관리합니다.</small>
                        </div>
                        <Switch
                            aria-label="Secrets 모듈 켜기"
                            isSelected={secretsEnabled}
                            onChange={(checked) => onToggleModule("secrets", checked)}
                        >
                            <Switch.Content>
                                <Switch.Control><Switch.Thumb /></Switch.Control>
                            </Switch.Content>
                        </Switch>
                    </div>
                </div>
                </Card.Content>
            </Card>

            {/* 3. Workspaces & Docs */}
            <Card className={styles.card}>
                <Card.Header className={styles.card_head}>
                    <Card.Title className={styles.card_title}>워크스페이스 · 문서 폴더 <HelpPopover topic="workspaces" /></Card.Title>
                </Card.Header>
                <Card.Content className={styles.card_content}>
                {workspacesInfo == null ? (
                    <div className={`${styles.card_body} ${styles.loading_inline}`}>
                        <Spinner size="sm" color="accent" />
                        <small>워크스페이스 정보를 불러오는 중입니다.</small>
                    </div>
                ) : (
                    <>
                        {visibleWorkspaces.length === 0 ? (
                            <div className={styles.card_body}><small>표시할 워크스페이스가 없습니다.</small></div>
                        ) : (
                            visibleWorkspaces.map((ws) => {
                                const warnings = ws.secrets?.gitignoreWarnings ?? [];
                                const docs = ws.docs ?? [];
                                return (
                                    <div key={ws.workspacePath} className={styles.row}>
                                        <div className={styles.row_top}>
                                            <div className={styles.inline_group}>
                                                <strong>{ws.projectName}</strong>
                                                {ws.secrets?.hasCredsDir
                                                    ? <StatusTag label=".creds 감지" tone="success" />
                                                    : <Chip variant="soft" size="sm">.creds 없음</Chip>}
                                                {ws.secrets?.hasEnvFile
                                                    ? <StatusTag label=".env 감지" tone="success" />
                                                    : <Chip variant="soft" size="sm">.env 없음</Chip>}
                                            </div>
                                            <span className={`${styles.mono_path} mono`}>{ws.workspacePath}</span>
                                        </div>

                                        {warnings.length > 0 && (
                                            <Alert status="warning" className={styles.inline_alert}>
                                                <Alert.Indicator />
                                                <Alert.Content>
                                                    <Alert.Title>.gitignore 점검</Alert.Title>
                                                    <Alert.Description>{warnings.join(" ")}</Alert.Description>
                                                </Alert.Content>
                                            </Alert>
                                        )}

                                        {docs.length === 0 ? (
                                            <small className={styles.sub_copy}>연결된 문서 폴더가 없습니다.</small>
                                        ) : (
                                            docs.map((lib) => (
                                                <div key={`${ws.workspacePath}:${lib.name}`} className={styles.docs_item}>
                                                    <div className={styles.inline_group}>
                                                        <Icon icon={ICONS.folder} width={14} height={14} />
                                                        <strong>{lib.name}</strong>
                                                        <Chip variant="soft" size="sm">{lib.source}</Chip>
                                                        <StatusTag
                                                            label={lib.available ? `${lib.fileCount ?? 0}개 파일` : "경로 없음"}
                                                            tone={lib.available ? "success" : "danger"}
                                                        />
                                                        <span className={`${styles.mono_path} mono`}>{lib.root}</span>
                                                    </div>
                                                    {lib.source === "workspace" && (
                                                        <ActionConfirmPopover
                                                            triggerLabel="제거"
                                                            triggerVariant="danger-soft"
                                                            title="문서 폴더 제거"
                                                            description={`${lib.name} 문서 폴더 연결을 제거합니다. 실제 파일은 삭제되지 않습니다.`}
                                                            confirmLabel="제거"
                                                            danger
                                                            onConfirm={() => onRemoveDocs("workspace", lib.name, ws.workspacePath)}
                                                        />
                                                    )}
                                                </div>
                                            ))
                                        )}
                                    </div>
                                );
                            })
                        )}

                        {sharedDocs.length > 0 && (
                            <div className={styles.row}>
                                <strong>전역 공유 문서 폴더 (shared)</strong>
                                {sharedDocs.map((lib) => (
                                    <div key={`shared:${lib.name}`} className={styles.docs_item}>
                                        <div className={styles.inline_group}>
                                            <Icon icon={ICONS.folder} width={14} height={14} />
                                            <strong>{lib.name}</strong>
                                            <Chip variant="soft" size="sm">shared</Chip>
                                            <StatusTag
                                                label={lib.available ? `${lib.fileCount ?? 0}개 파일` : "경로 없음"}
                                                tone={lib.available ? "success" : "danger"}
                                            />
                                            <span className={`${styles.mono_path} mono`}>{lib.root}</span>
                                        </div>
                                        <ActionConfirmPopover
                                            triggerLabel="제거"
                                            triggerVariant="danger-soft"
                                            title="공유 문서 폴더 제거"
                                            description={`${lib.name} 전역 문서 폴더 연결을 제거합니다. 실제 파일은 삭제되지 않습니다.`}
                                            confirmLabel="제거"
                                            danger
                                            onConfirm={() => onRemoveDocs("shared", lib.name)}
                                        />
                                    </div>
                                ))}
                            </div>
                        )}

                        <div className={styles.row}>
                            <strong>문서 폴더 추가</strong>
                            <form className={styles.sub_form} onSubmit={handleAddDocsSubmit}>
                                <div className={styles.inline_group}>
                                    <Select
                                        aria-label="적용 범위"
                                        value={docsScope}
                                        onChange={(val) => { if(val != null) setDocsScope(val); }}
                                        className={styles.scope_select}
                                    >
                                        <Select.Trigger>
                                            <Select.Value />
                                            <Select.Indicator />
                                        </Select.Trigger>
                                        <Select.Popover>
                                            <ListBox>
                                                <ListBox.Item id="workspace" textValue="workspace">workspace<ListBox.ItemIndicator /></ListBox.Item>
                                                <ListBox.Item id="shared" textValue="shared">shared (전역)<ListBox.ItemIndicator /></ListBox.Item>
                                            </ListBox>
                                        </Select.Popover>
                                    </Select>

                                    {docsScope === "workspace" && (
                                        <Input
                                            value={docsWorkspacePath}
                                            onChange={(e) => setDocsWorkspacePath(e.target.value)}
                                            placeholder="워크스페이스 경로"
                                            aria-label="워크스페이스 경로"
                                            className={styles.flex_input}
                                        />
                                    )}
                                </div>

                                <div className={styles.inline_group}>
                                    <Input
                                        value={docsName}
                                        onChange={(e) => setDocsName(e.target.value)}
                                        placeholder="별칭 (예: spec)"
                                        aria-label="문서 별칭"
                                        className={styles.short_input}
                                        required
                                    />
                                    <Input
                                        value={docsRoot}
                                        onChange={(e) => setDocsRoot(e.target.value)}
                                        placeholder="문서 폴더 경로"
                                        aria-label="문서 폴더 경로"
                                        className={styles.flex_input}
                                        required
                                    />
                                    <Input
                                        value={docsExclude}
                                        onChange={(e) => setDocsExclude(e.target.value)}
                                        placeholder="제외 폴더 (쉼표 구분)"
                                        aria-label="제외 폴더"
                                        className={styles.short_input}
                                    />
                                </div>

                                {docsCheckResult != null && (
                                    docsCheckResult.ok === false ? (
                                        <Alert status="danger" className={styles.inline_alert}>
                                            <Alert.Indicator />
                                            <Alert.Content>
                                                <Alert.Description>{docsCheckResult.message || "폴더를 확인할 수 없습니다."}</Alert.Description>
                                            </Alert.Content>
                                        </Alert>
                                    ) : (
                                        <Alert status="success" className={styles.inline_alert}>
                                            <Alert.Indicator />
                                            <Alert.Content>
                                                <Alert.Description>
                                                    마크다운 파일 {docsCheckResult.files ?? 0}개{docsCheckResult.truncated ? "+" : ""} · 총 {formatBytes(docsCheckResult.totalBytes)}
                                                    {(docsCheckResult.largest ?? []).length > 0
                                                        ? ` · 큰 파일: ${(docsCheckResult.largest ?? []).map((item) => `${item.path} (${formatBytes(item.bytes)})`).join(", ")}`
                                                        : ""}
                                                </Alert.Description>
                                            </Alert.Content>
                                        </Alert>
                                    )
                                )}

                                <div className={styles.form_end}>
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        type="button"
                                        onPress={() => {
                                            const exclude = docsExclude.trim()
                                                ? docsExclude.split(",").map((s) => s.trim()).filter(Boolean)
                                                : undefined;
                                            onCheckDocsFolder(docsRoot.trim(), exclude);
                                        }}
                                    >
                                        폴더 검사
                                    </Button>
                                    <Button variant="secondary" size="sm" type="submit">추가</Button>
                                </div>
                            </form>
                        </div>
                    </>
                )}
                </Card.Content>
            </Card>

            {/* 4. Web UI & Runtime */}
            <Card className={styles.card}>
                <Card.Header className={styles.card_head}>
                    <Card.Title className={styles.card_title}>웹 대시보드 · 런타임</Card.Title>
                </Card.Header>
                <Card.Content className={styles.card_body}>
                    <form className={styles.port_form} onSubmit={handlePortSubmit}>
                        <Label htmlFor="web-ui-port-input" className={styles.port_label}>웹 포트</Label>
                        <Input
                            id="web-ui-port-input"
                            value={portInput}
                            onChange={(e) => setPortInput(e.target.value)}
                            placeholder="auto 또는 1024-65535"
                            className={styles.short_input}
                        />
                        <Button variant="secondary" size="sm" type="submit">저장</Button>
                        <small className={styles.sub_copy}>0 또는 auto를 입력하면 기본 고정 포트(41270)를 우선 사용하고, 사용 중이면 빈 포트를 자동 할당합니다.</small>
                    </form>

                    <dl className={styles.kv_dl}>
                        <div>
                            <dt>버전 · PID</dt>
                            <dd className="tabular">v{server?.version || "-"} · PID {server?.pid ?? "-"}</dd>
                        </div>
                        <div>
                            <dt>IPC 엔드포인트</dt>
                            <dd><code>{server?.ipcEndpoint || "-"}</code></dd>
                        </div>
                        <div>
                            <dt className={styles.dt_with_help}>
                                네이티브 Rust 심 <HelpPopover topic="shim" />
                            </dt>
                            <dd>
                                {shim.active ? (
                                    <span className={styles.inline_group}>
                                        <StatusTag label="활성" tone="success" />
                                        <code>{shim.path || ""}</code>
                                    </span>
                                ) : (
                                    <Chip variant="soft" size="sm">Node.js 폴백</Chip>
                                )}
                            </dd>
                        </div>
                        <div>
                            <dt>데이터베이스 · 최신 백업</dt>
                            <dd className="tabular">{dbText} · 백업 {data.newestBackup || "없음"}</dd>
                        </div>
                        <div>
                            <dt>24시간 깨우기 실패</dt>
                            <dd className="tabular">{data.failedWakes ?? 0}건</dd>
                        </div>
                        <div>
                            <dt>연결 세션 버전</dt>
                            <dd>{sessionsText}</dd>
                        </div>
                    </dl>
                </Card.Content>
            </Card>

            {/* 5. Danger Zone */}
            <Card className={styles.danger_zone} data-danger-zone="true">
                <Card.Header className={styles.danger_head}>
                    <Icon icon={ICONS.alert} width={16} height={16} />
                    <span>위험 구역</span>
                </Card.Header>
                <Card.Content className={styles.card_content}>
                    <div className={styles.danger_row}>
                        <div>
                            <strong>웹 대시보드 끄기</strong>
                            <p>127.0.0.1 TCP 포트를 닫고 CLI 전용 모드로 전환합니다.</p>
                        </div>
                        <Button variant="danger-soft" size="sm" onPress={onDisableWebUi}>웹 끄기</Button>
                    </div>
                    <div className={styles.danger_row}>
                        <div>
                            <strong>단일 서버 재시작</strong>
                            <p>실행 중인 단일 서버를 다시 시작합니다. 연결된 세션은 자동으로 복구됩니다.</p>
                        </div>
                        <Button variant="danger-soft" size="sm" onPress={onRestartServer}>재시작</Button>
                    </div>
                    <div className={styles.danger_row}>
                        <div>
                            <strong>단일 서버 중지</strong>
                            <p>단일 서버 프로세스를 종료합니다. 이 웹 대시보드 연결도 함께 끊어집니다.</p>
                        </div>
                        <Button variant="danger-soft" size="sm" onPress={onStopServer}>중지</Button>
                    </div>
                </Card.Content>
            </Card>
        </div>
    );
}

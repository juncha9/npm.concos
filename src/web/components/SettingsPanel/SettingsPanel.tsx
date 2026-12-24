import { useEffect, useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { Button, Card, Input, Label, Spinner, Switch } from "@heroui/react";
import { CLIENT_STATE_META } from "@/_defs/labels";
import type { ClientStatusItem, RuntimeInfo } from "@/_defs/types";
import { formatBytes } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { HelpPopover, StatusTag } from "@/components/StatusTag/StatusTag";
import styles from "./SettingsPanel.module.scss";

const HOOKS_STATE_LABELS: Record<string, string> = {
    on: "켜짐",
    partial: "일부",
    off: "꺼짐",
};

interface SettingsPanelProps {
    webUiClosed: boolean;
    clients: ClientStatusItem[] | null;
    runtimeInfo: RuntimeInfo | null;
    searchQuery: string;
    onClearSearch?: () => void;
    onClientPreview: (host: string, label: string, action: string) => void;
    onToggleModule: (moduleName: "docs" | "secrets", nextEnabled: boolean) => void;
    /** Resolves to an inline validation/save error message, or null on success. */
    onSaveWebPort: (rawPort: string) => Promise<string | null>;
    onDisableWebUi: () => void;
    onRestartServer: () => void;
    onStopServer: () => void;
}

export function SettingsPanel({
    webUiClosed,
    clients,
    runtimeInfo,
    searchQuery,
    onClearSearch,
    onClientPreview,
    onToggleModule,
    onSaveWebPort,
    onDisableWebUi,
    onRestartServer,
    onStopServer,
}: SettingsPanelProps) {
    const [portInput, setPortInput] = useState("auto");
    const [portError, setPortError] = useState<string | null>(null);
    const [savingPort, setSavingPort] = useState(false);
    const savingPortRef = useRef(false);
    const portInputRef = useRef<HTMLInputElement>(null);

    const currentPort = runtimeInfo?.settings?.webUi?.port ?? 0;
    useEffect(() => {
        setPortInput(currentPort === 0 ? "auto" : String(currentPort));
    }, [currentPort]);

    if(webUiClosed) {
        return (
            <div className={styles.settings_panel}>
                <Card className={styles.card}>
                    <Card.Content className={styles.card_content}>
                        <div className={styles.empty}>
                            <div className={styles.empty_icon}><Icon icon={ICONS.server} width={22} height={22} /></div>
                            <h3>웹 화면을 껐습니다</h3>
                            <p>다시 열려면 터미널에서 <code className={styles.inline_code}>concos web</code>을 실행하세요.</p>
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

    const server = runtimeInfo?.server;
    const shim = runtimeInfo?.nativeShim ?? { active: false, path: null };
    const data = runtimeInfo?.data ?? {};
    const dbText = data.database
        ? `${formatBytes(data.database.bytes)} · 스키마 v${data.database.schema ?? "?"}`
        : "아직 생성되지 않음";
    const sessionsText = (data.sessions ?? []).length > 0
        ? (data.sessions ?? []).map((item) => `v${item.version} (${item.count})`).join(", ")
        : "연결된 세션 없음";

    const handlePortSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if(savingPortRef.current == true) {
            return;
        }
        savingPortRef.current = true;
        setSavingPort(true);
        setPortError(null);
        try {
            const error = await onSaveWebPort(portInput);
            if(error != null) {
                setPortError(error);
                portInputRef.current?.focus();
            }
        }
        finally {
            savingPortRef.current = false;
            setSavingPort(false);
        }
    };

    return (
        <div className={styles.settings_panel}>
            {/* 1. Clients */}
            <Card className={styles.card}>
                <Card.Header className={styles.card_head}>
                    <Card.Title className={styles.card_title}>클라이언트 연결</Card.Title>
                </Card.Header>
                <Card.Content className={styles.card_content}>
                {clients == null ? (
                    <div className={`${styles.card_body} ${styles.loading_inline}`}>
                        <Spinner size="sm" color="accent" />
                        <small>클라이언트 등록 정보를 불러오는 중입니다.</small>
                    </div>
                ) : visibleClients.length === 0 ? (
                    <div className={`${styles.card_body} ${styles.empty_inline}`}>
                        <small>{query ? `"${searchQuery.trim()}"와 일치하는 클라이언트가 없습니다.` : "표시할 클라이언트가 없습니다."}</small>
                        {query && onClearSearch != null && (
                            <Button variant="secondary" size="sm" onPress={onClearSearch}>검색어 지우기</Button>
                        )}
                    </div>
                ) : (
                    visibleClients.map((client) => {
                        const meta = CLIENT_STATE_META[client.state] ?? { label: client.state, tone: "default" as const };
                        const hooksLabel = HOOKS_STATE_LABELS[client.hooksState || "off"] ?? "꺼짐";
                        return (
                            <div key={client.id} className={styles.row}>
                                <div className={styles.row_top}>
                                    <div className={styles.inline_group}>
                                        <strong>{client.label}</strong>
                                        <StatusTag label={meta.label} tone={meta.tone} />
                                        {client.supportsHooks ? (
                                            <StatusTag
                                                label={`Hooks ${hooksLabel}`}
                                                tone={client.hooksState === "on" ? "success" : client.hooksState === "partial" ? "warning" : "default"}
                                            />
                                        ) : (
                                            <StatusTag label="Hooks 미지원" />
                                        )}
                                        {client.supportsWake && (
                                            <StatusTag
                                                label={`깨우기 ${client.wakeOn ? "켜짐" : "꺼짐"}`}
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
                                        {/* the server takes hooks only for a registered client */}
                                        {client.supportsHooks && client.registered && client.hooksState !== "on" && (
                                            <Button variant="secondary" size="sm" onPress={() => onClientPreview(client.id, client.label, "hooks_on")}>Hooks 켜기</Button>
                                        )}
                                        {client.supportsHooks && (client.hooksState === "on" || client.hooksState === "partial") && (
                                            <Button variant="secondary" size="sm" onPress={() => onClientPreview(client.id, client.label, "hooks_off")}>Hooks 끄기</Button>
                                        )}
                                        {client.supportsWake && (client.registered || client.wakeOn) && (
                                            <Button
                                                variant="secondary"
                                                size="sm"
                                                onPress={() => onClientPreview(client.id, client.label, client.wakeOn ? "wake_off" : "wake_on")}
                                            >
                                                {client.wakeOn ? "깨우기 끄기" : "깨우기 켜기"}
                                            </Button>
                                        )}
                                        {(client.registered || client.hooksState === "on" || client.hooksState === "partial") && (
                                            <Button variant="danger-soft" size="sm" onPress={() => onClientPreview(client.id, client.label, "remove")}>해제</Button>
                                        )}
                                    </div>
                                </div>
                                <div className={`${styles.mono_path} mono`}>
                                    <span>MCP: {client.mcpPath}</span>
                                    {client.hooksPath && <span>Hooks: {client.hooksPath}</span>}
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
                    <div className={`${styles.row_top} ${styles.row_switch}`}>
                        <div>
                            <strong>문서 (Docs)</strong>
                            <small className={styles.sub_copy}>에이전트가 *.docs 폴더의 마크다운 문서를 찾아 읽을 수 있습니다.</small>
                        </div>
                        <Switch
                            aria-label="문서 모듈 켜기"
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
                    <div className={`${styles.row_top} ${styles.row_switch}`}>
                        <div>
                            <strong>비밀 관리 (Secrets)</strong>
                            <small className={styles.sub_copy}>에이전트가 .env와 .creds/*.md 파일의 값을 대화에 드러내지 않고 다룹니다.</small>
                        </div>
                        <Switch
                            aria-label="비밀 관리 모듈 켜기"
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

            {/* 3. Web UI & Runtime */}
            <Card className={styles.card}>
                <Card.Header className={styles.card_head}>
                    <Card.Title className={styles.card_title}>웹 화면 · 서버</Card.Title>
                </Card.Header>
                <Card.Content className={styles.card_body}>
                    <form className={styles.port_form} onSubmit={handlePortSubmit}>
                        <div className={styles.port_controls}>
                            <Label htmlFor="web-ui-port-input" className={styles.port_label}>웹 포트</Label>
                            <Input
                                ref={portInputRef}
                                id="web-ui-port-input"
                                value={portInput}
                                aria-invalid={portError != null ? true : undefined}
                                aria-describedby={portError != null ? "web-ui-port-error" : undefined}
                                onChange={(e) => {
                                    setPortInput(e.target.value);
                                    if(portError != null) setPortError(null);
                                }}
                                placeholder="auto 또는 1024-65535"
                                className={styles.short_input}
                            />
                            <Button variant="secondary" size="sm" type="submit" isDisabled={savingPort}>저장</Button>
                        </div>
                        {portError != null && (
                            <p id="web-ui-port-error" className={styles.form_error} role="alert">{portError}</p>
                        )}
                        <small className={styles.sub_copy}>auto는 41270을 쓰고, 이미 쓰는 중이면 빈 포트를 고릅니다.</small>
                    </form>

                    <dl className={styles.kv_dl}>
                        <div>
                            <dt>버전 · PID</dt>
                            <dd className="tabular">v{server?.version || "-"} · PID {server?.pid ?? "-"}</dd>
                        </div>
                        {server?.newerVersion != null && (
                            <div>
                                <dt>새로 설치된 버전</dt>
                                <dd className="tabular">v{server.newerVersion} · 진행 중인 요청이 끝나면 자동으로 바뀝니다</dd>
                            </div>
                        )}
                        <div>
                            <dt>서버 연결 주소</dt>
                            <dd><code>{server?.ipcEndpoint || "-"}</code></dd>
                        </div>
                        <div>
                            <dt className={styles.dt_with_help}>
                                연결 프로그램 <HelpPopover topic="shim" />
                            </dt>
                            <dd>
                                {shim.active ? (
                                    <span className={`${styles.inline_group} ${styles.inline_end}`}>
                                        <StatusTag label="Rust" tone="success" />
                                        <code>{shim.path || ""}</code>
                                    </span>
                                ) : (
                                    <StatusTag label="Node.js" />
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

            {/* 4. Danger Zone */}
            <Card className={styles.danger_zone} data-danger-zone="true">
                <Card.Header className={styles.danger_head}>
                    <Icon icon={ICONS.alert} width={16} height={16} />
                    <span>위험 구역</span>
                </Card.Header>
                <Card.Content className={styles.card_content}>
                    <div className={styles.danger_row}>
                        <div>
                            <strong>웹 화면 끄기</strong>
                            <p>이 화면만 닫습니다. 에이전트끼리의 대화와 작업은 계속됩니다.</p>
                        </div>
                        <Button variant="danger-soft" size="sm" onPress={onDisableWebUi}>웹 끄기</Button>
                    </div>
                    <div className={styles.danger_row}>
                        <div>
                            <strong>concos 서버 재시작</strong>
                            <p>연결된 세션은 자동으로 다시 연결됩니다.</p>
                        </div>
                        <Button variant="danger-soft" size="sm" onPress={onRestartServer}>재시작</Button>
                    </div>
                    <div className={styles.danger_row}>
                        <div>
                            <strong>concos 서버 중지</strong>
                            <p>concos를 끕니다. 이 화면도 함께 끊어집니다.</p>
                        </div>
                        <Button variant="danger-soft" size="sm" onPress={onStopServer}>중지</Button>
                    </div>
                </Card.Content>
            </Card>
        </div>
    );
}

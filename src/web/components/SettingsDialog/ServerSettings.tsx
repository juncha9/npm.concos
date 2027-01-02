import { useEffect, useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { Button, Card, Input, Label } from "@heroui/react";
import type { RuntimeInfo } from "@/_defs/types";
import { formatBytes } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { HelpPopover, StatusTag } from "@/components/StatusTag/StatusTag";
import styles from "./SettingsParts.module.scss";

interface ServerSettingsProps {
    runtimeInfo: RuntimeInfo | null;
    /** Resolves to an inline validation/save error message, or null on success. */
    onSaveWebPort: (rawPort: string) => Promise<string | null>;
    onDisableWebUi: () => void;
    onRestartServer: () => void;
    onStopServer: () => void;
}

export function ServerSettings({ runtimeInfo, onSaveWebPort, onDisableWebUi, onRestartServer, onStopServer }: ServerSettingsProps) {
    const [portInput, setPortInput] = useState("auto");
    const [portError, setPortError] = useState<string | null>(null);
    const [savingPort, setSavingPort] = useState(false);
    const savingPortRef = useRef(false);
    const portInputRef = useRef<HTMLInputElement>(null);

    const currentPort = runtimeInfo?.settings?.webUi?.port ?? 0;
    useEffect(() => {
        setPortInput(currentPort === 0 ? "auto" : String(currentPort));
    }, [currentPort]);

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
        <>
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
        </>
    );
}

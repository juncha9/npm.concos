import { Button, Spinner } from "@heroui/react";
import { CLIENT_STATE_META } from "@/_defs/labels";
import type { ClientStatusItem } from "@/_defs/types";
import { StatusTag } from "@/components/StatusTag/StatusTag";
import styles from "./SettingsParts.module.scss";

const HOOKS_STATE_LABELS: Record<string, string> = {
    on: "켜짐",
    partial: "일부",
    off: "꺼짐",
};

interface ClientSettingsProps {
    clients: ClientStatusItem[] | null;
    onClientPreview: (host: string, label: string, action: string) => void;
}

export function ClientSettings({ clients, onClientPreview }: ClientSettingsProps) {
    if(clients == null) {
        return (
            <div className={styles.loading}>
                <Spinner size="sm" color="accent" />
                <small>클라이언트 등록 정보를 불러오는 중입니다.</small>
            </div>
        );
    }
    if(clients.length === 0) {
        return <p className={styles.note}>표시할 클라이언트가 없습니다.</p>;
    }
    return clients.map((client) => {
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
    });
}

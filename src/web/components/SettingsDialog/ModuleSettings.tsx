import { Switch } from "@heroui/react";
import type { RuntimeInfo } from "@/_defs/types";
import styles from "./SettingsParts.module.scss";

interface ModuleSettingsProps {
    runtimeInfo: RuntimeInfo | null;
    onToggleModule: (moduleName: "docs" | "secrets", nextEnabled: boolean) => void;
}

export function ModuleSettings({ runtimeInfo, onToggleModule }: ModuleSettingsProps) {
    const modules = runtimeInfo?.settings?.modules ?? { docs: { enabled: true }, secrets: { enabled: true } };
    const docsEnabled = Boolean(modules.docs?.enabled);
    const secretsEnabled = Boolean(modules.secrets?.enabled);

    return (
        <>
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
        </>
    );
}

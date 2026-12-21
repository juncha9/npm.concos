import { Icon } from "@iconify/react";
import { UIMenuButton, UIMenuIcon, UIMenuLabel, UIMenuPanel, UIMenuPopover, useUIMenuPanel } from "@akms/ui-kit";
import { Button, Card, Tabs } from "@heroui/react";
import type { Key } from "@heroui/react";
import type { MessageSummary, PendingSecretItem, TabKey, ThemePreference, WsStatus } from "@/_defs/types";
import { ICONS } from "@/_libs/icons";
import { MessageTicker } from "@/components/MessageTicker/MessageTicker";
import styles from "./LeftRail.module.scss";

export interface ProjectRailItem {
    name: string;
    liveCount: number;
    blockedCount: number;
}

interface LeftRailProps {
    version: string;
    wsStatus: WsStatus;
    projects: ProjectRailItem[];
    totalLiveAgents: number;
    anyBlocked: boolean;
    selectedProject: string;
    onSelectProject: (project: string) => void;
    activeTab: TabKey;
    onSelectTab: (tab: TabKey) => void;
    tabCounts: {
        agents: number;
        agentsBlocked: number;
        tasks: number;
        messages: number;
        unreadMessages: number;
    };
    pendingSecrets: PendingSecretItem[];
    onOpenSecrets: () => void;
    activitySeries: number[];
    themePreference: ThemePreference;
    onChangeTheme: (pref: ThemePreference) => void;
    /** null until the room is loaded. */
    messages: MessageSummary[] | null;
    onOpenMessage: (messageId: number) => void;
}

const WS_LABELS: Record<WsStatus, string> = {
    connected: "연결됨",
    connecting: "연결 중",
    disconnected: "연결 끊김",
};

export function LeftRail({
    version,
    wsStatus,
    projects,
    totalLiveAgents,
    anyBlocked,
    selectedProject,
    onSelectProject,
    activeTab,
    onSelectTab,
    tabCounts,
    pendingSecrets,
    onOpenSecrets,
    activitySeries,
    themePreference,
    onChangeTheme,
    messages,
    onOpenMessage,
}: LeftRailProps) {
    const { isMobile, collapsed } = useUIMenuPanel();
    const maxActivity = Math.max(1, ...activitySeries);
    const barWidth = activitySeries.length > 0 ? 100 / activitySeries.length : 10;
    const firstSecret = pendingSecrets[0];

    const handleThemeSelect = (key: Key) => {
        if(key === "light" || key === "dark" || key === "system") {
            onChangeTheme(key);
        }
    };

    const cycleTheme = () => {
        const order: ThemePreference[] = ["light", "dark", "system"];
        const next = order[(order.indexOf(themePreference) + 1) % order.length];
        onChangeTheme(next);
    };

    return (
        <UIMenuPanel className={styles.left_rail}>
            <UIMenuPanel.Header>
                <div className={styles.brand_wrap}>
                    <div className={styles.brand_left}>
                        <span className={styles.brand_badge} aria-hidden="true">C</span>
                        <span className={styles.brand_name}>concos</span>
                        <span className={`${styles.brand_ver} tabular`}>v{version}</span>
                    </div>
                    <span id="ws-indicator" className={styles.conn_status}>
                        <span className={`${styles.conn_dot} ${styles[`dot_${wsStatus}`]}`} aria-hidden="true" />
                        <span id="ws-label">{WS_LABELS[wsStatus]}</span>
                    </span>
                </div>
            </UIMenuPanel.Header>

            <UIMenuPanel.Content selectedVariant="surface">
                <UIMenuLabel variant="secondary" label="메뉴" className={styles.first_label} />

                <UIMenuButton
                    label="에이전트 현황"
                    startItem={{ icon: ICONS.agents }}
                    isSelected={activeTab === "agents"}
                    data-tab="agents"
                    endItem={{
                        node: (
                            <span className={styles.row_end}>
                                {tabCounts.agentsBlocked > 0 && <span className={styles.dot_err} aria-label="막힘 있음" />}
                                <span className={`${styles.row_cnt} tabular`}>{tabCounts.agents}</span>
                            </span>
                        ),
                    }}
                    onClick={() => onSelectTab("agents")}
                />

                <UIMenuButton
                    label="작업 칸반"
                    startItem={{ icon: ICONS.tasks }}
                    isSelected={activeTab === "tasks"}
                    data-tab="tasks"
                    endItem={{
                        node: <span className={`${styles.row_cnt} tabular`}>{tabCounts.tasks}</span>,
                    }}
                    onClick={() => onSelectTab("tasks")}
                />

                <UIMenuButton
                    label="메시지 기록"
                    startItem={{ icon: ICONS.messages }}
                    isSelected={activeTab === "messages"}
                    data-tab="messages"
                    endItem={{
                        node: (
                            <span className={styles.row_end}>
                                {tabCounts.unreadMessages > 0 && (
                                    <span className={`${styles.unread_pill} tabular`}>{tabCounts.unreadMessages}</span>
                                )}
                                <span className={`${styles.row_cnt} tabular`}>{tabCounts.messages}</span>
                            </span>
                        ),
                    }}
                    onClick={() => onSelectTab("messages")}
                />

                <UIMenuButton
                    label="문서 · env 경로"
                    startItem={{ icon: ICONS.key }}
                    isSelected={activeTab === "paths"}
                    data-tab="paths"
                    onClick={() => onSelectTab("paths")}
                />

                <UIMenuButton
                    label="설정"
                    startItem={{ icon: ICONS.settings }}
                    isSelected={activeTab === "settings"}
                    data-tab="settings"
                    onClick={() => onSelectTab("settings")}
                />

                {collapsed == true && (
                    <UIMenuPopover
                        label={selectedProject === "all" ? "프로젝트" : `프로젝트: ${selectedProject}`}
                        startItem={{ icon: ICONS.folder }}
                    >
                        <UIMenuButton
                            label="전체 프로젝트"
                            startItem={{ icon: ICONS.folder }}
                            isSelected={selectedProject === "all"}
                            endItem={{
                                node: (
                                    <span className={styles.row_end}>
                                        {anyBlocked && <span className={styles.dot_err} aria-label="막힘 있음" />}
                                        <span className={`${styles.row_cnt} tabular`}>{totalLiveAgents}</span>
                                    </span>
                                ),
                            }}
                            onClick={() => onSelectProject("all")}
                        />
                        {projects.map((proj) => (
                            <UIMenuButton
                                key={proj.name}
                                label={proj.name}
                                startItem={{ icon: ICONS.folder }}
                                isSelected={selectedProject === proj.name}
                                endItem={{
                                    node: (
                                        <span className={styles.row_end}>
                                            {proj.blockedCount > 0 && <span className={styles.dot_err} aria-label="막힘 있음" />}
                                            <span className={`${styles.row_cnt} tabular`}>{proj.liveCount}</span>
                                        </span>
                                    ),
                                }}
                                onClick={() => onSelectProject(proj.name)}
                            />
                        ))}
                    </UIMenuPopover>
                )}

                {collapsed == false && <UIMenuLabel variant="secondary" label="프로젝트" />}

                {collapsed == false && (
                    <UIMenuButton
                        label="전체 프로젝트"
                        startItem={{ icon: ICONS.folder }}
                        isSelected={selectedProject === "all"}
                        endItem={{
                            node: (
                                <span className={styles.row_end}>
                                    {anyBlocked && <span className={styles.dot_err} aria-label="막힘 있음" />}
                                    <span className={`${styles.row_cnt} tabular`}>{totalLiveAgents}</span>
                                </span>
                            ),
                        }}
                        onClick={() => onSelectProject("all")}
                    />
                )}

                {collapsed == false && projects.map((proj) => (
                    <UIMenuButton
                        key={proj.name}
                        label={proj.name}
                        startItem={{ icon: ICONS.folder }}
                        isSelected={selectedProject === proj.name}
                        endItem={{
                            node: (
                                <span className={styles.row_end}>
                                    {proj.blockedCount > 0 && <span className={styles.dot_err} aria-label="막힘 있음" />}
                                    <span className={`${styles.row_cnt} tabular`}>{proj.liveCount}</span>
                                </span>
                            ),
                        }}
                        onClick={() => onSelectProject(proj.name)}
                    />
                ))}
            </UIMenuPanel.Content>

            <UIMenuPanel.Footer
                collapsedContent={(
                    <div className={styles.collapsed_footer}>
                        {pendingSecrets.length > 0 && (
                            <UIMenuIcon
                                icon={ICONS.key}
                                title={`비밀 입력 대기 ${pendingSecrets.length}건`}
                                onClick={onOpenSecrets}
                            />
                        )}
                        <UIMenuIcon
                            icon={themePreference === "dark" ? ICONS.moon : themePreference === "light" ? ICONS.sun : ICONS.monitor}
                            title="테마 전환"
                            onClick={cycleTheme}
                        />
                    </div>
                )}
            >
                <div className={styles.footer_stack}>
                    {/* in the drawer the top bar shows the messages instead */}
                    {isMobile == false && (
                        <MessageTicker messages={messages} onOpenMessage={onOpenMessage} layout="slot" />
                    )}
                    {firstSecret != null && (
                        <Card className={styles.secret_card} data-secret-banner="true">
                            <div className={styles.secret_head}>
                                <Icon icon={ICONS.key} width={14} height={14} />
                                <span>비밀 입력 대기 {pendingSecrets.length}건</span>
                            </div>
                            <div className={styles.secret_meta}>
                                <strong>{firstSecret.projectName}</strong>
                                <div>
                                    <code className={styles.inline_code}>{firstSecret.file}</code> · <code>{firstSecret.key}</code>
                                    {pendingSecrets.length > 1 ? ` 외 ${pendingSecrets.length - 1}건` : ""}
                                </div>
                            </div>
                            <Button
                                variant="primary"
                                size="sm"
                                fullWidth
                                data-action="open-secret-modal"
                                onPress={onOpenSecrets}
                            >
                                비밀 입력
                            </Button>
                        </Card>
                    )}

                    <div className={styles.activity_row} aria-label="최근 30분 활동">
                        <span>30분 활동</span>
                        <div className={styles.activity_chart}>
                            <svg viewBox="0 0 100 18" preserveAspectRatio="none">
                                {activitySeries.map((val, idx) => {
                                    const height = Math.max(2, Math.round((val / maxActivity) * 16));
                                    const x = idx * barWidth;
                                    const y = 18 - height;
                                    return (
                                        <rect
                                            key={idx}
                                            x={x}
                                            y={y}
                                            width={Math.max(1, barWidth - 0.8)}
                                            height={height}
                                            rx={0.8}
                                            fill="currentColor"
                                            opacity={val > 0 ? 0.82 : 0.18}
                                        />
                                    );
                                })}
                            </svg>
                        </div>
                    </div>

                    <Tabs
                        selectedKey={themePreference}
                        onSelectionChange={handleThemeSelect}
                        className={styles.theme_tabs}
                    >
                        <Tabs.ListContainer>
                            <Tabs.List aria-label="화면 테마" className={styles.theme_list}>
                                <Tabs.Tab id="light" className={styles.theme_tab}>
                                    <Tabs.Separator />
                                    밝게
                                    <Tabs.Indicator />
                                </Tabs.Tab>
                                <Tabs.Tab id="dark" className={styles.theme_tab}>
                                    <Tabs.Separator />
                                    어둡게
                                    <Tabs.Indicator />
                                </Tabs.Tab>
                                <Tabs.Tab id="system" className={styles.theme_tab}>
                                    <Tabs.Separator />
                                    시스템
                                    <Tabs.Indicator />
                                </Tabs.Tab>
                            </Tabs.List>
                        </Tabs.ListContainer>
                    </Tabs>
                </div>
            </UIMenuPanel.Footer>
        </UIMenuPanel>
    );
}

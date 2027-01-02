import { Icon } from "@iconify/react";
import { UIMenuButton, UIMenuIcon, UIMenuLabel, UIMenuList, UIMenuPanel, UIMenuPopover, useUIMenuPanel } from "@akms/ui-kit";
import type { UIIconData } from "@akms/ui-kit";
import { Button, Card, Dropdown, Header, Label, ToggleButton, ToggleButtonGroup } from "@heroui/react";
import type { PendingSecretItem, TabKey, ThemePreference, WsStatus } from "@/_defs/types";
import { secretValueName } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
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
    onOpenSettings: () => void;
    tabCounts: {
        agents: number;
        agentsBlocked: number;
        tasks: number;
        /** Proposals waiting for an answer, in every project. */
        proposals: number;
        messages: number;
        unreadMessages: number;
    };
    pendingSecrets: PendingSecretItem[];
    onOpenSecrets: () => void;
    activitySeries: number[];
    themePreference: ThemePreference;
    onChangeTheme: (pref: ThemePreference) => void;
}

const WS_LABELS: Record<WsStatus, string> = {
    connected: "연결됨",
    connecting: "연결 중",
    disconnected: "연결 끊김",
};

const THEME_LABELS: Record<ThemePreference, string> = {
    light: "밝게",
    dark: "어둡게",
    system: "시스템 설정",
};

const THEME_ICONS = {
    light: ICONS.sun,
    dark: ICONS.moon,
    system: ICONS.monitor,
} as const satisfies Record<ThemePreference, UIIconData>;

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
    onOpenSettings,
    tabCounts,
    pendingSecrets,
    onOpenSecrets,
    activitySeries,
    themePreference,
    onChangeTheme,
}: LeftRailProps) {
    const { isMobile, collapsed, isCollapsed, close } = useUIMenuPanel();
    const maxActivity = Math.max(1, ...activitySeries);
    const barWidth = activitySeries.length > 0 ? 100 / activitySeries.length : 10;
    const firstSecret = pendingSecrets[0];

    // the icon-only rail has no width for the three buttons of .theme_switch
    const themeMenu = (
        <Dropdown>
            <Button
                variant="ghost"
                size="sm"
                isIconOnly
                className={styles.theme_button}
                aria-label={`화면 테마: ${THEME_LABELS[themePreference]}`}
                data-action="theme-menu"
            >
                <Icon icon={THEME_ICONS[themePreference]} width={16} height={16} />
            </Button>
            <Dropdown.Popover placement="top end" className={styles.theme_popover}>
                <Dropdown.Menu
                    aria-label="화면 테마"
                    selectionMode="single"
                    disallowEmptySelection
                    selectedKeys={[themePreference]}
                    onAction={(key) => onChangeTheme(key as ThemePreference)}
                >
                    <Dropdown.Section>
                        <Header>화면 테마</Header>
                        <Dropdown.Item id="light" textValue="밝게">
                            <Dropdown.ItemIndicator />
                            <Icon icon={ICONS.sun} width={16} height={16} />
                            <Label>밝게</Label>
                        </Dropdown.Item>
                        <Dropdown.Item id="dark" textValue="어둡게">
                            <Dropdown.ItemIndicator />
                            <Icon icon={ICONS.moon} width={16} height={16} />
                            <Label>어둡게</Label>
                        </Dropdown.Item>
                        <Dropdown.Item id="system" textValue="시스템 설정">
                            <Dropdown.ItemIndicator />
                            <Icon icon={ICONS.monitor} width={16} height={16} />
                            <Label>시스템 설정</Label>
                        </Dropdown.Item>
                    </Dropdown.Section>
                </Dropdown.Menu>
            </Dropdown.Popover>
        </Dropdown>
    );

    const settingsMenu = (
        <UIMenuList isCollapsed={isCollapsed} selectedVariant="surface" className={styles.footer_menu}>
            <UIMenuButton
                label="설정"
                startItem={{ icon: ICONS.settings }}
                aria-haspopup="dialog"
                data-action="open-settings"
                onClick={() => {
                    onOpenSettings();
                    // only UIMenuPanel.Content closes the drawer by itself
                    if(isMobile == true) {
                        close();
                    }
                }}
            />
        </UIMenuList>
    );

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
                    label={collapsed && tabCounts.proposals > 0 ? `자료 (볼 것 ${tabCounts.proposals}개)` : "자료"}
                    startItem={{ icon: ICONS.proposals }}
                    isSelected={activeTab === "proposals"}
                    data-tab="proposals"
                    className={collapsed && tabCounts.proposals > 0 ? styles.pending_dot : undefined}
                    endItem={tabCounts.proposals > 0
                        ? {
                            node: (
                                <span className={styles.row_end}>
                                    <span className={`${styles.pending_pill} tabular`} aria-label={`볼 것 ${tabCounts.proposals}개`}>{tabCounts.proposals}</span>
                                </span>
                            ),
                        }
                        : undefined}
                    onClick={() => onSelectTab("proposals")}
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

                {collapsed == true && (
                    <UIMenuPopover
                        label={selectedProject === "all" ? "프로젝트" : `프로젝트: ${selectedProject}`}
                        startItem={{ icon: ICONS.folder }}
                        // "all" is no selection, so the icon does not look like a second current page
                        isSelected={selectedProject !== "all"}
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
                        {settingsMenu}
                        {themeMenu}
                    </div>
                )}
            >
                <div className={styles.footer_stack}>
                    {firstSecret != null && (
                        <Card className={styles.secret_card} data-secret-banner="true">
                            <div className={styles.secret_head}>
                                <Icon icon={ICONS.key} width={14} height={14} />
                                <span>비밀 입력 대기 {pendingSecrets.length}건</span>
                            </div>
                            <div className={styles.secret_meta}>
                                <strong>{firstSecret.projectName}</strong>
                                <div>
                                    <code className={styles.inline_code}>{firstSecret.file}</code> · {firstSecret.multiline ? secretValueName(firstSecret) : <code>{firstSecret.key}</code>}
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

                    <div className={styles.activity_row}>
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

                    <div className={styles.theme_row}>
                        <span id="theme-label">화면 테마</span>
                        <ToggleButtonGroup
                            aria-labelledby="theme-label"
                            selectionMode="single"
                            disallowEmptySelection
                            isDetached
                            className={styles.theme_switch}
                            selectedKeys={[themePreference]}
                            onSelectionChange={(keys) => {
                                const [picked] = keys;
                                onChangeTheme(picked as ThemePreference);
                            }}
                        >
                            <ToggleButton id="light" isIconOnly size="sm" variant="ghost" aria-label={THEME_LABELS.light}>
                                <Icon icon={THEME_ICONS.light} width={15} height={15} />
                            </ToggleButton>
                            <ToggleButton id="dark" isIconOnly size="sm" variant="ghost" aria-label={THEME_LABELS.dark}>
                                <Icon icon={THEME_ICONS.dark} width={15} height={15} />
                            </ToggleButton>
                            <ToggleButton id="system" isIconOnly size="sm" variant="ghost" aria-label={THEME_LABELS.system}>
                                <Icon icon={THEME_ICONS.system} width={15} height={15} />
                            </ToggleButton>
                        </ToggleButtonGroup>
                    </div>

                    {settingsMenu}
                </div>
            </UIMenuPanel.Footer>
        </UIMenuPanel>
    );
}

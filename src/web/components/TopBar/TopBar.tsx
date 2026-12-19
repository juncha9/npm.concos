import { Icon } from "@iconify/react";
import { UICommon, UIFilterChip, useUIMenuPanel, type UIFilterChipOption } from "@akms/ui-kit";
import { Button, Input } from "@heroui/react";
import { TAB_TITLES } from "@/_defs/labels";
import type { TabKey } from "@/_defs/types";
import { ICONS } from "@/_libs/icons";
import styles from "./TopBar.module.scss";

interface TopBarProps {
    selectedProject: string;
    activeTab: TabKey;
    searchQuery: string;
    onSearchChange: (value: string) => void;
    showNewTaskForm: boolean;
    onWakeAll: () => void;
    onToggleNewTask: () => void;
    onFocusCompose: () => void;
    onRefreshSettings: () => void;
    // Inline metrics
    agentMetrics: {
        working: number;
        blocked: number;
        waiting: number;
        unread: number;
        ended: number;
        flagged: number;
    };
    taskMetrics: { open: number; waiting: number; done: number };
    messageMetrics: { visible: number; unread: number };
    settingsMetrics: { version: string; pid?: number; workspaceCount: number; shimActive: boolean };
    moduleFlags: { docs: boolean; secrets: boolean } | null;
    agentStatusFilter: string | null;
    agentStatusOptions: UIFilterChipOption[];
    onAgentStatusChange: (value: string | null) => void;
    messageKindFilter: string | null;
    messageKindOptions: UIFilterChipOption[];
    onMessageKindChange: (value: string | null) => void;
    onRetireFlagged: () => void;
    onClearEnded: () => void;
    onDeleteRead: () => void;
    onTidyNotices: () => void;
    errorMessage: string | null;
    onDismissError: () => void;
    roomWarnings: string[];
    isOverlapDanger: boolean;
}

export function TopBar({
    selectedProject,
    activeTab,
    searchQuery,
    onSearchChange,
    showNewTaskForm,
    onWakeAll,
    onToggleNewTask,
    onFocusCompose,
    onRefreshSettings,
    agentMetrics,
    taskMetrics,
    messageMetrics,
    settingsMetrics,
    moduleFlags,
    agentStatusFilter,
    agentStatusOptions,
    onAgentStatusChange,
    messageKindFilter,
    messageKindOptions,
    onMessageKindChange,
    onRetireFlagged,
    onClearEnded,
    onDeleteRead,
    onTidyNotices,
    errorMessage,
    onDismissError,
    roomWarnings,
    isOverlapDanger,
}: TopBarProps) {
    const { toggle } = useUIMenuPanel();
    const isMobile = UICommon.useIsMobile();
    const scopeLabel = selectedProject === "all" ? "전체 프로젝트" : selectedProject;

    return (
        <div className={styles.top_bar}>
            <header className={styles.header_row}>
                <div className={styles.crumb_wrap}>
                    {isMobile && (
                        <Button
                            variant="ghost"
                            size="sm"
                            isIconOnly
                            aria-label="메뉴 열기"
                            onPress={toggle}
                        >
                            <Icon icon={ICONS.menu} width={18} height={18} />
                        </Button>
                    )}
                    <div className={styles.crumb}>
                        <span className={styles.crumb_muted}>{scopeLabel}</span>
                        <span className={styles.crumb_sep}>/</span>
                        <span>{TAB_TITLES[activeTab]}</span>
                    </div>
                </div>

                <div className={styles.actions_row}>
                    <Input
                        type="search"
                        value={searchQuery}
                        onChange={(e) => onSearchChange(e.target.value)}
                        placeholder="이름, 작업, 메시지 검색"
                        aria-label="검색"
                        className={styles.search_input}
                    />
                    {activeTab === "agents" && (
                        <Button variant="primary" size="sm" onPress={onWakeAll}>
                            <Icon icon={ICONS.bell} width={14} height={14} />
                            모두 깨우기
                        </Button>
                    )}
                    {activeTab === "tasks" && (
                        <Button variant="primary" size="sm" onPress={onToggleNewTask}>
                            <Icon icon={showNewTaskForm ? ICONS.x : ICONS.plus} width={14} height={14} />
                            {showNewTaskForm ? "닫기" : "새 작업"}
                        </Button>
                    )}
                    {activeTab === "messages" && (
                        <Button variant="primary" size="sm" onPress={onFocusCompose}>
                            <Icon icon={ICONS.plus} width={14} height={14} />
                            메시지 작성
                        </Button>
                    )}
                    {activeTab === "settings" && (
                        <Button variant="secondary" size="sm" onPress={onRefreshSettings}>
                            <Icon icon={ICONS.refresh} width={14} height={14} />
                            새로고침
                        </Button>
                    )}
                </div>
            </header>

            <div className={styles.metrics_strip}>
                {activeTab === "agents" && (
                    <>
                        <span className={styles.metric}>작업 중 <b className={styles.ok}>{agentMetrics.working}</b></span>
                        <span className={styles.metric}>막힘 <b className={agentMetrics.blocked > 0 ? styles.err : ""}>{agentMetrics.blocked}</b></span>
                        <span className={styles.metric}>대기 중 <b>{agentMetrics.waiting}</b></span>
                        <span className={styles.metric}>미확인 <b className={agentMetrics.unread > 0 ? styles.warn : ""}>{agentMetrics.unread}</b></span>
                        <span className={styles.metric}>종료 <b>{agentMetrics.ended}</b></span>

                        <div className={styles.metrics_right}>
                            {moduleFlags && (
                                <>
                                    <span className={styles.chip}>Docs {moduleFlags.docs ? "ON" : "OFF"}</span>
                                    <span className={styles.chip}>Secrets {moduleFlags.secrets ? "ON" : "OFF"}</span>
                                </>
                            )}
                            <UIFilterChip
                                label="상태"
                                options={agentStatusOptions}
                                value={agentStatusFilter}
                                onChange={onAgentStatusChange}
                            />
                            {agentMetrics.flagged > 0 && (
                                <Button variant="secondary" size="sm" onPress={onRetireFlagged}>
                                    문제 카드 정리 ({agentMetrics.flagged})
                                </Button>
                            )}
                            {agentMetrics.ended > 0 && (
                                <Button variant="secondary" size="sm" onPress={onClearEnded}>
                                    종료 정리 ({agentMetrics.ended})
                                </Button>
                            )}
                        </div>
                    </>
                )}

                {activeTab === "tasks" && (
                    <>
                        <span className={styles.metric}>진행 중 <b className={styles.ok}>{taskMetrics.open}</b></span>
                        <span className={styles.metric}>대기 중 <b className={taskMetrics.waiting > 0 ? styles.warn : ""}>{taskMetrics.waiting}</b></span>
                        <span className={styles.metric}>완료 <b>{taskMetrics.done}</b></span>
                        <div className={styles.metrics_right}>
                            <span className={styles.hint}>카드를 끌어 상태를 변경하거나 버튼으로 이동할 수 있습니다.</span>
                        </div>
                    </>
                )}

                {activeTab === "messages" && (
                    <>
                        <span className={styles.metric}>표시 메시지 <b>{messageMetrics.visible}</b></span>
                        <span className={styles.metric}>미확인 <b className={messageMetrics.unread > 0 ? styles.warn : ""}>{messageMetrics.unread}</b></span>
                        <div className={styles.metrics_right}>
                            <UIFilterChip
                                label="종류"
                                options={messageKindOptions}
                                value={messageKindFilter}
                                onChange={onMessageKindChange}
                            />
                            <Button variant="secondary" size="sm" onPress={onDeleteRead}>읽은 메시지 정리</Button>
                            <Button variant="secondary" size="sm" onPress={onTidyNotices}>공지 정리 요청</Button>
                        </div>
                    </>
                )}

                {activeTab === "settings" && (
                    <>
                        <span className={styles.metric}>버전 <b>v{settingsMetrics.version}</b></span>
                        <span className={styles.metric}>PID <b>{settingsMetrics.pid ?? "-"}</b></span>
                        <span className={styles.metric}>워크스페이스 <b>{settingsMetrics.workspaceCount}</b></span>
                        <div className={styles.metrics_right}>
                            {moduleFlags && (
                                <>
                                    <span className={styles.chip}>Docs {moduleFlags.docs ? "ON" : "OFF"}</span>
                                    <span className={styles.chip}>Secrets {moduleFlags.secrets ? "ON" : "OFF"}</span>
                                </>
                            )}
                            <span className={styles.chip}>{settingsMetrics.shimActive ? "Rust 심 활성" : "Node.js 폴백"}</span>
                        </div>
                    </>
                )}
            </div>

            {errorMessage && (
                <div className={`${styles.banner} ${styles.banner_error}`} role="alert">
                    <Icon icon={ICONS.alert} width={15} height={15} />
                    <span className={styles.banner_text}>{errorMessage}</span>
                    <Button variant="ghost" size="sm" isIconOnly aria-label="오류 닫기" onPress={onDismissError}>
                        <Icon icon={ICONS.x} width={15} height={15} />
                    </Button>
                </div>
            )}

            {roomWarnings.length > 0 && (
                <div className={`${styles.banner} ${isOverlapDanger ? styles.banner_error : styles.banner_warn}`}>
                    <Icon icon={ICONS.alert} width={15} height={15} />
                    <span className={styles.banner_text}>
                        <strong>주의</strong> {roomWarnings.join(" ")}
                    </span>
                </div>
            )}
        </div>
    );
}

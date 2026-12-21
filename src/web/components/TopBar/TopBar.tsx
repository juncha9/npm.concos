import { useEffect, useRef } from "react";
import { Icon } from "@iconify/react";
import { UICommon, UIFilterChip, useUIMenuPanel, type UIFilterChipOption } from "@akms/ui-kit";
import { Alert, Button, Chip, Input } from "@heroui/react";
import { TAB_TITLES } from "@/_defs/labels";
import type { AgentSummary, AgentsViewMode, MessageSummary, TabKey } from "@/_defs/types";
import { ICONS } from "@/_libs/icons";
import { ActionConfirmPopover } from "@/components/ActionConfirmPopover/ActionConfirmPopover";
import { MessageTicker } from "@/components/MessageTicker/MessageTicker";
import { HelpPopover } from "@/components/StatusTag/StatusTag";
import styles from "./TopBar.module.scss";

const SEARCH_PLACEHOLDERS: Record<TabKey, string> = {
    agents: "에이전트 이름, 역할, 작업 검색",
    tasks: "작업 번호, 제목, 대기 사유 검색",
    messages: "메시지 내용, 보낸 이 검색",
    paths: "프로젝트, 경로 검색",
    settings: "클라이언트 이름 검색",
};

interface TopBarProps {
    selectedProject: string;
    activeTab: TabKey;
    /** null until the room is loaded. Shown here only while the left menu is folded or a drawer. */
    messages: MessageSummary[] | null;
    onOpenMessage: (messageId: number) => void;
    searchQuery: string;
    onSearchChange: (value: string) => void;
    hasInspector: boolean;
    inspectorOpen: boolean;
    onOpenInspector: () => void;
    showNewTaskForm: boolean;
    agentsViewMode: AgentsViewMode;
    onAgentsViewModeChange: (mode: AgentsViewMode) => void;
    wakingAll: boolean;
    onWakeAll: () => void;
    onToggleNewTask: () => void;
    onRefreshSettings: () => void;
    // Inline metrics
    agentMetrics: {
        working: number;
        blocked: number;
        waiting: number;
        unread: number;
        ended: number;
        flagged: number;
        liveTotal: number;
    };
    flaggedAgents: AgentSummary[];
    endedAgents: AgentSummary[];
    taskMetrics: { open: number; waiting: number; done: number };
    messageMetrics: { visible: number; unread: number; total: number };
    settingsMetrics: { version: string; pid?: number; shimActive: boolean };
    pathMetrics: { projects: number; docsFolders: number };
    moduleFlags: { docs: boolean; secrets: boolean } | null;
    agentStatusFilter: string | null;
    agentStatusOptions: UIFilterChipOption[];
    onAgentStatusChange: (value: string | null) => void;
    messageKindFilter: string | null;
    messageKindOptions: UIFilterChipOption[];
    onMessageKindChange: (value: string | null) => void;
    onRetireFlagged: () => Promise<void>;
    onClearEnded: () => Promise<void>;
    onDeleteRead: () => Promise<void>;
    errorMessage: string | null;
    onDismissError: () => void;
    roomWarnings: string[];
    isOverlapDanger: boolean;
}

export function TopBar({
    selectedProject,
    activeTab,
    messages,
    onOpenMessage,
    searchQuery,
    onSearchChange,
    hasInspector,
    inspectorOpen,
    onOpenInspector,
    showNewTaskForm,
    agentsViewMode,
    onAgentsViewModeChange,
    wakingAll,
    onWakeAll,
    onToggleNewTask,
    onRefreshSettings,
    agentMetrics,
    flaggedAgents,
    endedAgents,
    taskMetrics,
    messageMetrics,
    settingsMetrics,
    pathMetrics,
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
    errorMessage,
    onDismissError,
    roomWarnings,
    isOverlapDanger,
}: TopBarProps) {
    const { toggle, collapsed } = useUIMenuPanel();
    const isMobile = UICommon.useIsMobile();
    const barRef = useRef<HTMLDivElement>(null);

    // a warning or error banner makes the bar taller; what sticks below it reads the height
    useEffect(() => {
        const bar = barRef.current;
        if(bar == null) {
            return;
        }
        const observer = new ResizeObserver(() => {
            document.documentElement.style.setProperty("--top-bar-height", `${bar.offsetHeight}px`);
        });
        observer.observe(bar);
        return () => observer.disconnect();
    }, []);

    const scopeLabel = selectedProject === "all" ? "전체 프로젝트" : selectedProject;

    const searchInput = (
        <Input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={SEARCH_PLACEHOLDERS[activeTab]}
            aria-label={SEARCH_PLACEHOLDERS[activeTab]}
            className={styles.search_input}
        />
    );

    return (
        <div ref={barRef} className={styles.top_bar}>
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
                        <span className={styles.crumb_sep} aria-hidden="true">/</span>
                        <h1 className={styles.crumb_title}>{TAB_TITLES[activeTab]}</h1>
                    </div>
                </div>

                <div className={styles.actions_row}>
                    {activeTab === "agents" && (
                        <>
                            <div className={styles.view_switch} role="group" aria-label="에이전트 보기 방식">
                                <button
                                    type="button"
                                    className={`${styles.view_btn} ${agentsViewMode === "list" ? styles.view_btn_active : ""}`}
                                    aria-pressed={agentsViewMode === "list"}
                                    data-agents-view="list"
                                    onClick={() => onAgentsViewModeChange("list")}
                                >
                                    <Icon icon={ICONS.list} width={14} height={14} />
                                    목록
                                </button>
                                <button
                                    type="button"
                                    className={`${styles.view_btn} ${agentsViewMode === "graph" ? styles.view_btn_active : ""}`}
                                    aria-pressed={agentsViewMode === "graph"}
                                    data-agents-view="graph"
                                    onClick={() => onAgentsViewModeChange("graph")}
                                >
                                    <Icon icon={ICONS.network} width={14} height={14} />
                                    관계도
                                </button>
                            </div>
                            <Button
                                variant="primary"
                                size="sm"
                                isDisabled={agentMetrics.liveTotal === 0 || wakingAll}
                                onPress={onWakeAll}
                            >
                                <Icon icon={ICONS.bell} width={14} height={14} />
                                {wakingAll ? "요청 중" : "모두 깨우기"}
                            </Button>
                        </>
                    )}
                    {activeTab === "tasks" && (
                        <Button
                            variant={showNewTaskForm ? "secondary" : "primary"}
                            size="sm"
                            onPress={onToggleNewTask}
                        >
                            <Icon icon={showNewTaskForm ? ICONS.x : ICONS.plus} width={14} height={14} />
                            {showNewTaskForm ? "닫기" : "새 작업"}
                        </Button>
                    )}
                    {(activeTab === "settings" || activeTab === "paths") && (
                        <Button variant="secondary" size="sm" onPress={onRefreshSettings}>
                            <Icon icon={ICONS.refresh} width={14} height={14} />
                            새로고침
                        </Button>
                    )}
                    {hasInspector == true && inspectorOpen === false && (
                        <Button id="inspector-open" variant="secondary" size="sm" onPress={onOpenInspector}>
                            <Icon icon={ICONS.panelRight} width={14} height={14} />
                            상세 열기
                        </Button>
                    )}
                </div>
            </header>

            {/* the left menu holds the messages; with the menu folded or in a drawer they come here */}
            {(isMobile == true || collapsed == true) && (
                <MessageTicker messages={messages} onOpenMessage={onOpenMessage} layout="band" />
            )}

            <div className={styles.metrics_strip}>
                {activeTab === "agents" && (
                    <>
                        <span className={styles.metric}>작업 중 <b className={styles.ok}>{agentMetrics.working}</b></span>
                        <span className={styles.metric}>막힘 <b className={agentMetrics.blocked > 0 ? styles.err : ""}>{agentMetrics.blocked}</b></span>
                        <span className={styles.metric}>대기 중 <b>{agentMetrics.waiting}</b></span>
                        <span className={styles.metric}>미확인 <b className={agentMetrics.unread > 0 ? styles.warn : ""}>{agentMetrics.unread}</b></span>
                        <span className={styles.metric}>종료 <b>{agentMetrics.ended}</b></span>
                        {searchInput}
                        <div className={styles.metrics_right}>
                            <UIFilterChip
                                label="상태"
                                options={agentStatusOptions}
                                value={agentStatusFilter}
                                onChange={onAgentStatusChange}
                            />
                            {agentMetrics.flagged > 0 && (
                                <ActionConfirmPopover
                                    triggerLabel={`문제 카드 정리 (${agentMetrics.flagged})`}
                                    title="문제 카드 정리"
                                    description="연결 끊김·중복 등 점검이 필요한 에이전트 카드를 대기실에서 내립니다."
                                    items={flaggedAgents.map((agent) => ({
                                        id: agent.agent_id,
                                        title: agent.name,
                                        detail: (agent.issues ?? []).map((issue) => issue.kind).join(", "),
                                    }))}
                                    confirmLabel="정리"
                                    danger
                                    onConfirm={onRetireFlagged}
                                />
                            )}
                            {agentMetrics.ended > 0 && (
                                <ActionConfirmPopover
                                    triggerLabel={`종료 정리 (${agentMetrics.ended})`}
                                    title="종료 카드 정리"
                                    description="종료된 에이전트 카드를 대기실 기록에서 삭제합니다."
                                    items={endedAgents.map((agent) => ({
                                        id: agent.agent_id,
                                        title: agent.name,
                                        detail: agent.client,
                                        detailTone: "muted",
                                    }))}
                                    confirmLabel="정리"
                                    danger
                                    onConfirm={onClearEnded}
                                />
                            )}
                        </div>
                    </>
                )}

                {activeTab === "tasks" && (
                    <>
                        <span className={styles.metric}>진행 중 <b className={styles.ok}>{taskMetrics.open}</b></span>
                        <span className={styles.metric}>대기 중 <b className={taskMetrics.waiting > 0 ? styles.warn : ""}>{taskMetrics.waiting}</b></span>
                        <span className={styles.metric}>완료 <b>{taskMetrics.done}</b></span>
                        {searchInput}
                        <div className={styles.metrics_right}>
                            <HelpPopover topic="kanban" />
                        </div>
                    </>
                )}

                {activeTab === "messages" && (
                    <>
                        <span className={styles.metric}>표시 메시지 <b>{messageMetrics.visible}</b></span>
                        <span className={styles.metric}>미확인 <b className={messageMetrics.unread > 0 ? styles.warn : ""}>{messageMetrics.unread}</b></span>
                        {searchInput}
                        <div className={styles.metrics_right}>
                            <UIFilterChip
                                label="종류"
                                options={messageKindOptions}
                                value={messageKindFilter}
                                onChange={onMessageKindChange}
                            />
                            {messageMetrics.total > 0 && (
                                <ActionConfirmPopover
                                    triggerLabel="읽은 메시지 정리"
                                    title="읽은 메시지 정리"
                                    description="수신자가 모두 읽은 일반 메시지를 기록에서 삭제합니다."
                                    confirmLabel="정리"
                                    danger
                                    onConfirm={onDeleteRead}
                                />
                            )}
                        </div>
                    </>
                )}

                {activeTab === "paths" && (
                    <>
                        <span className={styles.metric}>프로젝트 <b>{pathMetrics.projects}</b></span>
                        <span className={styles.metric}>문서 폴더 <b>{pathMetrics.docsFolders}</b></span>
                        {searchInput}
                        <div className={styles.metrics_right}>
                            {moduleFlags && (
                                <>
                                    <Chip variant="soft" size="sm" color={moduleFlags.docs ? "success" : "default"}>
                                        Docs {moduleFlags.docs ? "ON" : "OFF"}
                                    </Chip>
                                    <Chip variant="soft" size="sm" color={moduleFlags.secrets ? "success" : "default"}>
                                        Secrets {moduleFlags.secrets ? "ON" : "OFF"}
                                    </Chip>
                                </>
                            )}
                        </div>
                    </>
                )}

                {activeTab === "settings" && (
                    <>
                        <span className={styles.metric}>버전 <b>v{settingsMetrics.version}</b></span>
                        <span className={styles.metric}>PID <b>{settingsMetrics.pid ?? "-"}</b></span>
                        {searchInput}
                        <div className={styles.metrics_right}>
                            {moduleFlags && (
                                <>
                                    <Chip variant="soft" size="sm" color={moduleFlags.docs ? "success" : "default"}>
                                        Docs {moduleFlags.docs ? "ON" : "OFF"}
                                    </Chip>
                                    <Chip variant="soft" size="sm" color={moduleFlags.secrets ? "success" : "default"}>
                                        Secrets {moduleFlags.secrets ? "ON" : "OFF"}
                                    </Chip>
                                </>
                            )}
                            <Chip variant="soft" size="sm" color={settingsMetrics.shimActive ? "success" : "default"}>
                                {settingsMetrics.shimActive ? "Rust 심 활성" : "Node.js 폴백"}
                            </Chip>
                        </div>
                    </>
                )}
            </div>

            {errorMessage && (
                <Alert status="danger" className={styles.banner} role="alert">
                    <Alert.Indicator />
                    <Alert.Content>
                        <Alert.Description className={styles.banner_text}>{errorMessage}</Alert.Description>
                    </Alert.Content>
                    <Button variant="ghost" size="sm" isIconOnly aria-label="오류 닫기" onPress={onDismissError}>
                        <Icon icon={ICONS.x} width={15} height={15} />
                    </Button>
                </Alert>
            )}

            {roomWarnings.length > 0 && (
                <Alert status={isOverlapDanger ? "danger" : "warning"} className={styles.banner}>
                    <Alert.Indicator />
                    <Alert.Content>
                        <Alert.Title>주의</Alert.Title>
                        <Alert.Description className={styles.banner_text}>{roomWarnings.join(" ")}</Alert.Description>
                    </Alert.Content>
                </Alert>
            )}
        </div>
    );
}

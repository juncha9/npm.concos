import type { ReactNode } from "react";
import { Icon } from "@iconify/react";
import { UICommon, UIFilterChip, useUIMenuPanel, type UIFilterChipOption } from "@akms/ui-kit";
import { Button, Chip, Input, Popover } from "@heroui/react";
import { AGENT_ISSUE_LABELS, RETIRABLE_ISSUES, TAB_TITLES } from "@/_defs/labels";
import type { AgentSummary, AgentsViewMode, MessageSummary, TabKey } from "@/_defs/types";
import { ICONS } from "@/_libs/icons";
import { ActionConfirmPopover } from "@/components/ActionConfirmPopover/ActionConfirmPopover";
import { MessageTicker } from "@/components/MessageTicker/MessageTicker";
import { HelpPopover } from "@/components/StatusTag/StatusTag";
import styles from "./TopBar.module.scss";

const SEARCH_PLACEHOLDERS: Record<Exclude<TabKey, "proposals">, string> = {
    agents: "에이전트 이름, 역할, 작업 검색",
    tasks: "작업 번호, 제목, 대기 사유 검색",
    messages: "메시지 내용, 보낸 이 검색",
    paths: "프로젝트, 경로 검색",
    settings: "클라이언트 이름 검색",
};

interface TopBarProps {
    selectedProject: string;
    activeTab: TabKey;
    /** Takes the title row in place of the page's name and buttons. */
    titleRow?: ReactNode;
    /** null until the room is loaded. */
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
    /** Agents of every project: waking reaches them all, whichever project is selected. */
    roomAgentCount: number;
    onWakeAll: () => Promise<void>;
    onToggleNewTask: () => void;
    onRefreshSettings: () => void;
    // Inline metrics
    agentMetrics: {
        working: number;
        blocked: number;
        waiting: number;
        unread: number;
        ended: number;
        liveTotal: number;
    };
    retirableAgents: AgentSummary[];
    endedAgents: AgentSummary[];
    taskMetrics: { open: number; waiting: number; done: number };
    messageMetrics: { visible: number; unread: number; total: number };
    settingsMetrics: { registered: number; updatable: number };
    pathMetrics: { projects: number; docsFolders: number };
    moduleFlags: { docs: boolean; secrets: boolean } | null;
    agentStatusFilter: string | null;
    agentStatusOptions: UIFilterChipOption[];
    onAgentStatusChange: (value: string | null) => void;
    messageKindFilter: string | null;
    messageKindOptions: UIFilterChipOption[];
    onMessageKindChange: (value: string | null) => void;
    onRetireFlagged: (agentIds: string[]) => Promise<void>;
    onClearEnded: (agentIds: string[]) => Promise<void>;
    onDeleteRead: () => Promise<void>;
    connectionLost: boolean;
    /** The server's version when it changed after this page was loaded. */
    updatedVersion: string | null;
    errorMessage: string | null;
    onDismissError: () => void;
    roomWarnings: string[];
    isOverlapDanger: boolean;
}

export function TopBar({
    selectedProject,
    activeTab,
    titleRow,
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
    roomAgentCount,
    onWakeAll,
    onToggleNewTask,
    onRefreshSettings,
    agentMetrics,
    retirableAgents,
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
    connectionLost,
    updatedVersion,
    errorMessage,
    onDismissError,
    roomWarnings,
    isOverlapDanger,
}: TopBarProps) {
    const { toggle } = useUIMenuPanel();
    const isMobile = UICommon.useIsMobile();

    const scopeLabel = selectedProject === "all" ? "전체 프로젝트" : selectedProject;

    // the proposals page is a short list in groups that carry their own counts
    const searchInput = activeTab !== "proposals" && (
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
                    {titleRow == null && (
                        <div className={styles.crumb}>
                            <span className={styles.crumb_muted}>{scopeLabel}</span>
                            <span className={styles.crumb_sep} aria-hidden="true">/</span>
                            <h1 className={styles.crumb_title}>{TAB_TITLES[activeTab]}</h1>
                        </div>
                    )}
                </div>
                {titleRow}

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
                                <button
                                    type="button"
                                    className={`${styles.view_btn} ${agentsViewMode === "game" ? styles.view_btn_active : ""}`}
                                    aria-pressed={agentsViewMode === "game"}
                                    data-agents-view="game"
                                    onClick={() => onAgentsViewModeChange("game")}
                                >
                                    <Icon icon={ICONS.gamepad} width={14} height={14} />
                                    게임
                                </button>
                            </div>
                            <ActionConfirmPopover
                                triggerLabel={wakingAll ? "요청 중" : "모두 깨우기"}
                                triggerIcon={ICONS.bell}
                                isTriggerDisabled={roomAgentCount === 0 || wakingAll}
                                title="모두 깨우기"
                                description={`모든 프로젝트의 에이전트 ${roomAgentCount}개에 현재 상태를 알려 달라는 메시지를 보냅니다. 쉬고 있던 에이전트도 깨어나며, 보낸 뒤에는 취소할 수 없습니다.`}
                                confirmLabel="깨우기"
                                danger={false}
                                onConfirm={onWakeAll}
                            />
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
                        <Button
                            id="inspector-open"
                            variant="secondary"
                            size="sm"
                            isIconOnly={isMobile}
                            aria-label="상세 열기"
                            onPress={onOpenInspector}
                        >
                            <Icon icon={ICONS.panelRight} width={14} height={14} />
                            {isMobile == false && "상세 열기"}
                        </Button>
                    )}
                </div>
            </header>

            <MessageTicker messages={messages} onOpenMessage={onOpenMessage} />

            {activeTab !== "proposals" && <div className={styles.metrics_strip}>
                {activeTab === "agents" && (
                    <>
                        <div className={styles.metrics_left}>
                            <span className={styles.metric}>작업 중 <b className={styles.ok}>{agentMetrics.working}</b></span>
                            <span className={styles.metric}>막힘 <b className={agentMetrics.blocked > 0 ? styles.err : ""}>{agentMetrics.blocked}</b></span>
                            <span className={styles.metric}>대기 중 <b>{agentMetrics.waiting}</b></span>
                            <span className={styles.metric}>안 읽은 메시지 <b className={agentMetrics.unread > 0 ? styles.warn : ""}>{agentMetrics.unread}</b></span>
                            <span className={styles.metric}>종료 <b>{agentMetrics.ended}</b></span>
                        </div>
                        {searchInput}
                        <div className={styles.metrics_right}>
                            <UIFilterChip
                                label="상태"
                                options={agentStatusOptions}
                                value={agentStatusFilter}
                                onChange={onAgentStatusChange}
                            />
                            {retirableAgents.length > 0 && (
                                <ActionConfirmPopover
                                    triggerLabel={`문제 카드 정리 (${retirableAgents.length})`}
                                    title="문제 카드 정리"
                                    description="아래 카드를 대기실에서 내립니다."
                                    items={retirableAgents.map((agent) => ({
                                        id: agent.agent_id,
                                        title: agent.name,
                                        detail: (agent.issues ?? [])
                                            .filter((issue) => RETIRABLE_ISSUES.has(issue.kind))
                                            .map((issue) => AGENT_ISSUE_LABELS[issue.kind])
                                            .join(", "),
                                    }))}
                                    confirmLabel="정리"
                                    danger
                                    onConfirm={() => onRetireFlagged(retirableAgents.map((agent) => agent.agent_id))}
                                />
                            )}
                            {agentMetrics.ended > 0 && (
                                <ActionConfirmPopover
                                    triggerLabel={`종료 정리 (${agentMetrics.ended})`}
                                    title="종료 카드 정리"
                                    description="아래 카드를 대기실 기록에서 삭제합니다."
                                    items={endedAgents.map((agent) => ({
                                        id: agent.agent_id,
                                        title: agent.name,
                                        detail: agent.client,
                                        detailTone: "muted",
                                    }))}
                                    confirmLabel="정리"
                                    danger
                                    onConfirm={() => onClearEnded(endedAgents.map((agent) => agent.agent_id))}
                                />
                            )}
                        </div>
                    </>
                )}

                {activeTab === "tasks" && (
                    <>
                        <div className={styles.metrics_left}>
                            <span className={styles.metric}>진행 중 <b className={styles.ok}>{taskMetrics.open}</b></span>
                            <span className={styles.metric}>대기 중 <b className={taskMetrics.waiting > 0 ? styles.warn : ""}>{taskMetrics.waiting}</b></span>
                            <span className={styles.metric}>완료 <b>{taskMetrics.done}</b></span>
                        </div>
                        {searchInput}
                        <div className={styles.metrics_right}>
                            <HelpPopover topic="kanban" />
                        </div>
                    </>
                )}

                {activeTab === "messages" && (
                    <>
                        <div className={styles.metrics_left}>
                            <span className={styles.metric}>메시지 <b>{messageMetrics.visible}</b></span>
                            <span className={styles.metric}>내가 안 읽음 <b className={messageMetrics.unread > 0 ? styles.warn : ""}>{messageMetrics.unread}</b></span>
                        </div>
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
                                    description="모든 프로젝트에서, 받은 에이전트가 모두 읽은 메시지를 삭제합니다."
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
                        <div className={styles.metrics_left}>
                            <span className={styles.metric}>프로젝트 <b>{pathMetrics.projects}</b></span>
                            <span className={styles.metric}>문서 폴더 <b>{pathMetrics.docsFolders}</b></span>
                        </div>
                        {searchInput}
                        <div className={styles.metrics_right}>
                            {/* on is the normal state; the settings page has the switches */}
                            {moduleFlags?.docs === false && <Chip variant="soft" size="sm" color="warning">문서 모듈 꺼짐</Chip>}
                            {moduleFlags?.secrets === false && <Chip variant="soft" size="sm" color="warning">비밀 관리 모듈 꺼짐</Chip>}
                        </div>
                    </>
                )}

                {activeTab === "settings" && (
                    <>
                        <div className={styles.metrics_left}>
                            <span className={styles.metric}>등록된 클라이언트 <b>{settingsMetrics.registered}</b></span>
                            <span className={styles.metric}>업데이트 가능 <b className={settingsMetrics.updatable > 0 ? styles.warn : ""}>{settingsMetrics.updatable}</b></span>
                        </div>
                        {searchInput}
                        <div className={styles.metrics_right} />
                    </>
                )}
            </div>}

            {connectionLost && (
                <div className={`${styles.banner} ${styles.banner_warning}`} role="status">
                    <Icon icon={ICONS.alert} width={14} height={14} className={styles.banner_icon} />
                    <span className={styles.banner_text}>
                        서버와 연결이 끊겨 마지막으로 받은 내용을 보여 줍니다. 다시 연결되지 않으면 터미널에서 concos web을 실행해 주세요.
                    </span>
                </div>
            )}

            {updatedVersion != null && connectionLost === false && (
                <div className={`${styles.banner} ${styles.banner_warning}`} role="status">
                    <Icon icon={ICONS.alert} width={14} height={14} className={styles.banner_icon} />
                    <span className={styles.banner_text}>
                        concos가 v{updatedVersion}(으)로 바뀌었습니다. 새로고침하면 새 화면이 나옵니다.
                    </span>
                    <Button variant="ghost" size="sm" className={styles.banner_btn} onPress={() => window.location.reload()}>새로고침</Button>
                </div>
            )}

            {errorMessage && (
                <div className={`${styles.banner} ${styles.banner_danger}`} role="alert">
                    <Icon icon={ICONS.alert} width={14} height={14} className={styles.banner_icon} />
                    <span className={styles.banner_text}>{errorMessage}</span>
                    <Button variant="ghost" size="sm" isIconOnly aria-label="오류 닫기" className={styles.banner_btn} onPress={onDismissError}>
                        <Icon icon={ICONS.x} width={14} height={14} />
                    </Button>
                </div>
            )}

            {roomWarnings.length > 0 && (
                <div className={`${styles.banner} ${isOverlapDanger ? styles.banner_danger : styles.banner_warning}`} data-room-warning="true">
                    <Icon icon={ICONS.alert} width={14} height={14} className={styles.banner_icon} />
                    <span className={styles.banner_text}>{roomWarnings[0]}</span>
                    {roomWarnings.length > 1 && (
                        <Popover>
                            <Button variant="ghost" size="sm" className={styles.banner_btn}>외 {roomWarnings.length - 1}건</Button>
                            <Popover.Content placement="bottom end">
                                <Popover.Dialog className={styles.warning_dialog}>
                                    <strong>확인할 것 {roomWarnings.length}건</strong>
                                    <ul>
                                        {roomWarnings.map((warning) => <li key={warning}>{warning}</li>)}
                                    </ul>
                                </Popover.Dialog>
                            </Popover.Content>
                        </Popover>
                    )}
                </div>
            )}
        </div>
    );
}

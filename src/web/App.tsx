import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { UIMenuPanel, type UIFilterChipOption } from "@akms/ui-kit";
import { Toast, toast } from "@heroui/react";
import { ACTION_LABELS, RETIRABLE_ISSUES, TASK_STATUS_LABELS } from "@/_defs/labels";
import type {
    AgentDetail,
    AgentsViewMode,
    ClientStatusItem,
    ConfirmModalState,
    DocsFolderCheckResult,
    DoneTaskPage,
    FileSelection,
    InspectorMode,
    MessageSummary,
    OverviewData,
    PendingSecretItem,
    PreviewModalState,
    ProposalDraft,
    ProposalList,
    RuntimeInfo,
    ServerInfo,
    TabKey,
    TaskDetail,
    TaskStatus,
    TaskSummary,
    ThemePreference,
    WaitingModalState,
    WorkspacesResponse,
    WsStatus,
} from "@/_defs/types";
import { markEnded } from "@/_libs/agents";
import { ApiError, apiRequest } from "@/_libs/api";
import { describeFailure } from "@/_libs/failures";
import { projectName } from "@/_libs/format";
import { describeMessageText, showMessage } from "@/_libs/messages";
import { applyThemePreference, loadThemePreference, saveThemePreference } from "@/_libs/theme";
import { AgentsTable } from "@/components/AgentsTable/AgentsTable";
import { InspectorPane } from "@/components/InspectorPane/InspectorPane";
import type { TaskRecordKind } from "@/components/InspectorPane/TaskDetails";
import { LeftRail, type ProjectRailItem } from "@/components/LeftRail/LeftRail";
import { MessagesPanel } from "@/components/MessagesPanel/MessagesPanel";
import { AppModals } from "@/components/Modals/AppModals";
import { ProposalHeader } from "@/components/ProposalsPanel/ProposalHeader";
import { isWaitingForUser, ProposalsList } from "@/components/ProposalsPanel/ProposalsList";
import { ProposalView } from "@/components/ProposalsPanel/ProposalView";
import { useOpenProposal } from "@/components/ProposalsPanel/useOpenProposal";
import { ResizableInspector } from "@/components/ResizableInspector/ResizableInspector";
import { PathsPanel } from "@/components/PathsPanel/PathsPanel";
import { SettingsPanel } from "@/components/SettingsPanel/SettingsPanel";
import { TasksKanban } from "@/components/TasksKanban/TasksKanban";
import { TopBar } from "@/components/TopBar/TopBar";
import styles from "./App.module.scss";

const AgentsGraph = lazy(() => import("@/components/AgentsGraph/AgentsGraph"));
const AgentsGame = lazy(() => import("@/components/AgentsGame/AgentsGame"));

/** Tabs that show settings and workspace data, reloaded while one of them is open. */
const SETTINGS_DATA_TABS: TabKey[] = ["paths", "settings"];

/** Tabs whose items can be inspected in the right-hand InspectorPane. */
const INSPECTOR_TABS: TabKey[] = ["agents", "tasks", "messages"];

const COMPACT_WORKSPACE_QUERY = "(max-width: 1180px)";

/** Entries of each record the task detail shows at first, and how many more each press adds. */
const TASK_RECORD_FIRST = { progress: 3, work: 8 };
const TASK_RECORD_STEP = 10;

/** An item the inspector can show. */
type InspectorTarget =
    | { mode: "agent"; id: string }
    | { mode: "task"; id: number }
    | { mode: "message"; id: number }
    | { mode: "file"; file: FileSelection };

interface OlderDoneTasks {
    key: string;
    tasks: TaskSummary[];
    hasMore: boolean;
}

async function fetchAgentDetail(agentId: string): Promise<AgentDetail | null> {
    try {
        const detail = await apiRequest<AgentDetail>(`/api/agents/${encodeURIComponent(agentId)}`);
        return {
            ...detail,
            agent: markEnded(detail.agent),
            pending: detail.pending.map((item) => ({ ...item, preview: describeMessageText(item.preview) })),
        };
    }
    catch {
        return null;
    }
}

function fetchTaskDetail(taskId: number, limits: typeof TASK_RECORD_FIRST): Promise<TaskDetail> {
    return apiRequest<TaskDetail>(`/api/tasks/${taskId}?progressLimit=${limits.progress}&workLimit=${limits.work}`);
}

/** The width of the scrollbar's column, 0 where scrollbars overlay: page-padding takes it off the right side. */
function measurePageGutter(element: HTMLDivElement) {
    const observer = new ResizeObserver(() => {
        element.style.setProperty("--page-gutter", `${element.offsetWidth - element.clientWidth}px`);
    });
    observer.observe(element);
    return () => observer.disconnect();
}

export function App() {
    const [railCollapsed, setRailCollapsed] = useState<boolean>(() => {
        return window.localStorage.getItem("concos-rail-collapsed") === "true";
    });
    const [themePreference, setThemePreference] = useState<ThemePreference>(() => loadThemePreference());
    const [activeTab, setActiveTab] = useState<TabKey>("agents");
    const [selectedProject, setSelectedProject] = useState<string>("all");
    const [searchQuery, setSearchQuery] = useState<string>("");
    const [searchResults, setSearchResults] = useState<MessageSummary[] | null>(null);
    const taskFilterKey = `${selectedProject}\0${searchQuery.trim()}`;

    const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);
    // the version this page's own files came with
    const [pageVersion, setPageVersion] = useState<string | null>(null);
    const [overview, setOverview] = useState<OverviewData | null>(null);
    const [pendingSecrets, setPendingSecrets] = useState<PendingSecretItem[]>([]);
    const [clients, setClients] = useState<ClientStatusItem[] | null>(null);
    const [runtimeInfo, setRuntimeInfo] = useState<RuntimeInfo | null>(null);
    const [workspacesInfo, setWorkspacesInfo] = useState<WorkspacesResponse | null>(null);
    const [pathsRefreshCount, setPathsRefreshCount] = useState(0);

    const [agentStatusFilter, setAgentStatusFilter] = useState<string | null>(null);
    const [agentsViewMode, setAgentsViewMode] = useState<AgentsViewMode>(() => {
        const saved = window.localStorage.getItem("concos-agents-view");
        return saved === "graph" || saved === "game" ? saved : "list";
    });
    const [messageKindFilter, setMessageKindFilter] = useState<string | null>(null);
    const [showNewTaskForm, setShowNewTaskForm] = useState(false);

    const [proposalList, setProposalList] = useState<ProposalList | null>(null);
    const [proposalsFailure, setProposalsFailure] = useState<string | null>(null);
    // counts the loads of the list, for the open proposal to follow
    const [proposalsRevision, setProposalsRevision] = useState(0);
    const [openProposalId, setOpenProposalId] = useState<number | null>(null);
    const [proposalDrafts, setProposalDrafts] = useState<Record<string, ProposalDraft>>({});
    // the rail gives its width to an open proposal until the user unfolds it
    const [railOpenOnProposal, setRailOpenOnProposal] = useState(false);
    const openProposal = useOpenProposal(openProposalId, proposalsRevision);

    const [isCompactWorkspace, setIsCompactWorkspace] = useState<boolean>(() => {
        return window.matchMedia?.(COMPACT_WORKSPACE_QUERY).matches ?? false;
    });
    const [inspectorOpen, setInspectorOpen] = useState<boolean>(() => {
        if(window.matchMedia?.(COMPACT_WORKSPACE_QUERY).matches == true) {
            return false;
        }
        return window.localStorage.getItem("concos-inspector-open") !== "false";
    });
    const [inspectorMode, setInspectorMode] = useState<InspectorMode>("agent");
    const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
    const [agentDetail, setAgentDetail] = useState<AgentDetail | null>(null);
    const [selectedTaskId, setSelectedTaskId] = useState<number | null>(null);
    const [taskDetail, setTaskDetail] = useState<TaskDetail | null>(null);
    // done tasks past the ones the overview carries, for the project and search in `key`
    const [olderDone, setOlderDone] = useState<OlderDoneTasks | null>(null);
    const [selectedMessageId, setSelectedMessageId] = useState<number | null>(null);
    const [messageDetail, setMessageDetail] = useState<MessageSummary | null>(null);
    const [selectedFile, setSelectedFile] = useState<FileSelection | null>(null);
    /** The selected item could not be loaded, e.g. a message past its time. */
    const [detailMissing, setDetailMissing] = useState(false);
    // items left by following a link inside the inspector, the last one last
    const [inspectorTrail, setInspectorTrail] = useState<InspectorTarget[]>([]);

    const [secretModalOpen, setSecretModalOpen] = useState(false);
    const [waitingModal, setWaitingModal] = useState<WaitingModalState | null>(null);
    const [previewModal, setPreviewModal] = useState<PreviewModalState | null>(null);
    const [confirmModal, setConfirmModal] = useState<ConfirmModalState | null>(null);

    const [wsStatus, setWsStatus] = useState<WsStatus>("connecting");
    const [connectionLost, setConnectionLost] = useState(false);
    const [webUiClosed, setWebUiClosed] = useState(false);
    const [fetchError, setFetchError] = useState<string | null>(null);
    const [actionError, setActionError] = useState<string | null>(null);
    const [wakingAll, setWakingAll] = useState(false);

    const wsRef = useRef<WebSocket | null>(null);
    const refreshTimerRef = useRef<number | null>(null);
    const wakingAllRef = useRef(false);
    const webUiClosedRef = useRef(false);
    const taskLimitsRef = useRef(TASK_RECORD_FIRST);
    const activeTabRef = useRef<TabKey>("agents");
    // the page opens with an agent picked; after that only the user selects
    const autoPickRef = useRef(true);
    const inspectorRef = useRef<{ mode: InspectorMode; agentId: string | null; taskId: number | null; messageId: number | null }>({
        mode: "agent",
        agentId: null,
        taskId: null,
        messageId: null,
    });

    webUiClosedRef.current = webUiClosed;
    activeTabRef.current = activeTab;
    inspectorRef.current = {
        mode: inspectorMode,
        agentId: selectedAgentId,
        taskId: selectedTaskId,
        messageId: selectedMessageId,
    };

    const showToast = useCallback((message: string) => {
        toast.success(message);
    }, []);

    // Track compact workspace (<= 1180px) so Inspector switches to an overlay drawer cleanly
    useEffect(() => {
        const media = window.matchMedia?.(COMPACT_WORKSPACE_QUERY);
        if(!media) return;
        const onChange = () => {
            const compact = media.matches;
            setIsCompactWorkspace(compact);
            if(compact == true) {
                setInspectorOpen(false);
            }
            else {
                setInspectorOpen(window.localStorage.getItem("concos-inspector-open") !== "false");
            }
        };
        media.addEventListener("change", onChange);
        return () => media.removeEventListener("change", onChange);
    }, []);

    // Theme initialization & system listener
    useEffect(() => {
        applyThemePreference(themePreference);
        const media = window.matchMedia?.("(prefers-color-scheme: dark)");
        if(!media) return;
        const onChange = () => {
            if(themePreference === "system") {
                applyThemePreference("system");
            }
        };
        media.addEventListener("change", onChange);
        return () => media.removeEventListener("change", onChange);
    }, [themePreference]);

    const handleChangeTheme = useCallback((pref: ThemePreference) => {
        saveThemePreference(pref);
        setThemePreference(pref);
    }, []);

    const refreshPendingSecrets = useCallback(async () => {
        if(webUiClosedRef.current) return;
        try {
            const res = await apiRequest<{ items: PendingSecretItem[] }>("/api/secrets/pending");
            const items = res.items ?? [];
            setPendingSecrets(items);
            if(items.length === 0) {
                setSecretModalOpen(false);
            }
        }
        catch {
            // ignore transient poll failure
        }
    }, []);

    const refreshSettingsData = useCallback(async () => {
        if(webUiClosedRef.current) return;
        try {
            const [clientsRes, runtimeRes, workspacesRes] = await Promise.all([
                apiRequest<{ clients: ClientStatusItem[] }>("/api/clients"),
                apiRequest<RuntimeInfo>("/api/runtime"),
                apiRequest<WorkspacesResponse>("/api/workspaces").catch(() => null),
            ]);
            setClients(clientsRes.clients ?? []);
            setRuntimeInfo(runtimeRes);
            if(workspacesRes != null) {
                setWorkspacesInfo(workspacesRes);
            }
        }
        catch(err) {
            setFetchError(`설정을 불러오지 못했습니다. ${describeFailure(err)}`);
        }
    }, []);

    const refreshProposals = useCallback(async () => {
        if(webUiClosedRef.current) return;
        try {
            setProposalList(await apiRequest<ProposalList>("/api/proposals"));
            setProposalsFailure(null);
            setProposalsRevision((count) => count + 1);
        }
        catch(err) {
            setProposalsFailure(err instanceof ApiError && err.status === 404
                ? "실행 중인 concos 서버가 이전 버전입니다. 터미널에서 concos server restart를 실행해 주세요."
                : describeFailure(err));
        }
    }, []);

    const refreshData = useCallback(async () => {
        if(webUiClosedRef.current) return;
        try {
            const [srv, ov, sec, rt] = await Promise.all([
                apiRequest<ServerInfo>("/api/server"),
                apiRequest<OverviewData>("/api/overview?messageLimit=50")
                    .then((data) => ({ ...data, agents: (data.agents ?? []).map(markEnded), messages: (data.messages ?? []).map(showMessage) })),
                apiRequest<{ items: PendingSecretItem[] }>("/api/secrets/pending").catch(() => ({ items: [] })),
                apiRequest<RuntimeInfo>("/api/runtime").catch(() => null),
            ]);
            setFetchError(null);
            setServerInfo(srv);
            setPageVersion((known) => known ?? srv.version);
            setOverview(ov);
            const items = sec.items ?? [];
            setPendingSecrets(items);
            if(rt != null) {
                setRuntimeInfo(rt);
            }
            if(window.location.hash === "#secrets" && items.length > 0) {
                setSecretModalOpen(true);
            }

            // Refresh or auto-select right inspector
            const cur = inspectorRef.current;
            let nextAgentId = cur.agentId;
            if(autoPickRef.current && cur.mode === "agent" && !nextAgentId) {
                const live = (ov.agents ?? []).filter((a) => !a.ended && !a.human);
                if(live.length > 0) {
                    const pick = live.find((a) => a.blocker) ?? live.find((a) => a.status === "working") ?? live[0];
                    nextAgentId = pick.agent_id;
                    autoPickRef.current = false;
                    setSelectedAgentId(nextAgentId);
                }
            }
            if(cur.mode === "agent" && nextAgentId) {
                const detail = await fetchAgentDetail(nextAgentId);
                setAgentDetail(detail);
                setDetailMissing(detail == null);
            }
            else if(cur.mode === "task" && cur.taskId != null) {
                const detail = await fetchTaskDetail(cur.taskId, taskLimitsRef.current).catch(() => null);
                setTaskDetail(detail);
                setDetailMissing(detail == null);
            }
            else if(cur.mode === "message" && cur.messageId != null) {
                const detail = await apiRequest<MessageSummary>(`/api/messages/${cur.messageId}`).then(showMessage).catch(() => null);
                setMessageDetail(detail);
                setDetailMissing(detail == null);
            }

            if(SETTINGS_DATA_TABS.includes(activeTabRef.current)) {
                await refreshSettingsData();
            }
        }
        catch(err) {
            setFetchError(`상태를 불러오지 못했습니다. ${describeFailure(err)}`);
        }
    }, [refreshSettingsData]);

    const scheduleRefresh = useCallback(() => {
        if(refreshTimerRef.current != null || webUiClosedRef.current) return;
        refreshTimerRef.current = window.setTimeout(() => {
            refreshTimerRef.current = null;
            void refreshData();
        }, 150);
    }, [refreshData]);

    // Initial load + WebSocket subscription
    useEffect(() => {
        void refreshData();
        void refreshProposals();

        let disposed = false;
        let delayMs = 1000;
        let reconnectTimer: number | null = null;
        let lostTimer: number | null = null;
        let missedUpdates = false;

        const connect = () => {
            if(disposed || webUiClosedRef.current) {
                setWsStatus("disconnected");
                return;
            }
            const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
            const socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
            wsRef.current = socket;
            setWsStatus("connecting");

            socket.addEventListener("open", () => {
                delayMs = 1000;
                setWsStatus("connected");
                if(lostTimer != null) {
                    window.clearTimeout(lostTimer);
                    lostTimer = null;
                }
                setConnectionLost(false);
                if(missedUpdates) {
                    missedUpdates = false;
                    void refreshData();
                    void refreshProposals();
                }
            });

            socket.addEventListener("message", (event) => {
                try {
                    const payload = JSON.parse(String(event.data)) as { kind?: string };
                    if(payload?.kind === "secrets") {
                        void refreshPendingSecrets();
                        return;
                    }
                    if(payload?.kind === "proposals") {
                        void refreshProposals();
                        return;
                    }
                    if((payload?.kind === "workspaces" || payload?.kind === "settings") && SETTINGS_DATA_TABS.includes(activeTabRef.current)) {
                        void refreshSettingsData();
                    }
                }
                catch {
                    // fallback to full refresh
                }
                scheduleRefresh();
            });

            socket.addEventListener("close", () => {
                if(disposed || webUiClosedRef.current) {
                    setWsStatus("disconnected");
                    return;
                }
                setWsStatus("disconnected");
                missedUpdates = true;
                // a restart comes back within a few seconds
                if(lostTimer == null) {
                    lostTimer = window.setTimeout(() => setConnectionLost(webUiClosedRef.current == false), 3000);
                }
                const wait = delayMs;
                delayMs = Math.min(15_000, delayMs * 2);
                reconnectTimer = window.setTimeout(connect, wait);
            });
        };

        connect();
        return () => {
            disposed = true;
            if(reconnectTimer != null) window.clearTimeout(reconnectTimer);
            if(lostTimer != null) window.clearTimeout(lostTimer);
            if(refreshTimerRef.current != null) window.clearTimeout(refreshTimerRef.current);
            wsRef.current?.close();
        };
    }, [refreshData, refreshPendingSecrets, refreshProposals, refreshSettingsData, scheduleRefresh]);

    // Message server-side search debounce when on messages tab
    useEffect(() => {
        const trimmed = searchQuery.trim();
        if(activeTab !== "messages" || !trimmed) {
            setSearchResults(null);
            return;
        }
        const timer = window.setTimeout(async () => {
            try {
                const res = await apiRequest<{ messages: MessageSummary[] }>(`/api/messages/search?query=${encodeURIComponent(trimmed)}&limit=50`);
                setSearchResults((res.messages ?? []).map(showMessage));
            }
            catch(err) {
                setActionError(`검색하지 못했습니다. ${describeFailure(err)}`);
            }
        }, 180);
        return () => window.clearTimeout(timer);
    }, [activeTab, searchQuery]);

    // Derived project & scoped data
    const derived = useMemo(() => {
        const allAgents = (overview?.agents ?? []).filter((a) => !a.human);
        const allLive = allAgents.filter((a) => !a.ended);
        const allTasks = overview?.tasks ?? [];

        const projectMap = new Map<string, ProjectRailItem>();
        for(const agent of allAgents) {
            const name = projectName(agent.workspace_path);
            const entry = projectMap.get(name) ?? { name, liveCount: 0, blockedCount: 0 };
            if(!agent.ended) {
                entry.liveCount += 1;
                if(agent.blocker) entry.blockedCount += 1;
            }
            projectMap.set(name, entry);
        }
        for(const task of allTasks) {
            const name = projectName(task.workspace_path);
            if(!projectMap.has(name)) {
                projectMap.set(name, { name, liveCount: 0, blockedCount: 0 });
            }
        }
        const projects = [...projectMap.values()].sort((a, b) => {
            if(b.liveCount !== a.liveCount) return b.liveCount - a.liveCount;
            return a.name.localeCompare(b.name);
        });

        const matchesScope = (ws?: string) => selectedProject === "all" || projectName(ws) === selectedProject;
        const scopedAgentsAll = allAgents.filter((a) => matchesScope(a.workspace_path));
        const scopedLive = scopedAgentsAll.filter((a) => !a.ended);
        const scopedEnded = scopedAgentsAll.filter((a) => a.ended);
        const loadedTaskIds = new Set(allTasks.map((t) => t.id));
        const olderTasks = olderDone?.key === taskFilterKey ? olderDone.tasks.filter((t) => loadedTaskIds.has(t.id) === false) : [];
        const scopedTasks = allTasks.filter((t) => matchesScope(t.workspace_path));
        const scopedDoneCount = scopedTasks.filter((t) => t.status === "done").length;
        const doneTotal = overview?.done_task_counts
            ?.filter((entry) => matchesScope(entry.workspace_path ?? undefined))
            .reduce((sum, entry) => sum + entry.count, 0) ?? scopedDoneCount;

        const workingCount = scopedLive.filter((a) => a.status === "working" && !a.blocker).length;
        const waitingCount = scopedLive.filter((a) => a.status === "waiting" && !a.blocker).length;
        const blockedCount = scopedLive.filter((a) => Boolean(a.blocker)).length;
        const idleCount = scopedLive.filter((a) => a.status === "idle" && !a.blocker).length;
        const finishedCount = scopedLive.filter((a) => a.status === "finished" && !a.blocker).length;
        const retirableAgents = scopedLive.filter((a) => a.issues?.some((issue) => RETIRABLE_ISSUES.has(issue.kind)));

        const q = searchQuery.trim().toLowerCase();
        const agentCandidates = agentStatusFilter === "ended" ? scopedEnded : scopedLive;
        const visibleAgents = agentCandidates
            .filter((agent) => {
                if(agentStatusFilter && agentStatusFilter !== "ended") {
                    if(agentStatusFilter === "blocked" && !agent.blocker) return false;
                    if(agentStatusFilter === "idle" && !(agent.status === "idle" && !agent.blocker)) return false;
                    if(agentStatusFilter === "finished" && !(agent.status === "finished" && !agent.blocker)) return false;
                    if(agentStatusFilter !== "blocked" && agentStatusFilter !== "idle" && agentStatusFilter !== "finished" && (agent.status !== agentStatusFilter || agent.blocker)) return false;
                }
                if(q) {
                    const hay = [agent.name, agent.client, agent.role, agent.task, agent.next_step, agent.blocker, projectName(agent.workspace_path)]
                        .filter(Boolean).join(" ").toLowerCase();
                    if(!hay.includes(q)) return false;
                }
                return true;
            })
            // by name, not by status or time: a row keeps its place while its agent works
            .sort((a, b) => a.name.localeCompare(b.name, "ko", { numeric: true }));

        const visibleTasks = scopedTasks.filter((task) => {
            if(!q) return true;
            const hay = [`#${task.id}`, task.title, task.waiting_on, (task.on ?? []).join(" "), projectName(task.workspace_path)]
                .filter(Boolean).join(" ").toLowerCase();
            return hay.includes(q);
        });
        if(q) {
            // the server also matched their records, which the overview does not carry
            const titleMatched = new Set(visibleTasks.map((t) => t.id));
            const recordMatched = new Set(olderDone?.key === taskFilterKey ? olderDone.tasks.map((t) => t.id) : []);
            visibleTasks.push(...scopedTasks.filter((t) => recordMatched.has(t.id) && titleMatched.has(t.id) === false));
        }
        visibleTasks.push(...olderTasks);

        const rawMessages = searchResults ?? (overview?.messages ?? []);
        const scopedAgentIds = new Set(scopedAgentsAll.map((a) => a.agent_id));
        const scopedAgentNames = new Set(scopedAgentsAll.map((a) => a.name));
        const visibleMessages = rawMessages.filter((msg) => {
            if(selectedProject !== "all" && scopedAgentIds.size > 0) {
                const matchesSender = (msg.from_id ? scopedAgentIds.has(msg.from_id) : false)
                    || scopedAgentNames.has(msg.from_name);
                const matchesRecipient = !msg.to_name
                    || msg.to_name === "전체"
                    || (msg.to_agent_id ? scopedAgentIds.has(msg.to_agent_id) : false)
                    || scopedAgentNames.has(msg.to_name)
                    || (msg.to_ids ?? []).some((id) => scopedAgentIds.has(id))
                    || (msg.recipients ?? []).some((rec) => scopedAgentNames.has(rec.name));
                if(!matchesSender && !matchesRecipient) return false;
            }
            if(!messageKindFilter) return true;
            if(messageKindFilter === "notice") return Boolean(msg.posted) || msg.kind === "notice";
            return msg.kind === messageKindFilter;
        });

        // Room warnings
        const editMap = new Map<string, string[]>();
        for(const agent of allLive) {
            for(const fp of agent.editing ?? []) {
                const list = editMap.get(fp) ?? [];
                list.push(agent.name);
                editMap.set(fp, list);
            }
        }
        const warnings: string[] = [];
        let overlapDanger = false;
        for(const [fp, owners] of editMap.entries()) {
            if(owners.length > 1) {
                overlapDanger = true;
                warnings.push(`편집 겹침: ${fp} (${owners.join(", ")})`);
            }
        }
        const totalFlagged = allLive.filter((a) => (a.issues?.length ?? 0) > 0).length;
        if(totalFlagged > 0) warnings.push(`확인이 필요한 에이전트가 ${totalFlagged}개 있습니다.`);
        const unread = overview?.unread_for_person ?? 0;
        // the messages the agents have not read, as on their cards; the messages page counts the person's own
        const agentsUnread = scopedLive.reduce((sum, a) => sum + (a.pending_count ?? 0), 0);

        const agentStatusOptions: UIFilterChipOption[] = [
            { key: "working", label: "작업 중", count: workingCount },
            { key: "waiting", label: "대기 중", count: waitingCount },
            { key: "blocked", label: "막힘", count: blockedCount },
            { key: "finished", label: "완료", count: finishedCount },
            { key: "idle", label: "유휴", count: idleCount },
            { key: "ended", label: "종료됨", count: scopedEnded.length },
        ];

        const messageKindOptions: UIFilterChipOption[] = [
            { key: "question", label: "질문", count: rawMessages.filter((m) => m.kind === "question").length },
            { key: "note", label: "메모", count: rawMessages.filter((m) => m.kind === "note").length },
            { key: "reply", label: "답변", count: rawMessages.filter((m) => m.kind === "reply").length },
            { key: "notice", label: "공지", count: rawMessages.filter((m) => m.posted || m.kind === "notice").length },
        ];

        return {
            projects,
            allLive,
            anyBlocked: allLive.some((a) => Boolean(a.blocker)),
            scopedLive,
            scopedEnded,
            retirableAgents,
            scopedTasks,
            doneTotal,
            visibleAgents,
            visibleTasks,
            visibleMessages,
            agentMetrics: {
                working: workingCount,
                blocked: blockedCount,
                waiting: waitingCount,
                unread: agentsUnread,
                ended: scopedEnded.length,
                liveTotal: scopedLive.length,
            },
            taskMetrics: {
                open: scopedTasks.filter((t) => t.status === "open").length,
                waiting: scopedTasks.filter((t) => t.status === "waiting").length,
                done: doneTotal,
            },
            messageMetrics: {
                visible: visibleMessages.length,
                unread,
                total: overview?.message_count ?? (overview?.messages.length ?? 0),
            },
            agentStatusOptions,
            messageKindOptions,
            warnings,
            overlapDanger,
        };
    }, [overview, selectedProject, searchQuery, searchResults, agentStatusFilter, messageKindFilter, olderDone, taskFilterKey]);

    const scopedWorkspaces = (workspacesInfo?.workspaces ?? []).filter(
        (ws) => selectedProject === "all" || ws.projectName === selectedProject,
    );

    // Handlers
    const clearSelection = () => {
        autoPickRef.current = false;
        setSelectedAgentId(null);
        setAgentDetail(null);
        setSelectedTaskId(null);
        setTaskDetail(null);
        setSelectedMessageId(null);
        setMessageDetail(null);
        setSelectedFile(null);
        setInspectorTrail([]);
    };

    const handleSelectTab = (tab: TabKey) => {
        if(tab !== activeTab) {
            // the selected row and search query belong to the previous page
            clearSelection();
            setSearchQuery("");
            setSearchResults(null);
            setActionError(null);
            // a narrow window scrolls the page itself, which keeps its place across tabs
            window.scrollTo(0, 0);
            if(isCompactWorkspace == true) {
                setInspectorOpen(false);
            }
        }
        setActiveTab(tab);
        // pressed while a proposal is open, 자료 leads back to the list
        setOpenProposalId(null);
        if(SETTINGS_DATA_TABS.includes(tab)) {
            void refreshSettingsData();
        }
    };

    const changeInspectorOpen = (next: boolean) => {
        setInspectorOpen(next);
        if(isCompactWorkspace == false) {
            window.localStorage.setItem("concos-inspector-open", String(next));
        }
    };

    // The pressed button disappears with the change, so focus moves to the one that undoes it.
    const toggleInspector = (next: boolean) => {
        flushSync(() => changeInspectorOpen(next));
        document.getElementById(next ? "inspector-close" : "inspector-open")?.focus();
    };

    const handleSelectAgent = async (agentId: string) => {
        changeInspectorOpen(true);
        setInspectorMode("agent");
        setInspectorTrail([]);
        setSelectedAgentId(agentId);
        const detail = await fetchAgentDetail(agentId);
        setAgentDetail(detail);
        setDetailMissing(detail == null);
    };

    const handleSelectTask = async (taskId: number) => {
        changeInspectorOpen(true);
        setInspectorMode("task");
        setInspectorTrail([]);
        setSelectedTaskId(taskId);
        taskLimitsRef.current = TASK_RECORD_FIRST;
        const detail = await fetchTaskDetail(taskId, TASK_RECORD_FIRST).catch(() => null);
        setTaskDetail(detail);
        setDetailMissing(detail == null);
    };

    const handleShowEarlier = async (taskId: number, kind: TaskRecordKind) => {
        // the next refresh asks for as many, so an opened record does not fold back
        taskLimitsRef.current = { ...taskLimitsRef.current, [kind]: taskLimitsRef.current[kind] + TASK_RECORD_STEP };
        try {
            setTaskDetail(await fetchTaskDetail(taskId, taskLimitsRef.current));
        }
        catch(err) {
            setActionError(`이전 기록을 불러오지 못했습니다. ${describeFailure(err)}`);
        }
    };

    const handleLoadOlderDone = async () => {
        const query = searchQuery.trim();
        const loaded = olderDone?.key === taskFilterKey ? olderDone.tasks : [];
        let before = loaded[loaded.length - 1]?.id;
        if(before == null && query === "") {
            const done = derived.scopedTasks.filter((t) => t.status === "done");
            done.sort((a, b) => Date.parse(b.updated_at ?? "0") - Date.parse(a.updated_at ?? "0") || b.id - a.id);
            before = done[done.length - 1]?.id;
        }
        const params = new URLSearchParams();
        if(selectedProject !== "all") params.set("project", selectedProject === projectName(null) ? "" : selectedProject);
        if(query) params.set("query", query);
        if(before != null) params.set("beforeTaskId", String(before));
        try {
            const page = await apiRequest<DoneTaskPage>(`/api/tasks/done?${params.toString()}`);
            setOlderDone({ key: taskFilterKey, tasks: [...loaded, ...page.tasks], hasMore: page.has_more });
        }
        catch(err) {
            setActionError(`이전 완료 작업을 불러오지 못했습니다. ${describeFailure(err)}`);
        }
    };

    const handleSelectMessage = async (messageId: number) => {
        changeInspectorOpen(true);
        setInspectorMode("message");
        setInspectorTrail([]);
        setSelectedMessageId(messageId);
        const detail = await apiRequest<MessageSummary>(`/api/messages/${messageId}`).then(showMessage).catch(() => null);
        setMessageDetail(detail);
        setDetailMissing(detail == null);
    };

    const handleSelectFile = (file: FileSelection) => {
        changeInspectorOpen(true);
        setInspectorMode("file");
        setInspectorTrail([]);
        setSelectedFile(file);
    };

    const openInspectorTarget = (target: InspectorTarget) => {
        if(target.mode === "agent") {
            void handleSelectAgent(target.id);
        }
        else if(target.mode === "task") {
            void handleSelectTask(target.id);
        }
        else if(target.mode === "message") {
            void handleSelectMessage(target.id);
        }
        else {
            handleSelectFile(target.file);
        }
    };

    /** Opens an item from inside the inspector. The trail is set last: every selection starts it over. */
    const followInspectorLink = (target: InspectorTarget) => {
        let left: InspectorTarget | null = null;
        if(inspectorMode === "agent" && selectedAgentId != null) {
            left = { mode: "agent", id: selectedAgentId };
        }
        else if(inspectorMode === "task" && selectedTaskId != null) {
            left = { mode: "task", id: selectedTaskId };
        }
        else if(inspectorMode === "message" && selectedMessageId != null) {
            left = { mode: "message", id: selectedMessageId };
        }
        else if(inspectorMode === "file" && selectedFile != null) {
            left = { mode: "file", file: selectedFile };
        }
        openInspectorTarget(target);
        setInspectorTrail(left == null ? [] : [...inspectorTrail, left]);
    };

    const goBackInInspector = () => {
        const previous = inspectorTrail[inspectorTrail.length - 1];
        if(previous == null) {
            clearSelection();
            return;
        }
        openInspectorTarget(previous);
        setInspectorTrail(inspectorTrail.slice(0, -1));
    };

    const handleChangeAgentsViewMode = (mode: AgentsViewMode) => {
        setAgentsViewMode(mode);
        window.localStorage.setItem("concos-agents-view", mode);
    };

    // the message ticker (left menu slot or top band) opens the message in 메시지 기록
    const handleOpenTickerMessage = (messageId: number) => {
        handleSelectTab("messages");
        void handleSelectMessage(messageId);
    };

    const handleOpenProposal = (proposalId: number) => {
        setRailOpenOnProposal(false);
        setOpenProposalId(proposalId);
        window.scrollTo(0, 0);
    };

    const handleMoveTaskStatus = async (task: TaskSummary, nextStatus: TaskStatus) => {
        if(nextStatus === "waiting") {
            setWaitingModal({ taskId: task.id, title: task.title, currentReason: task.waiting_on || "" });
            return;
        }
        try {
            await apiRequest(`/api/tasks/${task.id}/status`, { method: "PATCH", body: { status: nextStatus } });
            showToast(`작업 상태를 변경했습니다 (#${task.id} ${TASK_STATUS_LABELS[nextStatus]}).`);
            await refreshData();
        }
        catch(err) {
            setActionError(`작업 상태를 변경하지 못했습니다. ${describeFailure(err)}`);
        }
    };

    const moduleFlags = runtimeInfo?.settings?.modules
        ? { docs: Boolean(runtimeInfo.settings.modules.docs?.enabled), secrets: Boolean(runtimeInfo.settings.modules.secrets?.enabled) }
        : null;
    const hasInspector = INSPECTOR_TABS.includes(activeTab);
    const activeErrorMessage = actionError ?? (connectionLost ? null : fetchError);
    // with nothing to draw, the list's empty state stands in for the graph and the game
    const hasGraphContent = derived.visibleAgents.length > 0 || derived.visibleTasks.some((task) => task.status !== "done");
    const isAgentsGraphView = activeTab === "agents" && agentsViewMode === "graph" && hasGraphContent;
    const isAgentsGameView = activeTab === "agents" && agentsViewMode === "game" && hasGraphContent;
    const selectedGraphKey = inspectorMode === "agent" && selectedAgentId != null
        ? `a:${selectedAgentId}`
        : inspectorMode === "task" && selectedTaskId != null
            ? `t:${selectedTaskId}`
            : inspectorMode === "message" && selectedMessageId != null
                ? `m:${selectedMessageId}`
                : inspectorMode === "file" && selectedFile != null
                    ? `f:${selectedFile.path}`
                    : null;

    const waitingProposals = (proposalList?.proposals ?? []).filter(isWaitingForUser);
    const isProposalOpen = openProposalId != null;

    let inspectorEmptyState: "none" | "loading" | "missing" = "none";
    if(selectedGraphKey != null) {
        inspectorEmptyState = detailMissing ? "missing" : "loading";
    }

    return (
        <UIMenuPanel.Provider
            collapsed={isProposalOpen ? railOpenOnProposal === false : railCollapsed}
            onCollapsedChange={(next) => {
                if(isProposalOpen) {
                    setRailOpenOnProposal(next === false);
                    return;
                }
                setRailCollapsed(next);
                window.localStorage.setItem("concos-rail-collapsed", String(next));
            }}
        >
            <div className={styles.shell}>
                <LeftRail
                    version={serverInfo?.version ?? "-"}
                    wsStatus={wsStatus}
                    projects={derived.projects}
                    totalLiveAgents={derived.allLive.length}
                    anyBlocked={derived.anyBlocked}
                    selectedProject={selectedProject}
                    onSelectProject={setSelectedProject}
                    activeTab={activeTab}
                    onSelectTab={handleSelectTab}
                    tabCounts={{
                        agents: derived.scopedLive.length,
                        agentsBlocked: derived.agentMetrics.blocked,
                        tasks: derived.scopedTasks.filter((t) => t.status !== "done").length,
                        proposals: waitingProposals.length,
                        messages: overview?.message_count ?? (overview?.messages.length ?? 0),
                        unreadMessages: overview?.unread_for_person ?? 0,
                    }}
                    pendingSecrets={pendingSecrets}
                    onOpenSecrets={() => setSecretModalOpen(true)}
                    activitySeries={overview?.activity?.events_per_minute ?? []}
                    themePreference={themePreference}
                    onChangeTheme={handleChangeTheme}
                />

                <div className={styles.workspace}>
                    <main className={styles.center}>
                        <TopBar
                            selectedProject={selectedProject}
                            activeTab={activeTab}
                            titleRow={isProposalOpen ? (
                                <ProposalHeader
                                    open={openProposal}
                                    summary={proposalList?.proposals.find((proposal) => proposal.id === openProposalId) ?? null}
                                    onBack={() => setOpenProposalId(null)}
                                    onDelete={async (proposalId) => {
                                        try {
                                            await apiRequest(`/api/proposals/${proposalId}`, { method: "DELETE" });
                                            setOpenProposalId(null);
                                            showToast("자료를 삭제했습니다.");
                                            await refreshProposals();
                                        }
                                        catch(err) {
                                            setActionError(`자료를 삭제하지 못했습니다. ${describeFailure(err)}`);
                                        }
                                    }}
                                />
                            ) : undefined}
                            messages={overview?.messages ?? null}
                            onOpenMessage={handleOpenTickerMessage}
                            searchQuery={searchQuery}
                            onSearchChange={setSearchQuery}
                            hasInspector={hasInspector}
                            inspectorOpen={inspectorOpen}
                            onOpenInspector={() => toggleInspector(true)}
                            showNewTaskForm={showNewTaskForm}
                            agentsViewMode={agentsViewMode}
                            onAgentsViewModeChange={handleChangeAgentsViewMode}
                            wakingAll={wakingAll}
                            roomAgentCount={derived.allLive.length}
                            onWakeAll={async () => {
                                if(wakingAllRef.current == true) return;
                                wakingAllRef.current = true;
                                setWakingAll(true);
                                setActionError(null);
                                try {
                                    const res = await apiRequest<{ queued: number; noted: number; failed: number }>("/api/wake/all", { method: "POST" });
                                    const failedText = res.failed > 0 ? ` ${res.failed}개에는 보내지 못했습니다.` : "";
                                    showToast(`에이전트 ${res.queued + res.noted}개에 깨우기를 요청했습니다.${failedText}`);
                                }
                                catch(err) {
                                    setActionError(`요청을 처리하지 못했습니다. ${describeFailure(err)}`);
                                }
                                finally {
                                    wakingAllRef.current = false;
                                    setWakingAll(false);
                                }
                            }}
                            onToggleNewTask={() => setShowNewTaskForm((v) => !v)}
                            onRefreshSettings={async () => {
                                await refreshSettingsData();
                                if(activeTab === "paths") {
                                    setPathsRefreshCount((count) => count + 1);
                                    showToast("경로를 다시 불러왔습니다.");
                                    return;
                                }
                                showToast("설정과 런타임 상태를 새로고침했습니다.");
                            }}
                            agentMetrics={derived.agentMetrics}
                            retirableAgents={derived.retirableAgents}
                            endedAgents={derived.scopedEnded}
                            taskMetrics={derived.taskMetrics}
                            messageMetrics={derived.messageMetrics}
                            settingsMetrics={{
                                registered: (clients ?? []).filter((client) => client.registered).length,
                                updatable: (clients ?? []).filter((client) => client.updateAvailable).length,
                            }}
                            pathMetrics={{
                                projects: scopedWorkspaces.length,
                                docsFolders: new Set(scopedWorkspaces.flatMap((ws) => (ws.docs ?? []).map((lib) => lib.root))).size,
                            }}
                            moduleFlags={moduleFlags}
                            agentStatusFilter={agentStatusFilter}
                            agentStatusOptions={derived.agentStatusOptions}
                            onAgentStatusChange={setAgentStatusFilter}
                            messageKindFilter={messageKindFilter}
                            messageKindOptions={derived.messageKindOptions}
                            onMessageKindChange={setMessageKindFilter}
                            onRetireFlagged={async (agentIds) => {
                                try {
                                    const res = await apiRequest<{ retired: number }>("/api/agents/takedown-flagged", { method: "POST", body: { agentIds } });
                                    showToast(`문제 카드 ${res.retired}개를 정리했습니다.`);
                                    await refreshData();
                                }
                                catch(err) {
                                    setActionError(`요청을 처리하지 못했습니다. ${describeFailure(err)}`);
                                }
                            }}
                            onClearEnded={async (agentIds) => {
                                try {
                                    const res = await apiRequest<{ removed: number; kept: number }>("/api/agents/ended", { method: "DELETE", body: { agentIds } });
                                    const keptText = res.kept > 0 ? ` 메시지에 이름이 남은 ${res.kept}개는 그대로 두었습니다.` : "";
                                    showToast(`종료 카드 ${res.removed}개를 정리했습니다.${keptText}`);
                                    await refreshData();
                                }
                                catch(err) {
                                    setActionError(`요청을 처리하지 못했습니다. ${describeFailure(err)}`);
                                }
                            }}
                            onDeleteRead={async () => {
                                try {
                                    const res = await apiRequest<{ removed: number }>("/api/messages/delete-read", { method: "POST" });
                                    showToast(`읽은 메시지 ${res.removed}건을 정리했습니다.`);
                                    await refreshData();
                                }
                                catch(err) {
                                    setActionError(`요청을 처리하지 못했습니다. ${describeFailure(err)}`);
                                }
                            }}
                            connectionLost={connectionLost && webUiClosed === false}
                            updatedVersion={serverInfo != null && pageVersion != null && serverInfo.version !== pageVersion ? serverInfo.version : null}
                            errorMessage={activeErrorMessage}
                            onDismissError={() => {
                                setActionError(null);
                                setFetchError(null);
                            }}
                            roomWarnings={hasInspector ? derived.warnings : []}
                            isOverlapDanger={derived.overlapDanger}
                        />

                        <div
                            key={activeTab}
                            ref={measurePageGutter}
                            className={`${styles.center_body} ${isAgentsGraphView || isAgentsGameView ? styles.center_body_graph : ""} ${isProposalOpen ? styles.center_body_proposal : ""}`}
                            data-page-scroll="true"
                        >
                            {activeTab === "agents" && isAgentsGraphView === false && isAgentsGameView === false && (
                                <AgentsTable
                                    agents={derived.visibleAgents}
                                    loading={overview == null}
                                    hasFilter={agentStatusFilter != null || selectedProject !== "all" || searchQuery.trim().length > 0}
                                    selectedAgentId={inspectorMode === "agent" ? selectedAgentId : null}
                                    onSelectAgent={(id) => { void handleSelectAgent(id); }}
                                    onResetFilters={() => {
                                        setAgentStatusFilter(null);
                                        setSelectedProject("all");
                                        setSearchQuery("");
                                    }}
                                />
                            )}

                            {isAgentsGraphView && (
                                <Suspense fallback={<div className={styles.graph_loading}>관계도를 불러오는 중입니다.</div>}>
                                    <AgentsGraph
                                        agents={derived.visibleAgents}
                                        tasks={derived.visibleTasks}
                                        messages={derived.visibleMessages}
                                        activitySeries={overview?.activity?.events_per_minute ?? []}
                                        selectedProject={selectedProject}
                                        selectedKey={selectedGraphKey}
                                        onSelectAgent={(id) => { void handleSelectAgent(id); }}
                                        onSelectTask={(id) => { void handleSelectTask(id); }}
                                        onSelectMessage={(id) => { void handleSelectMessage(id); }}
                                        onSelectFile={handleSelectFile}
                                        onClearSelection={clearSelection}
                                    />
                                </Suspense>
                            )}

                            {isAgentsGameView && (
                                <Suspense fallback={<div className={styles.graph_loading}>게임 화면을 불러오는 중입니다.</div>}>
                                    <AgentsGame
                                        key={selectedProject}
                                        agents={derived.visibleAgents}
                                        tasks={derived.visibleTasks}
                                        messages={derived.visibleMessages}
                                        selectedProject={selectedProject}
                                        selectedKey={selectedGraphKey}
                                        onSelectAgent={(id) => { void handleSelectAgent(id); }}
                                        onSelectTask={(id) => { void handleSelectTask(id); }}
                                        onClearSelection={clearSelection}
                                    />
                                </Suspense>
                            )}

                            {activeTab === "tasks" && (
                                <TasksKanban
                                    tasks={derived.visibleTasks}
                                    loading={overview == null}
                                    showNewTaskForm={showNewTaskForm}
                                    selectedTaskId={inspectorMode === "task" ? selectedTaskId : null}
                                    searchQuery={searchQuery}
                                    onClearSearch={() => setSearchQuery("")}
                                    filterResetKey={taskFilterKey}
                                    doneTotal={searchQuery.trim() === "" ? derived.doneTotal : null}
                                    canSearchOlderDone={
                                        searchQuery.trim() !== "" && derived.doneTotal > 0 && overview?.done_task_counts != null
                                        && (olderDone?.key !== taskFilterKey || olderDone.hasMore)
                                    }
                                    onLoadOlderDone={() => { void handleLoadOlderDone(); }}
                                    onCloseNewTask={() => setShowNewTaskForm(false)}
                                    onCreateTask={async (payload) => {
                                        try {
                                            const created = await apiRequest<{ id: number }>("/api/tasks", { method: "POST", body: payload });
                                            setShowNewTaskForm(false);
                                            setInspectorMode("task");
                                            setSelectedTaskId(created.id);
                                            showToast(`작업을 만들었습니다 (#${created.id}).`);
                                            await refreshData();
                                            return true;
                                        }
                                        catch(err) {
                                            setActionError(`작업을 만들지 못했습니다. ${describeFailure(err)}`);
                                            return false;
                                        }
                                    }}
                                    onSelectTask={(id) => { void handleSelectTask(id); }}
                                    onMoveTaskStatus={(task, next) => { void handleMoveTaskStatus(task, next); }}
                                />
                            )}

                            {activeTab === "proposals" && isProposalOpen === false && (
                                <ProposalsList
                                    list={proposalList}
                                    failure={proposalsFailure}
                                    selectedProject={selectedProject}
                                    onOpen={handleOpenProposal}
                                    onShowAllProjects={() => setSelectedProject("all")}
                                />
                            )}

                            {isProposalOpen && (
                                <ProposalView
                                    open={openProposal}
                                    poster={(overview?.agents ?? []).find((agent) => agent.agent_id === openProposal.detail?.agent_id) ?? null}
                                    drafts={proposalDrafts}
                                    onDraftsChange={setProposalDrafts}
                                    onAnswered={() => { void refreshProposals(); }}
                                    onBack={() => setOpenProposalId(null)}
                                />
                            )}

                            {activeTab === "messages" && (
                                <MessagesPanel
                                    messages={derived.visibleMessages}
                                    loading={overview == null}
                                    searchQuery={searchQuery}
                                    hasFilter={messageKindFilter != null || selectedProject !== "all" || searchQuery.trim().length > 0}
                                    onResetFilters={() => {
                                        setMessageKindFilter(null);
                                        setSelectedProject("all");
                                        setSearchQuery("");
                                    }}
                                    filterResetKey={`${selectedProject}\0${searchQuery.trim()}\0${messageKindFilter ?? ""}`}
                                    wsStatus={wsStatus}
                                    selectedMessageId={inspectorMode === "message" ? selectedMessageId : null}
                                    onSelectMessage={(id) => { void handleSelectMessage(id); }}
                                />
                            )}

                            {activeTab === "paths" && (
                                <PathsPanel
                                    workspacesInfo={workspacesInfo}
                                    selectedProject={selectedProject}
                                    searchQuery={searchQuery}
                                    refreshCount={pathsRefreshCount}
                                    onAddDocs={async (payload) => {
                                        try {
                                            const { root, exclude } = payload;
                                            const checked = await apiRequest<DocsFolderCheckResult>("/api/workspaces/docs/check", {
                                                method: "POST",
                                                body: exclude ? { root, exclude } : { root },
                                            });
                                            if(checked.ok === false) {
                                                return `폴더를 찾을 수 없습니다: ${root}`;
                                            }
                                            await apiRequest("/api/workspaces/docs", { method: "PUT", body: payload });
                                            const files = checked.files ?? 0;
                                            showToast(files === 0 && checked.truncated
                                                ? "문서 폴더를 추가했습니다. 폴더가 커서 마크다운 파일을 다 세지 못했습니다."
                                                : `문서 폴더를 추가했습니다. 마크다운 파일 ${files}개${checked.truncated ? " 이상" : ""}입니다.`);
                                            await refreshSettingsData();
                                            return null;
                                        }
                                        catch(err) {
                                            return `문서 폴더를 추가하지 못했습니다. ${describeFailure(err)}`;
                                        }
                                    }}
                                    onRemoveDocs={async (scope, name, workspacePath) => {
                                        try {
                                            const body = scope === "workspace" ? { scope, workspacePath, name } : { scope, name };
                                            await apiRequest("/api/workspaces/docs", { method: "DELETE", body });
                                            showToast(`문서 폴더(${name})를 제거했습니다.`);
                                            await refreshSettingsData();
                                        }
                                        catch(err) {
                                            setActionError(`문서 폴더를 제거하지 못했습니다. ${describeFailure(err)}`);
                                        }
                                    }}
                                />
                            )}

                            {activeTab === "settings" && (
                                <SettingsPanel
                                    webUiClosed={webUiClosed}
                                    clients={clients}
                                    runtimeInfo={runtimeInfo}
                                    searchQuery={searchQuery}
                                    onClearSearch={() => setSearchQuery("")}
                                    onClientPreview={async (host, label, action) => {
                                        try {
                                            const preview = await apiRequest<PreviewModalState["data"]>(`/api/clients/${encodeURIComponent(host)}/preview`, {
                                                method: "POST",
                                                body: { action },
                                            });
                                            if(preview.empty) {
                                                showToast(`${label}에 변경할 설정이 없습니다.`);
                                                return;
                                            }
                                            setPreviewModal({ host, label, action, data: preview });
                                        }
                                        catch(err) {
                                            setActionError(`미리보기를 불러오지 못했습니다. ${describeFailure(err)}`);
                                        }
                                    }}
                                    onToggleModule={async (moduleName, nextEnabled) => {
                                        try {
                                            await apiRequest("/api/settings/modules", { method: "PATCH", body: { [moduleName]: nextEnabled } });
                                            showToast(`${moduleName === "docs" ? "문서 (Docs)" : "비밀 관리 (Secrets)"} 모듈을 ${nextEnabled ? "켰습니다" : "껐습니다"}.`);
                                            await refreshSettingsData();
                                        }
                                        catch(err) {
                                            setActionError(`모듈 설정을 변경하지 못했습니다. ${describeFailure(err)}`);
                                        }
                                    }}
                                    onSaveWebPort={async (rawPort) => {
                                        const normalized = rawPort.trim().toLowerCase();
                                        let port: number;
                                        if(normalized === "" || normalized === "0" || normalized === "auto") {
                                            port = 0;
                                        }
                                        else if(/^\d+$/.test(normalized)) {
                                            const parsed = Number(normalized);
                                            if(parsed < 1024 || parsed > 65535) {
                                                return "포트는 0(auto) 또는 1024에서 65535 사이의 숫자여야 합니다.";
                                            }
                                            port = parsed;
                                        }
                                        else {
                                            return "포트는 0(auto) 또는 1024에서 65535 사이의 숫자로 입력하세요.";
                                        }
                                        try {
                                            const res = await apiRequest<{ url?: string }>("/api/settings/web-ui", { method: "PATCH", body: { port } });
                                            showToast(res.url ? `포트 설정을 저장했습니다 (${res.url}).` : "포트 설정을 저장했습니다.");
                                            await refreshSettingsData();
                                            return null;
                                        }
                                        catch(err) {
                                            return `포트 설정을 저장하지 못했습니다. ${describeFailure(err)}`;
                                        }
                                    }}
                                    onDisableWebUi={() => {
                                        setConfirmModal({
                                            title: "웹 화면 끄기",
                                            message: "이 화면이 바로 닫힙니다. 에이전트끼리의 대화와 작업은 계속됩니다. 다시 열려면 터미널에서 concos web을 실행하세요.",
                                            confirmLabel: "웹 끄기",
                                            danger: true,
                                            onConfirm: async () => {
                                                await apiRequest("/api/settings/web-ui", { method: "PATCH", body: { enabled: false } });
                                                setWebUiClosed(true);
                                                wsRef.current?.close();
                                                setWsStatus("disconnected");
                                            },
                                        });
                                    }}
                                    onRestartServer={() => {
                                        setConfirmModal({
                                            title: "concos 서버 재시작",
                                            message: "concos 서버를 다시 시작합니다. 이 화면과 연결된 세션은 자동으로 다시 연결됩니다.",
                                            confirmLabel: "재시작",
                                            danger: true,
                                            onConfirm: async () => {
                                                await apiRequest("/api/server/restart", { method: "POST" });
                                                showToast("concos 서버 재시작을 요청했습니다.");
                                            },
                                        });
                                    }}
                                    onStopServer={() => {
                                        setConfirmModal({
                                            title: "concos 서버 중지",
                                            message: "concos 서버를 끄면 이 화면도 함께 끊어집니다.",
                                            confirmLabel: "중지",
                                            danger: true,
                                            onConfirm: async () => {
                                                await apiRequest("/api/server/stop", { method: "POST" });
                                                showToast("concos 서버 중지를 요청했습니다.");
                                            },
                                        });
                                    }}
                                />
                            )}
                        </div>
                    </main>

                    {hasInspector == true && inspectorOpen == true && (
                        <ResizableInspector
                            overlay={isCompactWorkspace}
                            onCloseOverlay={() => toggleInspector(false)}
                        >
                            <InspectorPane
                                onClose={() => toggleInspector(false)}
                                onBack={inspectorTrail.length > 0 ? goBackInInspector : undefined}
                                mode={inspectorMode}
                                agents={overview?.agents ?? []}
                                emptyState={inspectorEmptyState}
                                // a detail that was still loading when its selection was cleared is not shown
                                agentDetail={selectedAgentId != null ? agentDetail : null}
                                taskDetail={selectedTaskId != null ? taskDetail : null}
                                messageDetail={selectedMessageId != null ? messageDetail : null}
                                fileDetail={selectedFile}
                                recentMessages={overview?.messages ?? []}
                                onSelectAgent={(id) => followInspectorLink({ mode: "agent", id })}
                                onSaveAgentName={async (agentId, displayName) => {
                                    try {
                                        await apiRequest(`/api/agents/${encodeURIComponent(agentId)}/name`, { method: "PATCH", body: { displayName } });
                                        showToast("이름을 변경했습니다.");
                                        await refreshData();
                                        return true;
                                    }
                                    catch(err) {
                                        setActionError(`이름을 변경하지 못했습니다. ${describeFailure(err)}`);
                                        return false;
                                    }
                                }}
                                onSaveAgentRole={async (agentId, role) => {
                                    try {
                                        await apiRequest(`/api/agents/${encodeURIComponent(agentId)}/role`, { method: "PATCH", body: { role } });
                                        showToast("역할을 변경했습니다.");
                                        await refreshData();
                                        return true;
                                    }
                                    catch(err) {
                                        setActionError(`역할을 변경하지 못했습니다. ${describeFailure(err)}`);
                                        return false;
                                    }
                                }}
                                onRetireAgent={async (agentId) => {
                                    try {
                                        await apiRequest(`/api/agents/${encodeURIComponent(agentId)}/takedown`, { method: "POST" });
                                        showToast("에이전트 카드를 내렸습니다.");
                                        await refreshData();
                                    }
                                    catch(err) {
                                        setActionError(`요청을 처리하지 못했습니다. ${describeFailure(err)}`);
                                    }
                                }}
                                onDeleteEndedAgent={async (agentId) => {
                                    try {
                                        await apiRequest(`/api/agents/${encodeURIComponent(agentId)}/ended`, { method: "DELETE" });
                                        if(selectedAgentId === agentId) {
                                            goBackInInspector();
                                        }
                                        showToast("종료 카드를 삭제했습니다.");
                                        await refreshData();
                                    }
                                    catch(err) {
                                        setActionError(`삭제하지 못했습니다. ${describeFailure(err)}`);
                                    }
                                }}
                                onMoveTaskStatus={(task, next) => { void handleMoveTaskStatus(task, next); }}
                                onShowEarlier={(taskId, kind) => { void handleShowEarlier(taskId, kind); }}
                                onDeleteTask={async (taskId) => {
                                    try {
                                        await apiRequest(`/api/tasks/${taskId}`, { method: "DELETE" });
                                        setOlderDone((prev) => prev && { ...prev, tasks: prev.tasks.filter((t) => t.id !== taskId) });
                                        if(selectedTaskId === taskId) {
                                            goBackInInspector();
                                        }
                                        showToast(`작업을 삭제했습니다 (#${taskId}).`);
                                        await refreshData();
                                    }
                                    catch(err) {
                                        setActionError(`작업을 삭제하지 못했습니다. ${describeFailure(err)}`);
                                    }
                                }}
                                onSelectTask={(id) => followInspectorLink({ mode: "task", id })}
                                onSelectMessage={(id) => followInspectorLink({ mode: "message", id })}
                                onDeleteMessage={async (id) => {
                                    try {
                                        await apiRequest(`/api/messages/${id}`, { method: "DELETE" });
                                        if(selectedMessageId === id) {
                                            goBackInInspector();
                                        }
                                        showToast(`메시지를 삭제했습니다 (#${id}).`);
                                        await refreshData();
                                    }
                                    catch(err) {
                                        setActionError(`메시지를 삭제하지 못했습니다. ${describeFailure(err)}`);
                                    }
                                }}
                                onGotoMessages={activeTab === "messages" ? undefined : () => handleSelectTab("messages")}
                            />
                        </ResizableInspector>
                    )}
                </div>

                <AppModals
                    secretModalOpen={secretModalOpen}
                    pendingSecrets={pendingSecrets}
                    onCloseSecretModal={() => setSecretModalOpen(false)}
                    onSubmitSecret={async (id, value) => {
                        try {
                            const saved = await apiRequest<{ wokeAgentId?: string | null }>("/api/secrets/submit", { method: "POST", body: { id, value } });
                            showToast(saved.wokeAgentId ? "비밀 값을 파일에 저장했습니다. 요청한 에이전트에 알림을 보냈습니다." : "비밀 값을 파일에 저장했습니다.");
                            await refreshPendingSecrets();
                            return null;
                        }
                        catch(err) {
                            return `저장하지 못했습니다. ${describeFailure(err)}`;
                        }
                    }}
                    onDismissSecret={async (id) => {
                        try {
                            await apiRequest("/api/secrets/dismiss", { method: "POST", body: { id } });
                            showToast("비밀 입력 요청을 무시했습니다.");
                            await refreshPendingSecrets();
                            return null;
                        }
                        catch(err) {
                            return `요청을 무시하지 못했습니다. ${describeFailure(err)}`;
                        }
                    }}
                    waitingModal={waitingModal}
                    onCloseWaitingModal={() => setWaitingModal(null)}
                    onConfirmWaiting={async (taskId, waitingOn) => {
                        try {
                            await apiRequest(`/api/tasks/${taskId}/status`, { method: "PATCH", body: { status: "waiting", waitingOn } });
                            setWaitingModal(null);
                            showToast(`작업 상태를 변경했습니다 (#${taskId} 대기 중).`);
                            await refreshData();
                            return null;
                        }
                        catch(err) {
                            return `상태를 변경하지 못했습니다. ${describeFailure(err)}`;
                        }
                    }}
                    previewModal={previewModal}
                    onClosePreviewModal={() => setPreviewModal(null)}
                    onConfirmClientApply={async () => {
                        if(!previewModal) return;
                        const { host, label, action } = previewModal;
                        setPreviewModal(null);
                        try {
                            const res = await apiRequest<{ applied: number }>(`/api/clients/${encodeURIComponent(host)}/apply`, {
                                method: "POST",
                                body: { action },
                            });
                            const restart = host == "claude-desktop" ? " 앱을 완전히 종료한 뒤 다시 열어 주세요." : "";
                            showToast(`${label} 설정을 변경했습니다 (${ACTION_LABELS[action] || action}, 파일 ${res.applied}개).${restart}`);
                            await refreshSettingsData();
                        }
                        catch(err) {
                            setActionError(`설정을 적용하지 못했습니다. ${describeFailure(err)}`);
                        }
                    }}
                    confirmModal={confirmModal}
                    onCloseConfirmModal={() => setConfirmModal(null)}
                    onConfirmDanger={async () => {
                        if(!confirmModal) return;
                        const handler = confirmModal.onConfirm;
                        setConfirmModal(null);
                        try {
                            await handler();
                        }
                        catch(err) {
                            setActionError(`요청을 처리하지 못했습니다. ${describeFailure(err)}`);
                        }
                    }}
                />

                <Toast.Provider placement="bottom" />
            </div>
        </UIMenuPanel.Provider>
    );
}

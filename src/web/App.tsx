import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { UIMenuPanel, type UIFilterChipOption } from "@akms/ui-kit";
import { Toast, toast } from "@heroui/react";
import { ACTION_LABELS, TASK_STATUS_LABELS } from "@/_defs/labels";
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
import { apiRequest } from "@/_libs/api";
import { projectName } from "@/_libs/format";
import { applyThemePreference, loadThemePreference, saveThemePreference } from "@/_libs/theme";
import { AgentsTable } from "@/components/AgentsTable/AgentsTable";
import { InspectorPane } from "@/components/InspectorPane/InspectorPane";
import { LeftRail, type ProjectRailItem } from "@/components/LeftRail/LeftRail";
import { MessagesPanel } from "@/components/MessagesPanel/MessagesPanel";
import { AppModals } from "@/components/Modals/AppModals";
import { ResizableInspector } from "@/components/ResizableInspector/ResizableInspector";
import { PathsPanel } from "@/components/PathsPanel/PathsPanel";
import { SettingsPanel } from "@/components/SettingsPanel/SettingsPanel";
import { TasksKanban } from "@/components/TasksKanban/TasksKanban";
import { TopBar } from "@/components/TopBar/TopBar";
import styles from "./App.module.scss";

const AgentsGraph = lazy(() => import("@/components/AgentsGraph/AgentsGraph"));

/** Tabs that show settings and workspace data, reloaded while one of them is open. */
const SETTINGS_DATA_TABS: TabKey[] = ["paths", "settings"];

/** Tabs whose items can be inspected in the right-hand InspectorPane. */
const INSPECTOR_TABS: TabKey[] = ["agents", "tasks", "messages"];

const COMPACT_WORKSPACE_QUERY = "(max-width: 1180px)";

/** Work entries the task detail shows at first, and how many more each press adds. */
const TASK_WORK_PAGE_SIZE = 20;

interface OlderDoneTasks {
    key: string;
    tasks: TaskSummary[];
    hasMore: boolean;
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
    const [overview, setOverview] = useState<OverviewData | null>(null);
    const [pendingSecrets, setPendingSecrets] = useState<PendingSecretItem[]>([]);
    const [clients, setClients] = useState<ClientStatusItem[] | null>(null);
    const [runtimeInfo, setRuntimeInfo] = useState<RuntimeInfo | null>(null);
    const [workspacesInfo, setWorkspacesInfo] = useState<WorkspacesResponse | null>(null);
    const [pathsRefreshCount, setPathsRefreshCount] = useState(0);

    const [agentStatusFilter, setAgentStatusFilter] = useState<string | null>(null);
    const [agentsViewMode, setAgentsViewMode] = useState<AgentsViewMode>(() => {
        return window.localStorage.getItem("concos-agents-view") === "graph" ? "graph" : "list";
    });
    const [messageKindFilter, setMessageKindFilter] = useState<string | null>(null);
    const [showNewTaskForm, setShowNewTaskForm] = useState(false);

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

    const [secretModalOpen, setSecretModalOpen] = useState(false);
    const [waitingModal, setWaitingModal] = useState<WaitingModalState | null>(null);
    const [previewModal, setPreviewModal] = useState<PreviewModalState | null>(null);
    const [confirmModal, setConfirmModal] = useState<ConfirmModalState | null>(null);

    const [wsStatus, setWsStatus] = useState<WsStatus>("connecting");
    const [webUiClosed, setWebUiClosed] = useState(false);
    const [fetchError, setFetchError] = useState<string | null>(null);
    const [actionError, setActionError] = useState<string | null>(null);
    const [wakingAll, setWakingAll] = useState(false);

    const wsRef = useRef<WebSocket | null>(null);
    const refreshTimerRef = useRef<number | null>(null);
    const wakingAllRef = useRef(false);
    const webUiClosedRef = useRef(false);
    const taskWorkLimitRef = useRef(TASK_WORK_PAGE_SIZE);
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
            setFetchError(`설정을 불러오지 못했습니다: ${(err as Error).message}`);
        }
    }, []);

    const refreshData = useCallback(async () => {
        if(webUiClosedRef.current) return;
        try {
            const [srv, ov, sec, rt] = await Promise.all([
                apiRequest<ServerInfo>("/api/server"),
                apiRequest<OverviewData>("/api/overview?messageLimit=50"),
                apiRequest<{ items: PendingSecretItem[] }>("/api/secrets/pending").catch(() => ({ items: [] })),
                apiRequest<RuntimeInfo>("/api/runtime").catch(() => null),
            ]);
            setFetchError(null);
            setServerInfo(srv);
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
                const detail = await apiRequest<AgentDetail>(`/api/agents/${encodeURIComponent(nextAgentId)}`).catch(() => null);
                setAgentDetail(detail);
            }
            else if(cur.mode === "task" && cur.taskId != null) {
                const detail = await apiRequest<TaskDetail>(`/api/tasks/${cur.taskId}?progressLimit=10&workLimit=${taskWorkLimitRef.current}`).catch(() => null);
                setTaskDetail(detail);
            }
            else if(cur.mode === "message" && cur.messageId != null) {
                const detail = await apiRequest<MessageSummary>(`/api/messages/${cur.messageId}`).catch(() => null);
                setMessageDetail(detail);
            }

            if(SETTINGS_DATA_TABS.includes(activeTabRef.current)) {
                await refreshSettingsData();
            }
        }
        catch(err) {
            setFetchError(`상태를 불러오지 못했습니다: ${(err as Error).message}`);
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

        let disposed = false;
        let delayMs = 1000;
        let reconnectTimer: number | null = null;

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
            });

            socket.addEventListener("message", (event) => {
                try {
                    const payload = JSON.parse(String(event.data)) as { kind?: string };
                    if(payload?.kind === "secrets") {
                        void refreshPendingSecrets();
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
                const wait = delayMs;
                delayMs = Math.min(15_000, delayMs * 2);
                reconnectTimer = window.setTimeout(connect, wait);
            });
        };

        connect();
        return () => {
            disposed = true;
            if(reconnectTimer != null) window.clearTimeout(reconnectTimer);
            if(refreshTimerRef.current != null) window.clearTimeout(refreshTimerRef.current);
            wsRef.current?.close();
        };
    }, [refreshData, refreshPendingSecrets, refreshSettingsData, scheduleRefresh]);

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
                setSearchResults(res.messages ?? []);
            }
            catch(err) {
                setActionError(`검색하지 못했습니다: ${(err as Error).message}`);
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
        const flaggedAgents = scopedLive.filter((a) => (a.issues?.length ?? 0) > 0);
        const flaggedCount = flaggedAgents.length;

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
        if(unread > 0) warnings.push(`읽지 않은 메시지가 ${unread}건 있습니다.`);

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
            flaggedAgents,
            scopedTasks,
            doneTotal,
            visibleAgents,
            visibleTasks,
            visibleMessages,
            agentMetrics: {
                working: workingCount,
                blocked: blockedCount,
                waiting: waitingCount,
                unread,
                ended: scopedEnded.length,
                flagged: flaggedCount,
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
    const handleSelectTab = (tab: TabKey) => {
        if(tab !== activeTab) {
            // the selected row and search query belong to the previous page
            autoPickRef.current = false;
            setSearchQuery("");
            setSearchResults(null);
            setSelectedAgentId(null);
            setAgentDetail(null);
            setSelectedTaskId(null);
            setTaskDetail(null);
            setSelectedMessageId(null);
            setMessageDetail(null);
            setSelectedFile(null);
            if(isCompactWorkspace == true) {
                setInspectorOpen(false);
            }
        }
        setActiveTab(tab);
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
        setSelectedAgentId(agentId);
        const detail = await apiRequest<AgentDetail>(`/api/agents/${encodeURIComponent(agentId)}`).catch(() => null);
        setAgentDetail(detail);
    };

    const handleSelectTask = async (taskId: number) => {
        changeInspectorOpen(true);
        setInspectorMode("task");
        setSelectedTaskId(taskId);
        taskWorkLimitRef.current = TASK_WORK_PAGE_SIZE;
        const detail = await apiRequest<TaskDetail>(`/api/tasks/${taskId}?progressLimit=10&workLimit=${TASK_WORK_PAGE_SIZE}`).catch(() => null);
        setTaskDetail(detail);
    };

    const handleShowEarlierWork = async (taskId: number) => {
        // the next refresh asks for as many, so an opened record does not fold back
        taskWorkLimitRef.current += TASK_WORK_PAGE_SIZE;
        try {
            setTaskDetail(await apiRequest<TaskDetail>(`/api/tasks/${taskId}?progressLimit=10&workLimit=${taskWorkLimitRef.current}`));
        }
        catch(err) {
            setActionError(`이전 기록을 불러오지 못했습니다: ${(err as Error).message}`);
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
            setActionError(`이전 완료 작업을 불러오지 못했습니다: ${(err as Error).message}`);
        }
    };

    const handleSelectMessage = async (messageId: number) => {
        changeInspectorOpen(true);
        setInspectorMode("message");
        setSelectedMessageId(messageId);
        const detail = await apiRequest<MessageSummary>(`/api/messages/${messageId}`).catch(() => null);
        setMessageDetail(detail);
    };

    const handleSelectFile = (file: FileSelection) => {
        changeInspectorOpen(true);
        setInspectorMode("file");
        setSelectedFile(file);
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

    const handleMoveTaskStatus = async (task: TaskSummary, nextStatus: TaskStatus) => {
        if(nextStatus === "waiting") {
            setWaitingModal({ taskId: task.id, title: task.title, currentReason: task.waiting_on || "" });
            return;
        }
        try {
            await apiRequest(`/api/tasks/${task.id}/status`, { method: "PATCH", body: { status: nextStatus } });
            showToast(`작업 #${task.id} 상태를 ${TASK_STATUS_LABELS[nextStatus]}로 변경했습니다.`);
            await refreshData();
        }
        catch(err) {
            setActionError(`작업 상태를 변경하지 못했습니다: ${(err as Error).message}`);
        }
    };

    const moduleFlags = runtimeInfo?.settings?.modules
        ? { docs: Boolean(runtimeInfo.settings.modules.docs?.enabled), secrets: Boolean(runtimeInfo.settings.modules.secrets?.enabled) }
        : null;
    const hasInspector = INSPECTOR_TABS.includes(activeTab);
    const activeErrorMessage = actionError ?? fetchError;
    const isAgentsGraphView = activeTab === "agents" && agentsViewMode === "graph";
    const selectedGraphKey = inspectorMode === "agent" && selectedAgentId != null
        ? `a:${selectedAgentId}`
        : inspectorMode === "task" && selectedTaskId != null
            ? `t:${selectedTaskId}`
            : inspectorMode === "message" && selectedMessageId != null
                ? `m:${selectedMessageId}`
                : inspectorMode === "file" && selectedFile != null
                    ? `f:${selectedFile.path}`
                    : null;

    return (
        <UIMenuPanel.Provider
            collapsed={railCollapsed}
            onCollapsedChange={(next) => {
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
                        messages: overview?.message_count ?? (overview?.messages.length ?? 0),
                        unreadMessages: overview?.unread_for_person ?? 0,
                    }}
                    pendingSecrets={pendingSecrets}
                    onOpenSecrets={() => setSecretModalOpen(true)}
                    activitySeries={overview?.activity?.events_per_minute ?? []}
                    themePreference={themePreference}
                    onChangeTheme={handleChangeTheme}
                    messages={overview?.messages ?? null}
                    onOpenMessage={handleOpenTickerMessage}
                />

                <div className={styles.workspace}>
                    <main className={styles.center}>
                        <TopBar
                            selectedProject={selectedProject}
                            activeTab={activeTab}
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
                            onWakeAll={async () => {
                                if(wakingAllRef.current == true) return;
                                wakingAllRef.current = true;
                                setWakingAll(true);
                                setActionError(null);
                                try {
                                    const res = await apiRequest<{ queued: number; noted: number; failed: number }>("/api/wake/all", { method: "POST" });
                                    showToast(`깨우기를 요청했습니다 (대기열 ${res.queued} · 알림 ${res.noted} · 실패 ${res.failed}).`);
                                }
                                catch(err) {
                                    setActionError(`요청을 처리하지 못했습니다: ${(err as Error).message}`);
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
                            flaggedAgents={derived.flaggedAgents}
                            endedAgents={derived.scopedEnded}
                            taskMetrics={derived.taskMetrics}
                            messageMetrics={derived.messageMetrics}
                            settingsMetrics={{
                                version: runtimeInfo?.server?.version ?? serverInfo?.version ?? "-",
                                pid: runtimeInfo?.server?.pid ?? serverInfo?.pid,
                                shimActive: Boolean(runtimeInfo?.nativeShim?.active),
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
                            onRetireFlagged={async () => {
                                try {
                                    const res = await apiRequest<{ retired: number }>("/api/agents/takedown-flagged", { method: "POST" });
                                    showToast(`문제 카드 ${res.retired}개를 정리했습니다.`);
                                    await refreshData();
                                }
                                catch(err) {
                                    setActionError(`요청을 처리하지 못했습니다: ${(err as Error).message}`);
                                }
                            }}
                            onClearEnded={async () => {
                                try {
                                    const res = await apiRequest<{ removed: number }>("/api/agents/ended", { method: "DELETE" });
                                    showToast(`종료 카드 ${res.removed}개를 정리했습니다.`);
                                    await refreshData();
                                }
                                catch(err) {
                                    setActionError(`요청을 처리하지 못했습니다: ${(err as Error).message}`);
                                }
                            }}
                            onDeleteRead={async () => {
                                try {
                                    const res = await apiRequest<{ removed: number }>("/api/messages/delete-read", { method: "POST" });
                                    showToast(`읽은 메시지 ${res.removed}건을 정리했습니다.`);
                                    await refreshData();
                                }
                                catch(err) {
                                    setActionError(`요청을 처리하지 못했습니다: ${(err as Error).message}`);
                                }
                            }}
                            errorMessage={activeErrorMessage}
                            onDismissError={() => {
                                setActionError(null);
                                setFetchError(null);
                            }}
                            roomWarnings={derived.warnings}
                            isOverlapDanger={derived.overlapDanger}
                        />

                        <div className={`${styles.center_body} ${isAgentsGraphView ? styles.center_body_graph : ""}`}>
                            {activeTab === "agents" && agentsViewMode === "list" && (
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

                            {activeTab === "agents" && agentsViewMode === "graph" && (
                                <Suspense fallback={<div className={styles.graph_loading}>관계도 캔버스를 불러오는 중입니다…</div>}>
                                    <AgentsGraph
                                        agents={derived.visibleAgents}
                                        tasks={derived.visibleTasks}
                                        messages={derived.visibleMessages}
                                        activitySeries={overview?.activity?.events_per_minute ?? []}
                                        selectedProject={selectedProject}
                                        hasFilter={agentStatusFilter != null || selectedProject !== "all" || searchQuery.trim().length > 0}
                                        selectedKey={selectedGraphKey}
                                        onSelectAgent={(id) => { void handleSelectAgent(id); }}
                                        onSelectTask={(id) => { void handleSelectTask(id); }}
                                        onSelectMessage={(id) => { void handleSelectMessage(id); }}
                                        onSelectFile={handleSelectFile}
                                        onResetFilters={() => {
                                            setAgentStatusFilter(null);
                                            setSelectedProject("all");
                                            setSearchQuery("");
                                        }}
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
                                            showToast(`작업 #${created.id}를 생성했습니다.`);
                                            await refreshData();
                                            return true;
                                        }
                                        catch(err) {
                                            setActionError(`작업을 생성하지 못했습니다: ${(err as Error).message}`);
                                            return false;
                                        }
                                    }}
                                    onSelectTask={(id) => { void handleSelectTask(id); }}
                                    onMoveTaskStatus={(task, next) => { void handleMoveTaskStatus(task, next); }}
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
                                            showToast(`문서 폴더를 추가했습니다. 마크다운 파일 ${checked.files ?? 0}개${checked.truncated ? " 이상" : ""}입니다.`);
                                            await refreshSettingsData();
                                            return null;
                                        }
                                        catch(err) {
                                            return `문서 폴더를 추가하지 못했습니다: ${(err as Error).message}`;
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
                                            setActionError(`문서 폴더를 제거하지 못했습니다: ${(err as Error).message}`);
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
                                            setActionError(`미리보기를 불러오지 못했습니다: ${(err as Error).message}`);
                                        }
                                    }}
                                    onToggleModule={async (moduleName, nextEnabled) => {
                                        try {
                                            await apiRequest("/api/settings/modules", { method: "PATCH", body: { [moduleName]: nextEnabled } });
                                            showToast(`${moduleName === "docs" ? "문서 (Docs)" : "비밀 관리 (Secrets)"} 모듈을 ${nextEnabled ? "켰습니다" : "껐습니다"}.`);
                                            await refreshSettingsData();
                                        }
                                        catch(err) {
                                            setActionError(`모듈 설정을 변경하지 못했습니다: ${(err as Error).message}`);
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
                                            return `포트 설정을 저장하지 못했습니다: ${(err as Error).message}`;
                                        }
                                    }}
                                    onDisableWebUi={() => {
                                        setConfirmModal({
                                            title: "웹 대시보드 끄기",
                                            message: "127.0.0.1 TCP 포트가 즉시 닫히고 CLI 전용 모드로 전환됩니다.",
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
                                            title: "단일 서버 재시작",
                                            message: "단일 서버를 다시 시작합니다. 재시작 후 WebSocket이 자동으로 복구됩니다.",
                                            confirmLabel: "재시작",
                                            danger: true,
                                            onConfirm: async () => {
                                                await apiRequest("/api/server/restart", { method: "POST" });
                                                showToast("단일 서버 재시작을 요청했습니다.");
                                            },
                                        });
                                    }}
                                    onStopServer={() => {
                                        setConfirmModal({
                                            title: "단일 서버 중지",
                                            message: "단일 서버를 종료하면 이 웹 대시보드 연결도 함께 종료됩니다.",
                                            confirmLabel: "중지",
                                            danger: true,
                                            onConfirm: async () => {
                                                await apiRequest("/api/server/stop", { method: "POST" });
                                                showToast("단일 서버 중지를 요청했습니다.");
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
                                mode={inspectorMode}
                                showRecentStream={activeTab !== "messages"}
                                // a detail that was still loading when its selection was cleared is not shown
                                agentDetail={selectedAgentId != null ? agentDetail : null}
                                taskDetail={selectedTaskId != null ? taskDetail : null}
                                messageDetail={selectedMessageId != null ? messageDetail : null}
                                fileDetail={selectedFile}
                                recentMessages={overview?.messages ?? []}
                                onSelectAgent={(id) => { void handleSelectAgent(id); }}
                                onSaveAgentName={async (agentId, displayName) => {
                                    try {
                                        await apiRequest(`/api/agents/${encodeURIComponent(agentId)}/name`, { method: "PATCH", body: { displayName } });
                                        showToast("이름을 변경했습니다.");
                                        await refreshData();
                                    }
                                    catch(err) {
                                        setActionError(`이름을 변경하지 못했습니다: ${(err as Error).message}`);
                                    }
                                }}
                                onSaveAgentRole={async (agentId, role) => {
                                    try {
                                        await apiRequest(`/api/agents/${encodeURIComponent(agentId)}/role`, { method: "PATCH", body: { role } });
                                        showToast("역할을 변경했습니다.");
                                        await refreshData();
                                    }
                                    catch(err) {
                                        setActionError(`역할을 변경하지 못했습니다: ${(err as Error).message}`);
                                    }
                                }}
                                onRetireAgent={async (agentId) => {
                                    try {
                                        await apiRequest(`/api/agents/${encodeURIComponent(agentId)}/takedown`, { method: "POST" });
                                        showToast("에이전트 카드를 내렸습니다.");
                                        await refreshData();
                                    }
                                    catch(err) {
                                        setActionError(`요청을 처리하지 못했습니다: ${(err as Error).message}`);
                                    }
                                }}
                                onDeleteEndedAgent={async (agentId) => {
                                    try {
                                        await apiRequest(`/api/agents/${encodeURIComponent(agentId)}/ended`, { method: "DELETE" });
                                        if(selectedAgentId === agentId) {
                                            setSelectedAgentId(null);
                                            setAgentDetail(null);
                                        }
                                        showToast("종료 카드를 삭제했습니다.");
                                        await refreshData();
                                    }
                                    catch(err) {
                                        setActionError(`삭제하지 못했습니다: ${(err as Error).message}`);
                                    }
                                }}
                                onMoveTaskStatus={(task, next) => { void handleMoveTaskStatus(task, next); }}
                                onShowEarlierWork={(taskId) => { void handleShowEarlierWork(taskId); }}
                                onDeleteTask={async (taskId) => {
                                    try {
                                        await apiRequest(`/api/tasks/${taskId}`, { method: "DELETE" });
                                        setOlderDone((prev) => prev && { ...prev, tasks: prev.tasks.filter((t) => t.id !== taskId) });
                                        if(selectedTaskId === taskId) {
                                            setSelectedTaskId(null);
                                            setTaskDetail(null);
                                            setInspectorMode("agent");
                                        }
                                        showToast(`작업 #${taskId}를 삭제했습니다.`);
                                        await refreshData();
                                    }
                                    catch(err) {
                                        setActionError(`작업을 삭제하지 못했습니다: ${(err as Error).message}`);
                                    }
                                }}
                                onSelectTask={(id) => { void handleSelectTask(id); }}
                                onSelectMessage={(id) => { void handleSelectMessage(id); }}
                                onDeleteMessage={async (id) => {
                                    try {
                                        await apiRequest(`/api/messages/${id}`, { method: "DELETE" });
                                        if(selectedMessageId === id) {
                                            setSelectedMessageId(null);
                                            setMessageDetail(null);
                                            setInspectorMode("agent");
                                        }
                                        showToast(`메시지 #${id}를 삭제했습니다.`);
                                        await refreshData();
                                    }
                                    catch(err) {
                                        setActionError(`메시지를 삭제하지 못했습니다: ${(err as Error).message}`);
                                    }
                                }}
                                onGotoMessages={() => handleSelectTab("messages")}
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
                        }
                        catch(err) {
                            setActionError(`비밀 값을 저장하지 못했습니다: ${(err as Error).message}`);
                        }
                    }}
                    onDismissSecret={async (id) => {
                        try {
                            await apiRequest("/api/secrets/dismiss", { method: "POST", body: { id } });
                            showToast("비밀 입력 요청을 무시했습니다.");
                            await refreshPendingSecrets();
                        }
                        catch(err) {
                            setActionError(`요청을 처리하지 못했습니다: ${(err as Error).message}`);
                        }
                    }}
                    waitingModal={waitingModal}
                    onCloseWaitingModal={() => setWaitingModal(null)}
                    onConfirmWaiting={async (taskId, waitingOn) => {
                        try {
                            await apiRequest(`/api/tasks/${taskId}/status`, { method: "PATCH", body: { status: "waiting", waitingOn } });
                            setWaitingModal(null);
                            showToast(`작업 #${taskId}를 대기 중 상태로 전환했습니다.`);
                            await refreshData();
                        }
                        catch(err) {
                            setActionError(`상태를 변경하지 못했습니다: ${(err as Error).message}`);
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
                            showToast(`${label} ${ACTION_LABELS[action] || action}을 적용했습니다 (${res.applied}개 파일).`);
                            await refreshSettingsData();
                        }
                        catch(err) {
                            setActionError(`설정을 적용하지 못했습니다: ${(err as Error).message}`);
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
                            setActionError(`요청을 처리하지 못했습니다: ${(err as Error).message}`);
                        }
                    }}
                />

                <Toast.Provider placement="bottom" />
            </div>
        </UIMenuPanel.Provider>
    );
}

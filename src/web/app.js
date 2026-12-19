const state = {
    activeTab: "agents",
    selectedProject: "all",
    overview: null,
    serverInfo: null,
    clients: null,
    runtimeInfo: null,
    pendingSecrets: [],
    workspacesInfo: null,
    secretModalOpen: false,
    waitingModal: null,
    previewModal: null,
    confirmModal: null,
    docsScope: "workspace",
    docsCheckResult: null,
    agentStatusFilter: "all",
    messageKindFilter: "all",
    openFilterMenu: null,
    openHelpKey: null,
    inspectorMode: "agent",
    selectedAgentId: null,
    agentDetail: null,
    selectedTaskId: null,
    taskDetail: null,
    selectedMessageId: null,
    messageDetail: null,
    searchQuery: "",
    searchResults: null,
    searchTimer: null,
    replyToId: null,
    replyToName: null,
    composeDraft: "",
    composeTo: "all",
    composeKind: "note",
    inspectorMsgDraft: "",
    showNewTaskForm: false,
    draggingTaskId: null,
    webUiClosed: false,
    ws: null,
    wsDelayMs: 1000,
    refreshTimer: null,
    toastTimer: null,
    themePreference: "system",
};

const ACTION_LABELS = {
    register: "등록",
    update: "업데이트",
    remove: "등록 해제",
    hooks_on: "Hooks 켜기",
    hooks_off: "Hooks 끄기",
    wake_on: "Wake 켜기",
    wake_off: "Wake 끄기",
};

const CLIENT_STATE_META = {
    registered: { label: "등록됨", cls: "status-success" },
    update_available: { label: "업데이트 가능", cls: "status-waiting" },
    not_registered: { label: "미등록", cls: "" },
    needs_attention: { label: "점검 필요", cls: "status-danger" },
};

const TAB_TITLES = {
    agents: "에이전트 현황",
    tasks: "작업 칸반",
    messages: "메시지 기록",
    settings: "워크스페이스 · 설정",
};

const TASK_STATUS_LABELS = {
    open: "진행 중",
    waiting: "대기 중",
    done: "완료",
};

const MESSAGE_KIND_LABELS = {
    note: "메모",
    question: "질문",
    reply: "답변",
    notice: "공지",
};

const HELP_COPY = {
    modules: {
        title: "내장 모듈",
        body: "Docs 모듈은 프로젝트에 연결된 마크다운 문서 폴더를 인덱싱해 5개 도구로 제공합니다. Secrets 모듈은 .env와 .creds/*.md 파일을 대화 기록에 노출하지 않고 안전하게 다룹니다.",
    },
    workspaces: {
        title: "워크스페이스 공식 규칙",
        body: "프로젝트 폴더 옆의 ../<프로젝트>.docs와 내부 ./*.docs 폴더는 자동으로 연결됩니다. .creds와 .git 같은 점(.) 시작 폴더는 보안상 문서 검색에서 항상 제외됩니다.",
    },
    shim: {
        title: "네이티브 Rust 심",
        body: "각 AI 세션마다 무거운 Node.js 프로세스 대신 1 MB 미만의 Rust 바이너리(concos-shim)를 띄워 단일 서버와 통신합니다. 비활성 상태에서는 Node.js 브리지로 동작합니다.",
    },
};

function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function iconSvg(id, size = 15) {
    return `<svg width="${size}" height="${size}" aria-hidden="true"><use href="#${id}"/></svg>`;
}

function projectName(workspacePath) {
    if(!workspacePath) {
        return "기타";
    }
    const normalized = workspacePath.replace(/\\/g, "/").replace(/\/+$/, "");
    const parts = normalized.split("/");
    return parts[parts.length - 1] || workspacePath;
}

function formatAgo(iso) {
    if(!iso) {
        return "-";
    }
    const diffSeconds = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
    if(diffSeconds < 10) {
        return "방금";
    }
    if(diffSeconds < 60) {
        return `${diffSeconds}초 전`;
    }
    const minutes = Math.floor(diffSeconds / 60);
    if(minutes < 60) {
        return `${minutes}분 전`;
    }
    const hours = Math.floor(minutes / 60);
    if(hours < 24) {
        return `${hours}시간 전`;
    }
    return `${Math.floor(hours / 24)}일 전`;
}

function formatBytes(bytes) {
    if(typeof bytes !== "number" || Number.isFinite(bytes) === false) {
        return "-";
    }
    if(bytes < 1024 * 1024) {
        return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTokens(context) {
    if(!context) {
        return "-";
    }
    const k = Math.round(context.tokens / 1000);
    if(context.window) {
        const w = Math.round(context.window / 1000);
        return `${k}k / ${w}k`;
    }
    return `${k}k`;
}

function contextPercent(context) {
    if(!context || !context.window || context.window <= 0) {
        return 0;
    }
    return Math.min(100, Math.max(0, Math.round((context.tokens / context.window) * 100)));
}

function showToast(message) {
    const toast = document.getElementById("toast-area");
    const text = document.getElementById("toast-text");
    if(!toast || !text) {
        return;
    }
    text.textContent = message;
    toast.classList.remove("hidden");
    if(state.toastTimer != null) {
        window.clearTimeout(state.toastTimer);
    }
    state.toastTimer = window.setTimeout(() => {
        toast.classList.add("hidden");
        state.toastTimer = null;
    }, 4000);
}

function showError(message) {
    const strip = document.getElementById("error-strip");
    const text = document.getElementById("error-strip-text");
    if(!strip || !text) {
        return;
    }
    text.textContent = message;
    strip.classList.remove("hidden");
}

function clearError() {
    const strip = document.getElementById("error-strip");
    const text = document.getElementById("error-strip-text");
    if(strip && text) {
        strip.classList.add("hidden");
        text.textContent = "";
    }
}

function renderHelpButton(key) {
    const copy = HELP_COPY[key];
    if(!copy) {
        return "";
    }
    const isOpen = state.openHelpKey === key;
    return `
        <span class="help-anchor">
            <button class="help-btn" type="button" data-help-toggle="${escapeHtml(key)}" aria-label="${escapeHtml(copy.title)} 설명" aria-expanded="${isOpen ? "true" : "false"}">
                ${iconSvg("i-help", 15)}
            </button>
            ${isOpen ? `<div class="help-popover" role="dialog" aria-label="${escapeHtml(copy.title)}"><strong>${escapeHtml(copy.title)}</strong><p>${escapeHtml(copy.body)}</p></div>` : ""}
        </span>
    `;
}

function renderFilterChip(filterId, label, currentValue, options) {
    const selected = options.find((opt) => opt.value === currentValue) || options[0];
    const isActive = currentValue !== "all";
    const isOpen = state.openFilterMenu === filterId;
    const menuItems = options.map((opt) => {
        const chosen = opt.value === currentValue;
        const disabled = opt.value !== "all" && opt.count === 0;
        const rightMark = chosen ? "✓" : String(opt.count);
        return `<button type="button" role="option" aria-selected="${chosen ? "true" : "false"}" data-filter-id="${escapeHtml(filterId)}" data-filter-value="${escapeHtml(opt.value)}"${disabled ? " disabled" : ""}>${escapeHtml(opt.label)}<span class="n">${escapeHtml(rightMark)}</span></button>`;
    }).join("");

    return `
        <div class="filter">
            <button type="button" class="filter-trigger${isActive ? " active" : ""}" data-filter-toggle="${escapeHtml(filterId)}" aria-haspopup="listbox" aria-expanded="${isOpen ? "true" : "false"}">
                ${escapeHtml(label)}: <b>${escapeHtml(selected ? selected.label : "전체")}</b>
                ${iconSvg("i-chevron-down", 12)}
            </button>
            <div class="filter-menu${isOpen ? "" : " hidden"}" role="listbox">${menuItems}</div>
        </div>
    `;
}

function agentStatusTag(agent) {
    if(agent.ended) {
        return '<span class="status-tag"><span class="dot"></span>종료됨</span>';
    }
    if(agent.blocker) {
        return '<span class="status-tag status-blocked"><span class="dot"></span>막힘</span>';
    }
    if(agent.status === "working") {
        return '<span class="status-tag status-working"><span class="dot"></span>작업 중</span>';
    }
    if(agent.status === "waiting") {
        return '<span class="status-tag status-waiting"><span class="dot"></span>대기 중</span>';
    }
    if(agent.status === "finished") {
        return '<span class="status-tag status-done"><span class="dot"></span>완료</span>';
    }
    return '<span class="status-tag"><span class="dot"></span>유휴</span>';
}

function taskStatusTag(status) {
    if(status === "open") {
        return '<span class="status-tag status-open"><span class="dot"></span>진행 중</span>';
    }
    if(status === "waiting") {
        return '<span class="status-tag status-waiting"><span class="dot"></span>대기 중</span>';
    }
    if(status === "done") {
        return '<span class="status-tag status-done"><span class="dot"></span>완료</span>';
    }
    return `<span class="status-tag"><span class="dot"></span>${escapeHtml(status)}</span>`;
}

function messageKindTag(kind, posted) {
    if(posted || kind === "notice") {
        return '<span class="status-tag status-open"><span class="dot"></span>공지</span>';
    }
    if(kind === "question") {
        return '<span class="status-tag status-waiting"><span class="dot"></span>질문</span>';
    }
    if(kind === "reply") {
        return '<span class="status-tag status-done"><span class="dot"></span>답변</span>';
    }
    return `<span class="status-tag"><span class="dot"></span>${escapeHtml(MESSAGE_KIND_LABELS[kind] || kind)}</span>`;
}

function matchesProject(workspacePath) {
    if(state.selectedProject === "all") {
        return true;
    }
    return projectName(workspacePath) === state.selectedProject;
}

function getScopedAgents() {
    if(!state.overview) {
        return { all: [], live: [], ended: [] };
    }
    const all = (state.overview.agents || []).filter((agent) => !agent.human && matchesProject(agent.workspace_path));
    return {
        all,
        live: all.filter((agent) => !agent.ended),
        ended: all.filter((agent) => agent.ended),
    };
}

function getScopedTasks() {
    if(!state.overview) {
        return [];
    }
    return (state.overview.tasks || []).filter((task) => matchesProject(task.workspace_path));
}

function switchTab(tabName) {
    state.activeTab = tabName;
    state.openFilterMenu = null;
    state.openHelpKey = null;
    document.querySelectorAll(".nav-item[data-tab]").forEach((item) => {
        const active = item.dataset.tab === tabName;
        item.classList.toggle("active", active);
        if(active) {
            item.setAttribute("aria-current", "page");
        }
        else {
            item.removeAttribute("aria-current");
        }
    });
    document.querySelectorAll(".panel").forEach((panel) => {
        panel.classList.toggle("active", panel.id === `panel-${tabName}`);
    });
    renderTopbarAndMetrics();
    if(tabName === "settings") {
        refreshSettingsData();
    }
    else {
        renderAll();
    }
}

async function apiRequest(path, options = {}) {
    const method = (options.method || "GET").toUpperCase();
    const headers = {};
    if(method !== "GET" && method !== "HEAD") {
        headers["X-Concos-UI"] = "1";
    }
    if(options.body !== undefined) {
        headers["Content-Type"] = "application/json";
    }
    const response = await fetch(path, {
        method,
        credentials: "same-origin",
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const text = await response.text();
    let payload = null;
    try {
        payload = text ? JSON.parse(text) : null;
    }
    catch {
        payload = { error: text };
    }
    if(!response.ok) {
        throw new Error((payload && payload.error) || `HTTP ${response.status}`);
    }
    return payload;
}

function renderRail() {
    const versionElement = document.getElementById("server-version");
    if(state.serverInfo && versionElement) {
        versionElement.textContent = `v${state.serverInfo.version}`;
    }

    const projectsHost = document.getElementById("rail-projects");
    if(state.overview && projectsHost) {
        const allAgents = (state.overview.agents || []).filter((agent) => !agent.human);
        const allLive = allAgents.filter((agent) => !agent.ended);
        const allTasks = state.overview.tasks || [];
        const anyBlocked = allLive.some((agent) => Boolean(agent.blocker));

        const projectStats = new Map();
        for(const agent of allAgents) {
            const name = projectName(agent.workspace_path);
            const entry = projectStats.get(name) || { live: 0, blocked: 0, tasks: 0 };
            if(!agent.ended) {
                entry.live += 1;
                if(agent.blocker) {
                    entry.blocked += 1;
                }
            }
            projectStats.set(name, entry);
        }
        for(const task of allTasks) {
            const name = projectName(task.workspace_path);
            const entry = projectStats.get(name) || { live: 0, blocked: 0, tasks: 0 };
            if(task.status !== "done") {
                entry.tasks += 1;
            }
            projectStats.set(name, entry);
        }

        if(state.selectedProject !== "all" && !projectStats.has(state.selectedProject)) {
            state.selectedProject = "all";
        }

        const sortedProjects = [...projectStats.entries()].sort((a, b) => {
            if(b[1].live !== a[1].live) {
                return b[1].live - a[1].live;
            }
            return a[0].localeCompare(b[0]);
        });

        const allBtn = `
            <button type="button" class="nav-item${state.selectedProject === "all" ? " active" : ""}" data-project="all">
                ${iconSvg("i-folder", 14)}
                <span class="nav-label">전체 프로젝트</span>
                ${anyBlocked ? '<span class="nav-dot-err" aria-label="막힘 있음"></span>' : ""}
                <span class="nav-cnt tabular">${allLive.length}</span>
            </button>
        `;

        const projectBtns = sortedProjects.map(([name, info]) => {
            const active = state.selectedProject === name ? " active" : "";
            return `
                <button type="button" class="nav-item${active}" data-project="${escapeHtml(name)}">
                    ${iconSvg("i-folder", 14)}
                    <span class="nav-label">${escapeHtml(name)}</span>
                    ${info.blocked > 0 ? '<span class="nav-dot-err" aria-label="막힘 있음"></span>' : ""}
                    <span class="nav-cnt tabular">${info.live}</span>
                </button>
            `;
        }).join("");

        projectsHost.innerHTML = allBtn + projectBtns;

        const scopedAgents = getScopedAgents();
        const scopedTasks = getScopedTasks();
        const scopedBlocked = scopedAgents.live.filter((agent) => Boolean(agent.blocker)).length;

        document.getElementById("tab-count-agents").textContent = String(scopedAgents.live.length);
        document.getElementById("tab-alert-agents").classList.toggle("hidden", scopedBlocked === 0);
        document.getElementById("tab-count-tasks").textContent = String(scopedTasks.filter((task) => task.status !== "done").length);
        document.getElementById("tab-count-messages").textContent = String(state.overview.message_count ?? (state.overview.messages || []).length);

        const msgAlert = document.getElementById("tab-alert-messages");
        if(state.overview.unread_for_person > 0) {
            msgAlert.textContent = String(state.overview.unread_for_person);
            msgAlert.classList.remove("hidden");
        }
        else {
            msgAlert.classList.add("hidden");
        }

        const series = (state.overview.activity && state.overview.activity.events_per_minute) || [];
        const maxValue = Math.max(1, ...series);
        const barWidth = series.length > 0 ? 100 / series.length : 10;
        const bars = series.map((value, index) => {
            const height = Math.max(2, Math.round((value / maxValue) * 16));
            const x = (index * barWidth).toFixed(2);
            const y = 18 - height;
            return `<rect x="${x}" y="${y}" width="${Math.max(1, barWidth - 0.8).toFixed(2)}" height="${height}" rx="0.8" fill="currentColor" opacity="${value > 0 ? "0.78" : "0.18"}" />`;
        }).join("");
        const chart = document.getElementById("activity-chart");
        if(chart) {
            chart.innerHTML = `<svg viewBox="0 0 100 18" preserveAspectRatio="none" style="color: var(--accent)">${bars}</svg>`;
        }
    }

    renderRailSecretCard();
}

function renderRailSecretCard() {
    const card = document.getElementById("rail-secret-card");
    if(!card) {
        return;
    }
    const count = state.pendingSecrets.length;
    if(count === 0) {
        card.classList.add("hidden");
        card.innerHTML = "";
        return;
    }
    const first = state.pendingSecrets[0];
    const extra = count > 1 ? ` 외 ${count - 1}건` : "";
    card.classList.remove("hidden");
    card.innerHTML = `
        <div class="rail-secret-head">
            ${iconSvg("i-key", 14)}
            <span>비밀 입력 대기 ${count}건</span>
        </div>
        <div class="rail-secret-meta">
            <strong>${escapeHtml(first.projectName)}</strong><br>
            <code class="inline-code">${escapeHtml(first.file)}</code> · <code>${escapeHtml(first.key)}</code>${escapeHtml(extra)}
        </div>
        <button class="btn btn-xs" data-action="open-secret-modal" type="button">비밀 입력</button>
    `;
}

function renderTopbarAndMetrics() {
    const crumb = document.getElementById("center-crumb");
    const scopeLabel = state.selectedProject === "all" ? "전체 프로젝트" : state.selectedProject;
    if(crumb) {
        crumb.innerHTML = `<span class="crumb-muted">${escapeHtml(scopeLabel)}</span> <span class="crumb-sep">/</span> <span>${escapeHtml(TAB_TITLES[state.activeTab] || "에이전트 현황")}</span>`;
    }

    const primarySlot = document.getElementById("center-primary-slot");
    if(primarySlot) {
        if(state.activeTab === "agents") {
            primarySlot.innerHTML = `<button class="btn" data-action="wake-all" type="button">${iconSvg("i-bell", 14)}모두 깨우기</button>`;
        }
        else if(state.activeTab === "tasks") {
            primarySlot.innerHTML = `<button class="btn" data-action="toggle-new-task" type="button">${iconSvg(state.showNewTaskForm ? "i-x" : "i-plus", 14)}${state.showNewTaskForm ? "닫기" : "새 작업"}</button>`;
        }
        else if(state.activeTab === "messages") {
            primarySlot.innerHTML = `<button class="btn" data-action="focus-compose" type="button">${iconSvg("i-plus", 14)}메시지 작성</button>`;
        }
        else {
            primarySlot.innerHTML = `<button class="btn btn-secondary" data-action="refresh-settings" type="button">${iconSvg("i-refresh", 14)}새로고침</button>`;
        }
    }

    const strip = document.getElementById("metrics-strip");
    if(!strip || !state.overview) {
        return;
    }

    const { live, ended } = getScopedAgents();
    const workingCount = live.filter((agent) => agent.status === "working" && !agent.blocker).length;
    const waitingCount = live.filter((agent) => agent.status === "waiting" && !agent.blocker).length;
    const blockedCount = live.filter((agent) => Boolean(agent.blocker)).length;
    const idleCount = live.filter((agent) => (agent.status === "idle" || agent.status === "finished") && !agent.blocker).length;
    const unreadCount = state.overview.unread_for_person || 0;
    const flaggedCount = live.filter((agent) => (agent.issues || []).length > 0).length;

    const runtime = state.runtimeInfo;
    const modules = runtime && runtime.settings && runtime.settings.modules ? runtime.settings.modules : null;
    const moduleBadges = modules
        ? `<span class="chip">Docs ${modules.docs && modules.docs.enabled ? "ON" : "OFF"}</span><span class="chip">Secrets ${modules.secrets && modules.secrets.enabled ? "ON" : "OFF"}</span>`
        : "";

    if(state.activeTab === "agents") {
        const statusOptions = [
            { value: "all", label: "전체", count: live.length },
            { value: "working", label: "작업 중", count: workingCount },
            { value: "waiting", label: "대기 중", count: waitingCount },
            { value: "blocked", label: "막힘", count: blockedCount },
            { value: "idle", label: "유휴", count: idleCount },
            { value: "ended", label: "종료됨", count: ended.length },
        ];
        strip.innerHTML = `
            <span class="metric-item">작업 중 <b class="ok">${workingCount}</b></span>
            <span class="metric-item">막힘 <b class="${blockedCount > 0 ? "err" : ""}">${blockedCount}</b></span>
            <span class="metric-item">대기 중 <b>${waitingCount}</b></span>
            <span class="metric-item">미확인 <b class="${unreadCount > 0 ? "warn" : ""}">${unreadCount}</b></span>
            <span class="metric-item">종료 <b>${ended.length}</b></span>
            <span class="metrics-right">
                ${moduleBadges}
                ${renderFilterChip("agent-status", "상태", state.agentStatusFilter, statusOptions)}
                ${flaggedCount > 0 ? `<button class="btn btn-secondary btn-xs" data-action="retire-flagged" type="button">문제 카드 정리 (${flaggedCount})</button>` : ""}
                ${ended.length > 0 ? `<button class="btn btn-secondary btn-xs" data-action="clear-ended" type="button">종료 정리 (${ended.length})</button>` : ""}
            </span>
        `;
    }
    else if(state.activeTab === "tasks") {
        const tasks = getScopedTasks();
        const openCount = tasks.filter((t) => t.status === "open").length;
        const waitCount = tasks.filter((t) => t.status === "waiting").length;
        const doneCount = tasks.filter((t) => t.status === "done").length;
        strip.innerHTML = `
            <span class="metric-item">진행 중 <b class="ok">${openCount}</b></span>
            <span class="metric-item">대기 중 <b class="${waitCount > 0 ? "warn" : ""}">${waitCount}</b></span>
            <span class="metric-item">완료 <b>${doneCount}</b></span>
            <span class="metrics-right">
                <small>카드를 끌어 상태를 변경하거나 버튼으로 이동할 수 있습니다.</small>
            </span>
        `;
    }
    else if(state.activeTab === "messages") {
        const rawMessages = state.searchResults ? state.searchResults.messages : (state.overview.messages || []);
        const kindOptions = [
            { value: "all", label: "전체", count: rawMessages.length },
            { value: "question", label: "질문", count: rawMessages.filter((m) => m.kind === "question").length },
            { value: "note", label: "메모", count: rawMessages.filter((m) => m.kind === "note").length },
            { value: "reply", label: "답변", count: rawMessages.filter((m) => m.kind === "reply").length },
            { value: "notice", label: "공지", count: rawMessages.filter((m) => m.posted || m.kind === "notice").length },
        ];
        strip.innerHTML = `
            <span class="metric-item">표시 메시지 <b>${rawMessages.length}</b></span>
            <span class="metric-item">미확인 <b class="${unreadCount > 0 ? "warn" : ""}">${unreadCount}</b></span>
            <span class="metrics-right">
                ${renderFilterChip("message-kind", "종류", state.messageKindFilter, kindOptions)}
                <button class="btn btn-secondary btn-xs" data-action="delete-read" type="button">읽은 메시지 정리</button>
                <button class="btn btn-secondary btn-xs" data-action="tidy-notices" type="button">공지 정리 요청</button>
            </span>
        `;
    }
    else {
        const server = (runtime && runtime.server) || state.serverInfo || {};
        const shim = (runtime && runtime.nativeShim) || { active: false };
        const wsCount = state.workspacesInfo ? (state.workspacesInfo.workspaces || []).length : 0;
        strip.innerHTML = `
            <span class="metric-item">버전 <b>v${escapeHtml(server.version || "-")}</b></span>
            <span class="metric-item">PID <b>${escapeHtml(server.pid ?? "-")}</b></span>
            <span class="metric-item">워크스페이스 <b>${wsCount}</b></span>
            <span class="metrics-right">
                ${moduleBadges}
                <span class="chip">${shim.active ? "Rust 심 활성" : "Node.js 폴백"}</span>
            </span>
        `;
    }

    // Room-level alert banner (file edit overlap / flagged / unread)
    const allLive = (state.overview.agents || []).filter((agent) => !agent.ended && !agent.human);
    const editMap = new Map();
    for(const agent of allLive) {
        for(const filePath of agent.editing || []) {
            const list = editMap.get(filePath) || [];
            list.push(agent.name);
            editMap.set(filePath, list);
        }
    }
    const warnings = [];
    for(const [filePath, owners] of editMap.entries()) {
        if(owners.length > 1) {
            warnings.push(`편집 겹침: ${filePath} (${owners.join(", ")})`);
        }
    }
    const totalFlagged = allLive.filter((agent) => (agent.issues || []).length > 0).length;
    if(totalFlagged > 0) {
        warnings.push(`확인이 필요한 에이전트가 ${totalFlagged}개 있습니다.`);
    }
    if(unreadCount > 0) {
        warnings.push(`읽지 않은 메시지가 ${unreadCount}건 있습니다.`);
    }

    const banner = document.getElementById("alert-banner");
    if(banner) {
        if(warnings.length > 0) {
            banner.classList.remove("hidden");
            banner.classList.toggle("banner-error", warnings[0].startsWith("편집 겹침"));
            banner.classList.toggle("banner-warn", !warnings[0].startsWith("편집 겹침"));
            banner.innerHTML = `${iconSvg("i-alert", 15)}<span><strong>주의</strong> ${escapeHtml(warnings.join(" "))}</span>`;
        }
        else {
            banner.classList.add("hidden");
            banner.innerHTML = "";
        }
    }
}

function renderAgentsPanel() {
    const panel = document.getElementById("panel-agents");
    if(!state.overview) {
        panel.innerHTML = `<div class="empty"><div class="empty-icon">${iconSvg("i-agents", 24)}</div><h3>에이전트 정보를 불러오는 중입니다</h3><p>단일 서버에서 현재 상태를 읽고 있습니다.</p></div>`;
        return;
    }

    const { live, ended } = getScopedAgents();
    const candidates = state.agentStatusFilter === "ended" ? ended : live;
    const query = state.searchQuery.trim().toLowerCase();

    const filtered = candidates.filter((agent) => {
        if(state.agentStatusFilter !== "all" && state.agentStatusFilter !== "ended") {
            if(state.agentStatusFilter === "blocked" && !agent.blocker) {
                return false;
            }
            else if(state.agentStatusFilter === "idle" && !((agent.status === "idle" || agent.status === "finished") && !agent.blocker)) {
                return false;
            }
            else if(state.agentStatusFilter !== "blocked" && state.agentStatusFilter !== "idle") {
                if(agent.status !== state.agentStatusFilter || agent.blocker) {
                    return false;
                }
            }
        }
        if(query) {
            const haystack = [
                agent.name,
                agent.client,
                agent.role,
                agent.task,
                agent.next_step,
                agent.blocker,
                projectName(agent.workspace_path),
            ].filter(Boolean).join(" ").toLowerCase();
            if(!haystack.includes(query)) {
                return false;
            }
        }
        return true;
    });

    // Sort: blocked first, then working, then waiting, then updated_at desc
    filtered.sort((a, b) => {
        const rank = (item) => {
            if(item.blocker) return 0;
            if(item.status === "working") return 1;
            if(item.status === "waiting") return 2;
            if(item.status === "idle") return 3;
            return 4;
        };
        const diff = rank(a) - rank(b);
        if(diff !== 0) {
            return diff;
        }
        return Date.parse(b.updated_at || 0) - Date.parse(a.updated_at || 0);
    });

    if(filtered.length === 0) {
        const hasFilter = state.agentStatusFilter !== "all" || state.selectedProject !== "all" || query.length > 0;
        panel.innerHTML = `
            <div class="empty">
                <div class="empty-icon">${iconSvg("i-agents", 24)}</div>
                <h3>${hasFilter ? "조건에 맞는 에이전트가 없습니다" : "연결된 에이전트가 없습니다"}</h3>
                <p>${hasFilter ? "프로젝트나 상태 필터를 초기화하면 전체 에이전트를 볼 수 있습니다." : "AI 세션이 concos MCP에 연결되면 여기에 표시됩니다."}</p>
                ${hasFilter ? '<button class="btn btn-secondary" data-action="reset-agent-filters" type="button">필터 초기화</button>' : ""}
            </div>
        `;
        return;
    }

    const headHtml = `
        <div class="agent-table-head">
            <span>에이전트</span>
            <span>상태</span>
            <span>현재 작업 · 메모</span>
            <span>컨텍스트</span>
            <span style="text-align: right">갱신</span>
        </div>
    `;

    const rowsHtml = filtered.map((agent) => {
        const selectedClass = state.inspectorMode === "agent" && state.selectedAgentId === agent.agent_id ? " selected" : "";
        const pendingText = agent.pending_count > 0 ? ` · 대기 ${agent.pending_count}` : "";
        const issueText = (agent.issues || []).length > 0 ? ` · 점검 ${(agent.issues || []).length}` : "";
        const primaryNote = agent.task || agent.role || "진행 중인 작업 없음";
        const subNote = agent.blocker
            ? `막힘: ${agent.blocker}`
            : (agent.next_step || (agent.task && agent.role ? agent.role : ""));
        const pct = contextPercent(agent.context);
        return `
            <div class="agent-row${selectedClass}" data-agent-id="${escapeHtml(agent.agent_id)}" role="button" tabindex="0">
                <div class="agent-name-cell">
                    <strong>${escapeHtml(agent.name)}</strong>
                    <small>${escapeHtml(agent.client)} · ${escapeHtml(projectName(agent.workspace_path))}${escapeHtml(pendingText)}${escapeHtml(issueText)}</small>
                </div>
                <div>${agentStatusTag(agent)}</div>
                <div class="agent-task-cell">
                    <span>${escapeHtml(primaryNote)}</span>
                    ${subNote ? `<small class="${agent.blocker ? "err" : ""}">${escapeHtml(subNote)}</small>` : ""}
                </div>
                <div class="ctx-cell tabular">
                    <div>${escapeHtml(formatTokens(agent.context))}</div>
                    <div class="ctx-bar"><div class="ctx-fill${pct >= 75 ? " high" : ""}" style="width: ${pct}%"></div></div>
                </div>
                <div class="ago-cell tabular">${escapeHtml(formatAgo(agent.updated_at))}</div>
            </div>
        `;
    }).join("");

    panel.innerHTML = headHtml + rowsHtml;
}

function renderTasksPanel() {
    const panel = document.getElementById("panel-tasks");
    if(!state.overview) {
        panel.innerHTML = `<div class="empty"><div class="empty-icon">${iconSvg("i-tasks", 24)}</div><h3>작업 목록을 불러오는 중입니다</h3><p>잠시만 기다려 주세요.</p></div>`;
        return;
    }

    const newTaskForm = state.showNewTaskForm ? `
        <div class="card-box">
            <div class="card-box-head">
                <h2>새 작업 만들기</h2>
            </div>
            <div class="card-box-body">
                <form id="new-task-form" style="display: flex; flex-direction: column; gap: 10px">
                    <div>
                        <label class="field-label" for="new-task-title">제목</label>
                        <input id="new-task-title" class="input" placeholder="작업 제목을 입력합니다" maxlength="100" required>
                    </div>
                    <div>
                        <label class="field-label" for="new-task-instruction">지시 내용</label>
                        <textarea id="new-task-instruction" class="textarea" placeholder="에이전트가 수행할 지시 내용을 입력합니다" maxlength="2000" required></textarea>
                    </div>
                    <div>
                        <label class="field-label" for="new-task-waiting-on">대기 사유 (선택)</label>
                        <input id="new-task-waiting-on" class="input" placeholder="입력하면 대기 중 상태로 생성합니다" maxlength="200">
                    </div>
                    <div class="row-flex" style="justify-content: flex-end">
                        <button class="btn btn-secondary" data-action="toggle-new-task" type="button">취소</button>
                        <button class="btn" type="submit">저장</button>
                    </div>
                </form>
            </div>
        </div>
    ` : "";

    const query = state.searchQuery.trim().toLowerCase();
    const tasks = getScopedTasks().filter((task) => {
        if(!query) {
            return true;
        }
        const haystack = [
            `#${task.id}`,
            task.title,
            task.waiting_on,
            (task.on || []).join(" "),
            projectName(task.workspace_path),
        ].filter(Boolean).join(" ").toLowerCase();
        return haystack.includes(query);
    });

    const columns = [
        { status: "open", label: "진행 중", dot: "open" },
        { status: "waiting", label: "대기 중", dot: "waiting" },
        { status: "done", label: "완료", dot: "done" },
    ];

    const boardHtml = columns.map((col) => {
        const colTasks = tasks.filter((task) => task.status === col.status);
        const cardsHtml = colTasks.length === 0
            ? `<div class="kanban-empty">${escapeHtml(col.label)} 작업이 없습니다.</div>`
            : colTasks.map((task) => {
                const selectedClass = state.inspectorMode === "task" && state.selectedTaskId === task.id ? " selected" : "";
                const people = (task.on || []).length > 0 ? task.on.join(", ") : "배정 없음";
                const moveBtns = [];
                if(col.status !== "open") {
                    moveBtns.push(`<button type="button" class="kb-move-btn" data-action="task-status" data-task-id="${task.id}" data-status="open">진행</button>`);
                }
                if(col.status !== "waiting") {
                    moveBtns.push(`<button type="button" class="kb-move-btn" data-action="open-waiting-modal" data-task-id="${task.id}" data-task-title="${escapeHtml(task.title)}" data-waiting-reason="${escapeHtml(task.waiting_on || "")}">대기</button>`);
                }
                if(col.status !== "done") {
                    moveBtns.push(`<button type="button" class="kb-move-btn" data-action="task-status" data-task-id="${task.id}" data-status="done">완료</button>`);
                }
                return `
                    <article class="kanban-card${selectedClass}" draggable="true" data-task-id="${task.id}" data-task-status="${escapeHtml(task.status)}" data-task-title="${escapeHtml(task.title)}" data-waiting-reason="${escapeHtml(task.waiting_on || "")}" tabindex="0">
                        <div class="kanban-card-top">
                            <span class="row-flex" style="gap: 6px">
                                <span class="kanban-id">#${task.id}</span>
                                <span class="chip">${escapeHtml(projectName(task.workspace_path))}</span>
                            </span>
                            <span class="tabular">${escapeHtml(formatAgo(task.updated_at))}</span>
                        </div>
                        <div class="kanban-title">${escapeHtml(task.title)}</div>
                        ${task.waiting_on ? `<div class="kanban-wait">${escapeHtml(task.waiting_on)}</div>` : ""}
                        <div class="kanban-foot">
                            <span title="${escapeHtml(people)}">${escapeHtml(people)}</span>
                            <div class="kanban-moves">${moveBtns.join("")}</div>
                        </div>
                    </article>
                `;
            }).join("");

        return `
            <div class="kanban-col" data-kanban-col="${escapeHtml(col.status)}">
                <div class="kanban-col-head">
                    <span class="kanban-col-title"><span class="kb-dot ${col.dot}"></span>${escapeHtml(col.label)}</span>
                    <span class="chip tabular">${colTasks.length}</span>
                </div>
                <div class="kanban-list">${cardsHtml}</div>
            </div>
        `;
    }).join("");

    panel.innerHTML = `<div class="panel-pad">${newTaskForm}<div class="kanban-board">${boardHtml}</div></div>`;
}

function renderMessagesPanel() {
    const panel = document.getElementById("panel-messages");
    if(!state.overview) {
        panel.innerHTML = `<div class="empty"><div class="empty-icon">${iconSvg("i-messages", 24)}</div><h3>메시지를 불러오는 중입니다</h3><p>잠시만 기다려 주세요.</p></div>`;
        return;
    }

    const liveAgents = (state.overview.agents || []).filter((agent) => !agent.ended && !agent.human);
    const rawMessages = state.searchResults ? state.searchResults.messages : (state.overview.messages || []);

    const scopedAgentIds = new Set(getScopedAgents().all.map((a) => a.agent_id));
    const filtered = rawMessages.filter((message) => {
        if(state.selectedProject !== "all" && scopedAgentIds.size > 0) {
            const matchesSender = scopedAgentIds.has(message.from_id);
            const matchesRecipient = !message.to_name || message.to_name === "전체" || (message.to_ids || []).some((id) => scopedAgentIds.has(id));
            if(!matchesSender && !matchesRecipient) {
                return false;
            }
        }
        if(state.messageKindFilter === "all") {
            return true;
        }
        if(state.messageKindFilter === "notice") {
            return Boolean(message.posted) || message.kind === "notice";
        }
        return message.kind === state.messageKindFilter;
    });

    const recipientOptions = [
        `<option value="all"${state.composeTo === "all" ? " selected" : ""}>전체 공지 (all)</option>`,
        ...liveAgents.map((agent) => `<option value="${escapeHtml(agent.agent_id)}"${state.composeTo === agent.agent_id ? " selected" : ""}>${escapeHtml(agent.name)} (${escapeHtml(agent.client)})</option>`),
    ].join("");

    const composeHtml = `
        <div class="card-box">
            <div class="card-box-head">
                <h2>새 메시지 보내기</h2>
                ${state.replyToId ? `<div class="row-flex"><span class="status-tag status-open"><span class="dot"></span>#${state.replyToId} ${escapeHtml(state.replyToName || "")} 답장</span><button class="btn btn-ghost btn-xs" data-action="clear-reply" type="button">취소</button></div>` : ""}
            </div>
            <div class="card-box-body">
                <form id="compose-form" style="display: flex; flex-direction: column; gap: 10px">
                    <div class="row-flex">
                        <select id="compose-to" class="select" style="max-width: 240px" aria-label="받는 대상">${recipientOptions}</select>
                        <select id="compose-kind" class="select" style="max-width: 140px" aria-label="메시지 종류">
                            <option value="note"${state.composeKind === "note" ? " selected" : ""}>메모 (note)</option>
                            <option value="question"${state.composeKind === "question" ? " selected" : ""}>질문 (question)</option>
                            <option value="reply"${state.composeKind === "reply" ? " selected" : ""}>답변 (reply)</option>
                            <option value="notice"${state.composeKind === "notice" ? " selected" : ""}>공지 (notice)</option>
                        </select>
                    </div>
                    <textarea id="compose-text" class="textarea" placeholder="보낼 메시지 내용을 입력합니다">${escapeHtml(state.composeDraft)}</textarea>
                    <div class="row-flex" style="justify-content: flex-end">
                        <button class="btn" type="submit">전송</button>
                    </div>
                </form>
            </div>
        </div>
    `;

    const feedHtml = filtered.length === 0
        ? `
            <div class="empty">
                <div class="empty-icon">${iconSvg("i-messages", 24)}</div>
                <h3>표시할 메시지가 없습니다</h3>
                <p>검색어 또는 종류 필터를 조정하거나 새 메시지를 보낼 수 있습니다.</p>
            </div>
        `
        : filtered.map((message) => {
            const selectedClass = state.inspectorMode === "message" && state.selectedMessageId === message.id ? " selected" : "";
            const topics = (message.topics || []).map((topic) => `<span class="chip">${escapeHtml(topic)}</span>`).join("");
            const preview = message.text.length > 260 ? `${message.text.slice(0, 260)}...` : message.text;
            return `
                <article class="msg-row${selectedClass}" data-message-id="${message.id}" tabindex="0">
                    <div class="msg-top">
                        <span class="row-flex" style="gap: 6px; font-weight: 600">
                            <span>#${message.id} ${escapeHtml(message.from_name)}</span>
                            <span style="color: var(--muted)">${iconSvg("i-chevron-right", 13)}</span>
                            <span>${escapeHtml(message.to_name || "전체")}</span>
                        </span>
                        <div class="row-flex">
                            ${messageKindTag(message.kind, message.posted)}
                            <small class="tabular">${escapeHtml(formatAgo(message.at))}</small>
                        </div>
                    </div>
                    <p class="msg-text">${escapeHtml(preview)}</p>
                    <div class="msg-foot">
                        <div class="row-flex">${topics}</div>
                        <div class="row-flex">
                            <button class="btn btn-secondary btn-xs" data-action="reply-message" data-message-id="${message.id}" data-from-name="${escapeHtml(message.from_name)}" type="button">답장</button>
                            <button class="btn btn-danger btn-xs" data-action="delete-message" data-message-id="${message.id}" type="button">삭제</button>
                        </div>
                    </div>
                </article>
            `;
        }).join("");

    panel.innerHTML = `
        <div class="panel-pad">
            ${composeHtml}
            <section class="card-box">
                <div class="card-box-head">
                    <h2>메시지 기록 <span class="chip tabular">${filtered.length}</span></h2>
                    ${state.searchQuery.trim() ? `<small>검색어: "${escapeHtml(state.searchQuery.trim())}"</small>` : ""}
                </div>
                ${feedHtml}
            </section>
        </div>
    `;
}

function renderClientActions(client) {
    const buttons = [];
    if(!client.registered) {
        buttons.push(`<button class="btn btn-secondary btn-xs" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="register" type="button">등록</button>`);
    }
    if(client.updateAvailable) {
        buttons.push(`<button class="btn btn-secondary btn-xs" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="update" type="button">업데이트</button>`);
    }
    if(client.supportsHooks) {
        if(client.hooksState !== "on") {
            buttons.push(`<button class="btn btn-secondary btn-xs" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="hooks_on" type="button">Hooks 켜기</button>`);
        }
        if(client.hooksState === "on" || client.hooksState === "partial") {
            buttons.push(`<button class="btn btn-secondary btn-xs" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="hooks_off" type="button">Hooks 끄기</button>`);
        }
    }
    if(client.supportsWake) {
        if(!client.wakeOn) {
            buttons.push(`<button class="btn btn-secondary btn-xs" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="wake_on" type="button">Wake 켜기</button>`);
        }
        else {
            buttons.push(`<button class="btn btn-secondary btn-xs" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="wake_off" type="button">Wake 끄기</button>`);
        }
    }
    if(client.registered || client.hooksState === "on" || client.hooksState === "partial") {
        buttons.push(`<button class="btn btn-danger btn-xs" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="remove" type="button">해제</button>`);
    }
    return buttons.join("");
}

function renderSettingsPanel() {
    const panel = document.getElementById("panel-settings");
    if(state.webUiClosed) {
        panel.innerHTML = `
            <div class="panel-pad">
                <section class="card-box">
                    <div class="empty">
                        <div class="empty-icon">${iconSvg("i-server", 24)}</div>
                        <h3>웹 대시보드가 종료되었습니다</h3>
                        <p>127.0.0.1 TCP 포트가 닫혔습니다. 다시 열려면 터미널에서 <code class="inline-code">concos web</code>을 실행하세요.</p>
                    </div>
                </section>
            </div>
        `;
        return;
    }

    const query = state.searchQuery.trim().toLowerCase();

    const clientsBody = (() => {
        if(state.clients == null) {
            return '<div class="card-box-body"><small>클라이언트 등록 정보를 불러오는 중입니다.</small></div>';
        }
        const visibleClients = state.clients.filter((client) => !query || client.label.toLowerCase().includes(query) || client.id.toLowerCase().includes(query));
        if(visibleClients.length === 0) {
            return '<div class="card-box-body"><small>표시할 클라이언트가 없습니다.</small></div>';
        }
        return visibleClients.map((client) => {
            const meta = CLIENT_STATE_META[client.state] || { label: client.state, cls: "" };
            const hooksTag = client.supportsHooks
                ? `<span class="status-tag ${client.hooksState === "on" ? "status-success" : client.hooksState === "partial" ? "status-waiting" : ""}"><span class="dot"></span>Hooks ${escapeHtml(client.hooksState || "off")}</span>`
                : '<span class="chip">Hooks 미지원</span>';
            const wakeTag = client.supportsWake
                ? `<span class="status-tag ${client.wakeOn ? "status-success" : ""}"><span class="dot"></span>Wake ${client.wakeOn ? "켜짐" : "꺼짐"}</span>`
                : "";
            const problems = (client.problems || []).length > 0
                ? `<ul class="problem-list">${client.problems.map((problem) => `<li>${escapeHtml(problem)}</li>`).join("")}</ul>`
                : "";
            return `
                <div class="setting-row">
                    <div class="setting-row-top">
                        <div class="row-flex">
                            <strong>${escapeHtml(client.label)}</strong>
                            <span class="status-tag ${meta.cls}"><span class="dot"></span>${escapeHtml(meta.label)}</span>
                            ${hooksTag}
                            ${wakeTag}
                        </div>
                        <div class="row-flex">${renderClientActions(client)}</div>
                    </div>
                    <div class="mono-path">MCP: ${escapeHtml(client.mcpPath)}${client.hooksPath ? ` · Hooks: ${escapeHtml(client.hooksPath)}` : ""}</div>
                    ${problems}
                </div>
            `;
        }).join("");
    })();

    const runtime = state.runtimeInfo;
    const modules = runtime && runtime.settings && runtime.settings.modules
        ? runtime.settings.modules
        : { docs: { enabled: true }, secrets: { enabled: true } };
    const docsEnabled = Boolean(modules.docs && modules.docs.enabled);
    const secretsEnabled = Boolean(modules.secrets && modules.secrets.enabled);

    const modulesBody = `
        <div class="setting-row">
            <div class="setting-row-top">
                <div>
                    <div class="row-flex">
                        <strong>Docs (librian)</strong>
                        <span class="status-tag ${docsEnabled ? "status-success" : ""}"><span class="dot"></span>${docsEnabled ? "켜짐" : "꺼짐"}</span>
                    </div>
                    <small>*.docs 마크다운 폴더를 인덱싱해 5개 문서 도구를 제공합니다.</small>
                </div>
                <button class="btn ${docsEnabled ? "btn-secondary" : ""} btn-xs" data-action="toggle-module" data-module="docs" data-next="${docsEnabled ? "false" : "true"}" type="button">${docsEnabled ? "끄기" : "켜기"}</button>
            </div>
        </div>
        <div class="setting-row">
            <div class="setting-row-top">
                <div>
                    <div class="row-flex">
                        <strong>Secrets (env-tweezers)</strong>
                        <span class="status-tag ${secretsEnabled ? "status-success" : ""}"><span class="dot"></span>${secretsEnabled ? "켜짐" : "꺼짐"}</span>
                    </div>
                    <small>.env와 .creds/*.md 파일을 대화에 노출하지 않고 9개 도구로 관리합니다.</small>
                </div>
                <button class="btn ${secretsEnabled ? "btn-secondary" : ""} btn-xs" data-action="toggle-module" data-module="secrets" data-next="${secretsEnabled ? "false" : "true"}" type="button">${secretsEnabled ? "끄기" : "켜기"}</button>
            </div>
        </div>
    `;

    const workspacesBody = (() => {
        if(state.workspacesInfo == null) {
            return '<div class="card-box-body"><small>워크스페이스 정보를 불러오는 중입니다.</small></div>';
        }
        const workspaces = (state.workspacesInfo.workspaces || []).filter((ws) => {
            if(state.selectedProject !== "all" && ws.projectName !== state.selectedProject) {
                return false;
            }
            if(query && !ws.projectName.toLowerCase().includes(query) && !ws.workspacePath.toLowerCase().includes(query)) {
                return false;
            }
            return true;
        });
        const sharedDocs = state.workspacesInfo.sharedDocs || [];

        const workspaceItems = workspaces.length === 0
            ? '<div class="card-box-body"><small>표시할 워크스페이스가 없습니다.</small></div>'
            : workspaces.map((ws) => {
                const credsTag = ws.secrets && ws.secrets.hasCredsDir
                    ? '<span class="status-tag status-success"><span class="dot"></span>.creds 감지</span>'
                    : '<span class="chip">.creds 없음</span>';
                const envTag = ws.secrets && ws.secrets.hasEnvFile
                    ? '<span class="status-tag status-success"><span class="dot"></span>.env 감지</span>'
                    : '<span class="chip">.env 없음</span>';
                const warnings = (ws.secrets && ws.secrets.gitignoreWarnings) || [];
                const warningsHtml = warnings.length > 0
                    ? `<div class="kanban-wait"><strong>.gitignore 점검</strong> ${escapeHtml(warnings.join(" "))}</div>`
                    : "";
                const docsRows = (ws.docs || []).length === 0
                    ? '<small>연결된 문서 폴더가 없습니다.</small>'
                    : ws.docs.map((lib) => `
                        <div class="docs-item">
                            <div class="row-flex">
                                ${iconSvg("i-folder", 14)}
                                <strong>${escapeHtml(lib.name)}</strong>
                                <span class="chip">${escapeHtml(lib.source)}</span>
                                <span class="status-tag ${lib.available ? "status-success" : "status-danger"}"><span class="dot"></span>${lib.available ? `${lib.fileCount ?? 0}개 파일` : "경로 없음"}</span>
                                <span class="mono-path">${escapeHtml(lib.root)}</span>
                            </div>
                            ${lib.source === "workspace" ? `<button class="btn btn-danger btn-xs" data-action="remove-docs" data-scope="workspace" data-workspace-path="${escapeHtml(ws.workspacePath)}" data-name="${escapeHtml(lib.name)}" type="button">제거</button>` : ""}
                        </div>
                    `).join("");
                return `
                    <div class="setting-row">
                        <div class="setting-row-top">
                            <div class="row-flex">
                                <strong>${escapeHtml(ws.projectName)}</strong>
                                ${credsTag}
                                ${envTag}
                            </div>
                            <span class="mono-path">${escapeHtml(ws.workspacePath)}</span>
                        </div>
                        ${warningsHtml}
                        ${docsRows}
                    </div>
                `;
            }).join("");

        const sharedHtml = sharedDocs.length > 0
            ? `<div class="setting-row">
                <strong>전역 공유 문서 폴더 (shared)</strong>
                ${sharedDocs.map((lib) => `
                    <div class="docs-item">
                        <div class="row-flex">
                            ${iconSvg("i-folder", 14)}
                            <strong>${escapeHtml(lib.name)}</strong>
                            <span class="chip">shared</span>
                            <span class="status-tag ${lib.available ? "status-success" : "status-danger"}"><span class="dot"></span>${lib.available ? `${lib.fileCount ?? 0}개 파일` : "경로 없음"}</span>
                            <span class="mono-path">${escapeHtml(lib.root)}</span>
                        </div>
                        <button class="btn btn-danger btn-xs" data-action="remove-docs" data-scope="shared" data-name="${escapeHtml(lib.name)}" type="button">제거</button>
                    </div>
                `).join("")}
            </div>`
            : "";

        const allWorkspaces = state.workspacesInfo.workspaces || [];
        const wsOptions = allWorkspaces.map((ws) => `<option value="${escapeHtml(ws.workspacePath)}">${escapeHtml(ws.projectName)} (${escapeHtml(ws.workspacePath)})</option>`).join("");
        const checkHtml = (() => {
            if(state.docsCheckResult == null) {
                return "";
            }
            if(state.docsCheckResult.ok === false) {
                return `<div class="kanban-wait" style="color: var(--danger)">${escapeHtml(state.docsCheckResult.message || "폴더를 확인할 수 없습니다.")}</div>`;
            }
            const largest = (state.docsCheckResult.largest || []).map((item) => `${item.path} (${formatBytes(item.bytes)})`).join(", ");
            return `<div class="folder-check-ok">마크다운 파일 ${escapeHtml(state.docsCheckResult.files)}개${state.docsCheckResult.truncated ? "+" : ""} · 총 ${escapeHtml(formatBytes(state.docsCheckResult.totalBytes))}${largest ? ` · 큰 파일: ${escapeHtml(largest)}` : ""}</div>`;
        })();

        const addDocsForm = `
            <div class="setting-row">
                <strong>문서 폴더 추가</strong>
                <form id="add-docs-form" style="display: flex; flex-direction: column; gap: 8px">
                    <div class="row-flex">
                        <select id="docs-scope" class="select" style="max-width: 156px" aria-label="적용 범위">
                            <option value="workspace"${state.docsScope === "workspace" ? " selected" : ""}>workspace</option>
                            <option value="shared"${state.docsScope === "shared" ? " selected" : ""}>shared (전역)</option>
                        </select>
                        <input id="docs-workspace-path" class="input${state.docsScope === "shared" ? " hidden" : ""}" style="flex: 1; min-width: 180px" list="workspace-path-list" placeholder="워크스페이스 경로" value="${escapeHtml(allWorkspaces[0] ? allWorkspaces[0].workspacePath : "")}">
                        <datalist id="workspace-path-list">${wsOptions}</datalist>
                    </div>
                    <div class="row-flex">
                        <input id="docs-name" class="input" style="max-width: 156px" placeholder="별칭 (예: spec)" required>
                        <input id="docs-root" class="input" style="flex: 1; min-width: 180px" placeholder="문서 폴더 경로" required>
                        <input id="docs-exclude" class="input" style="max-width: 180px" placeholder="제외 폴더 (쉼표 구분)">
                    </div>
                    ${checkHtml}
                    <div class="row-flex" style="justify-content: flex-end">
                        <button class="btn btn-secondary btn-xs" data-action="check-docs-folder" type="button">폴더 검사</button>
                        <button class="btn btn-xs" type="submit">추가</button>
                    </div>
                </form>
            </div>
        `;

        return workspaceItems + sharedHtml + addDocsForm;
    })();

    const currentPort = runtime && runtime.settings && runtime.settings.webUi ? runtime.settings.webUi.port : 0;
    const server = (runtime && runtime.server) || {};
    const shim = (runtime && runtime.nativeShim) || { active: false, path: null };
    const data = (runtime && runtime.data) || {};
    const dbText = data.database
        ? `${formatBytes(data.database.bytes)} · 스키마 v${data.database.schema ?? "?"}`
        : "아직 생성되지 않음";
    const sessionsText = (data.sessions || []).length > 0
        ? data.sessions.map((item) => `v${item.version} (${item.count})`).join(", ")
        : "연결된 세션 없음";

    const runtimeBody = `
        <div class="card-box-body">
            <form id="web-ui-port-form" class="row-flex" style="margin-bottom: 12px">
                <label class="field-label" for="web-ui-port-input" style="margin: 0; white-space: nowrap">웹 포트</label>
                <input id="web-ui-port-input" class="input input-compact" style="max-width: 160px" value="${escapeHtml(currentPort === 0 ? "auto" : String(currentPort))}" placeholder="auto 또는 1024-65535">
                <button class="btn btn-xs" type="submit">저장</button>
                <small>0 또는 auto를 입력하면 127.0.0.1 임시 포트를 자동으로 할당합니다.</small>
            </form>
            <dl class="kv-dl">
                <div><dt>버전 · PID</dt><dd class="tabular">v${escapeHtml(server.version || "-")} · PID ${escapeHtml(server.pid ?? "-")}</dd></div>
                <div><dt>IPC 엔드포인트</dt><dd><code>${escapeHtml(server.ipcEndpoint || "-")}</code></dd></div>
                <div>
                    <dt style="display: inline-flex; align-items: center; gap: 4px">네이티브 Rust 심 ${renderHelpButton("shim")}</dt>
                    <dd>${shim.active ? `<span class="status-tag status-success"><span class="dot"></span>활성</span> <code>${escapeHtml(shim.path || "")}</code>` : '<span class="chip">Node.js 폴백</span>'}</dd>
                </div>
                <div><dt>데이터베이스 · 최신 백업</dt><dd class="tabular">${escapeHtml(dbText)} · 백업 ${escapeHtml(data.newestBackup || "없음")}</dd></div>
                <div><dt>24시간 깨우기 실패</dt><dd class="tabular">${escapeHtml(data.failedWakes ?? 0)}건</dd></div>
                <div><dt>연결 세션 버전</dt><dd>${escapeHtml(sessionsText)}</dd></div>
            </dl>
        </div>
    `;

    const dangerZone = `
        <section class="danger-zone">
            <div class="danger-zone-head">
                ${iconSvg("i-alert", 16)}
                <span>위험 구역</span>
            </div>
            <div class="danger-row">
                <div>
                    <strong>웹 대시보드 끄기</strong>
                    <p>127.0.0.1 TCP 포트를 닫고 CLI 전용 모드로 전환합니다.</p>
                </div>
                <button class="btn btn-danger btn-xs" data-action="disable-web-ui" type="button">웹 끄기</button>
            </div>
            <div class="danger-row">
                <div>
                    <strong>단일 서버 재시작</strong>
                    <p>실행 중인 단일 서버를 다시 시작합니다. 연결된 세션은 자동으로 복구됩니다.</p>
                </div>
                <button class="btn btn-danger btn-xs" data-action="server-restart" type="button">재시작</button>
            </div>
            <div class="danger-row">
                <div>
                    <strong>단일 서버 중지</strong>
                    <p>단일 서버 프로세스를 종료합니다. 이 웹 대시보드 연결도 함께 끊어집니다.</p>
                </div>
                <button class="btn btn-danger btn-xs" data-action="server-stop" type="button">중지</button>
            </div>
        </section>
    `;

    panel.innerHTML = `
        <div class="panel-pad">
            <section class="card-box">
                <div class="card-box-head"><h2>클라이언트 연결 (MCP · Hooks)</h2></div>
                ${clientsBody}
            </section>
            <section class="card-box">
                <div class="card-box-head"><h2>내장 모듈 ${renderHelpButton("modules")}</h2></div>
                ${modulesBody}
            </section>
            <section class="card-box">
                <div class="card-box-head"><h2>워크스페이스 · 문서 폴더 ${renderHelpButton("workspaces")}</h2></div>
                ${workspacesBody}
            </section>
            <section class="card-box">
                <div class="card-box-head"><h2>웹 대시보드 · 런타임</h2></div>
                ${runtimeBody}
            </section>
            ${dangerZone}
        </div>
    `;
}

function renderRecentStreamCard() {
    const messages = ((state.overview && state.overview.messages) || []).slice(0, 6);
    const itemsHtml = messages.length === 0
        ? "<small>최근 메시지가 없습니다.</small>"
        : messages.map((msg) => {
            const preview = msg.text.length > 110 ? `${msg.text.slice(0, 110)}...` : msg.text;
            return `
                <div class="stream-item" data-message-id="${msg.id}" role="button" tabindex="0" style="cursor: pointer">
                    <div class="stream-item-head">
                        <span><strong>${escapeHtml(msg.from_name)}</strong> -> ${escapeHtml(msg.to_name || "전체")}</span>
                        <span class="tabular">${escapeHtml(formatAgo(msg.at))}</span>
                    </div>
                    <p class="pre-wrap">${escapeHtml(preview)}</p>
                </div>
            `;
        }).join("");

    return `
        <div class="ins-card">
            <div class="setting-row-top">
                <h4>최근 메시지 스트림</h4>
                <button class="btn btn-ghost btn-xs" data-action="goto-messages" type="button">전체 보기</button>
            </div>
            ${itemsHtml}
        </div>
    `;
}

function renderInspector() {
    const pane = document.getElementById("inspector-pane");
    if(!pane) {
        return;
    }

    const streamCard = renderRecentStreamCard();

    if(state.inspectorMode === "agent" && state.agentDetail) {
        const { agent, pending, checkpoints } = state.agentDetail;
        const folder = agent.current_directory || agent.working_directory || "";
        pane.innerHTML = `
            <div class="ins-head">
                <strong>${escapeHtml(agent.name)}</strong>
                ${agentStatusTag(agent)}
            </div>
            <div class="ins-body">
                <div class="ins-card">
                    <h4>세션 요약</h4>
                    <div class="row-flex">
                        <span class="chip">${escapeHtml(agent.client)}</span>
                        <span class="chip">${escapeHtml(projectName(agent.workspace_path))}</span>
                        <span class="chip tabular">ctx ${escapeHtml(formatTokens(agent.context))}</span>
                    </div>
                    <small class="mono-path">${escapeHtml(agent.agent_id)}</small>
                    ${agent.blocker ? `<div class="kanban-wait" style="color: var(--danger)"><strong>막힘 (${escapeHtml(formatAgo(agent.blocker_since))})</strong> ${escapeHtml(agent.blocker)}</div>` : ""}
                    <dl class="kv-dl">
                        <div><dt>현재 작업</dt><dd>${escapeHtml(agent.task || "없음")}</dd></div>
                        ${agent.next_step ? `<div><dt>다음 단계</dt><dd>${escapeHtml(agent.next_step)}</dd></div>` : ""}
                        ${folder ? `<div><dt>폴더</dt><dd><code>${escapeHtml(folder)}</code></dd></div>` : ""}
                    </dl>
                    <form id="edit-name-form" class="row-flex">
                        <input id="edit-name-input" class="input input-compact" style="flex: 1" value="${escapeHtml(agent.name)}" placeholder="이름" aria-label="에이전트 이름">
                        <button class="btn btn-secondary btn-xs" type="submit">저장</button>
                    </form>
                    <form id="edit-role-form" class="row-flex">
                        <input id="edit-role-input" class="input input-compact" style="flex: 1" value="${escapeHtml(agent.role || "")}" placeholder="역할" aria-label="에이전트 역할">
                        <button class="btn btn-secondary btn-xs" type="submit">저장</button>
                    </form>
                </div>

                <div class="ins-card">
                    <h4>빠른 메시지 보내기</h4>
                    <form id="inspector-message-form" style="display: flex; flex-direction: column; gap: 8px">
                        <textarea id="inspector-message-text" class="textarea" style="min-height: 64px" placeholder="${escapeHtml(agent.name)}에게 보낼 내용을 입력합니다">${escapeHtml(state.inspectorMsgDraft)}</textarea>
                        <div class="row-flex" style="justify-content: space-between">
                            ${agent.ended
                                ? `<button class="btn btn-danger btn-xs" data-action="delete-ended" data-agent-id="${escapeHtml(agent.agent_id)}" type="button">삭제</button>`
                                : `<button class="btn btn-danger btn-xs" data-action="retire-agent" data-agent-id="${escapeHtml(agent.agent_id)}" type="button">내리기</button>`}
                            <button class="btn btn-xs" type="submit">전송</button>
                        </div>
                    </form>
                </div>

                <div class="ins-card">
                    <h4>대기 메시지 (${pending.length}) · 체크포인트 (${checkpoints.length})</h4>
                    ${pending.length === 0 ? "<small>대기 중인 메시지가 없습니다.</small>" : pending.slice(0, 4).map((item) => `
                        <div class="stream-item">
                            <div class="stream-item-head"><span>#${item.id} ${escapeHtml(item.from_name)}</span><span class="tabular">${escapeHtml(formatAgo(item.created_at))}</span></div>
                            <p class="pre-wrap">${escapeHtml(item.preview)}</p>
                        </div>
                    `).join("")}
                    ${checkpoints.slice(0, 3).map((cp) => `
                        <div class="stream-item">
                            <div class="stream-item-head"><span>체크포인트 #${cp.id}</span><span class="tabular">${escapeHtml(formatAgo(cp.created_at))}</span></div>
                            <p class="pre-wrap">${escapeHtml(cp.body)}</p>
                        </div>
                    `).join("")}
                </div>

                ${streamCard}
            </div>
        `;
        return;
    }

    if(state.inspectorMode === "task" && state.taskDetail) {
        const task = state.taskDetail;
        pane.innerHTML = `
            <div class="ins-head">
                <strong>#${task.id} ${escapeHtml(task.title)}</strong>
                ${taskStatusTag(task.status)}
            </div>
            <div class="ins-body">
                <div class="ins-card">
                    <h4>상태 관리</h4>
                    <div class="row-flex">
                        ${task.status !== "open" ? `<button class="btn btn-secondary btn-xs" data-action="task-status" data-task-id="${task.id}" data-status="open" type="button">진행</button>` : ""}
                        ${task.status !== "waiting" ? `<button class="btn btn-secondary btn-xs" data-action="open-waiting-modal" data-task-id="${task.id}" data-task-title="${escapeHtml(task.title)}" data-waiting-reason="${escapeHtml(task.waiting_on || "")}" type="button">대기</button>` : ""}
                        ${task.status !== "done" ? `<button class="btn btn-xs" data-action="task-status" data-task-id="${task.id}" data-status="done" type="button">완료</button>` : ""}
                        <button class="btn btn-danger btn-xs" data-action="delete-task" data-task-id="${task.id}" type="button" style="margin-left: auto">삭제</button>
                    </div>
                    ${task.waiting_on ? `<div class="kanban-wait"><strong>대기 사유</strong> ${escapeHtml(task.waiting_on)}</div>` : ""}
                </div>

                <div class="ins-card">
                    <h4>지시 내역 (${(task.instructions || []).length})</h4>
                    ${(task.instructions || []).map((entry) => `
                        <div class="stream-item">
                            <div class="stream-item-head"><span>${escapeHtml(entry.by)}</span><span class="tabular">${escapeHtml(formatAgo(entry.at))}</span></div>
                            <p class="pre-wrap">${escapeHtml(entry.text)}</p>
                        </div>
                    `).join("")}
                </div>

                <div class="ins-card">
                    <h4>진행 기록 (${(task.progress || []).length})</h4>
                    ${(task.progress || []).length === 0 ? "<small>진행 기록이 없습니다.</small>" : (task.progress || []).map((entry) => `
                        <div class="stream-item">
                            <div class="stream-item-head"><span>${escapeHtml(entry.by)}</span><span class="tabular">${escapeHtml(formatAgo(entry.at))}</span></div>
                            <p class="pre-wrap">${escapeHtml(entry.text)}</p>
                        </div>
                    `).join("")}
                </div>

                ${streamCard}
            </div>
        `;
        return;
    }

    if(state.inspectorMode === "message" && state.messageDetail) {
        const msg = state.messageDetail;
        pane.innerHTML = `
            <div class="ins-head">
                <strong>메시지 #${msg.id}</strong>
                ${messageKindTag(msg.kind, msg.posted)}
            </div>
            <div class="ins-body">
                <div class="ins-card">
                    <div class="stream-item-head">
                        <span><strong>${escapeHtml(msg.from_name)}</strong> -> ${escapeHtml(msg.to_name || "전체")}</span>
                        <span class="tabular">${escapeHtml(formatAgo(msg.at))}</span>
                    </div>
                    <p class="pre-wrap">${escapeHtml(msg.text)}</p>
                    <div class="row-flex" style="justify-content: flex-end">
                        <button class="btn btn-secondary btn-xs" data-action="reply-message" data-message-id="${msg.id}" data-from-name="${escapeHtml(msg.from_name)}" type="button">답장</button>
                        <button class="btn btn-danger btn-xs" data-action="delete-message" data-message-id="${msg.id}" type="button">삭제</button>
                    </div>
                </div>
                ${streamCard}
            </div>
        `;
        return;
    }

    pane.innerHTML = `
        <div class="ins-head">
            <strong>상세 인스펙터</strong>
            <span class="chip">대기</span>
        </div>
        <div class="ins-body">
            <div class="ins-card">
                <h4>선택된 항목 없음</h4>
                <small>가운데 목록에서 에이전트, 작업 카드 또는 메시지를 클릭하면 상세 정보와 빠른 조작 도구가 여기에 표시됩니다.</small>
            </div>
            ${streamCard}
        </div>
    `;
}

function renderModal() {
    const backdrop = document.getElementById("modal-backdrop");
    const dialog = document.getElementById("modal-dialog");
    const open = Boolean(state.secretModalOpen || state.waitingModal || state.previewModal || state.confirmModal);
    backdrop.classList.toggle("hidden", !open);
    backdrop.inert = !open;
    if(!open) {
        dialog.innerHTML = "";
        return;
    }

    if(state.secretModalOpen) {
        const items = state.pendingSecrets || [];
        const bodyHtml = items.length === 0
            ? `<div class="empty"><div class="empty-icon">${iconSvg("i-key", 24)}</div><h3>대기 중인 비밀 입력 요청이 없습니다</h3><p>모든 요청을 처리했습니다.</p></div>`
            : items.map((item) => `
                <form class="secret-item-card" data-secret-form="${escapeHtml(item.id)}">
                    <div class="setting-row-top">
                        <div class="row-flex">
                            <strong><code>${escapeHtml(item.key)}</code></strong>
                            <span class="chip">${escapeHtml(item.projectName)}</span>
                            ${item.agentName ? `<span class="status-tag status-open"><span class="dot"></span>${escapeHtml(item.agentName)}</span>` : ""}
                        </div>
                        <small><code>${escapeHtml(item.file)}</code> · ${escapeHtml(formatAgo(item.createdAt))}</small>
                    </div>
                    ${item.failed && item.error ? `<div class="kanban-wait" style="color: var(--danger)">이전 저장 실패: ${escapeHtml(item.error)}</div>` : ""}
                    <div class="password-field-wrap">
                        ${item.multiline
                            ? `<textarea class="textarea secret-textarea masked" data-secret-input="${escapeHtml(item.id)}" autocomplete="off" spellcheck="false" placeholder="여러 줄 비밀 값을 입력합니다" aria-label="${escapeHtml(item.key)} 값" required></textarea>`
                            : `<input type="password" class="input" data-secret-input="${escapeHtml(item.id)}" autocomplete="off" spellcheck="false" placeholder="비밀 값을 입력합니다" aria-label="${escapeHtml(item.key)} 값" required>`}
                        <button type="button" class="reveal-btn" data-reveal-for="${escapeHtml(item.id)}" aria-label="누르는 동안 비밀번호 보기" title="누르는 동안 비밀번호 보기">
                            ${iconSvg("i-eye", 18)}
                        </button>
                    </div>
                    <div class="row-flex" style="justify-content: flex-end">
                        <button class="btn btn-danger btn-xs" data-action="dismiss-secret" data-secret-id="${escapeHtml(item.id)}" type="button">무시</button>
                        <button class="btn btn-xs" type="submit">저장</button>
                    </div>
                </form>
            `).join("");

        dialog.innerHTML = `
            <div class="modal-head">
                <h3>비밀 입력 (${items.length}건)</h3>
                <button class="icon-btn" data-action="close-modal" type="button" aria-label="닫기">${iconSvg("i-x", 16)}</button>
            </div>
            <div class="modal-body">
                <small>입력한 값은 서버가 대상 파일에 직접 기록합니다. 대화 기록, 데이터베이스, 로그에는 남지 않습니다.</small>
                ${bodyHtml}
            </div>
            <div class="modal-footer">
                <button class="btn btn-secondary" data-action="close-modal" type="button">닫기</button>
            </div>
        `;
        return;
    }

    if(state.waitingModal) {
        const { taskId, title, currentReason } = state.waitingModal;
        dialog.innerHTML = `
            <div class="modal-head">
                <h3>대기 중으로 전환 (#${taskId})</h3>
                <button class="icon-btn" data-action="close-modal" type="button" aria-label="닫기">${iconSvg("i-x", 16)}</button>
            </div>
            <form id="waiting-modal-form">
                <div class="modal-body">
                    <p><strong>${escapeHtml(title)}</strong></p>
                    <div>
                        <label class="field-label" for="waiting-modal-input">대기 사유</label>
                        <input id="waiting-modal-input" class="input" value="${escapeHtml(currentReason || "")}" placeholder="예: 사용자 리뷰 대기, 외부 API 키 발급 대기" maxlength="200" required autofocus>
                    </div>
                </div>
                <div class="modal-footer">
                    <button class="btn btn-secondary" data-action="close-modal" type="button">취소</button>
                    <button class="btn" type="submit">저장</button>
                </div>
            </form>
        `;
        return;
    }

    if(state.previewModal) {
        const { label, action, data } = state.previewModal;
        const actionText = ACTION_LABELS[action] || action;
        const filesHtml = (data.files || []).map((file) => {
            const hunksHtml = (file.hunks || []).map((hunk) => {
                const linesHtml = (hunk.lines || []).map((line) => {
                    const prefix = line.kind === "add" ? "+" : "-";
                    const cls = line.kind === "add" ? "diff-line-add" : "diff-line-remove";
                    return `<div class="diff-line ${cls}">${prefix} ${escapeHtml(line.text)}</div>`;
                }).join("");
                return `<div class="diff-hunk-header">${escapeHtml(hunk.header)}</div><div class="diff-lines">${linesHtml}</div>`;
            }).join("");
            return `<div class="diff-file"><div class="diff-file-path">${escapeHtml(file.path)}</div>${hunksHtml}</div>`;
        }).join("");
        const notesHtml = (data.notes || []).length > 0
            ? `<div class="kanban-wait">${data.notes.map((n) => escapeHtml(n)).join(" ")}</div>`
            : "";

        dialog.innerHTML = `
            <div class="modal-head">
                <h3>${escapeHtml(label)} · ${escapeHtml(actionText)} 미리보기</h3>
                <button class="icon-btn" data-action="close-modal" type="button" aria-label="닫기">${iconSvg("i-x", 16)}</button>
            </div>
            <div class="modal-body">
                ${notesHtml}
                ${filesHtml || "<small>표시할 변경 내역이 없습니다.</small>"}
            </div>
            <div class="modal-footer">
                <button class="btn btn-secondary" data-action="close-modal" type="button">취소</button>
                <button class="btn" data-action="confirm-client-apply" type="button">적용</button>
            </div>
        `;
        return;
    }

    if(state.confirmModal) {
        const { title, message, confirmLabel, danger } = state.confirmModal;
        dialog.innerHTML = `
            <div class="modal-head">
                <h3>${escapeHtml(title)}</h3>
                <button class="icon-btn" data-action="close-modal" type="button" aria-label="닫기">${iconSvg("i-x", 16)}</button>
            </div>
            <div class="modal-body">
                <p class="pre-wrap">${escapeHtml(message)}</p>
            </div>
            <div class="modal-footer">
                <button class="btn btn-secondary" data-action="close-modal" type="button">취소</button>
                <button class="btn ${danger ? "btn-danger-fill" : ""}" data-action="confirm-modal-ok" type="button">${escapeHtml(confirmLabel || "확인")}</button>
            </div>
        `;
    }
}

function renderAll() {
    renderRail();
    renderTopbarAndMetrics();
    renderAgentsPanel();
    renderTasksPanel();
    renderMessagesPanel();
    renderSettingsPanel();
    renderInspector();
    renderModal();
}

async function ensureDefaultInspectorSelection() {
    if(!state.overview) {
        return;
    }
    if(state.inspectorMode === "agent" && !state.selectedAgentId) {
        const { live } = getScopedAgents();
        if(live.length > 0) {
            const first = live.find((a) => a.blocker) || live.find((a) => a.status === "working") || live[0];
            state.selectedAgentId = first.agent_id;
        }
    }
    if(state.inspectorMode === "agent" && state.selectedAgentId) {
        state.agentDetail = await apiRequest(`/api/agents/${encodeURIComponent(state.selectedAgentId)}`).catch(() => null);
    }
    else if(state.inspectorMode === "task" && state.selectedTaskId) {
        state.taskDetail = await apiRequest(`/api/tasks/${state.selectedTaskId}?progressLimit=10`).catch(() => null);
    }
    else if(state.inspectorMode === "message" && state.selectedMessageId) {
        state.messageDetail = await apiRequest(`/api/messages/${state.selectedMessageId}`).catch(() => null);
    }
}

async function refreshPendingSecrets() {
    if(state.webUiClosed) {
        return;
    }
    try {
        const result = await apiRequest("/api/secrets/pending");
        state.pendingSecrets = result.items || [];
        if(state.pendingSecrets.length === 0 && state.secretModalOpen) {
            state.secretModalOpen = false;
        }
        renderRailSecretCard();
        if(state.secretModalOpen || !document.getElementById("modal-backdrop").classList.contains("hidden")) {
            renderModal();
        }
    }
    catch {
        // ignore if unavailable
    }
}

async function refreshSettingsData() {
    if(state.webUiClosed) {
        renderSettingsPanel();
        return;
    }
    try {
        const [clientsResult, runtimeResult, workspacesResult] = await Promise.all([
            apiRequest("/api/clients"),
            apiRequest("/api/runtime"),
            apiRequest("/api/workspaces").catch(() => null),
        ]);
        state.clients = clientsResult.clients || [];
        state.runtimeInfo = runtimeResult;
        if(workspacesResult != null) {
            state.workspacesInfo = workspacesResult;
        }
        renderTopbarAndMetrics();
        renderSettingsPanel();
    }
    catch(error) {
        showError(`설정을 불러오지 못했습니다: ${error.message}`);
    }
}

async function refreshData() {
    if(state.webUiClosed) {
        return;
    }
    try {
        const [serverInfo, overview, pendingSecrets, runtimeResult] = await Promise.all([
            apiRequest("/api/server"),
            apiRequest("/api/overview?messageLimit=50"),
            apiRequest("/api/secrets/pending").catch(() => ({ items: [] })),
            state.runtimeInfo == null ? apiRequest("/api/runtime").catch(() => null) : Promise.resolve(state.runtimeInfo),
        ]);
        clearError();
        state.serverInfo = serverInfo;
        state.overview = overview;
        state.pendingSecrets = pendingSecrets.items || [];
        if(runtimeResult != null) {
            state.runtimeInfo = runtimeResult;
        }
        if(window.location.hash === "#secrets" && state.pendingSecrets.length > 0 && !state.secretModalOpen) {
            state.secretModalOpen = true;
        }
        await ensureDefaultInspectorSelection();
        if(state.activeTab === "settings") {
            await refreshSettingsData();
        }
        renderAll();
    }
    catch(error) {
        showError(`상태를 불러오지 못했습니다: ${error.message}`);
    }
}

function scheduleRefresh() {
    if(state.refreshTimer != null || state.webUiClosed) {
        return;
    }
    state.refreshTimer = window.setTimeout(() => {
        state.refreshTimer = null;
        refreshData();
    }, 150);
}

function setWsState(mode, label) {
    const indicator = document.getElementById("ws-indicator");
    const wsLabel = document.getElementById("ws-label");
    if(!indicator || !wsLabel) {
        return;
    }
    const dot = indicator.querySelector(".conn-dot");
    if(dot) {
        dot.className = `conn-dot dot-${mode}`;
    }
    wsLabel.textContent = label;
}

function connectWebSocket() {
    if(state.webUiClosed) {
        setWsState("disconnected", "종료됨");
        return;
    }
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(`${protocol}//${window.location.host}/ws`);
    state.ws = socket;
    setWsState("connecting", "연결 중");

    socket.addEventListener("open", () => {
        state.wsDelayMs = 1000;
        setWsState("connected", "연결됨");
    });

    socket.addEventListener("message", (event) => {
        try {
            const payload = JSON.parse(event.data);
            if(payload && payload.kind === "secrets") {
                refreshPendingSecrets();
                return;
            }
            if(payload && (payload.kind === "workspaces" || payload.kind === "settings") && state.activeTab === "settings") {
                refreshSettingsData();
            }
        }
        catch {
            // fallback to full refresh
        }
        scheduleRefresh();
    });

    socket.addEventListener("close", () => {
        if(state.webUiClosed) {
            setWsState("disconnected", "종료됨");
            return;
        }
        setWsState("disconnected", "재연결");
        const delay = state.wsDelayMs;
        state.wsDelayMs = Math.min(15_000, state.wsDelayMs * 2);
        window.setTimeout(connectWebSocket, delay);
    });
}

function applyTheme(preference) {
    state.themePreference = preference;
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const resolved = preference === "system" ? (prefersDark ? "dark" : "light") : preference;
    if(resolved === "dark") {
        document.documentElement.dataset.theme = "dark";
    }
    else {
        delete document.documentElement.dataset.theme;
    }
    document.querySelectorAll(".theme-opt[data-theme-pick]").forEach((btn) => {
        btn.setAttribute("aria-pressed", btn.dataset.themePick === preference ? "true" : "false");
    });
}

function initTheme() {
    const saved = window.localStorage.getItem("concos-theme") || "system";
    applyTheme(saved);
    if(window.matchMedia) {
        window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
            if(state.themePreference === "system") {
                applyTheme("system");
            }
        });
    }
}

function setSecretReveal(secretId, reveal) {
    const input = document.querySelector(`[data-secret-input="${secretId}"]`);
    const btn = document.querySelector(`[data-reveal-for="${secretId}"]`);
    if(!input) {
        return;
    }
    if(input.tagName === "TEXTAREA") {
        input.classList.toggle("revealed", reveal);
        input.classList.toggle("masked", !reveal);
    }
    else {
        input.type = reveal ? "text" : "password";
    }
    if(btn) {
        btn.classList.toggle("holding", reveal);
    }
}

async function moveTaskStatus(taskId, nextStatus, taskTitle = "", currentReason = "") {
    if(nextStatus === "waiting") {
        state.waitingModal = { taskId, title: taskTitle || `작업 #${taskId}`, currentReason };
        renderModal();
        const input = document.getElementById("waiting-modal-input");
        if(input) {
            input.focus();
        }
        return;
    }
    await apiRequest(`/api/tasks/${taskId}/status`, { method: "PATCH", body: { status: nextStatus } });
    showToast(`작업 #${taskId} 상태를 ${TASK_STATUS_LABELS[nextStatus] || nextStatus}로 변경했습니다.`);
    await refreshData();
}

function bindEvents() {
    const app = document.getElementById("app");
    document.getElementById("btn-dismiss-error").addEventListener("click", clearError);

    document.querySelectorAll(".theme-opt[data-theme-pick]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const pick = btn.dataset.themePick;
            window.localStorage.setItem("concos-theme", pick);
            applyTheme(pick);
        });
    });

    document.querySelectorAll(".nav-item[data-tab]").forEach((button) => {
        button.addEventListener("click", () => {
            switchTab(button.dataset.tab);
        });
    });

    // Global search input
    const globalSearch = document.getElementById("global-search");
    if(globalSearch) {
        globalSearch.addEventListener("input", () => {
            state.searchQuery = globalSearch.value;
            const trimmed = state.searchQuery.trim();
            if(state.activeTab === "messages") {
                if(state.searchTimer != null) {
                    window.clearTimeout(state.searchTimer);
                }
                if(!trimmed) {
                    state.searchResults = null;
                    renderMessagesPanel();
                    return;
                }
                state.searchTimer = window.setTimeout(async () => {
                    state.searchTimer = null;
                    try {
                        state.searchResults = await apiRequest(`/api/messages/search?query=${encodeURIComponent(trimmed)}&limit=50`);
                        renderMessagesPanel();
                    }
                    catch(error) {
                        showError(`검색하지 못했습니다: ${error.message}`);
                    }
                }, 180);
            }
            else if(state.activeTab === "agents") {
                renderAgentsPanel();
            }
            else if(state.activeTab === "tasks") {
                renderTasksPanel();
            }
            else if(state.activeTab === "settings") {
                renderSettingsPanel();
            }
        });
    }

    // Hold-to-reveal password fields
    app.addEventListener("pointerdown", (event) => {
        const btn = event.target.closest("[data-reveal-for]");
        if(btn) {
            event.preventDefault();
            setSecretReveal(btn.dataset.revealFor, true);
        }
    });
    const endReveal = (event) => {
        const btn = event.target && event.target.closest ? event.target.closest("[data-reveal-for]") : null;
        if(btn) {
            setSecretReveal(btn.dataset.revealFor, false);
        }
    };
    app.addEventListener("pointerup", endReveal);
    app.addEventListener("pointerleave", endReveal, true);
    app.addEventListener("pointercancel", endReveal);
    app.addEventListener("blur", endReveal, true);

    // Drag & Drop for Tasks Kanban
    app.addEventListener("dragstart", (event) => {
        const card = event.target.closest(".kanban-card[data-task-id]");
        if(!card) {
            return;
        }
        state.draggingTaskId = Number(card.dataset.taskId);
        card.classList.add("dragging");
        if(event.dataTransfer) {
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", String(state.draggingTaskId));
        }
    });

    app.addEventListener("dragend", (event) => {
        const card = event.target.closest(".kanban-card[data-task-id]");
        if(card) {
            card.classList.remove("dragging");
        }
        state.draggingTaskId = null;
        document.querySelectorAll(".kanban-col.drag-over").forEach((col) => col.classList.remove("drag-over"));
    });

    app.addEventListener("dragover", (event) => {
        const col = event.target.closest(".kanban-col[data-kanban-col]");
        if(!col || state.draggingTaskId == null) {
            return;
        }
        event.preventDefault();
        if(event.dataTransfer) {
            event.dataTransfer.dropEffect = "move";
        }
        document.querySelectorAll(".kanban-col.drag-over").forEach((el) => {
            if(el !== col) {
                el.classList.remove("drag-over");
            }
        });
        col.classList.add("drag-over");
    });

    app.addEventListener("dragleave", (event) => {
        const col = event.target.closest(".kanban-col[data-kanban-col]");
        if(col && !col.contains(event.relatedTarget)) {
            col.classList.remove("drag-over");
        }
    });

    app.addEventListener("drop", async (event) => {
        const col = event.target.closest(".kanban-col[data-kanban-col]");
        if(!col) {
            return;
        }
        event.preventDefault();
        col.classList.remove("drag-over");
        const targetStatus = col.dataset.kanbanCol;
        const rawId = state.draggingTaskId ?? Number(event.dataTransfer ? event.dataTransfer.getData("text/plain") : "");
        state.draggingTaskId = null;
        if(!Number.isFinite(rawId) || rawId <= 0) {
            return;
        }
        const task = (state.overview && state.overview.tasks || []).find((item) => item.id === rawId);
        if(!task || task.status === targetStatus) {
            return;
        }
        try {
            await moveTaskStatus(task.id, targetStatus, task.title, task.waiting_on || "");
        }
        catch(error) {
            showError(`작업 상태를 변경하지 못했습니다: ${error.message}`);
        }
    });

    // Keyboard shortcuts
    app.addEventListener("keydown", (event) => {
        if(event.key === "Escape") {
            let changed = false;
            if(state.openFilterMenu || state.openHelpKey) {
                state.openFilterMenu = null;
                state.openHelpKey = null;
                changed = true;
            }
            if(state.secretModalOpen || state.waitingModal || state.previewModal || state.confirmModal) {
                state.secretModalOpen = false;
                state.waitingModal = null;
                state.previewModal = null;
                state.confirmModal = null;
                renderModal();
                return;
            }
            if(changed) {
                renderTopbarAndMetrics();
                renderSettingsPanel();
            }
            return;
        }
        const revealBtn = event.target.closest("[data-reveal-for]");
        if(revealBtn && (event.key === " " || event.key === "Enter")) {
            event.preventDefault();
            setSecretReveal(revealBtn.dataset.revealFor, true);
            return;
        }
        if(event.key === "Enter" || event.key === " ") {
            const row = event.target.closest(".agent-row[data-agent-id], .kanban-card[data-task-id], .msg-row[data-message-id], .stream-item[data-message-id]");
            if(row && event.target === row) {
                event.preventDefault();
                row.click();
            }
        }
    });

    app.addEventListener("keyup", (event) => {
        const revealBtn = event.target.closest("[data-reveal-for]");
        if(revealBtn && (event.key === " " || event.key === "Enter")) {
            setSecretReveal(revealBtn.dataset.revealFor, false);
        }
    });

    // Click delegation
    app.addEventListener("click", async (event) => {
        // Project rail filter
        const projectBtn = event.target.closest("[data-project]");
        if(projectBtn) {
            state.selectedProject = projectBtn.dataset.project;
            state.openFilterMenu = null;
            renderAll();
            return;
        }

        // Help ? popover
        const helpToggle = event.target.closest("[data-help-toggle]");
        if(helpToggle) {
            event.stopPropagation();
            const key = helpToggle.dataset.helpToggle;
            state.openHelpKey = state.openHelpKey === key ? null : key;
            state.openFilterMenu = null;
            renderSettingsPanel();
            return;
        }

        // Filter chip toggle
        const filterToggle = event.target.closest("[data-filter-toggle]");
        if(filterToggle) {
            event.stopPropagation();
            const id = filterToggle.dataset.filterToggle;
            state.openFilterMenu = state.openFilterMenu === id ? null : id;
            state.openHelpKey = null;
            renderTopbarAndMetrics();
            return;
        }

        // Filter chip selection
        const filterOpt = event.target.closest("[data-filter-id][data-filter-value]");
        if(filterOpt) {
            event.stopPropagation();
            const id = filterOpt.dataset.filterId;
            const value = filterOpt.dataset.filterValue;
            if(id === "agent-status") state.agentStatusFilter = value;
            if(id === "message-kind") state.messageKindFilter = value;
            state.openFilterMenu = null;
            renderTopbarAndMetrics();
            renderAgentsPanel();
            renderMessagesPanel();
            return;
        }

        // Close open popovers on outside click
        if(state.openFilterMenu || state.openHelpKey) {
            if(!event.target.closest(".filter") && !event.target.closest(".help-anchor")) {
                state.openFilterMenu = null;
                state.openHelpKey = null;
                renderTopbarAndMetrics();
                renderSettingsPanel();
            }
        }

        // Modal backdrop click
        if(event.target.id === "modal-backdrop") {
            state.secretModalOpen = false;
            state.waitingModal = null;
            state.previewModal = null;
            state.confirmModal = null;
            renderModal();
            return;
        }

        const actionTarget = event.target.closest("[data-action]");
        if(actionTarget) {
            event.stopPropagation();
            const action = actionTarget.dataset.action;
            try {
                if(action === "wake-all") {
                    const result = await apiRequest("/api/wake/all", { method: "POST" });
                    showToast(`깨우기를 요청했습니다 (대기열 ${result.queued} · 알림 ${result.noted} · 실패 ${result.failed}).`);
                    return;
                }
                if(action === "focus-compose") {
                    const textarea = document.getElementById("compose-text");
                    if(textarea) {
                        textarea.focus();
                    }
                    return;
                }
                if(action === "goto-messages") {
                    switchTab("messages");
                    return;
                }
                if(action === "reset-agent-filters") {
                    state.agentStatusFilter = "all";
                    state.selectedProject = "all";
                    state.searchQuery = "";
                    const searchEl = document.getElementById("global-search");
                    if(searchEl) searchEl.value = "";
                    renderAll();
                    return;
                }
                if(action === "open-secret-modal") {
                    state.secretModalOpen = true;
                    renderModal();
                    return;
                }
                if(action === "open-waiting-modal") {
                    const taskId = Number(actionTarget.dataset.taskId);
                    const title = actionTarget.dataset.taskTitle || `작업 #${taskId}`;
                    const currentReason = actionTarget.dataset.waitingReason || "";
                    await moveTaskStatus(taskId, "waiting", title, currentReason);
                    return;
                }
                if(action === "dismiss-secret") {
                    const secretId = actionTarget.dataset.secretId;
                    await apiRequest("/api/secrets/dismiss", { method: "POST", body: { id: secretId } });
                    showToast("비밀 입력 요청을 무시했습니다.");
                    await refreshPendingSecrets();
                    return;
                }
                if(action === "toggle-module") {
                    const moduleName = actionTarget.dataset.module;
                    const nextEnabled = actionTarget.dataset.next === "true";
                    await apiRequest("/api/settings/modules", { method: "PATCH", body: { [moduleName]: nextEnabled } });
                    showToast(`${moduleName === "docs" ? "Docs" : "Secrets"} 모듈을 ${nextEnabled ? "켰습니다" : "껐습니다"}.`);
                    await refreshSettingsData();
                    return;
                }
                if(action === "remove-docs") {
                    const scope = actionTarget.dataset.scope;
                    const name = actionTarget.dataset.name;
                    const workspacePath = actionTarget.dataset.workspacePath;
                    state.confirmModal = {
                        title: "문서 폴더 제거",
                        message: `${name} 문서 폴더 연결을 제거합니다. 실제 파일은 삭제되지 않습니다.`,
                        confirmLabel: "제거",
                        danger: true,
                        onConfirm: async () => {
                            const body = scope === "workspace" ? { scope, workspacePath, name } : { scope, name };
                            await apiRequest("/api/workspaces/docs", { method: "DELETE", body });
                            showToast(`문서 폴더(${name})를 제거했습니다.`);
                            await refreshSettingsData();
                        },
                    };
                    renderModal();
                    return;
                }
                if(action === "check-docs-folder") {
                    const rootInput = document.getElementById("docs-root");
                    const excludeInput = document.getElementById("docs-exclude");
                    const root = rootInput ? rootInput.value.trim() : "";
                    if(!root) {
                        showError("검사할 문서 폴더 경로를 입력하세요.");
                        return;
                    }
                    const exclude = excludeInput && excludeInput.value.trim()
                        ? excludeInput.value.split(",").map((s) => s.trim()).filter(Boolean)
                        : undefined;
                    state.docsCheckResult = await apiRequest("/api/workspaces/docs/check", {
                        method: "POST",
                        body: exclude ? { root, exclude } : { root },
                    });
                    renderSettingsPanel();
                    return;
                }
                if(action === "close-modal") {
                    state.secretModalOpen = false;
                    state.waitingModal = null;
                    state.previewModal = null;
                    state.confirmModal = null;
                    renderModal();
                    return;
                }
                if(action === "confirm-modal-ok" && state.confirmModal) {
                    const handler = state.confirmModal.onConfirm;
                    state.confirmModal = null;
                    renderModal();
                    if(handler) {
                        await handler();
                    }
                    return;
                }
                if(action === "client-preview") {
                    const host = actionTarget.dataset.host;
                    const label = actionTarget.dataset.label || host;
                    const setupAction = actionTarget.dataset.setupAction;
                    const preview = await apiRequest(`/api/clients/${encodeURIComponent(host)}/preview`, {
                        method: "POST",
                        body: { action: setupAction },
                    });
                    if(preview.empty) {
                        showToast(`${label}에 변경할 설정이 없습니다.`);
                        return;
                    }
                    state.previewModal = { host, label, action: setupAction, data: preview };
                    renderModal();
                    return;
                }
                if(action === "confirm-client-apply" && state.previewModal) {
                    const { host, label, action: setupAction } = state.previewModal;
                    state.previewModal = null;
                    renderModal();
                    const result = await apiRequest(`/api/clients/${encodeURIComponent(host)}/apply`, {
                        method: "POST",
                        body: { action: setupAction },
                    });
                    showToast(`${label} ${ACTION_LABELS[setupAction] || setupAction}을 적용했습니다 (${result.applied}개 파일).`);
                    await refreshSettingsData();
                    return;
                }
                if(action === "refresh-settings") {
                    await refreshSettingsData();
                    showToast("설정과 런타임 상태를 새로고침했습니다.");
                    return;
                }
                if(action === "disable-web-ui") {
                    state.confirmModal = {
                        title: "웹 대시보드 끄기",
                        message: "127.0.0.1 TCP 포트가 즉시 닫히고 CLI 전용 모드로 전환됩니다.",
                        confirmLabel: "웹 끄기",
                        danger: true,
                        onConfirm: async () => {
                            await apiRequest("/api/settings/web-ui", { method: "PATCH", body: { enabled: false } });
                            state.webUiClosed = true;
                            if(state.ws) {
                                state.ws.close();
                            }
                            setWsState("disconnected", "종료됨");
                            renderSettingsPanel();
                        },
                    };
                    renderModal();
                    return;
                }
                if(action === "server-restart") {
                    state.confirmModal = {
                        title: "단일 서버 재시작",
                        message: "단일 서버를 다시 시작합니다. 재시작 후 WebSocket이 자동으로 복구됩니다.",
                        confirmLabel: "재시작",
                        danger: true,
                        onConfirm: async () => {
                            await apiRequest("/api/server/restart", { method: "POST" });
                            showToast("단일 서버 재시작을 요청했습니다.");
                        },
                    };
                    renderModal();
                    return;
                }
                if(action === "server-stop") {
                    state.confirmModal = {
                        title: "단일 서버 중지",
                        message: "단일 서버를 종료하면 이 웹 대시보드 연결도 함께 종료됩니다.",
                        confirmLabel: "중지",
                        danger: true,
                        onConfirm: async () => {
                            await apiRequest("/api/server/stop", { method: "POST" });
                            showToast("단일 서버 중지를 요청했습니다.");
                        },
                    };
                    renderModal();
                    return;
                }
                if(action === "toggle-new-task") {
                    state.showNewTaskForm = !state.showNewTaskForm;
                    renderTopbarAndMetrics();
                    renderTasksPanel();
                    return;
                }
                if(action === "retire-flagged") {
                    const result = await apiRequest("/api/agents/takedown-flagged", { method: "POST" });
                    showToast(`문제 카드 ${result.retired}개를 정리했습니다.`);
                    await refreshData();
                    return;
                }
                if(action === "clear-ended") {
                    const result = await apiRequest("/api/agents/ended", { method: "DELETE" });
                    showToast(`종료 카드 ${result.removed}개를 정리했습니다.`);
                    await refreshData();
                    return;
                }
                if(action === "delete-ended") {
                    const agentId = actionTarget.dataset.agentId;
                    await apiRequest(`/api/agents/${encodeURIComponent(agentId)}/ended`, { method: "DELETE" });
                    if(state.selectedAgentId === agentId) {
                        state.selectedAgentId = null;
                        state.agentDetail = null;
                    }
                    showToast("종료 카드를 삭제했습니다.");
                    await refreshData();
                    return;
                }
                if(action === "retire-agent") {
                    const agentId = actionTarget.dataset.agentId;
                    state.confirmModal = {
                        title: "에이전트 카드 내리기",
                        message: "이 에이전트 카드를 대기실에서 내립니다.",
                        confirmLabel: "내리기",
                        danger: true,
                        onConfirm: async () => {
                            await apiRequest(`/api/agents/${encodeURIComponent(agentId)}/takedown`, { method: "POST" });
                            showToast("에이전트 카드를 내렸습니다.");
                            await refreshData();
                        },
                    };
                    renderModal();
                    return;
                }
                if(action === "task-status") {
                    const taskId = Number(actionTarget.dataset.taskId);
                    const nextStatus = actionTarget.dataset.status;
                    await moveTaskStatus(taskId, nextStatus);
                    return;
                }
                if(action === "delete-task") {
                    const taskId = Number(actionTarget.dataset.taskId);
                    state.confirmModal = {
                        title: "작업 삭제",
                        message: `작업 #${taskId}와 진행 기록을 모두 삭제합니다.`,
                        confirmLabel: "삭제",
                        danger: true,
                        onConfirm: async () => {
                            await apiRequest(`/api/tasks/${taskId}`, { method: "DELETE" });
                            if(state.selectedTaskId === taskId) {
                                state.selectedTaskId = null;
                                state.taskDetail = null;
                                state.inspectorMode = "agent";
                            }
                            showToast(`작업 #${taskId}를 삭제했습니다.`);
                            await refreshData();
                        },
                    };
                    renderModal();
                    return;
                }
                if(action === "reply-message") {
                    state.replyToId = Number(actionTarget.dataset.messageId);
                    state.replyToName = actionTarget.dataset.fromName || "";
                    switchTab("messages");
                    const textarea = document.getElementById("compose-text");
                    if(textarea) textarea.focus();
                    return;
                }
                if(action === "clear-reply") {
                    state.replyToId = null;
                    state.replyToName = null;
                    renderMessagesPanel();
                    return;
                }
                if(action === "delete-message") {
                    const messageId = Number(actionTarget.dataset.messageId);
                    await apiRequest(`/api/messages/${messageId}`, { method: "DELETE" });
                    if(state.selectedMessageId === messageId) {
                        state.selectedMessageId = null;
                        state.messageDetail = null;
                        state.inspectorMode = "agent";
                    }
                    showToast(`메시지 #${messageId}를 삭제했습니다.`);
                    await refreshData();
                    return;
                }
                if(action === "delete-read") {
                    const result = await apiRequest("/api/messages/delete-read", { method: "POST" });
                    showToast(`읽은 메시지 ${result.removed}건을 정리했습니다.`);
                    await refreshData();
                    return;
                }
                if(action === "tidy-notices") {
                    const result = await apiRequest("/api/messages/tidy-notices", { method: "POST" });
                    showToast(`공지 정리 요청 ${result.sent}건을 보냈습니다.`);
                    await refreshData();
                    return;
                }
            }
            catch(error) {
                showError(`요청을 처리하지 못했습니다: ${error.message}`);
            }
            return;
        }

        // Select agent row into Right Inspector
        const agentRow = event.target.closest(".agent-row[data-agent-id]");
        if(agentRow) {
            state.inspectorMode = "agent";
            state.selectedAgentId = agentRow.dataset.agentId;
            state.agentDetail = await apiRequest(`/api/agents/${encodeURIComponent(state.selectedAgentId)}`).catch(() => null);
            renderAgentsPanel();
            renderInspector();
            return;
        }

        // Select task card into Right Inspector
        const taskCard = event.target.closest(".kanban-card[data-task-id]");
        if(taskCard) {
            state.inspectorMode = "task";
            state.selectedTaskId = Number(taskCard.dataset.taskId);
            state.taskDetail = await apiRequest(`/api/tasks/${state.selectedTaskId}?progressLimit=10`).catch(() => null);
            renderTasksPanel();
            renderInspector();
            return;
        }

        // Select message row or stream item into Right Inspector
        const msgRow = event.target.closest("[data-message-id]");
        if(msgRow) {
            state.inspectorMode = "message";
            state.selectedMessageId = Number(msgRow.dataset.messageId);
            state.messageDetail = await apiRequest(`/api/messages/${state.selectedMessageId}`).catch(() => null);
            renderMessagesPanel();
            renderInspector();
        }
    });

    // Preserve message drafts across background refreshes
    app.addEventListener("input", (event) => {
        if(event.target.id === "compose-text") {
            state.composeDraft = event.target.value;
        }
        else if(event.target.id === "inspector-message-text") {
            state.inspectorMsgDraft = event.target.value;
        }
    });

    app.addEventListener("change", (event) => {
        if(event.target.id === "docs-scope") {
            state.docsScope = event.target.value;
            const wsInput = document.getElementById("docs-workspace-path");
            if(wsInput) {
                wsInput.classList.toggle("hidden", state.docsScope === "shared");
            }
        }
        else if(event.target.id === "compose-to") {
            state.composeTo = event.target.value;
        }
        else if(event.target.id === "compose-kind") {
            state.composeKind = event.target.value;
        }
    });

    // Form submit delegation
    app.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.target;
        try {
            if(form.dataset && form.dataset.secretForm) {
                const secretId = form.dataset.secretForm;
                const input = form.querySelector(`[data-secret-input="${secretId}"]`);
                const value = input ? input.value : "";
                if(!value) {
                    showError("비밀 값을 입력하세요.");
                    return;
                }
                const saved = await apiRequest("/api/secrets/submit", { method: "POST", body: { id: secretId, value } });
                if(input) {
                    input.value = "";
                    setSecretReveal(secretId, false);
                }
                showToast(saved.wokeAgentId ? "비밀 값을 파일에 저장했습니다. 요청한 에이전트에 알림을 보냈습니다." : "비밀 값을 파일에 저장했습니다.");
                await refreshPendingSecrets();
                return;
            }
            if(form.id === "waiting-modal-form" && state.waitingModal) {
                const taskId = state.waitingModal.taskId;
                const input = document.getElementById("waiting-modal-input");
                const waitingOn = input ? input.value.trim() : "";
                if(!waitingOn) {
                    showError("대기 사유를 입력하세요.");
                    return;
                }
                await apiRequest(`/api/tasks/${taskId}/status`, {
                    method: "PATCH",
                    body: { status: "waiting", waitingOn },
                });
                state.waitingModal = null;
                renderModal();
                showToast(`작업 #${taskId}를 대기 중 상태로 전환했습니다.`);
                await refreshData();
                return;
            }
            if(form.id === "add-docs-form") {
                const scope = document.getElementById("docs-scope").value;
                const workspacePath = document.getElementById("docs-workspace-path").value.trim();
                const name = document.getElementById("docs-name").value.trim();
                const root = document.getElementById("docs-root").value.trim();
                const excludeRaw = document.getElementById("docs-exclude").value.trim();
                if(!name || !root) {
                    showError("별칭과 문서 폴더 경로를 입력하세요.");
                    return;
                }
                if(scope === "workspace" && !workspacePath) {
                    showError("워크스페이스 경로를 입력하세요.");
                    return;
                }
                const body = { scope, name, root };
                if(scope === "workspace") {
                    body.workspacePath = workspacePath;
                }
                if(excludeRaw) {
                    body.exclude = excludeRaw.split(",").map((s) => s.trim()).filter(Boolean);
                }
                await apiRequest("/api/workspaces/docs", { method: "PUT", body });
                state.docsCheckResult = null;
                showToast(`문서 폴더(${name})를 추가했습니다.`);
                await refreshSettingsData();
                return;
            }
            if(form.id === "new-task-form") {
                const title = document.getElementById("new-task-title").value.trim();
                const instruction = document.getElementById("new-task-instruction").value.trim();
                const waitingOnRaw = document.getElementById("new-task-waiting-on").value.trim();
                if(!title || !instruction) {
                    showError("제목과 지시 내용을 입력하세요.");
                    return;
                }
                const body = { title, instruction };
                if(waitingOnRaw) {
                    body.waitingOn = waitingOnRaw;
                }
                const created = await apiRequest("/api/tasks", { method: "POST", body });
                state.showNewTaskForm = false;
                state.inspectorMode = "task";
                state.selectedTaskId = created.id;
                showToast(`작업 #${created.id}를 생성했습니다.`);
                await refreshData();
                return;
            }
            if(form.id === "web-ui-port-form") {
                const raw = document.getElementById("web-ui-port-input").value.trim().toLowerCase();
                let port;
                if(raw === "" || raw === "0" || raw === "auto") {
                    port = 0;
                }
                else if(/^\d+$/.test(raw)) {
                    const parsed = Number(raw);
                    if(parsed < 1024 || parsed > 65535) {
                        showError("포트는 0(auto) 또는 1024에서 65535 사이의 숫자여야 합니다.");
                        return;
                    }
                    port = parsed;
                }
                else {
                    showError("포트는 0(auto) 또는 1024에서 65535 사이의 숫자로 입력하세요.");
                    return;
                }
                const result = await apiRequest("/api/settings/web-ui", { method: "PATCH", body: { port } });
                showToast(result.url ? `포트 설정을 저장했습니다 (${result.url}).` : "포트 설정을 저장했습니다.");
                await refreshSettingsData();
                return;
            }
            if(form.id === "edit-name-form" && state.selectedAgentId) {
                const displayName = document.getElementById("edit-name-input").value.trim();
                await apiRequest(`/api/agents/${encodeURIComponent(state.selectedAgentId)}/name`, { method: "PATCH", body: { displayName } });
                showToast("이름을 변경했습니다.");
                await refreshData();
                return;
            }
            if(form.id === "edit-role-form" && state.selectedAgentId) {
                const role = document.getElementById("edit-role-input").value.trim();
                await apiRequest(`/api/agents/${encodeURIComponent(state.selectedAgentId)}/role`, { method: "PATCH", body: { role } });
                showToast("역할을 변경했습니다.");
                await refreshData();
                return;
            }
            if(form.id === "inspector-message-form" && state.selectedAgentId) {
                const text = document.getElementById("inspector-message-text").value.trim();
                if(!text) {
                    return;
                }
                await apiRequest("/api/messages", { method: "POST", body: { to: [state.selectedAgentId], text, kind: "note" } });
                state.inspectorMsgDraft = "";
                showToast("메시지를 보냈습니다.");
                await refreshData();
                return;
            }
            if(form.id === "compose-form") {
                const toValue = document.getElementById("compose-to").value;
                const kind = document.getElementById("compose-kind").value;
                const text = document.getElementById("compose-text").value.trim();
                if(!text) {
                    return;
                }
                const to = toValue === "all" ? "all" : [toValue];
                await apiRequest("/api/messages", {
                    method: "POST",
                    body: { to, text, kind, replyTo: state.replyToId },
                });
                state.replyToId = null;
                state.replyToName = null;
                state.composeDraft = "";
                showToast("메시지를 보냈습니다.");
                await refreshData();
            }
        }
        catch(error) {
            showError(`요청을 처리하지 못했습니다: ${error.message}`);
        }
    });
}

initTheme();
bindEvents();
refreshData();
connectWebSocket();

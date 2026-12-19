const state = {
    activeTab: "agents",
    overview: null,
    serverInfo: null,
    clients: null,
    runtimeInfo: null,
    pendingSecrets: [],
    workspacesInfo: null,
    secretModalOpen: false,
    docsScope: "workspace",
    docsCheckResult: null,
    agentStatusFilter: "all",
    agentProjectFilter: "all",
    taskStatusFilter: "all",
    taskProjectFilter: "all",
    messageKindFilter: "all",
    openFilterMenu: null,
    openHelpKey: null,
    selectedAgentId: null,
    agentDetail: null,
    selectedTaskId: null,
    taskDetail: null,
    selectedMessageId: null,
    messageDetail: null,
    searchQuery: "",
    searchResults: null,
    replyToId: null,
    replyToName: null,
    showNewTaskForm: false,
    showWaitingForm: false,
    previewModal: null,
    confirmModal: null,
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
    registered: { label: "등록됨", pill: "pill-success" },
    update_available: { label: "업데이트 가능", pill: "pill-warning" },
    not_registered: { label: "미등록", pill: "" },
    needs_attention: { label: "점검 필요", pill: "pill-danger" },
};

const AGENT_STATUS_LABELS = {
    working: "작업 중",
    waiting: "대기 중",
    idle: "유휴",
    finished: "종료",
    blocked: "막힘",
    ended: "종료됨",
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

function iconSvg(id, size = 16) {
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

function agentStatusPill(agent) {
    if(agent.ended) {
        return '<span class="pill"><span class="dot"></span>종료됨</span>';
    }
    if(agent.blocker) {
        return '<span class="pill pill-danger"><span class="dot"></span>막힘</span>';
    }
    if(agent.status === "working") {
        return '<span class="pill pill-info pill-live"><span class="dot"></span>작업 중</span>';
    }
    if(agent.status === "waiting") {
        return '<span class="pill pill-warning"><span class="dot"></span>대기 중</span>';
    }
    if(agent.status === "finished") {
        return '<span class="pill pill-success"><span class="dot"></span>완료</span>';
    }
    return '<span class="pill"><span class="dot"></span>유휴</span>';
}

function taskStatusPill(status) {
    if(status === "open") {
        return '<span class="pill pill-info"><span class="dot"></span>진행 중</span>';
    }
    if(status === "waiting") {
        return '<span class="pill pill-warning"><span class="dot"></span>대기 중</span>';
    }
    if(status === "done") {
        return '<span class="pill pill-success"><span class="dot"></span>완료</span>';
    }
    return `<span class="pill"><span class="dot"></span>${escapeHtml(status)}</span>`;
}

function switchTab(tabName) {
    state.activeTab = tabName;
    state.openFilterMenu = null;
    state.openHelpKey = null;
    document.querySelectorAll(".tab-btn").forEach((item) => {
        const active = item.dataset.tab === tabName;
        item.classList.toggle("active", active);
        if(active) {
            item.setAttribute("aria-current", "page");
        }
        else {
            item.removeAttribute("aria-current");
        }
    });
    document.querySelectorAll(".panel").forEach((panel) => panel.classList.toggle("active", panel.id === `panel-${tabName}`));
    if(tabName === "settings") {
        refreshSettingsData();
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

function renderTopbar() {
    const versionElement = document.getElementById("server-version");
    if(state.serverInfo && versionElement) {
        versionElement.textContent = `v${state.serverInfo.version}`;
    }
    if(!state.overview) {
        return;
    }

    const liveAgents = state.overview.agents.filter((agent) => !agent.ended && !agent.human);
    const blocked = liveAgents.filter((agent) => Boolean(agent.blocker)).length;

    const series = (state.overview.activity && state.overview.activity.events_per_minute) || [];
    const maxValue = Math.max(1, ...series);
    const barWidth = series.length > 0 ? 100 / series.length : 10;
    const bars = series.map((value, index) => {
        const height = Math.max(2, Math.round((value / maxValue) * 18));
        const x = (index * barWidth).toFixed(2);
        const y = 20 - height;
        return `<rect x="${x}" y="${y}" width="${Math.max(1, barWidth - 0.8).toFixed(2)}" height="${height}" rx="0.8" fill="currentColor" opacity="${value > 0 ? "0.75" : "0.18"}" />`;
    }).join("");
    const chart = document.getElementById("activity-chart");
    if(chart) {
        chart.innerHTML = `<svg viewBox="0 0 100 20" preserveAspectRatio="none" style="color: var(--foreground)">${bars}</svg>`;
    }

    const editMap = new Map();
    for(const agent of liveAgents) {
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
    const flagged = liveAgents.filter((agent) => (agent.issues || []).length > 0);
    if(flagged.length > 0) {
        warnings.push(`확인이 필요한 에이전트가 ${flagged.length}개 있습니다.`);
    }
    if(state.overview.unread_for_person > 0) {
        warnings.push(`확인이 필요한 메시지가 ${state.overview.unread_for_person}건 있습니다.`);
    }

    const banner = document.getElementById("alert-banner");
    if(warnings.length > 0) {
        banner.classList.remove("hidden");
        banner.classList.toggle("notice-danger", editMap.size > 0 && warnings[0].startsWith("편집 겹침"));
        banner.innerHTML = `
            ${iconSvg("i-alert", 16)}
            <div class="notice-body"><strong>주의</strong>${escapeHtml(warnings.join(" "))}</div>
        `;
    }
    else {
        banner.classList.add("hidden");
        banner.innerHTML = "";
    }

    document.getElementById("tab-count-agents").textContent = String(liveAgents.length);
    const agentAlert = document.getElementById("tab-alert-agents");
    if(blocked > 0) {
        agentAlert.textContent = `막힘 ${blocked}`;
        agentAlert.classList.remove("hidden");
    }
    else {
        agentAlert.classList.add("hidden");
    }

    document.getElementById("tab-count-tasks").textContent = String((state.overview.tasks || []).filter((task) => task.status !== "done").length);
    document.getElementById("tab-count-messages").textContent = String(state.overview.message_count ?? (state.overview.messages || []).length);

    const msgAlert = document.getElementById("tab-alert-messages");
    if(state.overview.unread_for_person > 0) {
        msgAlert.textContent = `미확인 ${state.overview.unread_for_person}`;
        msgAlert.classList.remove("hidden");
    }
    else {
        msgAlert.classList.add("hidden");
    }

    renderSecretsBanner();
}

function renderSecretsBanner() {
    const count = state.pendingSecrets.length;
    const badgeBtn = document.getElementById("btn-pending-secrets");
    const badgeLabel = document.getElementById("pending-secrets-label");
    const banner = document.getElementById("secret-banner");
    if(count > 0) {
        if(badgeBtn && badgeLabel) {
            badgeBtn.classList.remove("hidden");
            badgeLabel.textContent = `비밀 입력 대기 ${count}`;
        }
        if(banner) {
            const first = state.pendingSecrets[0];
            const extra = count > 1 ? ` 외 ${count - 1}건` : "";
            banner.classList.remove("hidden");
            banner.innerHTML = `
                ${iconSvg("i-key", 16)}
                <div class="notice-body">
                    <strong>비밀 입력 요청 ${count}건</strong>
                    ${escapeHtml(first.projectName)}의 <code class="inline-code">${escapeHtml(first.file)}</code> (${escapeHtml(first.key)})${escapeHtml(extra)} 입력을 기다립니다.
                </div>
                <button class="btn btn-secondary btn-compact" data-action="open-secret-modal" type="button">비밀 입력</button>
            `;
        }
    }
    else {
        if(badgeBtn) {
            badgeBtn.classList.add("hidden");
        }
        if(banner) {
            banner.classList.add("hidden");
            banner.innerHTML = "";
        }
    }
}

function renderAgentsPanel() {
    const panel = document.getElementById("panel-agents");
    if(!state.overview) {
        panel.innerHTML = `<div class="surface-panel"><div class="empty"><div class="empty-icon">${iconSvg("i-agents", 24)}</div><h3>에이전트 정보를 불러오는 중입니다</h3><p>단일 서버에서 현재 상태를 읽고 있습니다.</p></div></div>`;
        return;
    }

    const allAgents = state.overview.agents || [];
    const live = allAgents.filter((agent) => !agent.ended && !agent.human);
    const ended = allAgents.filter((agent) => agent.ended);
    const workingCount = live.filter((agent) => agent.status === "working" && !agent.blocker).length;
    const waitingCount = live.filter((agent) => agent.status === "waiting" && !agent.blocker).length;
    const blockedCount = live.filter((agent) => Boolean(agent.blocker)).length;
    const idleCount = live.filter((agent) => (agent.status === "idle" || agent.status === "finished") && !agent.blocker).length;
    const unreadCount = state.overview.unread_for_person || 0;
    const flaggedCount = live.filter((agent) => (agent.issues || []).length > 0).length;

    const heading = `
        <div class="page-heading">
            <div>
                <h1>에이전트</h1>
                <p>연결된 에이전트의 작업 상태와 막힘 여부를 한곳에서 확인합니다.</p>
            </div>
            <div class="heading-actions">
                <button class="btn" data-action="wake-all" type="button">${iconSvg("i-bell", 16)}모두 깨우기</button>
                ${flaggedCount > 0 ? `<button class="btn btn-secondary" data-action="retire-flagged" type="button">문제 카드 정리 (${flaggedCount})</button>` : ""}
                ${ended.length > 0 ? `<button class="btn btn-secondary" data-action="clear-ended" type="button">종료 정리 (${ended.length})</button>` : ""}
            </div>
        </div>
    `;

    const stats = `
        <div class="stats">
            <div class="stat">
                <span>작업 중</span>
                <strong>${workingCount}</strong>
                <small>현재 작업을 진행하는 에이전트</small>
            </div>
            <div class="stat">
                <span>대기 중</span>
                <strong>${waitingCount}</strong>
                <small>지시나 응답을 기다리는 에이전트</small>
            </div>
            <div class="stat">
                <span>막힘</span>
                <strong class="${blockedCount > 0 ? "danger-num" : ""}">${blockedCount}</strong>
                <small>확인이 필요한 에이전트</small>
            </div>
            <div class="stat">
                <span>미확인 메시지</span>
                <strong class="${unreadCount > 0 ? "warning-num" : ""}">${unreadCount}</strong>
                <small>직접 읽어야 할 메시지</small>
            </div>
        </div>
    `;

    const projectSet = new Map();
    for(const agent of allAgents.filter((item) => !item.human)) {
        const name = projectName(agent.workspace_path);
        projectSet.set(name, (projectSet.get(name) || 0) + 1);
    }
    const statusOptions = [
        { value: "all", label: "전체", count: live.length },
        { value: "working", label: "작업 중", count: workingCount },
        { value: "waiting", label: "대기 중", count: waitingCount },
        { value: "blocked", label: "막힘", count: blockedCount },
        { value: "idle", label: "유휴", count: idleCount },
        { value: "ended", label: "종료됨", count: ended.length },
    ];
    const projectOptions = [
        { value: "all", label: "전체", count: live.length },
        ...[...projectSet.entries()].map(([name, count]) => ({ value: name, label: name, count })),
    ];

    const filterRow = `
        <div class="section-bar">
            <div class="filters">
                ${renderFilterChip("agent-status", "상태", state.agentStatusFilter, statusOptions)}
                ${renderFilterChip("agent-project", "프로젝트", state.agentProjectFilter, projectOptions)}
            </div>
        </div>
    `;

    const candidates = state.agentStatusFilter === "ended" ? ended : live;
    const filtered = candidates.filter((agent) => {
        if(state.agentProjectFilter !== "all" && projectName(agent.workspace_path) !== state.agentProjectFilter) {
            return false;
        }
        if(state.agentStatusFilter === "all" || state.agentStatusFilter === "ended") {
            return true;
        }
        if(state.agentStatusFilter === "blocked") {
            return Boolean(agent.blocker);
        }
        if(state.agentStatusFilter === "idle") {
            return (agent.status === "idle" || agent.status === "finished") && !agent.blocker;
        }
        return agent.status === state.agentStatusFilter && !agent.blocker;
    });

    if(filtered.length === 0) {
        const hasFilter = state.agentStatusFilter !== "all" || state.agentProjectFilter !== "all";
        panel.innerHTML = heading + stats + filterRow + `
            <div class="surface-panel">
                <div class="empty">
                    <div class="empty-icon">${iconSvg("i-agents", 24)}</div>
                    <h3>${hasFilter ? "조건에 맞는 에이전트가 없습니다" : "연결된 에이전트가 없습니다"}</h3>
                    <p>${hasFilter ? "필터를 초기화하면 전체 에이전트를 볼 수 있습니다." : "AI 세션이 concos MCP에 연결되면 여기에 표시됩니다."}</p>
                    ${hasFilter ? '<button class="btn btn-secondary" data-action="reset-agent-filters" type="button">필터 초기화</button>' : ""}
                </div>
            </div>
        `;
        return;
    }

    const grouped = new Map();
    for(const agent of filtered) {
        const key = projectName(agent.workspace_path);
        const list = grouped.get(key) || [];
        list.push(agent);
        grouped.set(key, list);
    }

    let groupsHtml = "";
    for(const [project, list] of grouped.entries()) {
        const cards = list.map((agent) => {
            const selectedClass = state.selectedAgentId === agent.agent_id ? " selected" : "";
            const folder = agent.current_directory || agent.working_directory || "";
            const issues = (agent.issues || []).map((issue) => `<span class="pill pill-danger"><span class="dot"></span>${escapeHtml(issue.kind)}</span>`).join("");
            const pendingBadge = agent.pending_count > 0 ? `<span class="pill pill-warning"><span class="dot"></span>대기 메시지 ${agent.pending_count}</span>` : "";
            return `
                <article class="agent-card${selectedClass}" data-agent-id="${escapeHtml(agent.agent_id)}">
                    <div class="agent-top">
                        <div class="agent-identity">
                            <span class="agent-icon">${iconSvg("i-agents", 20)}</span>
                            <div class="agent-title-wrap">
                                <h3>${escapeHtml(agent.name)}</h3>
                                <div class="agent-sub">${escapeHtml(agent.client)} · ${formatAgo(agent.updated_at)} · ctx ${formatTokens(agent.context)}</div>
                            </div>
                        </div>
                        ${agentStatusPill(agent)}
                    </div>

                    ${(pendingBadge || issues) ? `<div class="agent-chips">${pendingBadge}${issues}</div>` : ""}

                    <dl class="kv-dl">
                        <div>
                            <dt>역할</dt>
                            <dd class="${agent.role ? "" : "missing"}">${escapeHtml(agent.role || "아직 정하지 않음")}</dd>
                        </div>
                        <div>
                            <dt>현재 작업</dt>
                            <dd class="${agent.task ? "" : "missing"}">${escapeHtml(agent.task || "없음")}</dd>
                        </div>
                        ${agent.next_step ? `<div><dt>다음 단계</dt><dd>${escapeHtml(agent.next_step)}</dd></div>` : ""}
                        ${folder ? `<div><dt>폴더</dt><dd><code>${escapeHtml(folder)}</code></dd></div>` : ""}
                        ${agent.blocker ? `<div><dt>막힘 (${formatAgo(agent.blocker_since)})</dt><dd class="danger-text">${escapeHtml(agent.blocker)}</dd></div>` : ""}
                    </dl>

                    <div class="agent-actions">
                        <button class="btn btn-secondary btn-compact" data-action="inspect-agent" data-agent-id="${escapeHtml(agent.agent_id)}" type="button">상세${iconSvg("i-chevron-right", 14)}</button>
                        <span class="spacer"></span>
                        ${agent.ended
                            ? `<button class="btn btn-danger btn-compact" data-action="delete-ended" data-agent-id="${escapeHtml(agent.agent_id)}" type="button">삭제</button>`
                            : `<button class="btn btn-danger btn-compact" data-action="retire-agent" data-agent-id="${escapeHtml(agent.agent_id)}" type="button">내리기</button>`}
                    </div>
                </article>
            `;
        }).join("");

        groupsHtml += `
            <div class="group-block">
                <div class="section-bar">
                    <h2 class="section-title">${escapeHtml(project)} <span class="count">${list.length}</span></h2>
                </div>
                <div class="agent-grid">${cards}</div>
            </div>
        `;
    }

    panel.innerHTML = heading + stats + filterRow + groupsHtml;
}

function renderTasksPanel() {
    const panel = document.getElementById("panel-tasks");
    if(!state.overview) {
        panel.innerHTML = `<div class="surface-panel"><div class="empty"><div class="empty-icon">${iconSvg("i-tasks", 24)}</div><h3>작업 목록을 불러오는 중입니다</h3><p>잠시만 기다려 주세요.</p></div></div>`;
        return;
    }

    const heading = `
        <div class="page-heading">
            <div>
                <h1>작업</h1>
                <p>프로젝트별로 열려 있는 작업과 진행 기록을 관리합니다.</p>
            </div>
            <div class="heading-actions">
                <button class="btn" data-action="toggle-new-task" type="button">${iconSvg(state.showNewTaskForm ? "i-x" : "i-plus", 16)}${state.showNewTaskForm ? "닫기" : "새 작업"}</button>
            </div>
        </div>
    `;

    const newTaskForm = state.showNewTaskForm ? `
        <form id="new-task-form" class="compose-card">
            <h2>새 작업 만들기</h2>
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
            <div class="form-row" style="justify-content: flex-end">
                <button class="btn btn-secondary" data-action="toggle-new-task" type="button">취소</button>
                <button class="btn" type="submit">저장</button>
            </div>
        </form>
    ` : "";

    const tasks = state.overview.tasks || [];
    const openCount = tasks.filter((task) => task.status === "open").length;
    const waitingCount = tasks.filter((task) => task.status === "waiting").length;
    const doneCount = tasks.filter((task) => task.status === "done").length;

    const projectCounts = new Map();
    for(const task of tasks) {
        const name = projectName(task.workspace_path);
        projectCounts.set(name, (projectCounts.get(name) || 0) + 1);
    }

    const statusOptions = [
        { value: "all", label: "전체", count: tasks.length },
        { value: "open", label: "진행 중", count: openCount },
        { value: "waiting", label: "대기 중", count: waitingCount },
        { value: "done", label: "완료", count: doneCount },
    ];
    const projectOptions = [
        { value: "all", label: "전체", count: tasks.length },
        ...[...projectCounts.entries()].map(([name, count]) => ({ value: name, label: name, count })),
    ];

    const filtered = tasks.filter((task) => {
        if(state.taskStatusFilter !== "all" && task.status !== state.taskStatusFilter) {
            return false;
        }
        if(state.taskProjectFilter !== "all" && projectName(task.workspace_path) !== state.taskProjectFilter) {
            return false;
        }
        return true;
    });

    const listBody = filtered.length === 0
        ? `
            <div class="empty">
                <div class="empty-icon">${iconSvg("i-tasks", 24)}</div>
                <h3>${tasks.length === 0 ? "등록된 작업이 없습니다" : "조건에 맞는 작업이 없습니다"}</h3>
                <p>${tasks.length === 0 ? "새 작업을 만들어 에이전트에게 배정할 수 있습니다." : "필터를 변경하면 다른 작업을 볼 수 있습니다."}</p>
            </div>
        `
        : `
            <div class="table-head">
                <span>작업</span>
                <span>프로젝트</span>
                <span>상태</span>
                <span>최근 갱신</span>
                <span></span>
            </div>
            ${filtered.map((task) => {
                const selectedClass = state.selectedTaskId === task.id ? " selected" : "";
                const people = (task.on || []).join(", ");
                return `
                    <div class="list-row${selectedClass}" data-task-id="${task.id}" role="button" tabindex="0">
                        <div class="row-main">
                            <span class="row-icon">${iconSvg("i-tasks", 18)}</span>
                            <div style="min-width: 0">
                                <span class="row-title">#${task.id} ${escapeHtml(task.title)}</span>
                                <span class="row-sub">${escapeHtml(people ? `참여: ${people}` : "참여 에이전트 없음")}</span>
                            </div>
                        </div>
                        <div class="row-project">
                            <span class="chip">${escapeHtml(projectName(task.workspace_path))}</span>
                        </div>
                        <div class="row-state">
                            ${taskStatusPill(task.status)}
                            ${task.waiting_on ? `<span class="row-sub">${escapeHtml(task.waiting_on)}</span>` : ""}
                        </div>
                        <span class="row-time">${formatAgo(task.updated_at)}</span>
                        <span class="row-chevron">${iconSvg("i-chevron-right", 16)}</span>
                    </div>
                `;
            }).join("")}
        `;

    panel.innerHTML = heading + newTaskForm + `
        <section class="surface-panel">
            <div class="panel-head">
                <h2>작업 목록 <span class="count">${filtered.length}</span></h2>
                <div class="filters">
                    ${renderFilterChip("task-status", "상태", state.taskStatusFilter, statusOptions)}
                    ${renderFilterChip("task-project", "프로젝트", state.taskProjectFilter, projectOptions)}
                </div>
            </div>
            ${listBody}
        </section>
    `;
}

function renderMessagesPanel() {
    const panel = document.getElementById("panel-messages");
    if(!state.overview) {
        panel.innerHTML = `<div class="surface-panel"><div class="empty"><div class="empty-icon">${iconSvg("i-messages", 24)}</div><h3>메시지를 불러오는 중입니다</h3><p>잠시만 기다려 주세요.</p></div></div>`;
        return;
    }

    const liveAgents = (state.overview.agents || []).filter((agent) => !agent.ended && !agent.human);
    const rawMessages = state.searchResults ? state.searchResults.messages : (state.overview.messages || []);

    const heading = `
        <div class="page-heading">
            <div>
                <h1>메시지</h1>
                <p>에이전트 간 대화와 공지를 조회하고 새 메시지를 보냅니다.</p>
            </div>
            <div class="heading-actions">
                <button class="btn btn-secondary" data-action="delete-read" type="button">읽은 메시지 정리</button>
                <button class="btn btn-secondary" data-action="tidy-notices" type="button">공지 정리 요청</button>
            </div>
        </div>
    `;

    const recipientOptions = [
        '<option value="all">전체 공지 (all)</option>',
        ...liveAgents.map((agent) => `<option value="${escapeHtml(agent.agent_id)}">${escapeHtml(agent.name)} (${escapeHtml(agent.client)})</option>`),
    ].join("");

    const composeHtml = `
        <form id="compose-form" class="compose-card">
            <div class="form-row">
                <select id="compose-to" class="select" style="max-width: 260px" aria-label="받는 대상">${recipientOptions}</select>
                <select id="compose-kind" class="select" style="max-width: 140px" aria-label="메시지 종류">
                    <option value="note">메모 (note)</option>
                    <option value="question">질문 (question)</option>
                    <option value="reply">답변 (reply)</option>
                    <option value="notice">공지 (notice)</option>
                </select>
                ${state.replyToId ? `<span class="pill pill-info"><span class="dot"></span>#${state.replyToId} ${escapeHtml(state.replyToName || "")} 답장</span><button class="btn btn-ghost btn-compact" data-action="clear-reply" type="button">취소</button>` : ""}
            </div>
            <textarea id="compose-text" class="textarea" placeholder="보낼 메시지 내용을 입력합니다"></textarea>
            <div class="form-row" style="justify-content: flex-end">
                <button class="btn" type="submit">전송</button>
            </div>
        </form>
    `;

    const kindOptions = [
        { value: "all", label: "전체", count: rawMessages.length },
        { value: "question", label: "질문", count: rawMessages.filter((m) => m.kind === "question").length },
        { value: "note", label: "메모", count: rawMessages.filter((m) => m.kind === "note").length },
        { value: "reply", label: "답변", count: rawMessages.filter((m) => m.kind === "reply").length },
        { value: "notice", label: "공지", count: rawMessages.filter((m) => m.posted || m.kind === "notice").length },
    ];

    const filtered = rawMessages.filter((message) => {
        if(state.messageKindFilter === "all") {
            return true;
        }
        if(state.messageKindFilter === "notice") {
            return Boolean(message.posted) || message.kind === "notice";
        }
        return message.kind === state.messageKindFilter;
    });

    const feedHtml = filtered.length === 0
        ? `
            <div class="empty">
                <div class="empty-icon">${iconSvg("i-messages", 24)}</div>
                <h3>표시할 메시지가 없습니다</h3>
                <p>검색어 또는 종류 필터를 조정하거나 새 메시지를 보낼 수 있습니다.</p>
            </div>
        `
        : `<div class="message-feed">${filtered.map((message) => {
            const selectedClass = state.selectedMessageId === message.id ? " selected" : "";
            const kindLabel = MESSAGE_KIND_LABELS[message.kind] || message.kind;
            const kindPill = message.kind === "question" ? "pill-warning" : message.kind === "notice" ? "pill-info" : "";
            const topics = (message.topics || []).map((topic) => `<span class="chip">${escapeHtml(topic)}</span>`).join("");
            const preview = message.text.length > 260 ? `${message.text.slice(0, 260)}...` : message.text;
            return `
                <article class="message-row${selectedClass}" data-message-id="${message.id}">
                    <div class="message-row-top">
                        <span class="message-sender">
                            <span>#${message.id} ${escapeHtml(message.from_name)}</span>
                            <span style="color: var(--muted)">${iconSvg("i-chevron-right", 14)}</span>
                            <span>${escapeHtml(message.to_name || "전체")}</span>
                        </span>
                        <div class="form-row">
                            <span class="pill ${kindPill}"><span class="dot"></span>${escapeHtml(kindLabel)}</span>
                            <span class="row-time">${formatAgo(message.at)}</span>
                        </div>
                    </div>
                    <p class="message-preview">${escapeHtml(preview)}</p>
                    <div class="message-row-foot">
                        <div class="form-row">${topics}</div>
                        <div class="form-row">
                            <button class="btn btn-secondary btn-compact" data-action="reply-message" data-message-id="${message.id}" data-from-name="${escapeHtml(message.from_name)}" type="button">답장</button>
                            <button class="btn btn-danger btn-compact" data-action="delete-message" data-message-id="${message.id}" type="button">삭제</button>
                        </div>
                    </div>
                </article>
            `;
        }).join("")}</div>`;

    panel.innerHTML = heading + composeHtml + `
        <section class="surface-panel">
            <div class="panel-head">
                <h2>메시지 기록 <span class="count">${filtered.length}</span></h2>
                <div class="filters">
                    <input id="message-search" class="input" style="width: 240px; min-height: 34px; padding: 4px 12px; font-size: 13px" type="search" placeholder="메시지 검색" aria-label="메시지 검색" value="${escapeHtml(state.searchQuery)}">
                    ${renderFilterChip("message-kind", "종류", state.messageKindFilter, kindOptions)}
                </div>
            </div>
            ${feedHtml}
        </section>
    `;
}

function renderClientActions(client) {
    const buttons = [];
    if(!client.registered) {
        buttons.push(`<button class="btn btn-secondary btn-compact" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="register" type="button">등록</button>`);
    }
    if(client.updateAvailable) {
        buttons.push(`<button class="btn btn-secondary btn-compact" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="update" type="button">업데이트</button>`);
    }
    if(client.supportsHooks) {
        if(client.hooksState !== "on") {
            buttons.push(`<button class="btn btn-secondary btn-compact" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="hooks_on" type="button">Hooks 켜기</button>`);
        }
        if(client.hooksState === "on" || client.hooksState === "partial") {
            buttons.push(`<button class="btn btn-secondary btn-compact" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="hooks_off" type="button">Hooks 끄기</button>`);
        }
    }
    if(client.supportsWake) {
        if(!client.wakeOn) {
            buttons.push(`<button class="btn btn-secondary btn-compact" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="wake_on" type="button">Wake 켜기</button>`);
        }
        else {
            buttons.push(`<button class="btn btn-secondary btn-compact" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="wake_off" type="button">Wake 끄기</button>`);
        }
    }
    if(client.registered || client.hooksState === "on" || client.hooksState === "partial") {
        buttons.push(`<button class="btn btn-danger btn-compact" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="remove" type="button">해제</button>`);
    }
    return buttons.join("");
}

function renderSettingsPanel() {
    const panel = document.getElementById("panel-settings");
    if(state.webUiClosed) {
        panel.innerHTML = `
            <section class="surface-panel">
                <div class="empty">
                    <div class="empty-icon">${iconSvg("i-server", 24)}</div>
                    <h3>웹 대시보드가 종료되었습니다</h3>
                    <p>127.0.0.1 TCP 포트가 닫혔습니다. 다시 열려면 터미널에서 <code class="inline-code">concos web</code>을 실행하세요.</p>
                </div>
            </section>
        `;
        return;
    }

    const heading = `
        <div class="page-heading">
            <div>
                <h1>설정</h1>
                <p>클라이언트 연결, 내장 모듈, 워크스페이스 규칙과 단일 서버를 관리합니다.</p>
            </div>
            <div class="heading-actions">
                <button class="btn btn-secondary" data-action="refresh-settings" type="button">${iconSvg("i-refresh", 16)}새로고침</button>
            </div>
        </div>
    `;

    const clientsBody = (() => {
        if(state.clients == null) {
            return '<div class="panel-body"><p style="color: var(--muted)">클라이언트 등록 정보를 불러오는 중입니다.</p></div>';
        }
        if(state.clients.length === 0) {
            return '<div class="panel-body"><p style="color: var(--muted)">지원 클라이언트가 없습니다.</p></div>';
        }
        return state.clients.map((client) => {
            const meta = CLIENT_STATE_META[client.state] || { label: client.state, pill: "" };
            const hooksPill = client.supportsHooks
                ? `<span class="pill ${client.hooksState === "on" ? "pill-success" : client.hooksState === "partial" ? "pill-warning" : ""}"><span class="dot"></span>Hooks ${escapeHtml(client.hooksState || "off")}</span>`
                : '<span class="chip">Hooks 미지원</span>';
            const wakePill = client.supportsWake
                ? `<span class="pill ${client.wakeOn ? "pill-success" : ""}"><span class="dot"></span>Wake ${client.wakeOn ? "켜짐" : "꺼짐"}</span>`
                : "";
            const problems = (client.problems || []).length > 0
                ? `<ul class="problem-list">${client.problems.map((problem) => `<li>${escapeHtml(problem)}</li>`).join("")}</ul>`
                : "";
            return `
                <div class="client-row">
                    <div class="client-row-top">
                        <div class="client-title-group">
                            <strong>${escapeHtml(client.label)}</strong>
                            <span class="pill ${meta.pill}"><span class="dot"></span>${escapeHtml(meta.label)}</span>
                            ${hooksPill}
                            ${wakePill}
                        </div>
                        <div class="form-row">${renderClientActions(client)}</div>
                    </div>
                    <div class="client-paths">MCP: ${escapeHtml(client.mcpPath)}${client.hooksPath ? ` · Hooks: ${escapeHtml(client.hooksPath)}` : ""}</div>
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
        <div class="module-row">
            <div class="module-info">
                <strong>Docs (librian) <span class="pill ${docsEnabled ? "pill-success" : ""}"><span class="dot"></span>${docsEnabled ? "켜짐" : "꺼짐"}</span></strong>
                <p>*.docs 마크다운 폴더를 인덱싱해 5개 문서 도구를 제공합니다.</p>
            </div>
            <button class="btn ${docsEnabled ? "btn-secondary" : ""} btn-compact" data-action="toggle-module" data-module="docs" data-next="${docsEnabled ? "false" : "true"}" type="button">${docsEnabled ? "끄기" : "켜기"}</button>
        </div>
        <div class="module-row">
            <div class="module-info">
                <strong>Secrets (env-tweezers) <span class="pill ${secretsEnabled ? "pill-success" : ""}"><span class="dot"></span>${secretsEnabled ? "켜짐" : "꺼짐"}</span></strong>
                <p>.env와 .creds/*.md 파일을 대화에 노출하지 않고 9개 도구로 관리합니다.</p>
            </div>
            <button class="btn ${secretsEnabled ? "btn-secondary" : ""} btn-compact" data-action="toggle-module" data-module="secrets" data-next="${secretsEnabled ? "false" : "true"}" type="button">${secretsEnabled ? "끄기" : "켜기"}</button>
        </div>
    `;

    const workspacesBody = (() => {
        if(state.workspacesInfo == null) {
            return '<div class="panel-body"><p style="color: var(--muted)">워크스페이스 정보를 불러오는 중입니다.</p></div>';
        }
        const workspaces = state.workspacesInfo.workspaces || [];
        const sharedDocs = state.workspacesInfo.sharedDocs || [];

        const workspaceItems = workspaces.length === 0
            ? '<div class="panel-body"><p style="color: var(--muted)">연결된 워크스페이스가 아직 없습니다.</p></div>'
            : workspaces.map((ws) => {
                const credsChip = ws.secrets && ws.secrets.hasCredsDir
                    ? '<span class="pill pill-success"><span class="dot"></span>.creds 감지</span>'
                    : '<span class="chip">.creds 없음</span>';
                const envChip = ws.secrets && ws.secrets.hasEnvFile
                    ? '<span class="pill pill-success"><span class="dot"></span>.env 감지</span>'
                    : '<span class="chip">.env 없음</span>';
                const warnings = (ws.secrets && ws.secrets.gitignoreWarnings) || [];
                const warningsHtml = warnings.length > 0
                    ? `<div class="notice" style="margin: 0">${iconSvg("i-alert", 16)}<div class="notice-body"><strong>.gitignore 점검</strong>${escapeHtml(warnings.join(" "))}</div></div>`
                    : "";
                const docsRows = (ws.docs || []).length === 0
                    ? '<small>연결된 문서 폴더가 없습니다.</small>'
                    : ws.docs.map((lib) => `
                        <div class="docs-row">
                            <div class="docs-row-meta">
                                ${iconSvg("i-folder", 16)}
                                <strong>${escapeHtml(lib.name)}</strong>
                                <span class="chip">${escapeHtml(lib.source)}</span>
                                <span class="pill ${lib.available ? "pill-success" : "pill-danger"}"><span class="dot"></span>${lib.available ? `${lib.fileCount ?? 0}개 파일` : "경로 없음"}</span>
                                <code>${escapeHtml(lib.root)}</code>
                            </div>
                            ${lib.source === "workspace" ? `<button class="btn btn-danger btn-compact" data-action="remove-docs" data-scope="workspace" data-workspace-path="${escapeHtml(ws.workspacePath)}" data-name="${escapeHtml(lib.name)}" type="button">제거</button>` : ""}
                        </div>
                    `).join("");
                return `
                    <div class="workspace-item">
                        <div class="client-row-top">
                            <div class="client-title-group">
                                <strong>${escapeHtml(ws.projectName)}</strong>
                                ${credsChip}
                                ${envChip}
                            </div>
                            <span class="client-paths">${escapeHtml(ws.workspacePath)}</span>
                        </div>
                        ${warningsHtml}
                        ${docsRows}
                    </div>
                `;
            }).join("");

        const sharedHtml = sharedDocs.length > 0
            ? `<div class="workspace-item">
                <h3>전역 공유 문서 폴더 (shared)</h3>
                ${sharedDocs.map((lib) => `
                    <div class="docs-row">
                        <div class="docs-row-meta">
                            ${iconSvg("i-folder", 16)}
                            <strong>${escapeHtml(lib.name)}</strong>
                            <span class="chip">shared</span>
                            <span class="pill ${lib.available ? "pill-success" : "pill-danger"}"><span class="dot"></span>${lib.available ? `${lib.fileCount ?? 0}개 파일` : "경로 없음"}</span>
                            <code>${escapeHtml(lib.root)}</code>
                        </div>
                        <button class="btn btn-danger btn-compact" data-action="remove-docs" data-scope="shared" data-name="${escapeHtml(lib.name)}" type="button">제거</button>
                    </div>
                `).join("")}
            </div>`
            : "";

        const wsOptions = workspaces.map((ws) => `<option value="${escapeHtml(ws.workspacePath)}">${escapeHtml(ws.projectName)} (${escapeHtml(ws.workspacePath)})</option>`).join("");
        const checkHtml = (() => {
            if(state.docsCheckResult == null) {
                return "";
            }
            if(state.docsCheckResult.ok === false) {
                return `<div class="alert error" style="margin: 0">${iconSvg("i-alert", 16)}<span>${escapeHtml(state.docsCheckResult.message || "폴더를 확인할 수 없습니다.")}</span></div>`;
            }
            const largest = (state.docsCheckResult.largest || []).map((item) => `${item.path} (${formatBytes(item.bytes)})`).join(", ");
            return `<div class="folder-check-box">마크다운 파일 ${escapeHtml(state.docsCheckResult.files)}개${state.docsCheckResult.truncated ? "+" : ""} · 총 ${escapeHtml(formatBytes(state.docsCheckResult.totalBytes))}${largest ? ` · 큰 파일: ${escapeHtml(largest)}` : ""}</div>`;
        })();

        const addDocsForm = `
            <div class="panel-body">
                <form id="add-docs-form" class="sub-form">
                    <h3>문서 폴더 추가</h3>
                    <div class="form-row">
                        <select id="docs-scope" class="select" style="max-width: 170px" aria-label="적용 범위">
                            <option value="workspace"${state.docsScope === "workspace" ? " selected" : ""}>workspace</option>
                            <option value="shared"${state.docsScope === "shared" ? " selected" : ""}>shared (전역)</option>
                        </select>
                        <input id="docs-workspace-path" class="input${state.docsScope === "shared" ? " hidden" : ""}" style="flex: 1; min-width: 200px" list="workspace-path-list" placeholder="워크스페이스 경로" value="${escapeHtml(workspaces[0] ? workspaces[0].workspacePath : "")}">
                        <datalist id="workspace-path-list">${wsOptions}</datalist>
                    </div>
                    <div class="form-row">
                        <input id="docs-name" class="input" style="max-width: 180px" placeholder="별칭 (예: spec)" required>
                        <input id="docs-root" class="input" style="flex: 1; min-width: 220px" placeholder="문서 폴더 경로" required>
                        <input id="docs-exclude" class="input" style="max-width: 200px" placeholder="제외 폴더 (쉼표 구분)">
                    </div>
                    ${checkHtml}
                    <div class="form-row" style="justify-content: flex-end">
                        <button class="btn btn-secondary btn-compact" data-action="check-docs-folder" type="button">폴더 검사</button>
                        <button class="btn btn-compact" type="submit">추가</button>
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
        <div class="panel-body">
            <form id="web-ui-port-form" class="form-row" style="margin-bottom: 16px">
                <label class="field-label" for="web-ui-port-input" style="margin: 0; white-space: nowrap">웹 포트</label>
                <input id="web-ui-port-input" class="input" style="max-width: 180px" value="${escapeHtml(currentPort === 0 ? "auto" : String(currentPort))}" placeholder="auto 또는 1024-65535">
                <button class="btn btn-compact" type="submit">저장</button>
                <small>0 또는 auto를 입력하면 127.0.0.1 임시 포트를 자동으로 할당합니다.</small>
            </form>
            <dl class="kv-dl">
                <div><dt>버전 · PID</dt><dd class="tabular">v${escapeHtml(server.version || "-")} · PID ${escapeHtml(server.pid ?? "-")}</dd></div>
                <div><dt>IPC 엔드포인트</dt><dd><code>${escapeHtml(server.ipcEndpoint || "-")}</code></dd></div>
                <div>
                    <dt style="display: inline-flex; align-items: center; gap: 4px">네이티브 Rust 심 ${renderHelpButton("shim")}</dt>
                    <dd>${shim.active ? `<span class="pill pill-success"><span class="dot"></span>활성</span> <code>${escapeHtml(shim.path || "")}</code>` : '<span class="chip">Node.js 폴백</span>'}</dd>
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
                ${iconSvg("i-alert", 18)}
                <h2>위험 구역</h2>
            </div>
            <div class="danger-row">
                <div class="danger-row-text">
                    <strong>웹 대시보드 끄기</strong>
                    <p>127.0.0.1 TCP 포트를 닫고 CLI 전용 모드로 전환합니다.</p>
                </div>
                <button class="btn btn-danger btn-compact" data-action="disable-web-ui" type="button">웹 끄기</button>
            </div>
            <div class="danger-row">
                <div class="danger-row-text">
                    <strong>단일 서버 재시작</strong>
                    <p>실행 중인 단일 서버를 다시 시작합니다. 연결된 세션은 자동으로 복구됩니다.</p>
                </div>
                <button class="btn btn-danger btn-compact" data-action="server-restart" type="button">재시작</button>
            </div>
            <div class="danger-row">
                <div class="danger-row-text">
                    <strong>단일 서버 중지</strong>
                    <p>단일 서버 프로세스를 종료합니다. 이 웹 대시보드 연결도 함께 끊어집니다.</p>
                </div>
                <button class="btn btn-danger btn-compact" data-action="server-stop" type="button">중지</button>
            </div>
        </section>
    `;

    panel.innerHTML = heading + `
        <div class="settings-stack">
            <section class="surface-panel">
                <div class="panel-head">
                    <h2>클라이언트 연결 (MCP · Hooks)</h2>
                </div>
                ${clientsBody}
            </section>
            <section class="surface-panel">
                <div class="panel-head">
                    <h2>내장 모듈 ${renderHelpButton("modules")}</h2>
                </div>
                ${modulesBody}
            </section>
            <section class="surface-panel">
                <div class="panel-head">
                    <h2>워크스페이스 · 문서 폴더 ${renderHelpButton("workspaces")}</h2>
                </div>
                ${workspacesBody}
            </section>
            <section class="surface-panel">
                <div class="panel-head">
                    <h2>웹 대시보드 · 런타임</h2>
                </div>
                ${runtimeBody}
            </section>
            ${dangerZone}
        </div>
    `;
}

function renderDrawer() {
    const drawer = document.getElementById("detail-drawer");
    const open = Boolean(state.agentDetail || state.taskDetail || state.messageDetail);
    drawer.classList.toggle("hidden", !open);
    drawer.inert = !open;
    if(!open) {
        drawer.innerHTML = "";
        return;
    }

    if(state.agentDetail) {
        const { agent, pending, checkpoints } = state.agentDetail;
        drawer.innerHTML = `
            <div class="drawer-header">
                <strong>${escapeHtml(agent.name)}</strong>
                <button class="icon-button" data-action="close-drawer" type="button" aria-label="상세 닫기">${iconSvg("i-x", 16)}</button>
            </div>
            <div class="drawer-body">
                <div class="form-row">
                    ${agentStatusPill(agent)}
                    <span class="chip">${escapeHtml(agent.client)}</span>
                    <span class="chip tabular">ctx ${formatTokens(agent.context)}</span>
                </div>
                <small><code>${escapeHtml(agent.agent_id)}</code></small>

                <form id="edit-name-form" class="form-row">
                    <input id="edit-name-input" class="input" style="flex: 1" value="${escapeHtml(agent.name)}" placeholder="이름" aria-label="에이전트 이름">
                    <button class="btn btn-secondary btn-compact" type="submit">저장</button>
                </form>

                <form id="edit-role-form" class="form-row">
                    <input id="edit-role-input" class="input" style="flex: 1" value="${escapeHtml(agent.role || "")}" placeholder="역할" aria-label="에이전트 역할">
                    <button class="btn btn-secondary btn-compact" type="submit">저장</button>
                </form>

                <div class="drawer-section">
                    <h4>빠른 메시지 보내기</h4>
                    <form id="drawer-message-form" style="display: flex; flex-direction: column; gap: 8px">
                        <textarea id="drawer-message-text" class="textarea" placeholder="${escapeHtml(agent.name)}에게 보낼 내용을 입력합니다"></textarea>
                        <div class="form-row" style="justify-content: space-between">
                            <button class="btn btn-danger btn-compact" data-action="retire-agent" data-agent-id="${escapeHtml(agent.agent_id)}" type="button">내리기</button>
                            <button class="btn btn-compact" type="submit">전송</button>
                        </div>
                    </form>
                </div>

                <div class="drawer-section">
                    <h4>대기 메시지 (${pending.length})</h4>
                    ${pending.length === 0 ? '<small>대기 중인 메시지가 없습니다.</small>' : pending.map((item) => `
                        <div class="drawer-item">
                            <div class="drawer-item-head"><span>#${item.id} ${escapeHtml(item.from_name)} (${escapeHtml(item.kind)})</span><span>${formatAgo(item.created_at)}</span></div>
                            <p class="pre-wrap">${escapeHtml(item.preview)}</p>
                        </div>
                    `).join("")}
                </div>

                <div class="drawer-section">
                    <h4>체크포인트 (${checkpoints.length})</h4>
                    ${checkpoints.length === 0 ? '<small>기록된 체크포인트가 없습니다.</small>' : checkpoints.map((cp) => `
                        <div class="drawer-item">
                            <div class="drawer-item-head"><span>#${cp.id}</span><span>${formatAgo(cp.created_at)}</span></div>
                            <p class="pre-wrap">${escapeHtml(cp.body)}</p>
                        </div>
                    `).join("")}
                </div>
            </div>
        `;
        return;
    }

    if(state.taskDetail) {
        const task = state.taskDetail;
        const waitingFormHtml = state.showWaitingForm ? `
            <form id="task-waiting-form" style="display: flex; flex-direction: column; gap: 8px">
                <input id="task-waiting-input" class="input" value="${escapeHtml(task.waiting_on || "")}" placeholder="대기 사유를 입력합니다" maxlength="200" required>
                <div class="form-row" style="justify-content: flex-end">
                    <button class="btn btn-secondary btn-compact" data-action="toggle-waiting-form" type="button">취소</button>
                    <button class="btn btn-compact" type="submit">저장</button>
                </div>
            </form>
        ` : "";
        drawer.innerHTML = `
            <div class="drawer-header">
                <strong>#${task.id} ${escapeHtml(task.title)}</strong>
                <button class="icon-button" data-action="close-drawer" type="button" aria-label="상세 닫기">${iconSvg("i-x", 16)}</button>
            </div>
            <div class="drawer-body">
                <div class="form-row">
                    ${taskStatusPill(task.status)}
                    ${task.status !== "done"
                        ? `<button class="btn btn-compact" data-action="task-status" data-task-id="${task.id}" data-status="done" type="button">완료</button>`
                        : `<button class="btn btn-secondary btn-compact" data-action="task-status" data-task-id="${task.id}" data-status="open" type="button">다시 열기</button>`}
                    ${task.status !== "done" ? '<button class="btn btn-secondary btn-compact" data-action="toggle-waiting-form" type="button">대기 전환</button>' : ""}
                    <button class="btn btn-danger btn-compact" data-action="delete-task" data-task-id="${task.id}" type="button">삭제</button>
                </div>
                ${task.waiting_on ? `<div class="notice" style="margin: 0">${iconSvg("i-alert", 16)}<div class="notice-body"><strong>대기 사유</strong>${escapeHtml(task.waiting_on)}</div></div>` : ""}
                ${waitingFormHtml}
                <div class="drawer-section">
                    <h4>지시 내역 (${(task.instructions || []).length})</h4>
                    ${(task.instructions || []).map((entry) => `
                        <div class="drawer-item">
                            <div class="drawer-item-head"><span>${escapeHtml(entry.by)}</span><span>${formatAgo(entry.at)}</span></div>
                            <p class="pre-wrap">${escapeHtml(entry.text)}</p>
                        </div>
                    `).join("")}
                </div>
                <div class="drawer-section">
                    <h4>진행 기록 (${(task.progress || []).length})</h4>
                    ${(task.progress || []).length === 0 ? '<small>진행 기록이 없습니다.</small>' : (task.progress || []).map((entry) => `
                        <div class="drawer-item">
                            <div class="drawer-item-head"><span>${escapeHtml(entry.by)}</span><span>${formatAgo(entry.at)}</span></div>
                            <p class="pre-wrap">${escapeHtml(entry.text)}</p>
                        </div>
                    `).join("")}
                </div>
            </div>
        `;
        return;
    }

    if(state.messageDetail) {
        const message = state.messageDetail;
        drawer.innerHTML = `
            <div class="drawer-header">
                <strong>메시지 #${message.id}</strong>
                <button class="icon-button" data-action="close-drawer" type="button" aria-label="상세 닫기">${iconSvg("i-x", 16)}</button>
            </div>
            <div class="drawer-body">
                <small>${escapeHtml(message.from_name)} -> ${escapeHtml(message.to_name || "전체")} · ${escapeHtml(MESSAGE_KIND_LABELS[message.kind] || message.kind)} · ${formatAgo(message.at)}</small>
                <div class="drawer-item"><p class="pre-wrap">${escapeHtml(message.text)}</p></div>
                <div class="form-row" style="justify-content: flex-end">
                    <button class="btn btn-secondary btn-compact" data-action="reply-message" data-message-id="${message.id}" data-from-name="${escapeHtml(message.from_name)}" type="button">답장</button>
                    <button class="btn btn-danger btn-compact" data-action="delete-message" data-message-id="${message.id}" type="button">삭제</button>
                </div>
            </div>
        `;
    }
}

function renderModal() {
    const backdrop = document.getElementById("modal-backdrop");
    const dialog = document.getElementById("modal-dialog");
    const open = Boolean(state.secretModalOpen || state.previewModal || state.confirmModal);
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
                    <div class="client-row-top">
                        <div class="client-title-group">
                            <strong><code>${escapeHtml(item.key)}</code></strong>
                            <span class="chip chip-strong">${escapeHtml(item.projectName)}</span>
                            ${item.agentName ? `<span class="pill pill-info"><span class="dot"></span>${escapeHtml(item.agentName)}</span>` : ""}
                        </div>
                        <small><code>${escapeHtml(item.file)}</code> · ${formatAgo(item.createdAt)}</small>
                    </div>
                    ${item.failed && item.error ? `<div class="alert error" style="margin: 0">${iconSvg("i-alert", 16)}<span>이전 저장 실패: ${escapeHtml(item.error)}</span></div>` : ""}
                    <div class="password-field-wrap">
                        ${item.multiline
                            ? `<textarea class="textarea secret-textarea masked" data-secret-input="${escapeHtml(item.id)}" autocomplete="off" spellcheck="false" placeholder="여러 줄 비밀 값을 입력합니다" aria-label="${escapeHtml(item.key)} 값" required></textarea>`
                            : `<input type="password" class="input" data-secret-input="${escapeHtml(item.id)}" autocomplete="off" spellcheck="false" placeholder="비밀 값을 입력합니다" aria-label="${escapeHtml(item.key)} 값" required>`}
                        <button type="button" class="reveal-btn" data-reveal-for="${escapeHtml(item.id)}" aria-label="누르는 동안 비밀번호 보기" title="누르는 동안 비밀번호 보기">
                            ${iconSvg("i-eye", 18)}
                        </button>
                    </div>
                    <div class="form-row" style="justify-content: flex-end">
                        <button class="btn btn-danger btn-compact" data-action="dismiss-secret" data-secret-id="${escapeHtml(item.id)}" type="button">무시</button>
                        <button class="btn btn-compact" type="submit">저장</button>
                    </div>
                </form>
            `).join("");

        dialog.innerHTML = `
            <div class="modal-head">
                <h3>비밀 입력 (${items.length}건)</h3>
                <button class="icon-button" data-action="close-modal" type="button" aria-label="닫기">${iconSvg("i-x", 16)}</button>
            </div>
            <div class="modal-body">
                <p style="font-size: 13px; color: var(--muted)">입력한 값은 서버가 대상 파일에 직접 기록합니다. 대화 기록, 데이터베이스, 로그에는 남지 않습니다.</p>
                ${bodyHtml}
            </div>
            <div class="modal-footer">
                <button class="btn btn-secondary" data-action="close-modal" type="button">닫기</button>
            </div>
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
            ? `<div class="notice" style="margin: 0">${iconSvg("i-alert", 16)}<div class="notice-body">${data.notes.map((n) => escapeHtml(n)).join(" ")}</div></div>`
            : "";

        dialog.innerHTML = `
            <div class="modal-head">
                <h3>${escapeHtml(label)} · ${escapeHtml(actionText)} 미리보기</h3>
                <button class="icon-button" data-action="close-modal" type="button" aria-label="닫기">${iconSvg("i-x", 16)}</button>
            </div>
            <div class="modal-body">
                ${notesHtml}
                ${filesHtml || '<small>표시할 변경 내역이 없습니다.</small>'}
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
                <button class="icon-button" data-action="close-modal" type="button" aria-label="닫기">${iconSvg("i-x", 16)}</button>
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
    renderTopbar();
    renderAgentsPanel();
    renderTasksPanel();
    renderMessagesPanel();
    renderSettingsPanel();
    renderDrawer();
    renderModal();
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
        renderSecretsBanner();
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
        const [serverInfo, overview, pendingSecrets] = await Promise.all([
            apiRequest("/api/server"),
            apiRequest("/api/overview?messageLimit=50"),
            apiRequest("/api/secrets/pending").catch(() => ({ items: [] })),
        ]);
        clearError();
        state.serverInfo = serverInfo;
        state.overview = overview;
        state.pendingSecrets = pendingSecrets.items || [];
        if(window.location.hash === "#secrets" && state.pendingSecrets.length > 0 && !state.secretModalOpen) {
            state.secretModalOpen = true;
        }
        if(state.selectedAgentId) {
            state.agentDetail = await apiRequest(`/api/agents/${encodeURIComponent(state.selectedAgentId)}`).catch(() => null);
        }
        if(state.selectedTaskId) {
            state.taskDetail = await apiRequest(`/api/tasks/${state.selectedTaskId}?progressLimit=10`).catch(() => null);
        }
        if(state.selectedMessageId) {
            state.messageDetail = await apiRequest(`/api/messages/${state.selectedMessageId}`).catch(() => null);
        }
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
    const dot = indicator.querySelector(".connection-dot");
    if(dot) {
        dot.className = `connection-dot dot-${mode}`;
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
        setWsState("connected", "서버 연결됨");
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
        setWsState("disconnected", "재연결 대기");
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
    const labels = { light: "밝게", dark: "어둡게", system: "시스템" };
    const summaryLabel = document.getElementById("theme-summary-label");
    if(summaryLabel) {
        summaryLabel.textContent = labels[preference] || "테마";
    }
    document.querySelectorAll('input[name="concos-theme"]').forEach((input) => {
        input.checked = input.value === preference;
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

function bindEvents() {
    document.getElementById("btn-dismiss-error").addEventListener("click", clearError);

    document.querySelectorAll('input[name="concos-theme"]').forEach((input) => {
        input.addEventListener("change", () => {
            window.localStorage.setItem("concos-theme", input.value);
            applyTheme(input.value);
        });
    });

    document.getElementById("btn-pending-secrets").addEventListener("click", () => {
        state.secretModalOpen = true;
        renderModal();
    });

    document.querySelectorAll(".tab-btn").forEach((button) => {
        button.addEventListener("click", () => {
            switchTab(button.dataset.tab);
        });
    });

    // Hold-to-reveal password fields (dev-design -> Password Fields Reveal While Held)
    const app = document.getElementById("app");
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
    app.addEventListener("keydown", (event) => {
        if(event.key === "Escape") {
            let changed = false;
            if(state.openFilterMenu || state.openHelpKey) {
                state.openFilterMenu = null;
                state.openHelpKey = null;
                changed = true;
            }
            if(state.secretModalOpen || state.previewModal || state.confirmModal) {
                state.secretModalOpen = false;
                state.previewModal = null;
                state.confirmModal = null;
                renderModal();
                return;
            }
            const themeMenu = document.getElementById("theme-menu");
            if(themeMenu && themeMenu.open) {
                themeMenu.open = false;
            }
            if(changed) {
                renderAll();
            }
            return;
        }
        const btn = event.target.closest("[data-reveal-for]");
        if(btn && (event.key === " " || event.key === "Enter")) {
            event.preventDefault();
            setSecretReveal(btn.dataset.revealFor, true);
        }
    });
    app.addEventListener("keyup", (event) => {
        const btn = event.target.closest("[data-reveal-for]");
        if(btn && (event.key === " " || event.key === "Enter")) {
            setSecretReveal(btn.dataset.revealFor, false);
        }
    });

    app.addEventListener("click", async (event) => {
        // Close theme menu on outside click
        const themeMenu = document.getElementById("theme-menu");
        if(themeMenu && themeMenu.open && !themeMenu.contains(event.target)) {
            themeMenu.open = false;
        }

        // Help ? click popover toggle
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
            renderAll();
            return;
        }

        // Filter chip option select
        const filterOpt = event.target.closest("[data-filter-id][data-filter-value]");
        if(filterOpt) {
            event.stopPropagation();
            const id = filterOpt.dataset.filterId;
            const value = filterOpt.dataset.filterValue;
            if(id === "agent-status") state.agentStatusFilter = value;
            if(id === "agent-project") state.agentProjectFilter = value;
            if(id === "task-status") state.taskStatusFilter = value;
            if(id === "task-project") state.taskProjectFilter = value;
            if(id === "message-kind") state.messageKindFilter = value;
            state.openFilterMenu = null;
            renderAll();
            return;
        }

        // Close open popovers on outside click
        if(state.openFilterMenu || state.openHelpKey) {
            if(!event.target.closest(".filter") && !event.target.closest(".help-anchor")) {
                state.openFilterMenu = null;
                state.openHelpKey = null;
                renderAll();
            }
        }

        if(event.target.id === "modal-backdrop") {
            state.secretModalOpen = false;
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
                if(action === "reset-agent-filters") {
                    state.agentStatusFilter = "all";
                    state.agentProjectFilter = "all";
                    renderAgentsPanel();
                    return;
                }
                if(action === "inspect-agent") {
                    const id = actionTarget.dataset.agentId;
                    state.selectedTaskId = null;
                    state.taskDetail = null;
                    state.selectedMessageId = null;
                    state.messageDetail = null;
                    state.selectedAgentId = id;
                    state.agentDetail = await apiRequest(`/api/agents/${encodeURIComponent(id)}`).catch(() => null);
                    renderAll();
                    return;
                }
                if(action === "open-secret-modal") {
                    state.secretModalOpen = true;
                    renderModal();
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
                    renderTasksPanel();
                    return;
                }
                if(action === "toggle-waiting-form") {
                    state.showWaitingForm = !state.showWaitingForm;
                    renderDrawer();
                    return;
                }
                if(action === "close-drawer") {
                    state.selectedAgentId = null;
                    state.agentDetail = null;
                    state.selectedTaskId = null;
                    state.taskDetail = null;
                    state.selectedMessageId = null;
                    state.messageDetail = null;
                    state.showWaitingForm = false;
                    renderAll();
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
                    const status = actionTarget.dataset.status;
                    await apiRequest(`/api/tasks/${taskId}/status`, { method: "PATCH", body: { status } });
                    state.showWaitingForm = false;
                    showToast(`작업 #${taskId} 상태를 ${TASK_STATUS_LABELS[status] || status}로 변경했습니다.`);
                    await refreshData();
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
                            state.selectedTaskId = null;
                            state.taskDetail = null;
                            state.showWaitingForm = false;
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
                    renderMessagesPanel();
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

        const agentCard = event.target.closest("[data-agent-id]");
        if(agentCard) {
            state.selectedTaskId = null;
            state.taskDetail = null;
            state.selectedMessageId = null;
            state.messageDetail = null;
            state.showWaitingForm = false;
            state.selectedAgentId = agentCard.dataset.agentId;
            state.agentDetail = await apiRequest(`/api/agents/${encodeURIComponent(state.selectedAgentId)}`).catch(() => null);
            renderAll();
            return;
        }

        const taskRow = event.target.closest("[data-task-id]");
        if(taskRow) {
            state.selectedAgentId = null;
            state.agentDetail = null;
            state.selectedMessageId = null;
            state.messageDetail = null;
            state.showWaitingForm = false;
            state.selectedTaskId = Number(taskRow.dataset.taskId);
            state.taskDetail = await apiRequest(`/api/tasks/${state.selectedTaskId}?progressLimit=10`).catch(() => null);
            renderAll();
            return;
        }

        const messageRow = event.target.closest("[data-message-id]");
        if(messageRow) {
            state.selectedAgentId = null;
            state.agentDetail = null;
            state.selectedTaskId = null;
            state.taskDetail = null;
            state.showWaitingForm = false;
            state.selectedMessageId = Number(messageRow.dataset.messageId);
            state.messageDetail = await apiRequest(`/api/messages/${state.selectedMessageId}`).catch(() => null);
            renderAll();
        }
    });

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
                showToast(`작업 #${created.id}를 생성했습니다.`);
                await refreshData();
            }
            else if(form.id === "task-waiting-form" && state.selectedTaskId) {
                const waitingOn = document.getElementById("task-waiting-input").value.trim();
                if(!waitingOn) {
                    showError("대기 사유를 입력하세요.");
                    return;
                }
                await apiRequest(`/api/tasks/${state.selectedTaskId}/status`, {
                    method: "PATCH",
                    body: { status: "waiting", waitingOn },
                });
                state.showWaitingForm = false;
                showToast(`작업 #${state.selectedTaskId}를 대기 중 상태로 전환했습니다.`);
                await refreshData();
            }
            else if(form.id === "web-ui-port-form") {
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
            }
            else if(form.id === "edit-name-form" && state.selectedAgentId) {
                const displayName = document.getElementById("edit-name-input").value.trim();
                await apiRequest(`/api/agents/${encodeURIComponent(state.selectedAgentId)}/name`, { method: "PATCH", body: { displayName } });
                showToast("이름을 변경했습니다.");
                await refreshData();
            }
            else if(form.id === "edit-role-form" && state.selectedAgentId) {
                const role = document.getElementById("edit-role-input").value.trim();
                await apiRequest(`/api/agents/${encodeURIComponent(state.selectedAgentId)}/role`, { method: "PATCH", body: { role } });
                showToast("역할을 변경했습니다.");
                await refreshData();
            }
            else if(form.id === "drawer-message-form" && state.selectedAgentId) {
                const text = document.getElementById("drawer-message-text").value.trim();
                if(!text) {
                    return;
                }
                await apiRequest("/api/messages", { method: "POST", body: { to: [state.selectedAgentId], text, kind: "note" } });
                showToast("메시지를 보냈습니다.");
                await refreshData();
            }
            else if(form.id === "compose-form") {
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
                showToast("메시지를 보냈습니다.");
                await refreshData();
            }
        }
        catch(error) {
            showError(`요청을 처리하지 못했습니다: ${error.message}`);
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
    });

    app.addEventListener("input", async (event) => {
        if(event.target.id !== "message-search") {
            return;
        }
        state.searchQuery = event.target.value;
        const trimmed = state.searchQuery.trim();
        if(!trimmed) {
            state.searchResults = null;
            renderMessagesPanel();
            return;
        }
        try {
            state.searchResults = await apiRequest(`/api/messages/search?query=${encodeURIComponent(trimmed)}&limit=50`);
            renderMessagesPanel();
        }
        catch(error) {
            showError(`검색하지 못했습니다: ${error.message}`);
        }
    });
}

initTheme();
bindEvents();
refreshData();
connectWebSocket();

const state = {
    activeTab: "agents",
    overview: null,
    serverInfo: null,
    clients: null,
    runtimeInfo: null,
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
    registered: { label: "등록됨", badge: "badge-success" },
    update_available: { label: "업데이트 가능", badge: "badge-waiting" },
    not_registered: { label: "미등록", badge: "badge-muted" },
    needs_attention: { label: "점검 필요", badge: "badge-danger" },
};

function escapeHtml(value) {
    return String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function projectName(workspacePath) {
    if(!workspacePath) {
        return "기타 / 프로젝트 없음";
    }
    const normalized = workspacePath.replace(/\\/g, "/").replace(/\/+$/, "");
    const parts = normalized.split("/");
    return parts[parts.length - 1] || workspacePath;
}

function formatAgo(iso) {
    if(!iso) {
        return "";
    }
    const diffSeconds = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
    if(diffSeconds < 60) {
        return `${diffSeconds}s ago`;
    }
    const minutes = Math.floor(diffSeconds / 60);
    if(minutes < 60) {
        return `${minutes}m ago`;
    }
    const hours = Math.floor(minutes / 60);
    if(hours < 24) {
        return `${hours}h ago`;
    }
    return `${Math.floor(hours / 24)}d ago`;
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
    const area = document.getElementById("toast-area");
    if(!area) {
        return;
    }
    area.textContent = message;
    window.setTimeout(() => {
        if(area.textContent === message) {
            area.textContent = "";
        }
    }, 4000);
}

function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll(".tab-btn").forEach((item) => item.classList.toggle("active", item.dataset.tab === tabName));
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
    const working = liveAgents.filter((agent) => agent.status === "working").length;
    const waiting = liveAgents.filter((agent) => agent.status === "waiting").length;
    const idle = liveAgents.filter((agent) => agent.status === "idle" || agent.status === "finished").length;

    const counts = document.getElementById("status-counts");
    counts.innerHTML = [
        `<span class="badge ${blocked > 0 ? "badge-blocked" : "badge-muted"}">blocked ${blocked}</span>`,
        `<span class="badge badge-working">working ${working}</span>`,
        `<span class="badge badge-waiting">waiting ${waiting}</span>`,
        `<span class="badge badge-idle">idle ${idle}</span>`,
    ].join("");

    const series = (state.overview.activity && state.overview.activity.events_per_minute) || [];
    const maxValue = Math.max(1, ...series);
    const barWidth = series.length > 0 ? 100 / series.length : 10;
    const bars = series.map((value, index) => {
        const height = Math.max(2, Math.round((value / maxValue) * 20));
        const x = (index * barWidth).toFixed(2);
        const y = 22 - height;
        return `<rect x="${x}" y="${y}" width="${Math.max(1, barWidth - 0.6).toFixed(2)}" height="${height}" fill="currentColor" opacity="${value > 0 ? "0.85" : "0.2"}" />`;
    }).join("");
    const chart = document.getElementById("activity-chart");
    chart.innerHTML = `<svg viewBox="0 0 100 22" preserveAspectRatio="none" style="color: var(--accent)">${bars}</svg>`;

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
        warnings.push(`주의 필요 카드 ${flagged.length}개`);
    }
    if(state.overview.unread_for_person > 0) {
        warnings.push(`읽지 않은 사람 대상 메시지 ${state.overview.unread_for_person}건`);
    }
    const banner = document.getElementById("alert-banner");
    if(warnings.length > 0) {
        banner.classList.remove("hidden");
        banner.innerHTML = warnings.map((text) => `<span>${escapeHtml(text)}</span>`).join("");
    }
    else {
        banner.classList.add("hidden");
        banner.innerHTML = "";
    }

    document.getElementById("tab-count-agents").textContent = String(liveAgents.length);
    document.getElementById("tab-count-tasks").textContent = String((state.overview.tasks || []).filter((task) => task.status !== "done").length);
    document.getElementById("tab-count-messages").textContent = String(state.overview.message_count ?? (state.overview.messages || []).length);
}

function renderAgentsPanel() {
    const panel = document.getElementById("panel-agents");
    if(!state.overview) {
        panel.innerHTML = '<div class="empty-state">불러오는 중...</div>';
        return;
    }
    const agents = state.overview.agents || [];
    const live = agents.filter((agent) => !agent.ended);
    const ended = agents.filter((agent) => agent.ended);
    const grouped = new Map();
    for(const agent of live) {
        const key = projectName(agent.workspace_path);
        const list = grouped.get(key) || [];
        list.push(agent);
        grouped.set(key, list);
    }

    const toolbar = `
        <div class="toolbar">
            <button class="btn btn-secondary btn-sm" data-action="retire-flagged" type="button">문제 카드 일괄 내리기</button>
            ${ended.length > 0 ? `<button class="btn btn-secondary btn-sm" data-action="clear-ended" type="button">종료 카드 정리 (${ended.length})</button>` : ""}
        </div>
    `;

    let body = "";
    if(live.length === 0) {
        body += '<div class="empty-state">현재 활성 에이전트가 없습니다.</div>';
    }
    else {
        for(const [project, list] of grouped.entries()) {
            const cards = list.map((agent) => {
                const selectedClass = state.selectedAgentId === agent.agent_id ? " selected" : "";
                const statusBadge = agent.blocker
                    ? '<span class="badge badge-blocked">blocked</span>'
                    : `<span class="badge badge-${escapeHtml(agent.status)}">${escapeHtml(agent.status)}</span>`;
                const folder = agent.current_directory || agent.working_directory || "";
                const issues = (agent.issues || []).map((issue) => `<span class="badge badge-danger">${escapeHtml(issue.kind)}</span>`).join(" ");
                return `
                    <article class="card${selectedClass}" data-agent-id="${escapeHtml(agent.agent_id)}">
                        <div class="card-head">
                            <span class="card-name">${escapeHtml(agent.name)}</span>
                            ${statusBadge}
                        </div>
                        <div class="card-meta">${escapeHtml(agent.client)} · ${escapeHtml(agent.role || "역할 없음")} · ${formatAgo(agent.updated_at)} · ctx ${formatTokens(agent.context)}</div>
                        ${agent.task ? `<div class="card-line"><strong>Task:</strong> ${escapeHtml(agent.task)}</div>` : ""}
                        ${agent.next_step ? `<div class="card-line"><strong>Next:</strong> ${escapeHtml(agent.next_step)}</div>` : ""}
                        ${folder ? `<div class="card-line"><strong>Dir:</strong> ${escapeHtml(folder)}</div>` : ""}
                        ${agent.pending_count > 0 ? `<div class="card-line"><span class="badge badge-waiting">대기 메시지 ${agent.pending_count}</span> ${issues}</div>` : (issues ? `<div class="card-line">${issues}</div>` : "")}
                        ${agent.blocker ? `<div class="card-blocker">Blocker (${formatAgo(agent.blocker_since)}): ${escapeHtml(agent.blocker)}</div>` : ""}
                    </article>
                `;
            }).join("");
            body += `<div class="group-block"><h3 class="group-title">${escapeHtml(project)} (${list.length})</h3><div class="card-grid">${cards}</div></div>`;
        }
    }

    if(ended.length > 0) {
        const endedCards = ended.map((agent) => `
            <article class="card" data-agent-id="${escapeHtml(agent.agent_id)}">
                <div class="card-head">
                    <span class="card-name">${escapeHtml(agent.name)}</span>
                    <button class="btn btn-danger btn-sm" data-action="delete-ended" data-agent-id="${escapeHtml(agent.agent_id)}" type="button">삭제</button>
                </div>
                <div class="card-meta">${escapeHtml(agent.client)} · ended · ${formatAgo(agent.updated_at)}</div>
            </article>
        `).join("");
        body += `<div class="group-block"><h3 class="group-title">Ended (${ended.length})</h3><div class="card-grid">${endedCards}</div></div>`;
    }

    panel.innerHTML = toolbar + body;
}

function renderTasksPanel() {
    const panel = document.getElementById("panel-tasks");
    if(!state.overview) {
        panel.innerHTML = '<div class="empty-state">불러오는 중...</div>';
        return;
    }

    const toolbar = `
        <div class="toolbar">
            <button class="btn btn-sm" data-action="toggle-new-task" type="button">${state.showNewTaskForm ? "닫기" : "+ 새 작업"}</button>
        </div>
    `;

    const newTaskForm = state.showNewTaskForm ? `
        <form id="new-task-form" class="compose-box">
            <input id="new-task-title" class="input" placeholder="작업 제목 (필수)" maxlength="100" required>
            <textarea id="new-task-instruction" class="textarea" placeholder="지시 내용 (필수)" maxlength="2000" required></textarea>
            <input id="new-task-waiting-on" class="input" placeholder="대기 사유 (선택 — 입력 시 waiting 상태로 생성)" maxlength="200">
            <div class="compose-row">
                <button class="btn btn-sm" type="submit">작업 생성</button>
                <button class="btn btn-ghost btn-sm" data-action="toggle-new-task" type="button">취소</button>
            </div>
        </form>
    ` : "";

    const tasks = state.overview.tasks || [];
    if(tasks.length === 0) {
        panel.innerHTML = toolbar + newTaskForm + '<div class="empty-state">등록된 작업이 없습니다.</div>';
        return;
    }
    const groups = [
        { key: "open", label: "In work" },
        { key: "waiting", label: "Waiting" },
        { key: "done", label: "Done" },
    ];
    let html = toolbar + newTaskForm;
    for(const group of groups) {
        const items = tasks.filter((task) => task.status === group.key);
        if(items.length === 0) {
            continue;
        }
        const cards = items.map((task) => {
            const selectedClass = state.selectedTaskId === task.id ? " selected" : "";
            const people = (task.on || []).join(", ");
            return `
                <article class="card${selectedClass}" data-task-id="${task.id}">
                    <div class="card-head">
                        <span class="card-name">#${task.id} ${escapeHtml(task.title)}</span>
                        <span class="badge badge-${escapeHtml(task.status)}">${escapeHtml(task.status)}</span>
                    </div>
                    <div class="card-meta">${escapeHtml(projectName(task.workspace_path))} · ${formatAgo(task.updated_at)}</div>
                    ${people ? `<div class="card-line"><strong>참여:</strong> ${escapeHtml(people)}</div>` : ""}
                    ${task.waiting_on ? `<div class="card-line"><strong>대기:</strong> ${escapeHtml(task.waiting_on)}</div>` : ""}
                </article>
            `;
        }).join("");
        html += `<div class="group-block"><h3 class="group-title">${group.label} (${items.length})</h3><div class="card-grid">${cards}</div></div>`;
    }
    panel.innerHTML = html;
}

function renderMessagesPanel() {
    const panel = document.getElementById("panel-messages");
    if(!state.overview) {
        panel.innerHTML = '<div class="empty-state">불러오는 중...</div>';
        return;
    }
    const liveAgents = (state.overview.agents || []).filter((agent) => !agent.ended && !agent.human);
    const messages = state.searchResults ? state.searchResults.messages : (state.overview.messages || []);
    const notices = messages.filter((message) => message.posted || message.kind === "notice");
    const direct = messages.filter((message) => !message.posted && message.kind !== "notice");

    const recipientOptions = [
        '<option value="all">전체 공지 (all)</option>',
        ...liveAgents.map((agent) => `<option value="${escapeHtml(agent.agent_id)}">${escapeHtml(agent.name)} (${escapeHtml(agent.client)})</option>`),
    ].join("");

    const composeHtml = `
        <form id="compose-form" class="compose-box">
            <div class="compose-row">
                <select id="compose-to" class="select" style="max-width: 240px">${recipientOptions}</select>
                <select id="compose-kind" class="select" style="max-width: 130px">
                    <option value="note">note</option>
                    <option value="question">question</option>
                    <option value="reply">reply</option>
                    <option value="notice">notice</option>
                </select>
                ${state.replyToId ? `<span class="badge badge-working">답장 대상 #${state.replyToId} (${escapeHtml(state.replyToName || "")})</span><button class="btn btn-ghost btn-sm" data-action="clear-reply" type="button">취소</button>` : ""}
            </div>
            <textarea id="compose-text" class="textarea" placeholder="메시지 내용을 입력하세요..."></textarea>
            <div class="compose-row">
                <button class="btn" type="submit">메시지 보내기</button>
                <input id="message-search" class="input" style="max-width: 260px" type="search" placeholder="메시지 검색..." value="${escapeHtml(state.searchQuery)}">
                <button class="btn btn-secondary btn-sm" data-action="delete-read" type="button">읽은 메시지 삭제</button>
                <button class="btn btn-secondary btn-sm" data-action="tidy-notices" type="button">공지 정리 요청</button>
            </div>
        </form>
    `;

    const renderList = (items, emptyText) => {
        if(items.length === 0) {
            return `<div class="empty-state">${emptyText}</div>`;
        }
        return items.map((message) => `
            <article class="card${state.selectedMessageId === message.id ? " selected" : ""}" data-message-id="${message.id}" style="margin-bottom: 8px">
                <div class="card-head">
                    <span class="card-name">#${message.id} ${escapeHtml(message.from_name)} → ${escapeHtml(message.to_name || "all")}</span>
                    <span class="badge badge-muted">${escapeHtml(message.kind)} · ${formatAgo(message.at)}</span>
                </div>
                <p class="pre-wrap">${escapeHtml(message.text.length > 220 ? `${message.text.slice(0, 220)}…` : message.text)}</p>
                <div class="compose-row" style="margin-top: 8px">
                    <button class="btn btn-secondary btn-sm" data-action="reply-message" data-message-id="${message.id}" data-from-name="${escapeHtml(message.from_name)}" type="button">답장</button>
                    <button class="btn btn-danger btn-sm" data-action="delete-message" data-message-id="${message.id}" type="button">삭제</button>
                </div>
            </article>
        `).join("");
    };

    panel.innerHTML = composeHtml + `
        <div class="messages-layout">
            <div>
                <h3 class="group-title">Direct Messages (${direct.length})</h3>
                ${renderList(direct, "직접 메시지가 없습니다.")}
            </div>
            <div>
                <h3 class="group-title">Notices (${notices.length})</h3>
                ${renderList(notices, "공지가 없습니다.")}
            </div>
        </div>
    `;
}

function renderClientActions(client) {
    const buttons = [];
    if(!client.registered) {
        buttons.push(`<button class="btn btn-sm" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="register" type="button">등록</button>`);
    }
    if(client.updateAvailable) {
        buttons.push(`<button class="btn btn-sm" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="update" type="button">업데이트</button>`);
    }
    if(client.supportsHooks) {
        if(client.hooksState !== "on") {
            buttons.push(`<button class="btn btn-secondary btn-sm" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="hooks_on" type="button">Hooks 켜기</button>`);
        }
        if(client.hooksState === "on" || client.hooksState === "partial") {
            buttons.push(`<button class="btn btn-secondary btn-sm" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="hooks_off" type="button">Hooks 끄기</button>`);
        }
    }
    if(client.supportsWake) {
        if(!client.wakeOn) {
            buttons.push(`<button class="btn btn-secondary btn-sm" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="wake_on" type="button">Wake 켜기</button>`);
        }
        else {
            buttons.push(`<button class="btn btn-secondary btn-sm" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="wake_off" type="button">Wake 끄기</button>`);
        }
    }
    if(client.registered || client.hooksState === "on" || client.hooksState === "partial") {
        buttons.push(`<button class="btn btn-danger btn-sm" data-action="client-preview" data-host="${escapeHtml(client.id)}" data-label="${escapeHtml(client.label)}" data-setup-action="remove" type="button">등록 해제</button>`);
    }
    return buttons.join("");
}

function renderSettingsPanel() {
    const panel = document.getElementById("panel-settings");
    if(state.webUiClosed) {
        panel.innerHTML = `
            <div class="closed-notice">
                <strong>웹 UI가 꺼지고 TCP 포트가 닫혔습니다.</strong><br>
                다시 열려면 터미널에서 <code>concos web</code>을 실행하세요.
            </div>
        `;
        return;
    }

    const clientsSection = (() => {
        if(state.clients == null) {
            return '<div class="empty-state">클라이언트 등록 정보를 불러오는 중...</div>';
        }
        if(state.clients.length === 0) {
            return '<div class="empty-state">지원 클라이언트가 없습니다.</div>';
        }
        return `<div class="client-list">${state.clients.map((client) => {
            const meta = CLIENT_STATE_META[client.state] || { label: client.state, badge: "badge-muted" };
            const hooksBadge = client.supportsHooks
                ? `<span class="badge ${client.hooksState === "on" ? "badge-success" : client.hooksState === "partial" ? "badge-waiting" : "badge-muted"}">Hooks: ${escapeHtml(client.hooksState || "off")}</span>`
                : '<span class="badge badge-muted">Hooks: 미지원</span>';
            const wakeBadge = client.supportsWake
                ? `<span class="badge ${client.wakeOn ? "badge-success" : "badge-muted"}">Wake: ${client.wakeOn ? "on" : "off"}</span>`
                : "";
            const problems = (client.problems || []).length > 0
                ? `<ul class="problem-list">${client.problems.map((problem) => `<li>${escapeHtml(problem)}</li>`).join("")}</ul>`
                : "";
            return `
                <div class="client-row">
                    <div class="client-row-top">
                        <div class="client-title-group">
                            <strong>${escapeHtml(client.label)}</strong>
                            <span class="badge ${meta.badge}">${escapeHtml(meta.label)}</span>
                            ${hooksBadge}
                            ${wakeBadge}
                        </div>
                        <div class="client-actions">${renderClientActions(client)}</div>
                    </div>
                    <div class="client-paths">MCP: ${escapeHtml(client.mcpPath)}${client.hooksPath ? ` · Hooks: ${escapeHtml(client.hooksPath)}` : ""}</div>
                    ${problems}
                </div>
            `;
        }).join("")}</div>`;
    })();

    const runtime = state.runtimeInfo;
    const currentPort = runtime && runtime.settings && runtime.settings.webUi ? runtime.settings.webUi.port : 0;
    const webUiSection = `
        <form id="web-ui-port-form" class="compose-row" style="margin-bottom: 12px">
            <label for="web-ui-port-input" style="font-weight: 600">포트 설정</label>
            <input id="web-ui-port-input" class="input" style="max-width: 180px" value="${escapeHtml(currentPort === 0 ? "auto" : String(currentPort))}" placeholder="0 / auto 또는 1024-65535">
            <button class="btn btn-sm" type="submit">포트 저장</button>
            <span class="card-meta" style="margin: 0">0 또는 auto 입력 시 127.0.0.1 임시 포트를 자동 할당합니다.</span>
        </form>
        <div class="compose-row">
            <button class="btn btn-danger btn-sm" data-action="disable-web-ui" type="button">웹 UI 끄기 (CLI 모드로 전환)</button>
        </div>
    `;

    const serverSection = (() => {
        if(!runtime) {
            return '<div class="empty-state">단일 서버 · 런타임 정보를 불러오는 중...</div>';
        }
        const server = runtime.server || {};
        const shim = runtime.nativeShim || { active: false, path: null };
        const data = runtime.data || {};
        const dbText = data.database
            ? `${formatBytes(data.database.bytes)} · schema v${data.database.schema ?? "?"}`
            : "아직 생성되지 않음";
        const sessionsText = (data.sessions || []).length > 0
            ? data.sessions.map((item) => `v${item.version} (${item.count})`).join(", ")
            : "연결된 세션 없음";
        return `
            <div class="kv-grid">
                <div class="kv-box">
                    <div class="kv-label">버전 · PID</div>
                    <div class="kv-value">v${escapeHtml(server.version || "-")} · PID ${escapeHtml(server.pid ?? "-")}</div>
                </div>
                <div class="kv-box">
                    <div class="kv-label">IPC 엔드포인트</div>
                    <div class="kv-value">${escapeHtml(server.ipcEndpoint || "-")}</div>
                </div>
                <div class="kv-box">
                    <div class="kv-label">네이티브 Rust 심</div>
                    <div class="kv-value">${shim.active ? `활성 · ${escapeHtml(shim.path || "")}` : "비활성 (Node.js 폴백)"}</div>
                </div>
                <div class="kv-box">
                    <div class="kv-label">데이터베이스 · 최신 백업</div>
                    <div class="kv-value">${escapeHtml(dbText)} · 백업 ${escapeHtml(data.newestBackup || "없음")}</div>
                </div>
                <div class="kv-box">
                    <div class="kv-label">24시간 깨우기 실패</div>
                    <div class="kv-value">${escapeHtml(data.failedWakes ?? 0)}건</div>
                </div>
                <div class="kv-box">
                    <div class="kv-label">연결 세션 버전 분포</div>
                    <div class="kv-value">${escapeHtml(sessionsText)}</div>
                </div>
            </div>
            <div class="compose-row">
                <button class="btn btn-secondary btn-sm" data-action="server-restart" type="button">서버 재시작</button>
                <button class="btn btn-danger btn-sm" data-action="server-stop" type="button">서버 중지</button>
                <button class="btn btn-ghost btn-sm" data-action="refresh-settings" type="button">새로고침</button>
            </div>
        `;
    })();

    panel.innerHTML = `
        <div class="settings-stack">
            <section class="settings-section">
                <div class="settings-section-head">
                    <h3>MCP 클라이언트 등록 관리</h3>
                    <button class="btn btn-ghost btn-sm" data-action="refresh-settings" type="button">상태 다시 읽기</button>
                </div>
                ${clientsSection}
            </section>
            <section class="settings-section">
                <div class="settings-section-head">
                    <h3>웹 UI &amp; UI 모드 설정</h3>
                </div>
                ${webUiSection}
            </section>
            <section class="settings-section">
                <div class="settings-section-head">
                    <h3>단일 서버 &amp; 런타임 정보</h3>
                </div>
                ${serverSection}
            </section>
        </div>
    `;
}

function renderDrawer() {
    const drawer = document.getElementById("detail-drawer");
    if(state.agentDetail) {
        const { agent, pending, checkpoints } = state.agentDetail;
        drawer.classList.remove("hidden");
        drawer.innerHTML = `
            <div class="drawer-header">
                <strong>${escapeHtml(agent.name)}</strong>
                <button class="btn btn-ghost btn-sm" data-action="close-drawer" type="button">닫기</button>
            </div>
            <div class="card-meta">${escapeHtml(agent.agent_id)} · ${escapeHtml(agent.client)} · ${escapeHtml(agent.status)} · ctx ${formatTokens(agent.context)}</div>
            <form id="edit-name-form" class="inline-form">
                <input id="edit-name-input" class="input" value="${escapeHtml(agent.name)}" placeholder="이름">
                <button class="btn btn-sm" type="submit">이름 저장</button>
            </form>
            <form id="edit-role-form" class="inline-form">
                <input id="edit-role-input" class="input" value="${escapeHtml(agent.role || "")}" placeholder="역할">
                <button class="btn btn-sm" type="submit">역할 저장</button>
            </form>
            <div class="compose-row">
                <button class="btn btn-danger btn-sm" data-action="retire-agent" data-agent-id="${escapeHtml(agent.agent_id)}" type="button">카드 내리기</button>
            </div>
            <div class="drawer-section">
                <h4>빠른 메시지 보내기</h4>
                <form id="drawer-message-form" style="display: grid; gap: 6px">
                    <textarea id="drawer-message-text" class="textarea" placeholder="${escapeHtml(agent.name)}에게 보낼 내용"></textarea>
                    <button class="btn btn-sm" type="submit">전송</button>
                </form>
            </div>
            <div class="drawer-section">
                <h4>대기 메시지 (${pending.length})</h4>
                ${pending.length === 0 ? '<div class="empty-state">없음</div>' : pending.map((item) => `
                    <div class="list-item">
                        <div class="list-item-head"><span>#${item.id} ${escapeHtml(item.from_name)} (${escapeHtml(item.kind)})</span><span>${formatAgo(item.created_at)}</span></div>
                        <p class="pre-wrap">${escapeHtml(item.preview)}</p>
                    </div>
                `).join("")}
            </div>
            <div class="drawer-section">
                <h4>체크포인트 (${checkpoints.length})</h4>
                ${checkpoints.length === 0 ? '<div class="empty-state">없음</div>' : checkpoints.map((cp) => `
                    <div class="list-item">
                        <div class="list-item-head"><span>#${cp.id}</span><span>${formatAgo(cp.created_at)}</span></div>
                        <p class="pre-wrap">${escapeHtml(cp.body)}</p>
                    </div>
                `).join("")}
            </div>
        `;
        return;
    }

    if(state.taskDetail) {
        const task = state.taskDetail;
        const waitingFormHtml = state.showWaitingForm ? `
            <form id="task-waiting-form" style="display: grid; gap: 6px">
                <input id="task-waiting-input" class="input" value="${escapeHtml(task.waiting_on || "")}" placeholder="대기 사유를 입력하세요 (필수)" maxlength="200" required>
                <div class="compose-row">
                    <button class="btn btn-sm" type="submit">대기 상태로 저장</button>
                    <button class="btn btn-ghost btn-sm" data-action="toggle-waiting-form" type="button">취소</button>
                </div>
            </form>
        ` : "";
        drawer.classList.remove("hidden");
        drawer.innerHTML = `
            <div class="drawer-header">
                <strong>#${task.id} ${escapeHtml(task.title)}</strong>
                <button class="btn btn-ghost btn-sm" data-action="close-drawer" type="button">닫기</button>
            </div>
            <div class="compose-row">
                <span class="badge badge-${escapeHtml(task.status)}">${escapeHtml(task.status)}</span>
                ${task.status !== "done" ? `<button class="btn btn-sm" data-action="task-status" data-task-id="${task.id}" data-status="done" type="button">완료</button>` : `<button class="btn btn-secondary btn-sm" data-action="task-status" data-task-id="${task.id}" data-status="open" type="button">다시 열기</button>`}
                ${task.status !== "done" ? `<button class="btn btn-secondary btn-sm" data-action="toggle-waiting-form" type="button">대기(waiting)로 전환</button>` : ""}
                <button class="btn btn-danger btn-sm" data-action="delete-task" data-task-id="${task.id}" type="button">삭제</button>
            </div>
            ${task.waiting_on ? `<div class="list-item"><strong>대기 사유:</strong> ${escapeHtml(task.waiting_on)}</div>` : ""}
            ${waitingFormHtml}
            <div class="drawer-section">
                <h4>지시 내역 (${(task.instructions || []).length})</h4>
                ${(task.instructions || []).map((entry) => `
                    <div class="list-item">
                        <div class="list-item-head"><span>${escapeHtml(entry.by)}</span><span>${formatAgo(entry.at)}</span></div>
                        <p class="pre-wrap">${escapeHtml(entry.text)}</p>
                    </div>
                `).join("")}
            </div>
            <div class="drawer-section">
                <h4>진행 기록 (${(task.progress || []).length})</h4>
                ${(task.progress || []).map((entry) => `
                    <div class="list-item">
                        <div class="list-item-head"><span>${escapeHtml(entry.by)}</span><span>${formatAgo(entry.at)}</span></div>
                        <p class="pre-wrap">${escapeHtml(entry.text)}</p>
                    </div>
                `).join("")}
            </div>
        `;
        return;
    }

    if(state.messageDetail) {
        const message = state.messageDetail;
        drawer.classList.remove("hidden");
        drawer.innerHTML = `
            <div class="drawer-header">
                <strong>메시지 #${message.id}</strong>
                <button class="btn btn-ghost btn-sm" data-action="close-drawer" type="button">닫기</button>
            </div>
            <div class="card-meta">${escapeHtml(message.from_name)} → ${escapeHtml(message.to_name || "all")} · ${escapeHtml(message.kind)} · ${formatAgo(message.at)}</div>
            <div class="list-item"><p class="pre-wrap">${escapeHtml(message.text)}</p></div>
            <div class="compose-row">
                <button class="btn btn-secondary btn-sm" data-action="reply-message" data-message-id="${message.id}" data-from-name="${escapeHtml(message.from_name)}" type="button">답장</button>
                <button class="btn btn-danger btn-sm" data-action="delete-message" data-message-id="${message.id}" type="button">삭제</button>
            </div>
        `;
        return;
    }

    drawer.classList.add("hidden");
    drawer.innerHTML = "";
}

function renderModal() {
    const backdrop = document.getElementById("modal-backdrop");
    const dialog = document.getElementById("modal-dialog");
    if(state.previewModal != null) {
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
            ? `<div class="diff-notes">${data.notes.map((note) => `<div>${escapeHtml(note)}</div>`).join("")}</div>`
            : "";

        backdrop.classList.remove("hidden");
        dialog.innerHTML = `
            <div class="modal-head">
                <h3>${escapeHtml(label)} · ${escapeHtml(actionText)} 미리보기</h3>
                <button class="btn btn-ghost btn-sm" data-action="close-modal" type="button">닫기</button>
            </div>
            ${notesHtml}
            ${filesHtml || '<div class="empty-state">표시할 변경 내역이 없습니다.</div>'}
            <div class="modal-footer">
                <button class="btn btn-secondary btn-sm" data-action="close-modal" type="button">취소</button>
                <button class="btn btn-sm" data-action="confirm-client-apply" type="button">적용</button>
            </div>
        `;
        return;
    }

    if(state.confirmModal != null) {
        const { title, message, confirmLabel, danger } = state.confirmModal;
        backdrop.classList.remove("hidden");
        dialog.innerHTML = `
            <div class="modal-head">
                <h3>${escapeHtml(title)}</h3>
                <button class="btn btn-ghost btn-sm" data-action="close-modal" type="button">닫기</button>
            </div>
            <p class="pre-wrap">${escapeHtml(message)}</p>
            <div class="modal-footer">
                <button class="btn btn-secondary btn-sm" data-action="close-modal" type="button">취소</button>
                <button class="btn ${danger ? "btn-danger" : ""} btn-sm" data-action="confirm-modal-ok" type="button">${escapeHtml(confirmLabel || "확인")}</button>
            </div>
        `;
        return;
    }

    backdrop.classList.add("hidden");
    dialog.innerHTML = "";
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

async function refreshSettingsData() {
    if(state.webUiClosed) {
        renderSettingsPanel();
        return;
    }
    try {
        const [clientsResult, runtimeResult] = await Promise.all([
            apiRequest("/api/clients"),
            apiRequest("/api/runtime"),
        ]);
        state.clients = clientsResult.clients || [];
        state.runtimeInfo = runtimeResult;
        renderSettingsPanel();
    }
    catch(error) {
        showToast(`설정 조회 실패: ${error.message}`);
    }
}

async function refreshData() {
    if(state.webUiClosed) {
        return;
    }
    try {
        const [serverInfo, overview] = await Promise.all([
            apiRequest("/api/server"),
            apiRequest("/api/overview?messageLimit=50"),
        ]);
        state.serverInfo = serverInfo;
        state.overview = overview;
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
        showToast(`불러오기 실패: ${error.message}`);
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
    if(!indicator) {
        return;
    }
    indicator.className = `ws-pill ws-${mode}`;
    indicator.textContent = label;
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
        setWsState("connected", "실시간");
    });

    socket.addEventListener("message", () => {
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

function initTheme() {
    const saved = window.localStorage.getItem("concos-theme") || "dark";
    document.documentElement.dataset.theme = saved;
    const button = document.getElementById("btn-theme");
    if(button) {
        button.textContent = saved === "dark" ? "라이트" : "다크";
    }
}

function bindEvents() {
    document.getElementById("btn-theme").addEventListener("click", () => {
        const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
        document.documentElement.dataset.theme = next;
        window.localStorage.setItem("concos-theme", next);
        document.getElementById("btn-theme").textContent = next === "dark" ? "라이트" : "다크";
    });

    document.getElementById("btn-wake-all").addEventListener("click", async () => {
        try {
            const result = await apiRequest("/api/wake/all", { method: "POST" });
            showToast(`깨우기: queued ${result.queued}, noted ${result.noted}, failed ${result.failed}`);
        }
        catch(error) {
            showToast(`깨우기 실패: ${error.message}`);
        }
    });

    document.getElementById("btn-quick-settings").addEventListener("click", () => {
        switchTab("settings");
    });

    document.querySelectorAll(".tab-btn").forEach((button) => {
        button.addEventListener("click", () => {
            switchTab(button.dataset.tab);
        });
    });

    document.getElementById("app").addEventListener("click", async (event) => {
        if(event.target.id === "modal-backdrop") {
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
                if(action === "close-modal") {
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
                        showToast(`${label}: 변경할 설정이 없습니다.`);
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
                    showToast(`${label} ${ACTION_LABELS[setupAction] || setupAction} 적용 완료 (${result.applied}개 파일)`);
                    await refreshSettingsData();
                    return;
                }
                if(action === "refresh-settings") {
                    await refreshSettingsData();
                    showToast("설정 · 런타임 상태를 새로고침했습니다.");
                    return;
                }
                if(action === "disable-web-ui") {
                    state.confirmModal = {
                        title: "웹 UI 끄기 (CLI 모드로 전환)",
                        message: "웹 UI를 끄면 127.0.0.1 TCP 포트가 즉시 닫히고 CLI 전용 모드로 전환됩니다.\n계속하시겠습니까?",
                        confirmLabel: "웹 UI 끄기",
                        danger: true,
                        onConfirm: async () => {
                            await apiRequest("/api/settings/web-ui", { method: "PATCH", body: { enabled: false } });
                            state.webUiClosed = true;
                            if(state.ws) {
                                state.ws.close();
                            }
                            setWsState("disconnected", "종료됨");
                            showToast("웹 UI가 꺼지고 TCP 포트가 닫혔습니다. 다시 열려면 concos web을 실행하세요.");
                            renderSettingsPanel();
                        },
                    };
                    renderModal();
                    return;
                }
                if(action === "server-restart") {
                    state.confirmModal = {
                        title: "단일 서버 재시작",
                        message: "concos 단일 서버를 재시작합니다. 재시작 직후 WebSocket이 자동으로 다시 연결됩니다.\n계속하시겠습니까?",
                        confirmLabel: "재시작",
                        danger: false,
                        onConfirm: async () => {
                            await apiRequest("/api/server/restart", { method: "POST" });
                            showToast("단일 서버를 재시작합니다. 잠시 후 WebSocket이 자동으로 다시 연결됩니다.");
                        },
                    };
                    renderModal();
                    return;
                }
                if(action === "server-stop") {
                    state.confirmModal = {
                        title: "단일 서버 중지",
                        message: "concos 단일 서버를 중지합니다. 중지되면 이 웹 UI 연결도 종료됩니다.\n계속하시겠습니까?",
                        confirmLabel: "서버 중지",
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
                    renderDrawer();
                    return;
                }
                if(action === "retire-flagged") {
                    const result = await apiRequest("/api/agents/takedown-flagged", { method: "POST" });
                    showToast(`문제 카드 ${result.retired}개 정리`);
                    await refreshData();
                    return;
                }
                if(action === "clear-ended") {
                    const result = await apiRequest("/api/agents/ended", { method: "DELETE" });
                    showToast(`종료 카드 ${result.removed}개 삭제`);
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
                    await apiRequest(`/api/agents/${encodeURIComponent(agentId)}/takedown`, { method: "POST" });
                    showToast("카드를 내렸습니다.");
                    await refreshData();
                    return;
                }
                if(action === "task-status") {
                    const taskId = Number(actionTarget.dataset.taskId);
                    const status = actionTarget.dataset.status;
                    await apiRequest(`/api/tasks/${taskId}/status`, { method: "PATCH", body: { status } });
                    state.showWaitingForm = false;
                    showToast(`작업 #${taskId} 상태를 ${status}로 변경했습니다.`);
                    await refreshData();
                    return;
                }
                if(action === "delete-task") {
                    const taskId = Number(actionTarget.dataset.taskId);
                    await apiRequest(`/api/tasks/${taskId}`, { method: "DELETE" });
                    state.selectedTaskId = null;
                    state.taskDetail = null;
                    state.showWaitingForm = false;
                    showToast(`작업 #${taskId}를 삭제했습니다.`);
                    await refreshData();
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
                    showToast(`읽은 메시지 ${result.removed}건을 삭제했습니다.`);
                    await refreshData();
                    return;
                }
                if(action === "tidy-notices") {
                    const result = await apiRequest("/api/messages/tidy-notices", { method: "POST" });
                    showToast(`공지 정리 요청 ${result.sent}건 전송`);
                    await refreshData();
                    return;
                }
            }
            catch(error) {
                showToast(`오류: ${error.message}`);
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

        const taskCard = event.target.closest("[data-task-id]");
        if(taskCard) {
            state.selectedAgentId = null;
            state.agentDetail = null;
            state.selectedMessageId = null;
            state.messageDetail = null;
            state.showWaitingForm = false;
            state.selectedTaskId = Number(taskCard.dataset.taskId);
            state.taskDetail = await apiRequest(`/api/tasks/${state.selectedTaskId}?progressLimit=10`).catch(() => null);
            renderAll();
            return;
        }

        const messageCard = event.target.closest("[data-message-id]");
        if(messageCard) {
            state.selectedAgentId = null;
            state.agentDetail = null;
            state.selectedTaskId = null;
            state.taskDetail = null;
            state.showWaitingForm = false;
            state.selectedMessageId = Number(messageCard.dataset.messageId);
            state.messageDetail = await apiRequest(`/api/messages/${state.selectedMessageId}`).catch(() => null);
            renderAll();
        }
    });

    document.getElementById("app").addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.target;
        try {
            if(form.id === "new-task-form") {
                const title = document.getElementById("new-task-title").value.trim();
                const instruction = document.getElementById("new-task-instruction").value.trim();
                const waitingOnRaw = document.getElementById("new-task-waiting-on").value.trim();
                if(!title || !instruction) {
                    showToast("제목과 지시 내용을 입력하세요.");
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
                    showToast("대기 사유를 입력하세요.");
                    return;
                }
                await apiRequest(`/api/tasks/${state.selectedTaskId}/status`, {
                    method: "PATCH",
                    body: { status: "waiting", waitingOn },
                });
                state.showWaitingForm = false;
                showToast(`작업 #${state.selectedTaskId}를 대기(waiting) 상태로 전환했습니다.`);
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
                        showToast("포트는 0(auto) 또는 1024~65535 범위여야 합니다.");
                        return;
                    }
                    port = parsed;
                }
                else {
                    showToast("포트는 0(auto) 또는 1024~65535 숫자로 입력하세요.");
                    return;
                }
                const result = await apiRequest("/api/settings/web-ui", { method: "PATCH", body: { port } });
                showToast(result.url ? `포트 설정 저장 완료 (${result.url})` : "포트 설정을 저장했습니다.");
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
            showToast(`요청 실패: ${error.message}`);
        }
    });

    document.getElementById("app").addEventListener("input", async (event) => {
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
            showToast(`검색 실패: ${error.message}`);
        }
    });
}

initTheme();
bindEvents();
refreshData();
connectWebSocket();

import type { TabKey, TaskStatus } from "./types";

export const TAB_TITLES: Record<TabKey, string> = {
    agents: "에이전트 현황",
    tasks: "작업 칸반",
    proposals: "자료",
    messages: "메시지 기록",
    paths: "문서 · env 경로",
    settings: "설정",
};

export const ACTION_LABELS: Record<string, string> = {
    register: "등록",
    update: "업데이트",
    remove: "등록 해제",
    hooks_on: "Hooks 켜기",
    hooks_off: "Hooks 끄기",
    wake_on: "깨우기 켜기",
    wake_off: "깨우기 끄기",
};

export const CLIENT_STATE_META: Record<string, { label: string; tone: "success" | "warning" | "danger" | "default" }> = {
    registered: { label: "등록됨", tone: "success" },
    update_available: { label: "업데이트 가능", tone: "warning" },
    not_registered: { label: "미등록", tone: "default" },
    needs_attention: { label: "점검 필요", tone: "danger" },
};

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
    open: "진행 중",
    waiting: "대기 중",
    done: "완료",
};

export const MESSAGE_KIND_LABELS: Record<string, string> = {
    note: "메모",
    question: "질문",
    reply: "답변",
    notice: "공지",
};

/** Why a live card looks wrong (AgentIssue on the server). */
export const AGENT_ISSUE_LABELS: Record<string, string> = {
    old_concos: "이전 버전",
    duplicate: "이름 중복",
    stuck: "활동 없음",
    unread_unwoken: "메시지 전달 안 됨",
};

/** Issues whose cards the server takes down in one go (retireFlagged). */
export const RETIRABLE_ISSUES = new Set(["duplicate", "stuck"]);

/** Keyed by the rule that attached the docs folder (DocsLibrarySource on the server). */
export const DOCS_SOURCE_LABELS: Record<string, string> = {
    "auto-sibling": "자동 · 옆 폴더",
    "auto-child": "자동 · 안쪽 폴더",
    "concos-json": ".concos.json",
    workspace: "직접 등록",
    shared: "공유",
};

export const HELP_COPY = {
    modules: {
        title: "내장 모듈",
        body: "concos에 들어 있는 추가 기능입니다. 문서 모듈은 문서 도구 5개를, 비밀 관리 모듈은 비밀 파일 도구 9개를 에이전트에 제공합니다. 끄면 에이전트의 도구 목록에서 빠집니다.",
    },
    office: {
        title: "게임 화면 보는 방법",
        body: "에이전트가 있는 작업마다 방이 하나씩 생깁니다. 일하는 에이전트는 책상에 앉고, 기다리는 에이전트는 방석이나 휴게실에 있습니다. 막힌 에이전트는 「나」의 책상 앞으로 옵니다. 방 안 칠판의 쪽지는 한 일 기록이고, 끝난 작업은 보고서가 되어 책상에 쌓입니다. 보고서를 읽으면 요일별 선반으로 옮깁니다. 에이전트가 없는 작업은 게시판에 있습니다.",
    },
    kanban: {
        title: "작업 칸반 사용법",
        body: "카드를 끌어 진행 중, 대기 중, 완료 열로 옮깁니다. 카드를 누르면 열리는 상세에서도 상태를 바꿀 수 있습니다.",
    },
    proposalScope: {
        title: "답과 메시지는 시안을 정하는 데만 쓰입니다",
        body: "실서버 배포, 실서버 DB 변경, 비용이 드는 일은 여기에서 승인되지 않습니다. 그 일을 맡은 세션의 대화에서 따로 여쭙습니다.",
    },
    explanationRead: {
        title: "설명이 「지난 것」으로 옮겨지는 때",
        body: "[읽음 표시]를 누를 때만 옮깁니다. 열어 보거나 질문을 보내는 것만으로는 옮기지 않습니다. 질문을 보내면 답이 올 때까지 「기다리는 중」에 있고, 새 버전이나 답이 오면 다시 「읽을 것」에 나옵니다.",
    },
    progress: {
        title: "진행 기록",
        body: "에이전트가 일하는 중간에 남긴 요약입니다. 결과와 결정한 것, 남은 일을 적습니다. 터미널과 도구에서는 체크포인트라고 합니다.",
    },
    workDone: {
        title: "한 일",
        body: "에이전트가 바꾼 것을 한 건씩 적은 목록입니다. 전체 상황은 진행 기록에 있습니다.",
    },
    context: {
        title: "컨텍스트",
        body: "에이전트가 지금 기억하고 있는 대화의 양입니다. 385k는 약 38만 5천 토큰이라는 뜻입니다. 한도에 가까워지면 앞의 대화를 요약해 줄입니다.",
    },
    docsPaths: {
        title: "문서 폴더가 연결되는 방법",
        body: "프로젝트 옆의 ../<프로젝트>.docs와 안쪽의 ./*.docs 폴더는 자동으로 연결됩니다. 다른 폴더는 프로젝트의 .concos.json에 적거나 목록 아래의 [문서 폴더 추가]로 연결합니다. .creds와 .git처럼 점(.)으로 시작하는 폴더는 연결되지 않습니다.",
    },
    secretPaths: {
        title: "env · 비밀 파일을 찾는 방법",
        body: "따로 설정하는 경로는 없습니다. 프로젝트 폴더와 그 아래 6단계까지에서 .env, .env.*, .creds/*.md, .pem, .key, .ini, .properties, .npmrc 파일을 이름으로 찾습니다. node_modules, dist, build, lib, bin 같은 폴더는 건너뜁니다. 파일 안의 키와 값은 여기에 표시하지 않습니다.",
    },
    shim: {
        title: "연결 프로그램",
        body: "AI 세션마다 하나씩 떠서 concos 서버와 이어 주는 프로그램입니다. Rust로 만든 concos-shim을 쓰면 메모리를 적게 씁니다. 이 파일이 없으면 Node.js로 대신 실행하며 기능은 같습니다.",
    },
} as const;

import type { TabKey, TaskStatus } from "./types";

export const TAB_TITLES: Record<TabKey, string> = {
    agents: "에이전트 현황",
    tasks: "작업 칸반",
    messages: "메시지 기록",
    settings: "워크스페이스 · 설정",
};

export const ACTION_LABELS: Record<string, string> = {
    register: "등록",
    update: "업데이트",
    remove: "등록 해제",
    hooks_on: "Hooks 켜기",
    hooks_off: "Hooks 끄기",
    wake_on: "Wake 켜기",
    wake_off: "Wake 끄기",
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

export const HELP_COPY = {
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
} as const;

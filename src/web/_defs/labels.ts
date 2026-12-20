import type { TabKey, TaskStatus } from "./types";

export const TAB_TITLES: Record<TabKey, string> = {
    agents: "에이전트 현황",
    tasks: "작업 칸반",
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
        body: "Docs 모듈은 프로젝트에 연결된 마크다운 문서 폴더를 인덱싱해 5개 도구로 제공합니다. Secrets 모듈은 .env와 .creds/*.md 파일을 대화 기록에 노출하지 않고 안전하게 다룹니다.",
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
        title: "네이티브 Rust 심",
        body: "각 AI 세션마다 무거운 Node.js 프로세스 대신 1 MB 미만의 Rust 바이너리(concos-shim)를 띄워 단일 서버와 통신합니다. 비활성 상태에서는 Node.js 브리지로 동작합니다.",
    },
} as const;

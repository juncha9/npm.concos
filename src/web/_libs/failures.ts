// The server words its errors in English for agents and the terminal.
// Reasons a person can meet on this page, by the text the server sends.
const FAILURE_REASONS: Array<[RegExp, string]> = [
    [/^(Authentication required|Invalid or expired ticket)/, "로그인이 만료되었습니다. 터미널에서 concos web을 실행해 다시 열어 주세요."],
    [/^Internal server error/, "서버에서 오류가 났습니다. 다시 시도해 주세요."],
    [/^Request body exceeds/, "보낸 내용이 너무 큽니다. 256KB까지 보낼 수 있습니다."],
    [/^(Agent not found|no agent |unknown agent )/, "이미 없는 에이전트입니다."],
    [/^(Message not found|name at least one message|.*; nothing was removed$)/, "이미 없는 메시지입니다."],
    [/^no task #/, "이미 삭제된 작업입니다."],
    [/^no proposal #/, "이미 삭제된 자료입니다."],
    [/^this decision is not in the newest version/, "그사이 새 버전이 올라왔습니다. 새 버전에서 다시 보내 주세요."],
    [/^this version is not the newest/, "그사이 새 버전이 올라왔습니다. 새 버전을 읽고 확인해 주세요."],
    [/^this proposal has decisions to answer/, "그사이 정할 것이 있는 시안으로 바뀌었습니다."],
    [/^a message has at most/, "메시지가 너무 깁니다. 4,000자까지 적을 수 있습니다."],
    [/^the console writes to agents/, "사람에게는 보낼 수 없습니다. 에이전트를 골라 주세요."],
    [/^a question has at most/, "질문이 너무 깁니다. 2,000자까지 적을 수 있습니다."],
    [/^an answer needs a choice or an opinion/, "하나를 고르거나 의견을 적어 주세요."],
    [/^an opinion has at most/, "의견이 너무 깁니다. 2,000자까지 적을 수 있습니다."],
    [/^a waiting task says what it waits on/, "대기 사유를 입력해 주세요."],
    [/^a task needs a title and an instruction/, "작업 제목과 지시 내용을 입력해 주세요."],
    [/^revision conflict/, "그사이 내용이 바뀌었습니다. 다시 시도해 주세요."],
    [/^display name must contain/, "이름이 비었거나 너무 깁니다."],
    [/^role must contain/, "역할이 너무 깁니다."],

    [/^Pending secret request not found/, "이미 처리되었거나 취소된 요청입니다."],
    [/^Pending secret request is already being saved/, "이미 저장하고 있습니다."],
    [/^Secrets prompt hub is not available/, "이 서버에서는 비밀 입력을 쓸 수 없습니다."],
    [/^file changed since it was read/, "저장하는 사이에 파일이 바뀌었습니다. 다시 저장해 주세요."],
    [/^value contains a NUL character/, "값에 저장할 수 없는 문자(NUL)가 있습니다."],
    [/values cannot span lines/, "이 파일에는 여러 줄 값을 저장할 수 없습니다."],
    [/^cannot parse (JSON|YAML)/, "파일 형식이 올바르지 않아 읽지 못했습니다. 파일을 확인해 주세요."],
    [/^not a supported file/, "비밀 값을 저장할 수 없는 종류의 파일입니다."],
    [/^(file|directory) must be inside the project root/, "프로젝트 폴더 밖에 있는 파일입니다."],
    [/^Failed to save secret/, "파일에 쓰지 못했습니다. 파일이 잠겨 있거나 쓰기 권한이 없는지 확인해 주세요."],
    [
        /(is not supported$|cannot hold this key$|is not a scalar$|is not an (array|object)$|past the end of the array$|cannot locate key range|could not (write|edit) .* safely$|^not a (JSON|YAML) key path)/,
        "이 파일의 구조에서는 요청한 위치에 값을 쓸 수 없습니다. 요청한 에이전트에게 알려 주세요.",
    ],

    [/changed since preview/, "미리보기를 연 뒤에 설정 파일이 바뀌었습니다. 미리보기를 다시 열어 주세요."],
    [/^Register concos MCP for this client/, "먼저 이 클라이언트를 등록해 주세요."],
    [/^Turn on hooks before idle wake/, "먼저 Hooks를 켜 주세요."],
    [/already has concos hooks/, "다른 설정 파일에 concos Hooks가 이미 있습니다. 그것을 먼저 제거해 주세요."],
    [/already exists with different settings/, "concos라는 이름의 다른 설정이 이미 있습니다. 설정 파일을 확인해 주세요."],
    [/runs something else, so it was left as it is/, "concos라는 이름으로 다른 프로그램이 등록되어 있어 그대로 두었습니다."],
    [/is not managed by concos/, "concos가 만들지 않은 파일이 같은 위치에 있어 바꾸지 않았습니다."],
    [
        /(invalid (JSON|TOML)|duplicate JSON key|would not be valid TOML|must be an object|must be a list|must be a regular file|this TOML layout)/,
        "설정 파일의 내용이 예상과 달라 바꾸지 않았습니다. 파일을 직접 확인해 주세요.",
    ],

    [/^Unknown workspace/, "이 프로젝트를 찾을 수 없습니다. 새로고침해 주세요."],
    [/^Docs folder path is not allowed/, "보안을 위해 연결할 수 없는 폴더입니다."],
    [/^Docs library name must match/, "이름은 영문 소문자로 시작하고 소문자, 숫자, 밑줄만 쓸 수 있습니다. 24자까지 가능합니다."],
    [/^invalid concos settings/, "concos 설정 파일의 내용이 올바르지 않습니다."],
];

/** A server error text as a Korean reason; one this page does not know keeps its original after a Korean lead. */
export function describeFailureText(message: string): string {
    if(/[가-힣]/.test(message)) {
        return message;
    }
    for(const [pattern, reason] of FAILURE_REASONS) {
        if(pattern.test(message)) {
            // setup errors name the settings file first
            const file = /^([A-Za-z]:\\[^:]+?|\/[^:]+?)(?=: | changed since preview| already has concos hooks)/.exec(message);
            return file == null ? reason : `${reason} (${file[1]})`;
        }
    }
    return `알 수 없는 오류입니다 (${message}).`;
}

export function describeFailure(error: unknown): string {
    // fetch rejects with a TypeError when no answer came at all
    if(error instanceof TypeError) {
        return "concos 서버에 연결하지 못했습니다. 서버가 켜져 있는지 확인해 주세요.";
    }
    return describeFailureText(error instanceof Error ? error.message : String(error));
}

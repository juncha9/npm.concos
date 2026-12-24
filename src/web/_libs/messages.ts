/** concos sends a few messages itself, in English for the agents; this page shows those in Korean and others as they are. */
export function describeMessageText(text: string): string {
    if(text.startsWith("Please check in with concos: report your current status")) {
        return "지금 상태를 concos에 알려 주세요.";
    }
    const saved = /^Secret saved: (.+?) · (.+?)(?: \(written directly|$)/.exec(text);
    if(saved != null) {
        // a key file's only key is the fixed word `content`
        const key = saved[2] === "content" ? "" : `의 ${saved[2]}`;
        return `비밀 값을 저장했습니다: ${saved[1]}${key}. 값은 파일에만 기록했습니다.`;
    }
    const review = /^Please review your posted notice\(s\) \(([^)]+)\)/.exec(text);
    if(review != null) {
        return `올린 공지(${review[1]})를 확인하고, 지난 것은 지우거나 고쳐 주세요.`;
    }
    return text;
}

export function showMessage<T extends { text: string }>(message: T): T {
    return { ...message, text: describeMessageText(message.text) };
}

import { toast } from "@heroui/react";
import type { AnswerDelivery } from "@/_defs/types";

/** Tells what became of something sent to the posting session; `what` with its particle, e.g. "답을". */
export function notifyDelivery(delivery: AnswerDelivery, to: string, what: string): void {
    if(delivery === "sent") {
        toast.success(`${what} ${to}에 전달했습니다.`);
        return;
    }
    let text = `${what} 저장했습니다. 올린 세션이 없어 전달하지는 못했습니다.`;
    if(delivery === "next_turn") {
        text = `${what} 저장했습니다. 올린 세션은 스스로 깨어나지 않습니다. 그 세션에 아무 말이나 입력하면 읽습니다.`;
    }
    else if(delivery === "session_closed") {
        text = `${what} 저장했습니다. 올린 세션이 닫혀 있어, 다시 열면 읽습니다.`;
    }
    toast.warning(text);
}

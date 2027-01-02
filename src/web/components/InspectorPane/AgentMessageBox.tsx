import { useState } from "react";
import type { AgentSummary, AnswerDelivery } from "@/_defs/types";
import { apiRequest } from "@/_libs/api";
import { notifyDelivery } from "@/_libs/delivery";
import { MessageLine } from "@/components/MessageLine/MessageLine";
import { MAX_MESSAGE_LENGTH } from "../../../_defs/limits";

/** By agent: what is written and not sent yet, kept while another item is open. */
const drafts = new Map<string, string>();

/** Writes to the agent the pane shows. Key it by agent. */
export function AgentMessageBox({ agent }: { agent: AgentSummary }) {
    const [text, setText] = useState(() => drafts.get(agent.agent_id) ?? "");

    const changeText = (next: string) => {
        drafts.set(agent.agent_id, next);
        setText(next);
    };

    return (
        <MessageLine
            text={text}
            onTextChange={changeText}
            label={`${agent.name}에 보낼 메시지`}
            placeholder={agent.blocker ? "막힌 일에 답을 적으세요" : "이 에이전트에게 할 말을 적으세요"}
            maxLength={MAX_MESSAGE_LENGTH}
            onSend={async (message) => {
                const sent = await apiRequest<{ delivery: AnswerDelivery; to: string }>(`/api/agents/${encodeURIComponent(agent.agent_id)}/messages`, {
                    method: "POST",
                    body: { text: message },
                });
                notifyDelivery(sent.delivery, sent.to, agent.blocker ? "답을" : "메시지를");
            }}
        />
    );
}

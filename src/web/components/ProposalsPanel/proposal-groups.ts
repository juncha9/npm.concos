import type { ProposalSummary } from "../../_defs/types.js";

/** The headings of the list, from the top: 답할 것, 읽을 것, 기다리는 중, 지난 것. */
export type ProposalGroup = "to_answer" | "to_read" | "awaited" | "past";

/** Each proposal is under one heading. One with an answer the user has not seen is there to read, also while a new version is due. */
export function groupOf(proposal: Pick<ProposalSummary, "state" | "new_answers">): ProposalGroup {
    if(proposal.state === "pending") {
        return "to_answer";
    }
    if(proposal.state === "unread" || proposal.new_answers > 0) {
        return "to_read";
    }
    if(proposal.state === "revising" || proposal.state === "asked") {
        return "awaited";
    }
    return "past";
}

/** Something the user has yet to answer or read: what the menu counts. */
export function isWaitingForUser(proposal: Pick<ProposalSummary, "state" | "new_answers">): boolean {
    const group = groupOf(proposal);
    return group === "to_answer" || group === "to_read";
}

import { describe, expect, it } from "vitest";
import type { ProposalState } from "../src/web/_defs/types";
import { groupOf, isWaitingForUser } from "../src/web/components/ProposalsPanel/proposal-groups";

const STATES: ProposalState[] = ["pending", "revising", "decided", "unread", "asked", "read"];

describe("the headings of the proposals", () => {
    it("puts a proposal where its state belongs while no answer is unseen", () => {
        expect(STATES.map((state) => groupOf({ state, new_answers: 0 }))).toEqual(["to_answer", "awaited", "past", "to_read", "awaited", "past"]);
    });

    it("has one with an unseen answer to read, also while a new version is due", () => {
        expect(STATES.map((state) => groupOf({ state, new_answers: 1 }))).toEqual(["to_answer", "to_read", "to_read", "to_read", "to_read", "to_read"]);
    });

    it("counts in the menu what is under the first two headings", () => {
        for(const state of STATES) {
            for(const newAnswers of [0, 2]) {
                const proposal = { state, new_answers: newAnswers };
                expect(isWaitingForUser(proposal)).toBe(["to_answer", "to_read"].includes(groupOf(proposal)));
            }
        }
    });
});

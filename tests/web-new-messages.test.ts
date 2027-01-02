import { describe, expect, it } from "vitest";
import type { MessageSummary } from "../src/web/_defs/types";
import { addSeen, isNewMessage } from "../src/web/components/MessageFeed/new-messages";

const message = (id: number, human = false): MessageSummary => ({ id, from_name: "A", from_human: human, kind: "note", text: "", at: `2027-01-03T00:00:0${id}.000Z` });
const at = (id: number) => message(id).at;
const ALL = [1, 2, 3, 4, 5].map((id) => message(id));
const newIn = (seen: { through: string; ids: number[] }) => ALL.filter((one) => isNewMessage(one, seen)).map((one) => one.id);

describe("messages the user has not seen", () => {
    it("are those after the last look, without the user's own", () => {
        expect(newIn({ through: at(3), ids: [] })).toEqual([4, 5]);
        expect(isNewMessage(message(5, true), { through: at(3), ids: [] })).toBe(false);
    });

    it("keeps one that was not on screen as new, whatever was seen after it", () => {
        const below = addSeen({ through: at(1), ids: [] }, [5, 4], ALL);
        expect(below).toEqual({ through: at(1), ids: [4, 5] });
        expect(newIn(below)).toEqual([2, 3]);
        expect(addSeen(below, [2, 3], ALL)).toEqual({ through: at(5), ids: [] });
    });

    it("does not take what a filter hides for seen", () => {
        const filtered = addSeen({ through: at(2), ids: [] }, [5], null);
        expect(newIn(filtered)).toEqual([3, 4]);
        expect(newIn(addSeen(filtered, [3], ALL))).toEqual([4]);
    });

    it("never goes back to an earlier time", () => {
        expect(addSeen({ through: "2027-02-01", ids: [] }, [5], ALL).through).toBe("2027-02-01");
    });
});

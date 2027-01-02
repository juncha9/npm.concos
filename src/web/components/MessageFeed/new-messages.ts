import type { MessageSummary } from "../../_defs/types.js";

/** What the user has had on screen in 메시지 기록: all up to a time, and single ones after it. */
export interface SeenMessages {
    through: string;
    ids: number[];
}

const MAX_IDS = 1000;

export function isNewMessage(message: MessageSummary, seen: SeenMessages): boolean {
    // the user's own are no news
    return message.from_human !== true && message.at > seen.through && seen.ids.includes(message.id) === false;
}

/**
 * Adds messages that came on screen. With `all`, every message there is, the time moves on to just
 * before the oldest one not seen; a filtered list cannot tell which that is, so it only adds.
 */
export function addSeen(seen: SeenMessages, ids: number[], all: MessageSummary[] | null): SeenMessages {
    const next = { through: seen.through, ids: [...new Set([...seen.ids, ...ids])] };
    if(all == null) {
        return { ...next, ids: next.ids.slice(-MAX_IDS) };
    }
    const unseenAt = all.filter((message) => isNewMessage(message, next)).map((message) => message.at).sort()[0];
    const passed = all.map((message) => message.at).filter((at) => unseenAt == null || at < unseenAt);
    const through = [seen.through, ...passed].sort().at(-1)!;
    return { through, ids: all.filter((message) => message.at > through && next.ids.includes(message.id)).map((message) => message.id) };
}

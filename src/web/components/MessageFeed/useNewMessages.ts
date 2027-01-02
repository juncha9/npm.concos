import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import type { MessageSummary } from "@/_defs/types";
import { addSeen, isNewMessage, type SeenMessages } from "./new-messages";

/** Not on screen yet, on screen since, or seen in a list the filter has changed since. */
export type NewMark = "unseen" | "seen" | "settled";

const SEEN_KEY = "concos-messages-seen";

function readSeen(): SeenMessages | null {
    try {
        const saved = JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? "null") as SeenMessages | null;
        return typeof saved?.through === "string" && Array.isArray(saved.ids) ? saved : null;
    }
    catch {
        return null;
    }
}

function startSeen(): SeenMessages {
    const saved = readSeen();
    if(saved != null) {
        return saved;
    }
    // the first visit of this browser: what is there already is not news
    const first = { through: new Date().toISOString(), ids: [] };
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(first));
    return first;
}

/**
 * Which of the rows shown came since the user last had them on screen, by message id. A row is seen
 * once it has been in view; it keeps its mark until the user leaves the page.
 */
export function useNewMessages(shown: MessageSummary[], area: RefObject<HTMLElement | null>, options: { messages: MessageSummary[]; hasFilter: boolean; resetKey: string }): Record<number, NewMark> {
    const [atStart] = useState(startSeen);
    const [seenHere, setSeenHere] = useState<Record<number, NewMark>>({});
    const optionsRef = useRef(options);
    optionsRef.current = options;

    // rows a filter brings back are made anew, and would fade once more
    useLayoutEffect(() => {
        setSeenHere((all) => Object.fromEntries(Object.keys(all).map((id) => [id, "settled"])));
    }, [options.resetKey]);

    const unseen = shown.filter((message) => seenHere[message.id] == null && isNewMessage(message, atStart)).map((message) => message.id);
    const unseenKey = unseen.join(",");

    useEffect(() => {
        if(unseenKey === "") {
            return;
        }
        const observer = new IntersectionObserver((entries) => {
            const arrived = entries.filter((entry) => entry.isIntersecting === true).map((entry) => Number((entry.target as HTMLElement).dataset.messageId));
            if(arrived.length === 0) {
                return;
            }
            const { messages, hasFilter } = optionsRef.current;
            // read again: another tab may have added to it
            const next = addSeen(readSeen() ?? atStart, arrived, hasFilter === true ? null : messages);
            window.localStorage.setItem(SEEN_KEY, JSON.stringify(next));
            setSeenHere((all) => ({ ...all, ...Object.fromEntries(arrived.map((id) => [id, "seen"])) }));
        }, { threshold: 1 });
        for(const id of unseenKey.split(",")) {
            const row = area.current?.querySelector(`[data-message-id="${id}"]`);
            if(row != null) {
                observer.observe(row);
            }
        }
        return () => observer.disconnect();
    }, [unseenKey, area, atStart]);

    return { ...seenHere, ...Object.fromEntries(unseen.map((id) => [id, "unseen"])) };
}

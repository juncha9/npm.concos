import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MessageSummary } from "@/_defs/types";

/** Gap between two messages of one burst, so each arrival is seen on its own. */
const RELEASE_GAP_MS = 450;
/** How long a new message stays open before it folds into a list row. */
const OPEN_MS = 7000;
const MAX_OPEN = 2;
/** Of a longer backlog (a tab left in the background) only the last few arrive one by one. */
const MAX_QUEUE = 4;

function newestId(messages: MessageSummary[]): number {
    return messages.reduce((newest, message) => Math.max(newest, message.id), 0);
}

/**
 * Splits a refetched list into rows already shown and rows arriving one by one.
 *
 * Message ids only grow, so one id (`shownId`) separates the two. Call it only once the first list
 * is loaded: what is there at the first render did not just arrive. Neither did the rows a new
 * filter, search or project brings in, so a changed `resetKey` shows them at once.
 * While `away` (the reader scrolled off the newest rows) arrivals stay folded and are counted.
 */
export function useLiveMessages(messages: MessageSummary[], options: { resetKey?: string; away?: boolean } = {}) {
    const { resetKey = "", away = false } = options;
    const [shownId, setShownId] = useState(() => newestId(messages));
    const [openIds, setOpenIds] = useState<number[]>([]);
    const [unseenCount, setUnseenCount] = useState(0);
    const hoveredIdRef = useRef<number | null>(null);
    const releasedAtRef = useRef(0);
    const awayRef = useRef(away);
    awayRef.current = away;

    const [previousKey, setPreviousKey] = useState(resetKey);
    if(previousKey !== resetKey) {
        setPreviousKey(resetKey);
        // never back: the rows of a search can all be older than what was shown before it
        setShownId(Math.max(shownId, newestId(messages)));
        setOpenIds([]);
        setUnseenCount(0);
    }

    const queue = useMemo(
        () => messages.filter((message) => message.id > shownId).sort((a, b) => a.id - b.id),
        [messages, shownId],
    );

    useEffect(() => {
        if(queue.length === 0) {
            return;
        }
        const index = Math.max(0, queue.length - MAX_QUEUE);
        const next = queue[index];
        const timer = window.setTimeout(() => {
            releasedAtRef.current = Date.now();
            setShownId(next.id);
            if(awayRef.current) {
                setUnseenCount((count) => count + index + 1);
                return;
            }
            setOpenIds((ids) => [...ids, next.id].slice(-MAX_OPEN));
        }, Math.max(0, releasedAtRef.current + RELEASE_GAP_MS - Date.now()));
        return () => window.clearTimeout(timer);
    }, [queue]);

    useEffect(() => {
        if(openIds.length === 0) {
            return;
        }
        // the message under the pointer is being read: it stays open until the pointer leaves
        const timer = window.setInterval(() => {
            setOpenIds((ids) => ids.filter((id) => id === hoveredIdRef.current));
        }, OPEN_MS);
        return () => window.clearInterval(timer);
    }, [openIds]);

    useEffect(() => {
        if(away === false) {
            setUnseenCount(0);
        }
    }, [away]);

    const setHoveredId = useCallback((id: number | null) => {
        hoveredIdRef.current = id;
    }, []);

    // newest first: the overview arrives oldest first, a search newest first
    const shown = useMemo(
        () => messages.filter((message) => message.id <= shownId).sort((a, b) => b.id - a.id),
        [messages, shownId],
    );
    return { shown, openIds, unseenCount, setHoveredId };
}

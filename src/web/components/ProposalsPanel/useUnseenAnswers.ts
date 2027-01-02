import { useEffect, useState } from "react";
import type { RefObject } from "react";
import type { ProposalDetail } from "@/_defs/types";
import { apiRequest } from "@/_libs/api";

/** Answers that came since the user last looked, by question number: not on screen yet, or on screen since. */
export type AnswerMarks = Record<number, "unseen" | "seen">;

/** When the newest answer seen beside an explanation came, by proposal id, the last opened at the end. */
const SEEN_KEY = "concos-explanation-answers-seen";
const MAX_SEEN_KEPT = 100;

function readSeen(): [number, string][] {
    try {
        const saved: unknown = JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? "[]");
        return Array.isArray(saved) ? saved : [];
    }
    catch {
        return [];
    }
}

/** Numbers of the questions whose answer the user has not had on screen: the last ones answered. */
function unseenOf(detail: ProposalDetail | null): number[] {
    if(detail == null) {
        return [];
    }
    const newest = detail.questions
        .filter((question) => question.answer != null)
        .sort((left, right) => right.answer!.at.localeCompare(left.answer!.at))
        .slice(0, detail.new_answers);
    // the server counts an explanation's answers as new until it is confirmed as read
    const seenAt = detail.kind === "explanation" ? readSeen().find(([id]) => id === detail.id)?.[1] ?? "" : "";
    return newest
        .filter((question) => question.answer!.at > seenAt)
        .map((question) => question.number)
        .sort((left, right) => left - right);
}

/**
 * Notes the new answers beside a proposal as seen once each has been on screen. Tells which are still
 * out of view, and which to mark as new: those keep their mark until another proposal is opened.
 */
export function useUnseenAnswers(detail: ProposalDetail | null, area: RefObject<HTMLElement | null>, onSeen?: (detail: ProposalDetail) => void): { outOfView: number[]; marks: AnswerMarks } {
    const [outOfView, setOutOfView] = useState<number[]>([]);
    const [marks, setMarks] = useState<AnswerMarks>({});
    const proposalId = detail?.id;
    const versionId = detail?.versions[0].id;
    const unseen = unseenOf(detail).join(",");

    useEffect(() => setMarks({}), [proposalId]);

    useEffect(() => {
        setOutOfView([]);
        if(detail == null || unseen === "") {
            return;
        }
        const left = new Set(unseen.split(",").map(Number));
        setMarks((all) => ({ ...Object.fromEntries([...left].map((number) => [number, "unseen"])), ...all }));
        const observer = new IntersectionObserver((entries) => {
            const arrived = entries.filter((entry) => entry.isIntersecting === true).map((entry) => Number((entry.target as HTMLElement).dataset.answer));
            for(const number of arrived) {
                left.delete(number);
            }
            setMarks((all) => ({ ...all, ...Object.fromEntries(arrived.map((number) => [number, "seen"])) }));
            setOutOfView([...left]);
            if(left.size > 0) {
                return;
            }
            observer.disconnect();
            if(detail.kind === "explanation") {
                const newestAt = detail.questions.map((question) => question.answer?.at ?? "").sort().at(-1)!;
                const others = readSeen().filter(([id]) => id !== detail.id);
                window.localStorage.setItem(SEEN_KEY, JSON.stringify([...others, [detail.id, newestAt]].slice(-MAX_SEEN_KEPT)));
                return;
            }
            apiRequest<ProposalDetail>(`/api/proposals/${proposalId}/read`, { method: "POST", body: { versionId } })
                .then(onSeen)
                // still counted as new, so opening the mockup again tries again
                .catch(() => {});
        }, { threshold: 1 });
        for(const number of left) {
            const answer = area.current?.querySelector(`[data-answer="${number}"]`);
            if(answer != null) {
                observer.observe(answer);
            }
        }
        return () => observer.disconnect();
        // detail and onSeen are new every render; what matters of them is in the list
    }, [proposalId, versionId, unseen]);

    return { outOfView, marks };
}

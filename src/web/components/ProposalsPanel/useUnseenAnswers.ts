import { useEffect, useState } from "react";
import type { RefObject } from "react";
import type { ProposalDetail } from "@/_defs/types";
import { apiRequest } from "@/_libs/api";

/** Numbers of the questions whose answer the user has not had on screen: the last ones answered. */
function unseenOf(detail: ProposalDetail | null): number[] {
    if(detail == null || detail.kind !== "mockup") {
        return [];
    }
    return detail.questions
        .filter((question) => question.answer != null)
        .sort((left, right) => right.answer!.at.localeCompare(left.answer!.at))
        .slice(0, detail.new_answers)
        .map((question) => question.number)
        .sort((left, right) => left - right);
}

/**
 * Notes the new answers beside a mockup as seen once each has been on screen, and tells which are
 * still out of view. An explanation has its own button for that.
 */
export function useUnseenAnswers(detail: ProposalDetail | null, area: RefObject<HTMLElement | null>, onSeen: (detail: ProposalDetail) => void): number[] {
    const [outOfView, setOutOfView] = useState<number[]>([]);
    const proposalId = detail?.id;
    const versionId = detail?.versions[0].id;
    const unseen = unseenOf(detail).join(",");

    useEffect(() => {
        setOutOfView([]);
        if(unseen === "") {
            return;
        }
        const left = new Set(unseen.split(",").map(Number));
        const observer = new IntersectionObserver((entries) => {
            for(const entry of entries) {
                if(entry.isIntersecting === true) {
                    left.delete(Number((entry.target as HTMLElement).dataset.answer));
                }
            }
            setOutOfView([...left]);
            if(left.size === 0) {
                observer.disconnect();
                apiRequest<ProposalDetail>(`/api/proposals/${proposalId}/read`, { method: "POST", body: { versionId } })
                    .then(onSeen)
                    // still counted as new, so opening the mockup again tries again
                    .catch(() => {});
            }
        }, { threshold: 1 });
        for(const number of left) {
            const answer = area.current?.querySelector(`[data-answer="${number}"]`);
            if(answer != null) {
                observer.observe(answer);
            }
        }
        return () => observer.disconnect();
        // onSeen is a new function every render
    }, [proposalId, versionId, unseen]);

    return outOfView;
}

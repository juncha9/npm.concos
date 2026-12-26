import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@heroui/react";
import type { ProposalDetail } from "@/_defs/types";
import { apiRequest } from "@/_libs/api";
import { describeFailure } from "@/_libs/failures";

export interface OpenProposal {
    detail: ProposalDetail | null;
    /** Why it could not be loaded, e.g. deleted since. */
    failure: string | null;
    /** The version on screen; null is the newest, also once a newer one comes. */
    shownVersionId: number | null;
    showVersion: (versionId: number | null) => void;
    /** Takes the detail an answer came back with. */
    replace: (detail: ProposalDetail) => void;
    reload: () => void;
}

/** The proposal open in 시안 검토, loaded again whenever `revision` changes. */
export function useOpenProposal(proposalId: number | null, revision: number): OpenProposal {
    const [detail, setDetail] = useState<ProposalDetail | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const [shownVersionId, setShownVersionId] = useState<number | null>(null);
    const [reloadCount, setReloadCount] = useState(0);
    const seenRef = useRef<{ id: number; version: number } | null>(null);
    const openIdRef = useRef(proposalId);
    openIdRef.current = proposalId;

    const replace = useCallback((next: ProposalDetail) => {
        // an answer that comes back after the user went on to another proposal
        if(openIdRef.current !== next.id) {
            return;
        }
        const seen = seenRef.current;
        if(seen?.id === next.id && next.version > seen.version) {
            setShownVersionId(null);
            toast.success("새 버전이 올라와 화면을 바꿨습니다.");
        }
        seenRef.current = { id: next.id, version: next.version };
        setDetail(next);
        setFailure(null);
    }, []);

    useEffect(() => {
        setDetail(null);
        setFailure(null);
        setShownVersionId(null);
        seenRef.current = null;
    }, [proposalId]);

    useEffect(() => {
        if(proposalId == null) {
            return;
        }
        const abort = new AbortController();
        apiRequest<ProposalDetail>(`/api/proposals/${proposalId}`, { signal: abort.signal })
            .then(replace)
            .catch((err) => {
                if(abort.signal.aborted === false) {
                    setFailure(describeFailure(err));
                }
            });
        return () => abort.abort();
    }, [proposalId, revision, reloadCount, replace]);

    return {
        // the effect that clears the last one runs after the first render of the next
        detail: detail?.id === proposalId ? detail : null,
        failure,
        shownVersionId,
        showVersion: setShownVersionId,
        replace,
        reload: useCallback(() => setReloadCount((count) => count + 1), []),
    };
}

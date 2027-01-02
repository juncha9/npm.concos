import { useEffect, useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { Button, Spinner } from "@heroui/react";
import { describeFailure } from "@/_libs/failures";
import { ICONS } from "@/_libs/icons";
import { InlineNotice } from "@/components/InlineNotice/InlineNotice";
import styles from "./PageFrame.module.scss";

/** Under this a page simply opens; the notice would only flash. */
const NOTICE_AFTER_MS = 300;
/** From here the notice says it is slow and offers another try. */
const SLOW_AFTER_MS = 10_000;

interface PageFrameProps {
    /** The page's address, without an anchor. Give the component this as its key: each page loads anew. */
    url: string;
    anchor?: string;
    /** Goes up each time the user asks for the anchor, also for the same one again. */
    jumpCount?: number;
    title: string;
    /** Loads the proposal again: a restarted server gives its pages new addresses. */
    onRetry: () => void;
}

/** Why the page would not open; null when it does. */
async function findFailure(url: string, signal: AbortSignal): Promise<string | null> {
    const response = await fetch(url, { method: "HEAD", signal });
    if(response.ok === true) {
        return null;
    }
    if(response.status === 410) {
        return "저장된 파일이 없습니다. 올린 에이전트에게 다시 올려 달라고 해 주세요.";
    }
    if(response.status === 404) {
        return "주소가 만료되었거나 삭제된 자료입니다. 다시 시도해 주세요.";
    }
    return describeFailure(new Error(`HTTP ${response.status}`));
}

/** A posted page, with word of its loading and of why it did not load. */
export function PageFrame({ url, anchor = "", jumpCount = 0, title, onRetry }: PageFrameProps) {
    const [attempt, setAttempt] = useState(0);
    const [isLoaded, setIsLoaded] = useState(false);
    const [notice, setNotice] = useState<"none" | "loading" | "slow">("none");
    const [failure, setFailure] = useState<string | null>(null);
    const frameRef = useRef<HTMLIFrameElement | null>(null);
    const scrolledForRef = useRef(jumpCount);
    const address = anchor === "" ? url : `${url}#${encodeURIComponent(anchor)}`;

    useEffect(() => {
        const frame = frameRef.current;
        if(isLoaded === false || anchor === "" || frame == null) {
            return;
        }
        // the same place again, after the user scrolled away: React sees no change to make
        if(scrolledForRef.current !== jumpCount) {
            scrolledForRef.current = jumpCount;
            frame.src = address;
        }
        // the script proposal-pages.ts adds to the page marks the place; the page has no origin to name
        frame.contentWindow?.postMessage({ concosShow: anchor }, "*");
    }, [address, anchor, isLoaded, jumpCount]);

    // the frame has no origin and its load event also comes for an error page, so the address is asked beside it
    useEffect(() => {
        const abort = new AbortController();
        const noticeTimer = window.setTimeout(() => setNotice("loading"), NOTICE_AFTER_MS);
        const slowTimer = window.setTimeout(() => setNotice("slow"), SLOW_AFTER_MS);
        findFailure(url, abort.signal)
            .catch((err) => describeFailure(err))
            .then((reason) => {
                if(abort.signal.aborted === false) {
                    setFailure(reason);
                }
            });
        return () => {
            abort.abort();
            window.clearTimeout(noticeTimer);
            window.clearTimeout(slowTimer);
        };
    }, [url, attempt]);

    const retry = () => {
        setIsLoaded(false);
        setNotice("none");
        setFailure(null);
        setAttempt((count) => count + 1);
        onRetry();
    };
    const retryButton = (
        <Button variant="secondary" size="sm" data-action="retry-page" onPress={retry}>
            <Icon icon={ICONS.refresh} width={14} height={14} />
            다시 시도
        </Button>
    );

    if(failure != null) {
        return (
            <div className={styles.failed} role="alert">
                <InlineNotice tone="danger" title="화면을 불러오지 못했습니다">{failure}</InlineNotice>
                {retryButton}
            </div>
        );
    }
    return (
        <div className={styles.page_frame}>
            <iframe
                key={attempt}
                ref={frameRef}
                className={styles.frame}
                title={title}
                sandbox="allow-scripts"
                src={address}
                onLoad={() => setIsLoaded(true)}
            />
            {/* above the page, not over all of it: what has arrived can already be read */}
            <div className={styles.notice} role="status">
                {isLoaded === false && notice !== "none" && (
                    <div className={styles.loading}>
                        <Spinner size="sm" color="accent" />
                        {notice === "slow" ? "평소보다 오래 걸립니다." : "화면을 불러오는 중입니다."}
                        {notice === "slow" && retryButton}
                    </div>
                )}
            </div>
        </div>
    );
}

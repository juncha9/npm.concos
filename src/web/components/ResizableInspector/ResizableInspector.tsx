import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import styles from "./ResizableInspector.module.scss";

const STORAGE_KEY = "concos-inspector-width";
const DEFAULT_WIDTH = 372;
const MIN_WIDTH = 300;
/** Width the list beside the inspector always keeps. */
const MIN_CENTER_WIDTH = 480;
const KEYBOARD_STEP = 16;

function loadWidth(): number {
    const saved = Number(window.localStorage.getItem(STORAGE_KEY));
    if(Number.isFinite(saved) == false || saved < MIN_WIDTH) {
        return DEFAULT_WIDTH;
    }
    return saved;
}

interface ResizableInspectorProps {
    /** On narrow viewports (<= 1180px), renders as a right-side overlay drawer instead of stacking below the list. */
    overlay?: boolean;
    onCloseOverlay?: () => void;
    children: ReactNode;
}

/** Holds the inspector's width, so a drag re-renders this wrapper and not the app around it. */
export function ResizableInspector({ overlay = false, onCloseOverlay, children }: ResizableInspectorProps) {
    const rootRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<{ startX: number; startWidth: number; width: number } | null>(null);
    // the width the user chose; a narrow window limits what is shown without changing it
    const [chosenWidth, setChosenWidth] = useState<number>(loadWidth);
    const [maxWidth, setMaxWidth] = useState<number>(Number.MAX_SAFE_INTEGER);
    const [dragging, setDragging] = useState<boolean>(false);
    const width = Math.min(chosenWidth, maxWidth);

    // Close overlay drawer on Escape
    useEffect(() => {
        if(overlay == false || onCloseOverlay == null) {
            return;
        }
        const onKeyDown = (event: KeyboardEvent) => {
            // a dialog over the inspector takes the key for itself
            if(event.key === "Escape" && event.defaultPrevented == false) {
                event.preventDefault();
                onCloseOverlay();
            }
        };
        window.addEventListener("keydown", onKeyDown);
        return () => window.removeEventListener("keydown", onKeyDown);
    }, [overlay, onCloseOverlay]);

    // The room left for the inspector changes with the window and when the left rail folds.
    useLayoutEffect(() => {
        if(overlay == true) {
            return;
        }
        const parent = rootRef.current?.parentElement;
        if(parent == null) {
            return;
        }
        const measure = () => setMaxWidth(Math.max(MIN_WIDTH, Math.round(parent.clientWidth - MIN_CENTER_WIDTH)));
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(parent);
        return () => observer.disconnect();
    }, [overlay]);

    const clampWidth = (next: number) => Math.round(Math.min(maxWidth, Math.max(MIN_WIDTH, next)));

    const saveWidth = (next: number) => {
        setChosenWidth(next);
        window.localStorage.setItem(STORAGE_KEY, String(next));
    };

    if(overlay == true) {
        return (
            <>
                <div
                    className={styles.overlay_backdrop}
                    aria-hidden="true"
                    onClick={() => onCloseOverlay?.()}
                />
                <div
                    ref={rootRef}
                    className={`${styles.resizable_inspector} ${styles.overlay_drawer}`}
                    role="dialog"
                    aria-modal="true"
                    aria-label="상세 인스펙터"
                >
                    {children}
                </div>
            </>
        );
    }

    return (
        <div ref={rootRef} className={styles.resizable_inspector} style={{ "--inspector-width": `${width}px` } as CSSProperties}>
            <div
                className={styles.handle}
                role="separator"
                aria-orientation="vertical"
                aria-label="상세 패널 폭 조절"
                aria-controls="inspector-pane"
                aria-valuenow={width}
                aria-valuemin={MIN_WIDTH}
                aria-valuemax={maxWidth}
                tabIndex={0}
                title="끌어서 폭 조절 · 두 번 클릭하면 기본 폭"
                data-dragging={dragging}
                onPointerDown={(event) => {
                    if(event.button !== 0) {
                        return;
                    }
                    event.currentTarget.setPointerCapture(event.pointerId);
                    dragRef.current = { startX: event.clientX, startWidth: width, width: chosenWidth };
                    setDragging(true);
                }}
                onPointerMove={(event) => {
                    const drag = dragRef.current;
                    if(drag == null || event.clientX === drag.startX) {
                        return;
                    }
                    drag.width = clampWidth(drag.startWidth + drag.startX - event.clientX);
                    setChosenWidth(drag.width);
                }}
                onLostPointerCapture={() => {
                    const drag = dragRef.current;
                    if(drag == null) {
                        return;
                    }
                    dragRef.current = null;
                    setDragging(false);
                    saveWidth(drag.width);
                }}
                onDoubleClick={() => saveWidth(DEFAULT_WIDTH)}
                onKeyDown={(event) => {
                    let next: number;
                    switch(event.key) {
                        case "ArrowLeft": next = width + KEYBOARD_STEP; break;
                        case "ArrowRight": next = width - KEYBOARD_STEP; break;
                        case "Home": next = MIN_WIDTH; break;
                        case "End": next = maxWidth; break;
                        default: return;
                    }
                    event.preventDefault();
                    saveWidth(clampWidth(next));
                }}
            />
            {children}
        </div>
    );
}

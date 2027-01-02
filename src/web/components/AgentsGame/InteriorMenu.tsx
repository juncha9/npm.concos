import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Icon } from "@iconify/react";
import { Button } from "@heroui/react";
import { ICONS } from "@/_libs/icons";
import { FLOOR_PATTERNS, isNightOffice, NO_INTERIOR, SETS, type Interior, type Option } from "./interior";
import { COLORS, isSameInterior, type InteriorKey } from "./interior-choices";
import { FloorPicture, RoomPicture } from "./interior-pictures";
import styles from "./InteriorMenu.module.scss";

interface InteriorMenuProps {
    id: string;
    interior: Interior;
    isDarkTheme: boolean;
    onChange: (interior: Interior) => void;
    onClose: () => void;
}

interface Tab {
    id: string;
    label: string;
    groups: { key: InteriorKey; label: string }[];
}

const SETS_TAB = "sets";
const TABS: Tab[] = [
    { id: SETS_TAB, label: "한 벌", groups: [] },
    { id: "floor", label: "바닥", groups: [{ key: "floorPattern", label: "바닥 무늬" }, { key: "floorColor", label: "바닥 색" }] },
    { id: "wall", label: "벽", groups: [{ key: "wall", label: "벽 색" }, { key: "panel", label: "나무 벽" }] },
    { id: "furniture", label: "가구", groups: [{ key: "wood", label: "나무 가구" }, { key: "sofa", label: "소파" }, { key: "rug", label: "러그" }] },
    { id: "light", label: "조명", groups: [{ key: "light", label: "조명" }] },
];
/** Shown for what the office decides by itself. */
const UNPICKED: Pick<Option, "light" | "dark"> = { light: "#dcdde1", dark: "#4a4e59" };
/** Kept free beside the picked one, so that the next one is seen to follow. */
const ROOM_BESIDE_PICKED = 24;

interface ChoiceProps {
    group: string;
    label: string;
    isPicked: boolean;
    pictureClass?: string;
    style?: CSSProperties;
    onPick: () => void;
    children?: ReactNode;
}

function Choice({ group, label, isPicked, pictureClass = "", style, onPick, children }: ChoiceProps) {
    return (
        <label className={styles.choice} title={label} data-picked={isPicked}>
            <input type="radio" name={`interior-${group}`} checked={isPicked} onChange={onPick} />
            <span className={`${styles.picture} ${pictureClass}`} style={style} aria-hidden="true">
                {children}
                {isPicked && pictureClass !== styles.auto && <span className={styles.check}><Icon icon={ICONS.check} width={11} height={11} /></span>}
            </span>
            <span className={styles.choice_name}>{label}</span>
        </label>
    );
}

/** A band under the office where its colors and patterns are picked; the office takes the room that is left above it. */
export function InteriorMenu({ id, interior, isDarkTheme, onChange, onClose }: InteriorMenuProps) {
    const [tabId, setTabId] = useState(SETS_TAB);
    const bandRef = useRef<HTMLElement | null>(null);
    const pageRef = useRef<HTMLDivElement | null>(null);
    const tab = TABS.find((each) => each.id === tabId)!;
    // the colors are shown as the office has them, bright or dark
    const isNight = isNightOffice(interior, isDarkTheme);
    const pickedSet = SETS.find((set) => isSameInterior(set.interior, interior));

    useEffect(() => bandRef.current?.focus(), []);

    useEffect(() => {
        const closeOnEscape = (event: KeyboardEvent) => {
            if(event.key === "Escape") {
                // asked after all others had the key: the details drawn over the menu take it first
                window.setTimeout(() => {
                    if(event.defaultPrevented === false) {
                        onClose();
                    }
                });
            }
        };
        document.addEventListener("keydown", closeOnEscape);
        return () => document.removeEventListener("keydown", closeOnEscape);
    }, [onClose]);

    // brings what is picked into sight
    useLayoutEffect(() => {
        const page = pageRef.current;
        const picked = page?.querySelector("[data-picked=true]");
        if(page != null && picked != null) {
            page.scrollLeft = picked.getBoundingClientRect().right + ROOM_BESIDE_PICKED - page.getBoundingClientRect().right + page.scrollLeft;
        }
    }, [tabId]);

    // a mouse wheel moves the row sideways; React listens passively, where the page cannot be kept still
    useEffect(() => {
        const page = pageRef.current;
        const moveSideways = (event: WheelEvent) => {
            if(page != null && page.scrollWidth > page.clientWidth && event.deltaX === 0 && event.ctrlKey === false) {
                event.preventDefault();
                page.scrollLeft += event.deltaY;
            }
        };
        page?.addEventListener("wheel", moveSideways, { passive: false });
        return () => page?.removeEventListener("wheel", moveSideways);
    }, []);

    const colorOf = (key: Exclude<InteriorKey, "floorPattern">, from: Interior): string => {
        const option = COLORS[key].find((each) => each.id === from[key]) ?? UNPICKED;
        return isNightOffice(from, isDarkTheme) ? option.dark : option.light;
    };
    const colorsOf = (from: Interior) => ({
        "--floor": colorOf("floorColor", from), "--wall": colorOf("wall", from), "--wood": colorOf("wood", from),
        "--sofa": colorOf("sofa", from), "--rug": colorOf("rug", from),
    }) as CSSProperties;
    const choicesOf = (key: InteriorKey): ReactNode => {
        if(key === "floorPattern") {
            return FLOOR_PATTERNS.map(({ id: pattern, label, material }) => (
                <Choice
                    key={pattern}
                    group={key}
                    label={label}
                    isPicked={interior.floorPattern === pattern}
                    pictureClass={styles.pattern}
                    onPick={() => onChange({ ...interior, floorPattern: pattern })}
                >
                    <FloorPicture material={material} name={pattern} />
                </Choice>
            ));
        }
        return COLORS[key].map((option) => (
            <Choice
                key={option.id}
                group={key}
                label={option.label}
                isPicked={interior[key] === option.id}
                style={{ background: isNight ? option.dark : option.light }}
                onPick={() => onChange({ ...interior, [key]: option.id })}
            />
        ));
    };
    const isAutomatic = isSameInterior(interior, NO_INTERIOR);

    return (
        <section
            ref={bandRef}
            id={id}
            className={`${styles.interior_menu} ${isNight ? styles.dark : ""}`}
            aria-label="인테리어"
            tabIndex={-1}
            // the patterns are shown in the color that was picked for the floor
            style={{ "--floor": colorOf("floorColor", interior) } as CSSProperties}
        >
            <div className={styles.head}>
                <div
                    className={styles.tabs}
                    role="tablist"
                    aria-label="인테리어 항목"
                    onKeyDown={(event) => {
                        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
                        if(step == null) {
                            return;
                        }
                        event.preventDefault();
                        const next = (TABS.indexOf(tab) + step + TABS.length) % TABS.length;
                        setTabId(TABS[next].id);
                        event.currentTarget.querySelectorAll<HTMLElement>("[role=tab]")[next].focus();
                    }}
                >
                    {TABS.map((each) => (
                        <button
                            key={each.id}
                            type="button"
                            role="tab"
                            id={`${id}-${each.id}`}
                            aria-selected={each === tab}
                            aria-controls={`${id}-page`}
                            tabIndex={each === tab ? 0 : -1}
                            className={styles.tab}
                            onClick={() => setTabId(each.id)}
                        >
                            {each.label}
                        </button>
                    ))}
                </div>
                {/* not `disabled`, which would drop the focus of whoever has just pressed it */}
                <button
                    type="button"
                    className={styles.reset}
                    aria-label="자동으로 되돌리기"
                    aria-disabled={isAutomatic}
                    onClick={() => {
                        if(isAutomatic === false) {
                            onChange(NO_INTERIOR);
                        }
                    }}
                >
                    <Icon icon={ICONS.undo} width={13} height={13} />
                    <span className={styles.reset_text}>자동으로 되돌리기</span>
                </button>
                <Button size="sm" variant="ghost" isIconOnly aria-label="인테리어 닫기" className={styles.close} onPress={onClose}>
                    <Icon icon={ICONS.x} width={14} height={14} />
                </Button>
            </div>

            <div ref={pageRef} className={styles.page} role="tabpanel" id={`${id}-page`} aria-labelledby={`${id}-${tab.id}`}>
                {tab.id === SETS_TAB && (
                    <div className={`${styles.choices} ${styles.sets}`} role="radiogroup" aria-label="한 벌">
                        {SETS.map((set) => (
                            <Choice
                                key={set.id}
                                group={SETS_TAB}
                                label={set.label}
                                isPicked={set === pickedSet}
                                pictureClass={styles.room}
                                style={colorsOf(set.interior)}
                                onPick={() => onChange(set.interior)}
                            >
                                <RoomPicture set={set} />
                            </Choice>
                        ))}
                    </div>
                )}
                {tab.groups.map(({ key, label }) => (
                    <div key={key} className={styles.group} role="radiogroup" aria-label={label}>
                        <h3 className={styles.group_title}>{label}</h3>
                        <div className={`${styles.choices} ${key === "floorPattern" ? styles.patterns : ""}`}>
                            <Choice group={key} label="자동" isPicked={interior[key] == null} pictureClass={styles.auto} onPick={() => onChange({ ...interior, [key]: null })}>
                                <Icon icon={ICONS.dice} width={15} height={15} />
                            </Choice>
                            {choicesOf(key)}
                        </div>
                    </div>
                ))}
            </div>
        </section>
    );
}

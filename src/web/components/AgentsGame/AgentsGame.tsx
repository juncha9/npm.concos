import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { Button } from "@heroui/react";
import type { AgentSummary, FinishedTask, MessageSummary, TaskSummary } from "@/_defs/types";
import { InlineNotice } from "@/components/InlineNotice/InlineNotice";
import { HelpPopover } from "@/components/StatusTag/StatusTag";
import { apiRequest } from "@/_libs/api";
import { useDocumentColorMode, usePrefersReducedMotion } from "@/_libs/display-mode";
import { describeFailure } from "@/_libs/failures";
import { projectName } from "@/_libs/format";
import { ICONS } from "@/_libs/icons";
import { InteriorMenu } from "./InteriorMenu";
import { isNightOffice, type Interior } from "./interior";
import { readInterior } from "./interior-choices";
import { OfficeList } from "./OfficeList";
import { markRead, placeAgents, reportsSince, shelfDays, type ReadReports, type Report } from "./office-data";
import type { Corner } from "./office";
import { OfficeScene, type SceneHandlers } from "./scene";
import styles from "./AgentsGame.module.scss";

export interface AgentsGameProps {
    agents: AgentSummary[];
    tasks: TaskSummary[];
    messages: MessageSummary[];
    /** Project name, or "all". */
    selectedProject: string;
    selectedKey: string | null;
    onSelectAgent: (agentId: string) => void;
    onSelectTask: (taskId: number) => void;
    onClearSelection: () => void;
}

const READ_REPORTS_KEY = "concos-read-reports";
/** Which office it is today: `{ day, seed }`. */
const OFFICE_KEY = "concos-office";
/** What was picked for the office, which stays in every other office. */
const INTERIOR_KEY = "concos-interior";
const INTERIOR_MENU_ID = "interior-menu";

const newSeed = () => Math.floor(Math.random() * 1_000_000);

function saveSeed(seed: number): void {
    window.localStorage.setItem(OFFICE_KEY, JSON.stringify({ day: new Date().toDateString(), seed }));
}

/** The office stays the same through a day; the first visit of the next one finds another. */
function loadSeed(): number {
    try {
        const saved = JSON.parse(window.localStorage.getItem(OFFICE_KEY) ?? "null") as { day: string; seed: number } | null;
        if(saved != null && saved.day === new Date().toDateString() && Number.isInteger(saved.seed)) {
            return saved.seed;
        }
    }
    catch {
        // not written by this page: start over
    }
    const seed = newSeed();
    saveSeed(seed);
    return seed;
}

/** Tasks finished before the first visit are not brought as reports to read. */
function loadReadReports(): ReadReports {
    try {
        const saved = JSON.parse(window.localStorage.getItem(READ_REPORTS_KEY) ?? "null") as ReadReports | null;
        if(saved != null && Number.isNaN(Date.parse(saved.since)) === false && Array.isArray(saved.keys)) {
            return saved;
        }
    }
    catch {
        // not written by this page: start over
    }
    const first = { since: new Date().toISOString(), keys: [] };
    window.localStorage.setItem(READ_REPORTS_KEY, JSON.stringify(first));
    return first;
}

export default function AgentsGame({
    agents, tasks, messages, selectedProject, selectedKey, onSelectAgent, onSelectTask, onClearSelection,
}: AgentsGameProps) {
    const colorMode = useDocumentColorMode();
    const reducedMotion = usePrefersReducedMotion();
    const [playing, setPlaying] = useState(true);
    const isMoving = playing && reducedMotion === false;

    const [openCorner, setOpenCorner] = useState<Corner | null>(null);
    const [finished, setFinished] = useState<FinishedTask[] | null>(null);
    const [finishedFailure, setFinishedFailure] = useState<string | null>(null);
    const [read, setRead] = useState<ReadReports>(loadReadReports);

    const [seed, setSeed] = useState(loadSeed);
    const [interior, setInterior] = useState<Interior>(() => readInterior(window.localStorage.getItem(INTERIOR_KEY)));
    const isNight = isNightOffice(interior, colorMode === "dark");
    const [isInteriorOpen, setInteriorOpen] = useState(false);
    const interiorButtonRef = useRef<HTMLButtonElement | null>(null);
    const closeInterior = useCallback(() => {
        setInteriorOpen(false);
        interiorButtonRef.current?.focus();
    }, []);
    const [cannotDraw, setCannotDraw] = useState(false);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const labelsRef = useRef<HTMLDivElement | null>(null);
    const sceneRef = useRef<OfficeScene | null>(null);

    const office = useMemo(() => placeAgents(agents, tasks), [agents, tasks]);
    const today = new Date().toDateString();
    const shelf = useMemo(
        () => shelfDays((finished ?? []).filter((task) => selectedProject === "all" || projectName(task.workspace_path) === selectedProject), read, new Date()),
        // the day moves every report one place on
        [finished, read, selectedProject, today],
    );

    const handlersRef = useRef<SceneHandlers | null>(null);
    handlersRef.current = {
        onSelectAgent,
        onSelectTask,
        onOpenCorner: (corner) => setOpenCorner((current) => current === corner ? null : corner),
        onPressFloor: () => {
            setOpenCorner(null);
            onClearSelection();
        },
    };

    // the scene is made first, so that the effects below find it
    useEffect(() => {
        if(canvasRef.current == null || labelsRef.current == null) {
            return;
        }
        const scene = OfficeScene.create(canvasRef.current, labelsRef.current, styles, {
            onSelectAgent: (id) => handlersRef.current?.onSelectAgent(id),
            onSelectTask: (id) => handlersRef.current?.onSelectTask(id),
            onOpenCorner: (corner) => handlersRef.current?.onOpenCorner(corner),
            onPressFloor: () => handlersRef.current?.onPressFloor(),
        }, seed);
        sceneRef.current = scene;
        setCannotDraw(scene == null);
        return () => {
            scene?.destroy();
            sceneRef.current = null;
        };
    }, []);

    useEffect(() => sceneRef.current?.setNight(isNight), [isNight]);
    useEffect(() => sceneRef.current?.setStill(isMoving === false), [isMoving]);
    useEffect(() => sceneRef.current?.update({ ...office, messages }), [office, messages]);
    useEffect(() => {
        if(finished != null) {
            sceneRef.current?.setReports(shelf);
        }
    }, [finished, shelf]);
    useEffect(() => sceneRef.current?.setSeed(seed), [seed]);
    useEffect(() => sceneRef.current?.setInterior(interior), [interior]);
    useEffect(() => sceneRef.current?.setSelection(selectedKey, openCorner), [selectedKey, openCorner]);

    const doneKey = tasks.filter((task) => task.status === "done").map((task) => `${task.id}@${task.updated_at ?? ""}`).join();
    const since = reportsSince(read, new Date());
    useEffect(() => {
        const abort = new AbortController();
        apiRequest<{ tasks: FinishedTask[] }>(`/api/tasks/finished?since=${encodeURIComponent(since)}`, { signal: abort.signal }).then(
            (answer) => {
                setFinished(answer.tasks);
                setFinishedFailure(null);
            },
            (err: unknown) => {
                if(abort.signal.aborted === false) {
                    setFinishedFailure(describeFailure(err));
                }
            },
        );
        return () => abort.abort();
    }, [doneKey, since]);

    const readReports = (reports: Report[]) => {
        const next = markRead(read, reports, shelf.unread, new Date());
        setRead(next);
        window.localStorage.setItem(READ_REPORTS_KEY, JSON.stringify(next));
    };

    return (
        <div className={styles.game} data-testid="agents-game">
            <div className={styles.toolbar} role="toolbar" aria-label="게임 화면 도구">
                <div className={styles.legend}>
                    <span className={`${styles.state} ${styles.working}`}>작업 중</span>
                    <span className={`${styles.state} ${styles.waiting}`}>대기 중</span>
                    <span className={`${styles.state} ${styles.blocked}`}>막힘</span>
                    <HelpPopover topic="office" />
                </div>
                <div className={styles.controls}>
                    <Button
                        size="sm"
                        variant="ghost"
                        className={styles.btn}
                        onPress={() => {
                            const next = newSeed();
                            saveSeed(next);
                            setSeed(next);
                        }}
                    >
                        <Icon icon={ICONS.dice} width={13} height={13} />
                        다른 사무실
                    </Button>
                    <Button
                        ref={interiorButtonRef}
                        size="sm"
                        variant="ghost"
                        aria-expanded={isInteriorOpen}
                        aria-controls={isInteriorOpen ? INTERIOR_MENU_ID : undefined}
                        className={`${styles.btn} ${isInteriorOpen ? styles.btn_open : ""}`}
                        onPress={() => setInteriorOpen((value) => value === false)}
                    >
                        <Icon icon={ICONS.sofa} width={13} height={13} />
                        인테리어
                    </Button>
                    <Button
                        size="sm"
                        variant="ghost"
                        isDisabled={reducedMotion}
                        aria-label={isMoving ? "움직임 끄기" : "움직임 켜기"}
                        className={styles.btn}
                        onPress={() => setPlaying((value) => value === false)}
                    >
                        <Icon icon={isMoving ? ICONS.pause : ICONS.play} width={12} height={12} />
                        <span className={styles.btn_text}>{isMoving ? "움직임 끄기" : "움직임 켜기"}</span>
                    </Button>
                    <Button size="sm" variant="ghost" aria-label="전체 맞춤" className={styles.btn} onPress={() => sceneRef.current?.fitView()}>
                        <Icon icon={ICONS.fitView} width={13} height={13} />
                        <span className={styles.btn_text}>전체 맞춤</span>
                    </Button>
                    <Button size="sm" variant="ghost" isIconOnly aria-label="축소" className={styles.icon_btn} onPress={() => sceneRef.current?.zoomBy(0.8)}>
                        <Icon icon={ICONS.minus} width={13} height={13} />
                    </Button>
                    <Button size="sm" variant="ghost" isIconOnly aria-label="확대" className={styles.icon_btn} onPress={() => sceneRef.current?.zoomBy(1.25)}>
                        <Icon icon={ICONS.plus} width={13} height={13} />
                    </Button>
                </div>
            </div>

            <div className={styles.stage}>
                <canvas ref={canvasRef} className={styles.canvas} />
                {cannotDraw && (
                    <div className={styles.cannot_draw}>
                        <InlineNotice tone="warning" title="이 브라우저에서는 게임 화면을 그릴 수 없습니다">
                            위쪽에서 목록이나 관계도를 누르면 에이전트 현황을 볼 수 있습니다.
                        </InlineNotice>
                    </div>
                )}
                {/* signs and names go with the office, which can be dark on a light page */}
                <div ref={labelsRef} className={styles.labels} data-theme={isNight ? "dark" : "light"} />
                {openCorner != null && (
                    <OfficeList
                        key={openCorner}
                        corner={openCorner}
                        board={office.board}
                        days={shelf.days}
                        unread={shelf.unread}
                        failure={openCorner === "board" ? null : finishedFailure}
                        withProject={selectedProject === "all"}
                        selectedTaskId={selectedKey?.startsWith("t:") ? Number(selectedKey.slice(2)) : null}
                        onSelectTask={onSelectTask}
                        onReadReports={readReports}
                        onClose={() => {
                            labelsRef.current?.querySelector<HTMLElement>(`[data-office-corner="${openCorner}"]`)?.focus();
                            setOpenCorner(null);
                        }}
                    />
                )}
            </div>

            {isInteriorOpen && (
                <InteriorMenu
                    id={INTERIOR_MENU_ID}
                    interior={interior}
                    isDarkTheme={colorMode === "dark"}
                    onChange={(next) => {
                        setInterior(next);
                        window.localStorage.setItem(INTERIOR_KEY, JSON.stringify(next));
                    }}
                    onClose={closeInterior}
                />
            )}
        </div>
    );
}

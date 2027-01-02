import { useEffect, useRef, useState } from "react";
import { Icon } from "@iconify/react";
import { Button } from "@heroui/react";
import { ICONS } from "@/_libs/icons";
import type { Corner } from "./office";
import type { BoardCard, Report, ReportDay } from "./office-data";
import styles from "./OfficeList.module.scss";

interface OfficeListProps {
    corner: Corner;
    board: BoardCard[];
    /** Today last. */
    days: ReportDay[];
    unread: Report[];
    /** Why the finished tasks could not be loaded. */
    failure: string | null;
    withProject: boolean;
    selectedTaskId: number | null;
    onSelectTask: (taskId: number) => void;
    onReadReports: (reports: Report[]) => void;
    onClose: () => void;
}

const TITLES: Record<Corner, string> = { reports: "읽을 보고서", week: "끝낸 작업", board: "게시판" };
const NOTES: Record<Corner, string> = {
    reports: "끝난 작업입니다. 누르면 내용이 열리고 요일별 선반으로 옮깁니다.",
    week: "최근 7일 동안 끝낸 작업입니다.",
    board: "에이전트가 없는 작업입니다. 에이전트가 맡으면 방이 생깁니다.",
};
const EMPTY: Record<Corner, string> = { reports: "읽을 보고서가 없습니다.", week: "이날 끝낸 작업이 없습니다.", board: "에이전트가 없는 작업이 없습니다." };
const BAR_HEIGHT = 48;

/** What lies on the desk, stands on the shelf or hangs on the board, as a list over the office. */
export function OfficeList({ corner, board, days, unread, failure, withProject, selectedTaskId, onSelectTask, onReadReports, onClose }: OfficeListProps) {
    const [dayIndex, setDayIndex] = useState(days.length - 1);
    const panelRef = useRef<HTMLElement | null>(null);
    useEffect(() => panelRef.current?.focus(), []);

    const most = Math.max(1, ...days.map((day) => day.reports.length));
    const reports = corner === "reports" ? unread : corner === "week" ? days[dayIndex]?.reports ?? [] : [];
    const isEmpty = (corner === "board" ? board.length : reports.length) === 0;

    return (
        <section
            ref={panelRef}
            className={styles.office_list}
            aria-label={TITLES[corner]}
            tabIndex={-1}
            onKeyDown={(event) => {
                if(event.key === "Escape") {
                    event.stopPropagation();
                    onClose();
                }
            }}
        >
            <header className={styles.head}>
                <h2 className={styles.title}>{TITLES[corner]}</h2>
                {corner === "reports" && unread.length > 1 && (
                    <Button size="sm" variant="ghost" className={styles.read_all} onPress={() => onReadReports(unread)}>모두 읽음</Button>
                )}
                <Button size="sm" variant="ghost" isIconOnly aria-label="목록 닫기" className={styles.close} onPress={onClose}>
                    <Icon icon={ICONS.x} width={14} height={14} />
                </Button>
            </header>
            <p className={styles.note}>{NOTES[corner]}</p>
            {failure != null && <p className={styles.failure} role="alert">끝낸 작업을 불러오지 못했습니다. {failure}</p>}

            {corner === "week" && (
                <div className={styles.days} role="group" aria-label="요일">
                    {days.map((day, index) => (
                        <button key={day.label} type="button" className={styles.day} aria-pressed={index === dayIndex} onClick={() => setDayIndex(index)}>
                            <span className={styles.count}>{day.reports.length}</span>
                            <i className={styles.bar} style={{ height: 3 + day.reports.length / most * BAR_HEIGHT }} />
                            {day.label}
                        </button>
                    ))}
                </div>
            )}

            {isEmpty && failure == null && <p className={styles.empty}>{EMPTY[corner]}</p>}
            <ul className={styles.rows}>
                {corner === "board" && board.map((card) => (
                    <li key={card.id}>
                        <button type="button" className={styles.row} aria-pressed={card.id === selectedTaskId} onClick={() => onSelectTask(card.id)}>
                            <span className={styles.name}>#{card.id} {card.title}</span>
                            {(withProject || card.waitingOn !== "") && (
                                <span className={styles.sub}>{[withProject ? card.project : "", card.waitingOn].filter(Boolean).join(" · ")}</span>
                            )}
                        </button>
                    </li>
                ))}
                {reports.map((report) => (
                    <li key={report.key}>
                        <button
                            type="button"
                            className={styles.row}
                            aria-pressed={report.id === selectedTaskId}
                            onClick={() => {
                                if(report.unread) {
                                    onReadReports([report]);
                                }
                                onSelectTask(report.id);
                            }}
                        >
                            <span className={styles.name}>#{report.id} {report.title}</span>
                            <span className={styles.sub}>
                                {corner === "week" && report.unread && <b className={styles.unread}>읽지 않음</b>}
                                {withProject && <span>{report.project}</span>}
                                <time dateTime={report.closedAt}>
                                    {new Date(report.closedAt).toLocaleString("ko-KR", corner === "week" ? { timeStyle: "short" } : { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" })}
                                </time>
                            </span>
                        </button>
                    </li>
                ))}
            </ul>
        </section>
    );
}

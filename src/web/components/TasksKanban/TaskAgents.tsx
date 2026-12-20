import { useEffect, useState } from "react";
import { StatusTag } from "@/components/StatusTag/StatusTag";
import styles from "./TaskAgents.module.scss";

/** As long as the leave animation in the stylesheet. */
const LEAVE_MS = 320;

interface AgentChip {
    name: string;
    /** still: on the task since the card was drawn, so it appears without moving. */
    phase: "still" | "arriving" | "leaving";
}

/** The agents on a task, one chip each: a spinner while the agent works, a dot while it waits. Chips slide in and out as agents come and go. */
export function TaskAgents({ on = [], working = [] }: { on?: string[]; working?: string[] }) {
    const names = [...new Set(on)];
    const namesKey = names.join("\n");
    const [chips, setChips] = useState<AgentChip[]>(() => names.map((name) => ({ name, phase: "still" })));

    useEffect(() => {
        const current = namesKey === "" ? [] : namesKey.split("\n");
        setChips((prev) => {
            const kept = prev.map((chip): AgentChip => {
                if(current.includes(chip.name) === false) {
                    return { name: chip.name, phase: "leaving" };
                }
                return chip.phase === "leaving" ? { name: chip.name, phase: "arriving" } : chip;
            });
            const added = current.filter((name) => prev.every((chip) => chip.name !== name));
            return [...kept, ...added.map((name): AgentChip => ({ name, phase: "arriving" }))];
        });
        const timer = window.setTimeout(() => {
            setChips((prev) => prev.filter((chip) => chip.phase !== "leaving"));
        }, LEAVE_MS);
        return () => window.clearTimeout(timer);
    }, [namesKey]);

    return (
        <div className={styles.task_agents}>
            {chips.length === 0 && <span>배정 없음</span>}
            {chips.map(({ name, phase }) => {
                const isWorking = phase !== "leaving" && working.includes(name);
                return (
                    <span
                        key={name}
                        className={`${styles.slot} ${phase === "still" ? "" : styles[phase]}`}
                        title={`${name} · ${isWorking ? "작업 중" : "대기 중"}`}
                        data-agent-chip={isWorking ? "working" : "waiting"}
                    >
                        <span className={styles.inner}>
                            <StatusTag label={name} tone={isWorking ? "accent" : "default"} spinner={isWorking} />
                        </span>
                    </span>
                );
            })}
        </div>
    );
}

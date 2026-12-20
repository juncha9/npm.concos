import { useEffect, useState } from "react";

/** Renders the caller again every `intervalMs`, so "3분 전" keeps moving while no data arrives. */
export function useTick(intervalMs: number = 10_000): void {
    const [, setTick] = useState(0);

    useEffect(() => {
        const timer = window.setInterval(() => setTick((tick) => tick + 1), intervalMs);
        return () => window.clearInterval(timer);
    }, [intervalMs]);
}

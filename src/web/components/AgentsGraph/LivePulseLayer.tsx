import { useEffect, useRef, useState } from "react";
import { useNodes, useViewport } from "@xyflow/react";
import type { AgentSummary, MessageSummary } from "@/_defs/types";
import { formatAgo } from "@/_libs/format";
import { useTick } from "@/_libs/use-tick";
import { agentNodeId, computeMessageArc, evalCubic, type GraphMessageLink } from "./graph-layout";
import styles from "./AgentsGraph.module.scss";

export interface LiveEventItem {
    id: string;
    kind: "message" | "checkin";
    targetType: "message" | "agent";
    messageId?: number;
    agentId?: string;
    label: string;
    at: string;
    fresh: boolean;
}

interface ActivePulse {
    id: string;
    fromAgentId: string;
    toAgentId: string;
    arcIndex: number;
    hot: boolean;
    tone: string;
    t0: number | null;
    dur: number;
}

interface ActiveRipple {
    id: string;
    agentId: string;
    tone: string;
    t0: number | null;
    dur: number;
}

interface LivePulseLayerProps {
    agents: AgentSummary[];
    messages: MessageSummary[];
    messageLinks: GraphMessageLink[];
    activitySeries: number[];
    playing: boolean;
    reducedMotion: boolean;
    problemsOnly: boolean;
    problemIds: Set<string>;
    onSelectAgent: (agentId: string) => void;
    onSelectMessage: (messageId: number) => void;
}

const KIND_LABELS: Record<string, string> = {
    question: "질문",
    reply: "답변",
    note: "메모",
    notice: "공지",
};

function shortName(name: string): string {
    const parts = name.trim().split(/\s+/);
    return parts[parts.length - 1] || name;
}

function messageTone(kind: string): string {
    if(kind === "question") return "var(--accent)";
    if(kind === "reply") return "var(--success-soft-foreground)";
    return "var(--muted)";
}

/**
 * Live SVG pulse/ripple overlay locked to React Flow's viewport transform + bottom activity ticker.
 * Renders via rAF ONLY while pulses or ripples are in flight, stopping to 0% idle GPU/CPU when quiet.
 */
export function LivePulseLayer({
    agents,
    messages,
    messageLinks,
    activitySeries,
    playing,
    reducedMotion,
    problemsOnly,
    problemIds,
    onSelectAgent,
    onSelectMessage,
}: LivePulseLayerProps) {
    const viewport = useViewport();
    const nodes = useNodes();
    useTick();

    const fxGroupRef = useRef<SVGGElement>(null);
    const pulsesRef = useRef<ActivePulse[]>([]);
    const ripplesRef = useRef<ActiveRipple[]>([]);
    const rafRef = useRef<number>(0);
    const seenMsgIdsRef = useRef<Set<number> | null>(null);
    const seenAgentUpdatedRef = useRef<Map<string, string> | null>(null);
    const nodePosRef = useRef<Map<string, { x: number; y: number }>>(new Map());
    const [events, setEvents] = useState<LiveEventItem[]>([]);

    // Keep latest node positions in a ref so the rAF loop tracks live dragging without React re-renders
    const nextPos = new Map<string, { x: number; y: number }>();
    for(const n of nodes) {
        nextPos.set(n.id, n.position);
    }
    nodePosRef.current = nextPos;

    const canAnimate = playing && reducedMotion == false && document.hidden == false;
    const canAnimateRef = useRef(canAnimate);
    canAnimateRef.current = canAnimate;
    const problemsOnlyRef = useRef(problemsOnly);
    problemsOnlyRef.current = problemsOnly;
    const problemIdsRef = useRef(problemIds);
    problemIdsRef.current = problemIds;

    const kickLoop = useRef<() => void>(() => {});
    kickLoop.current = () => {
        if(rafRef.current !== 0) return;
        if(canAnimateRef.current == false) {
            if(fxGroupRef.current) fxGroupRef.current.innerHTML = "";
            return;
        }
        if(pulsesRef.current.length === 0 && ripplesRef.current.length === 0) {
            if(fxGroupRef.current) fxGroupRef.current.innerHTML = "";
            return;
        }

        const frame = (now: number) => {
            rafRef.current = 0;
            const g = fxGroupRef.current;
            if(g == null || canAnimateRef.current == false) {
                if(g) g.innerHTML = "";
                return;
            }

            let html = "";
            const posMap = nodePosRef.current;
            const onlyProb = problemsOnlyRef.current;
            const probSet = problemIdsRef.current;

            pulsesRef.current = pulsesRef.current.filter((p) => {
                if(p.t0 == null) p.t0 = now;
                const t = Math.max(0, (now - p.t0) / p.dur);
                if(t >= 1) {
                    ripplesRef.current.push({
                        id: `arr:${p.id}:${now}`,
                        agentId: p.toAgentId,
                        tone: p.tone,
                        t0: now,
                        dur: 900,
                    });
                    return false;
                }
                const sp = posMap.get(agentNodeId(p.fromAgentId));
                const tp = posMap.get(agentNodeId(p.toAgentId));
                if(sp == null || tp == null) return false;

                const arc = computeMessageArc(sp, tp, p.arcIndex);
                const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
                const op = onlyProb && p.hot == false ? 0.2 : 0.94;
                const t0 = Math.max(0, eased - 0.18);
                let d = "";
                for(let step = 0; step <= 10; step++) {
                    const pt = evalCubic(arc.x0, arc.y0, arc.x1, arc.y1, arc.x2, arc.y2, arc.x3, arc.y3, t0 + (eased - t0) * (step / 10));
                    d += `${step === 0 ? "M" : "L"}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
                }
                const head = evalCubic(arc.x0, arc.y0, arc.x1, arc.y1, arc.x2, arc.y2, arc.x3, arc.y3, eased);
                if(eased > 0.01) {
                    html += `<path d="${d}" fill="none" stroke="${p.tone}" stroke-width="3.2" stroke-linecap="round" opacity="${(op * 0.72).toFixed(2)}"/>`;
                }
                html += `<circle cx="${head.x.toFixed(1)}" cy="${head.y.toFixed(1)}" r="5.5" fill="${p.tone}" opacity="${op.toFixed(2)}"/>`;
                return true;
            });

            ripplesRef.current = ripplesRef.current.filter((r) => {
                if(r.t0 == null) r.t0 = now;
                const t = Math.max(0, (now - r.t0) / r.dur);
                if(t >= 1) return false;
                const ap = posMap.get(agentNodeId(r.agentId));
                if(ap == null) return false;
                const pad = 2 + t * 16;
                const dim = onlyProb && probSet.has(agentNodeId(r.agentId)) == false;
                const op = ((1 - t) * (dim ? 0.2 : 0.85)).toFixed(2);
                html += `<rect x="${(ap.x - pad).toFixed(1)}" y="${(ap.y - pad).toFixed(1)}" width="${(232 + pad * 2).toFixed(1)}" height="${(68 + pad * 2).toFixed(1)}" rx="${(12 + pad * 0.35).toFixed(1)}" fill="none" stroke="${r.tone}" stroke-width="2.2" opacity="${op}"/>`;
                return true;
            });

            g.innerHTML = html;
            if(pulsesRef.current.length > 0 || ripplesRef.current.length > 0) {
                rafRef.current = requestAnimationFrame(frame);
            }
        };

        rafRef.current = requestAnimationFrame(frame);
    };

    // Detect real incoming WebSocket messages & agent check-ins
    useEffect(() => {
        const currentMsgIds = new Set(messages.map((m) => m.id));
        const linkByMsgId = new Map<number, GraphMessageLink[]>();
        for(const link of messageLinks) {
            const arr = linkByMsgId.get(link.message.id) ?? [];
            arr.push(link);
            linkByMsgId.set(link.message.id, arr);
        }

        // Initial seed: populate bottom ticker with recent messages + one gentle opening pulse on the newest hot link
        if(seenMsgIdsRef.current == null) {
            seenMsgIdsRef.current = currentMsgIds;
            const seeded: LiveEventItem[] = [...messages]
                .sort((a, b) => b.id - a.id)
                .slice(0, 5)
                .map((m) => ({
                    id: `m:${m.id}`,
                    kind: "message",
                    targetType: "message",
                    messageId: m.id,
                    label: `${shortName(m.from_name)} → ${m.to_name ? shortName(m.to_name) : "전체"} · ${KIND_LABELS[m.kind] ?? m.kind}`,
                    at: m.at,
                    fresh: false,
                }));
            setEvents(seeded);

            const hotLink = messageLinks.find((l) => l.hot) ?? messageLinks[0];
            if(hotLink != null && canAnimateRef.current) {
                pulsesRef.current.push({
                    id: `init:${hotLink.id}`,
                    fromAgentId: hotLink.fromAgentId,
                    toAgentId: hotLink.toAgentId,
                    arcIndex: hotLink.arcIndex,
                    hot: hotLink.hot,
                    tone: messageTone(hotLink.message.kind),
                    t0: null,
                    dur: 1550,
                });
                kickLoop.current();
            }
        }
        else {
            const newEvents: LiveEventItem[] = [];
            for(const m of messages) {
                if(seenMsgIdsRef.current.has(m.id)) continue;
                seenMsgIdsRef.current.add(m.id);
                newEvents.push({
                    id: `m:${m.id}`,
                    kind: "message",
                    targetType: "message",
                    messageId: m.id,
                    label: `${shortName(m.from_name)} → ${m.to_name ? shortName(m.to_name) : "전체"} · ${KIND_LABELS[m.kind] ?? m.kind}`,
                    at: m.at,
                    fresh: true,
                });
                const links = linkByMsgId.get(m.id) ?? [];
                for(const link of links) {
                    pulsesRef.current.push({
                        id: `live:${link.id}:${Date.now()}`,
                        fromAgentId: link.fromAgentId,
                        toAgentId: link.toAgentId,
                        arcIndex: link.arcIndex,
                        hot: link.hot,
                        tone: messageTone(m.kind),
                        t0: null,
                        dur: 1450,
                    });
                }
            }
            if(newEvents.length > 0) {
                setEvents((prev) => [...newEvents, ...prev.map((e) => ({ ...e, fresh: false }))].slice(0, 5));
                kickLoop.current();
            }
        }
    }, [messages, messageLinks]);

    useEffect(() => {
        if(seenAgentUpdatedRef.current == null) {
            seenAgentUpdatedRef.current = new Map(agents.map((a) => [a.agent_id, a.updated_at ?? ""]));
            return;
        }
        const checkins: LiveEventItem[] = [];
        for(const a of agents) {
            const prevAt = seenAgentUpdatedRef.current.get(a.agent_id);
            const curAt = a.updated_at ?? "";
            if(prevAt !== undefined && curAt !== "" && curAt !== prevAt) {
                ripplesRef.current.push({
                    id: `ci:${a.agent_id}:${curAt}`,
                    agentId: a.agent_id,
                    tone: a.blocker ? "var(--danger)" : "var(--accent)",
                    t0: null,
                    dur: 900,
                });
                checkins.push({
                    id: `ci:${a.agent_id}:${curAt}`,
                    kind: "checkin",
                    targetType: "agent",
                    agentId: a.agent_id,
                    label: `${a.name} · 체크인`,
                    at: curAt,
                    fresh: true,
                });
            }
            seenAgentUpdatedRef.current.set(a.agent_id, curAt);
        }
        if(checkins.length > 0) {
            setEvents((prev) => [...checkins, ...prev.map((e) => ({ ...e, fresh: false }))].slice(0, 5));
            kickLoop.current();
        }
    }, [agents]);

    // Pause / resume on visibility change or play toggle, and clean up rAF on unmount
    useEffect(() => {
        const onVisibility = () => {
            if(document.hidden) {
                if(rafRef.current !== 0) {
                    cancelAnimationFrame(rafRef.current);
                    rafRef.current = 0;
                }
            }
            else {
                kickLoop.current();
            }
        };
        document.addEventListener("visibilitychange", onVisibility);
        if(canAnimate) {
            kickLoop.current();
        }
        else if(rafRef.current !== 0) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = 0;
            if(fxGroupRef.current) fxGroupRef.current.innerHTML = "";
        }
        return () => {
            document.removeEventListener("visibilitychange", onVisibility);
            if(rafRef.current !== 0) {
                cancelAnimationFrame(rafRef.current);
                rafRef.current = 0;
            }
        };
    }, [canAnimate]);

    const series = activitySeries.length > 0 ? activitySeries : Array.from({ length: 24 }, () => 0);
    const maxVal = Math.max(...series, 1);
    const barW = 92 / series.length;

    return (
        <>
            <svg className={styles.fx_svg} aria-hidden="true">
                <g ref={fxGroupRef} transform={`translate(${viewport.x}, ${viewport.y}) scale(${viewport.zoom})`} />
            </svg>

            <div className={styles.live_dock} aria-live="polite">
                <div className={styles.spark_wrap}>
                    <span className={styles.spark_label}>30분 활동</span>
                    <svg className={styles.spark_svg} viewBox="0 0 92 22" aria-hidden="true">
                        {series.map((v, i) => {
                            const h = Math.max(2, (v / maxVal) * 20);
                            const isLast = i === series.length - 1 && v > 0;
                            return (
                                <rect
                                    key={i}
                                    x={(i * barW + 0.5).toFixed(1)}
                                    y={(21 - h).toFixed(1)}
                                    width={Math.max(1.2, barW - 1).toFixed(1)}
                                    height={h.toFixed(1)}
                                    rx={1}
                                    fill={isLast ? "var(--accent)" : "var(--border)"}
                                />
                            );
                        })}
                    </svg>
                </div>

                <div className={styles.live_head}>
                    <strong>실시간</strong>
                    <span>{reducedMotion ? "동작 줄이기" : playing ? "활성" : "일시정지"}</span>
                </div>

                <ul className={styles.live_list}>
                    {events.length === 0 ? (
                        <li className={styles.live_empty}>최근 이벤트 없음</li>
                    ) : (
                        events.map((ev) => (
                            <li key={ev.id} className={ev.fresh ? styles.live_fresh : ""}>
                                <button
                                    type="button"
                                    className={styles.live_chip}
                                    onClick={() => {
                                        if(ev.targetType === "message" && ev.messageId != null) {
                                            onSelectMessage(ev.messageId);
                                        }
                                        else if(ev.targetType === "agent" && ev.agentId != null) {
                                            onSelectAgent(ev.agentId);
                                        }
                                    }}
                                >
                                    <span>{ev.label}</span>
                                    <span className={styles.live_time}>{formatAgo(ev.at)}</span>
                                </button>
                            </li>
                        ))
                    )}
                </ul>
            </div>
        </>
    );
}

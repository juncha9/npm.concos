import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNodes, useViewport } from "@xyflow/react";
import type { AgentSummary, MessageSummary } from "@/_defs/types";
import { formatAgo } from "@/_libs/format";
import { useTick } from "@/_libs/use-tick";
import { agentNodeId, GRAPH_DIMS, type GraphMessageLink } from "./graph-layout";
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
    hot: boolean;
    tone: string;
    t0: number | null;
    dur: number;
    arrived: boolean;
    /** The line it runs on, and the way it was asked for: asked again once the cards or lines moved. */
    line?: { element: SVGPathElement; path: string; length: number; backwards: boolean; from: PathBetween };
}

type PathBetween = (from: string, to: string) => { path: string; backwards: boolean } | null;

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
    pathBetween: PathBetween;
    playing: boolean;
    reducedMotion: boolean;
    problemsOnly: boolean;
    problemIds: Set<string>;
    onSelectAgent: (agentId: string) => void;
    onSelectMessage: (messageId: number) => void;
    dockSlotId?: string;
}

const KIND_LABELS: Record<string, string> = {
    question: "질문",
    reply: "답변",
    note: "메모",
    notice: "공지",
};

/** How long a new message's line stays after the message has arrived. */
const LINE_FADE_MS = 1000;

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
 * Live SVG pulse/ripple overlay locked to React Flow's viewport transform + compact bottom-left live pill.
 * Renders via rAF ONLY while pulses or ripples are in flight, stopping to 0% idle GPU/CPU when quiet.
 */
export function LivePulseLayer({
    agents,
    messages,
    messageLinks,
    pathBetween,
    playing,
    reducedMotion,
    problemsOnly,
    problemIds,
    onSelectAgent,
    onSelectMessage,
    dockSlotId,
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
    const nodeRectRef = useRef<Map<string, { x: number; y: number; w: number; h: number }>>(new Map());
    const [events, setEvents] = useState<LiveEventItem[]>([]);

    // Keep latest node rects in a ref so the rAF loop tracks live dragging without React re-renders
    const nextRects = new Map<string, { x: number; y: number; w: number; h: number }>();
    for(const n of nodes) {
        nextRects.set(n.id, {
            x: n.position.x,
            y: n.position.y,
            w: n.measured?.width ?? GRAPH_DIMS.agent.w,
            h: n.measured?.height ?? GRAPH_DIMS.agent.h,
        });
    }
    nodeRectRef.current = nextRects;

    const canAnimate = playing && reducedMotion == false && document.hidden == false;
    const canAnimateRef = useRef(canAnimate);
    canAnimateRef.current = canAnimate;
    const problemsOnlyRef = useRef(problemsOnly);
    problemsOnlyRef.current = problemsOnly;
    const problemIdsRef = useRef(problemIds);
    problemIdsRef.current = problemIds;

    const pathBetweenRef = useRef(pathBetween);
    pathBetweenRef.current = pathBetween;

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
            const rectMap = nodeRectRef.current;
            const onlyProb = problemsOnlyRef.current;
            const probSet = problemIdsRef.current;

            pulsesRef.current = pulsesRef.current.filter((p) => {
                if(p.t0 == null) p.t0 = now;
                const t = Math.max(0, (now - p.t0) / p.dur);
                const fade = Math.max(0, (now - p.t0 - p.dur) / LINE_FADE_MS);
                if(fade >= 1) return false;
                if(t >= 1 && p.arrived == false) {
                    p.arrived = true;
                    ripplesRef.current.push({
                        id: `arr:${p.id}:${now}`,
                        agentId: p.toAgentId,
                        tone: p.tone,
                        t0: now,
                        dur: 900,
                    });
                }
                if(p.line?.from !== pathBetweenRef.current) {
                    const way = pathBetweenRef.current(agentNodeId(p.fromAgentId), agentNodeId(p.toAgentId));
                    if(way == null) return false;
                    const element = document.createElementNS("http://www.w3.org/2000/svg", "path");
                    element.setAttribute("d", way.path);
                    p.line = { element, path: way.path, length: element.getTotalLength(), backwards: way.backwards, from: pathBetweenRef.current };
                }
                const { element, path, length, backwards } = p.line;
                const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
                const op = onlyProb && p.hot == false ? 0.18 : 0.94;
                // the message's own line, which is on the canvas only while it arrives
                html += `<path d="${path}" fill="none" stroke="${p.tone}" stroke-width="1.6" opacity="${(op * 0.55 * (1 - fade)).toFixed(2)}"/>`;
                if(t >= 1) return true;
                const tail = Math.min(eased, 0.18) * length;
                const headAt = (backwards ? 1 - eased : eased) * length;
                const tailFrom = backwards ? headAt : headAt - tail;
                const head = element.getPointAtLength(headAt);
                if(eased > 0.01) {
                    html += `<path d="${path}" fill="none" stroke="${p.tone}" stroke-width="3.2" stroke-dasharray="${tail.toFixed(1)} ${(length * 2).toFixed(1)}" stroke-dashoffset="${(-tailFrom).toFixed(1)}" opacity="${(op * 0.72).toFixed(2)}"/>`;
                }
                html += `<circle cx="${head.x.toFixed(1)}" cy="${head.y.toFixed(1)}" r="5" fill="${p.tone}" opacity="${op.toFixed(2)}"/>`;
                return true;
            });

            ripplesRef.current = ripplesRef.current.filter((r) => {
                if(r.t0 == null) r.t0 = now;
                const t = Math.max(0, (now - r.t0) / r.dur);
                if(t >= 1) return false;
                const ap = rectMap.get(agentNodeId(r.agentId));
                if(ap == null) return false;
                const pad = 2 + t * 14;
                const dim = onlyProb && probSet.has(agentNodeId(r.agentId)) == false;
                const op = ((1 - t) * (dim ? 0.18 : 0.82)).toFixed(2);
                html += `<rect x="${(ap.x - pad).toFixed(1)}" y="${(ap.y - pad).toFixed(1)}" width="${(ap.w + pad * 2).toFixed(1)}" height="${(ap.h + pad * 2).toFixed(1)}" rx="${(12 + pad * 0.35).toFixed(1)}" fill="none" stroke="${r.tone}" stroke-width="2" opacity="${op}"/>`;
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

        if(seenMsgIdsRef.current == null) {
            seenMsgIdsRef.current = currentMsgIds;
            const seeded: LiveEventItem[] = [...messages]
                .sort((a, b) => b.id - a.id)
                .slice(0, 3)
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

            const hotLink = messageLinks.find((l) => l.hot);
            if(hotLink != null && canAnimateRef.current) {
                pulsesRef.current.push({
                    id: `init:${hotLink.id}`,
                    fromAgentId: hotLink.fromAgentId,
                    toAgentId: hotLink.toAgentId,
                    hot: hotLink.hot,
                    tone: messageTone(hotLink.message.kind),
                    t0: null,
                    dur: 1550,
                    arrived: false,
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
                        hot: link.hot,
                        tone: messageTone(m.kind),
                        t0: null,
                        dur: 1450,
                        arrived: false,
                    });
                }
            }
            if(newEvents.length > 0) {
                setEvents((prev) => [...newEvents, ...prev.map((e) => ({ ...e, fresh: false }))].slice(0, 3));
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
            setEvents((prev) => [...checkins, ...prev.map((e) => ({ ...e, fresh: false }))].slice(0, 3));
            kickLoop.current();
        }
    }, [agents]);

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

    const [dockEl, setDockEl] = useState<HTMLElement | null>(null);
    useEffect(() => {
        if(!dockSlotId) {
            setDockEl(null);
            return;
        }
        setDockEl(document.getElementById(dockSlotId));
    }, [dockSlotId]);

    const footerContent = events.length > 0 ? (
        <div className={styles.live_footer} aria-live="polite">
            <span className={styles.live_indicator} title={reducedMotion ? "동작 줄이기" : playing ? "실시간 흐름 활성" : "일시정지됨"}>
                <i className={`${styles.live_dot} ${playing && reducedMotion == false ? styles.live_dot_on : ""}`} />
                최근 흐름
            </span>
            <ul className={styles.live_list}>
                {events.map((ev) => (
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
                ))}
            </ul>
        </div>
    ) : null;

    return (
        <>
            <svg className={styles.fx_svg} aria-hidden="true">
                <g ref={fxGroupRef} transform={`translate(${viewport.x}, ${viewport.y}) scale(${viewport.zoom})`} />
            </svg>
            {footerContent && (dockEl ? createPortal(footerContent, dockEl) : footerContent)}
        </>
    );
}

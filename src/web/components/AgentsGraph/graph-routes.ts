import type { Node } from "@xyflow/react";
import type { ProjectLaneNodeData } from "./graph-layout.js";

export interface Rect {
    x: number;
    y: number;
    w: number;
    h: number;
}

interface Point {
    x: number;
    y: number;
}

export interface RouteLink {
    id: string;
    from: string;
    to: string;
    /** Carries a label on its line. */
    labelled: boolean;
}

export interface RoutedLine {
    points: Point[];
    /** The same line with rounded corners, as an SVG path. */
    path: string;
    label: Point | null;
}

/** What the lines have to find their way around, in canvas coordinates. */
export interface RoomShape {
    cards: Map<string, Rect>;
    /** Crossed only when the way around is much longer. */
    titles: Rect[];
    /** Their borders are not run along. */
    frames: Rect[];
}

/** From a card's side to the passage beside it: half the gap between two cards, and the strip above and below a row. */
const OUT_X = 11;
const OUT_Y = 15;
const FRAME_CLEARANCE = 9;
const BEND_COST = 60;
const TITLE_COST = 16;
const BORDER_COST = 3;
/** Added per line that already uses a passage, so lines spread out where there is room. */
const CROWD_COST = 0.35;
const LANE_GAP = 10;
const MAX_SPREAD = 40;
const CORNER_RADIUS = 9;
const LABEL_SIZE = { w: 92, h: 28 };
const FRAME_HEAD_H = 38;
const LANE_HEAD_H = 44;
const CHIP_ROW_H = 30;

export function overlapArea(a: Rect, b: Rect): number {
    const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    return w > 0 && h > 0 ? w * h : 0;
}

function touches(rect: Rect, a: Point, b: Point, pad: number): boolean {
    return Math.max(a.x, b.x) > rect.x - pad && Math.min(a.x, b.x) < rect.x + rect.w + pad
        && Math.max(a.y, b.y) > rect.y - pad && Math.min(a.y, b.y) < rect.y + rect.h + pad;
}

function runsAlongBorder(frame: Rect, a: Point, b: Point): boolean {
    if(a.y === b.y) {
        return Math.min(Math.abs(a.y - frame.y), Math.abs(a.y - frame.y - frame.h)) < 6
            && Math.max(a.x, b.x) > frame.x && Math.min(a.x, b.x) < frame.x + frame.w;
    }
    return Math.min(Math.abs(a.x - frame.x), Math.abs(a.x - frame.x - frame.w)) < 6
        && Math.max(a.y, b.y) > frame.y && Math.min(a.y, b.y) < frame.y + frame.h;
}

export function roomShape(nodes: Node[]): RoomShape {
    const room: RoomShape = { cards: new Map(), titles: [], frames: [] };
    for(const node of nodes) {
        const rect = { ...node.position, w: node.initialWidth ?? 0, h: node.initialHeight ?? 0 };
        if(node.type === "agentNode") {
            room.cards.set(node.id, rect);
            continue;
        }
        room.frames.push(rect);
        if(node.type === "taskFrame") {
            room.titles.push({ ...rect, h: FRAME_HEAD_H });
            continue;
        }
        const lane = node.data as unknown as ProjectLaneNodeData;
        const chipRows = Math.ceil(lane.headerTasks.length / Math.max(1, lane.headerCols));
        room.titles.push({ ...rect, h: LANE_HEAD_H + chipRows * CHIP_ROW_H });
        if(lane.standbyDivider != null) {
            room.titles.push({ x: rect.x + lane.standbyDivider.x - 4, y: rect.y + lane.standbyDivider.y - 8, w: 150, h: 16 });
        }
    }
    return room;
}

/** Side of a card a line may leave or enter by, and the point in the passage in front of it. */
function portsOf(card: Rect): { at: Point; out: Point; vertical: boolean }[] {
    const midX = card.x + card.w / 2;
    const midY = card.y + card.h / 2;
    return [
        { at: { x: midX, y: card.y }, out: { x: midX, y: card.y - OUT_Y }, vertical: true },
        { at: { x: midX, y: card.y + card.h }, out: { x: midX, y: card.y + card.h + OUT_Y }, vertical: true },
        { at: { x: card.x, y: midY }, out: { x: card.x - OUT_X, y: midY }, vertical: false },
        { at: { x: card.x + card.w, y: midY }, out: { x: card.x + card.w + OUT_X, y: midY }, vertical: false },
    ];
}

function gridLines(values: number[]): number[] {
    const lines: number[] = [];
    for(const value of values.sort((a, b) => a - b)) {
        if(lines.length === 0 || value - lines[lines.length - 1] >= 1) {
            lines.push(value);
        }
    }
    return lines;
}

function nearestIndex(lines: number[], value: number): number {
    let best = 0;
    lines.forEach((line, index) => {
        if(Math.abs(line - value) < Math.abs(lines[best] - value)) {
            best = index;
        }
    });
    return best;
}

/** Lowest cost first. */
class OpenList {
    private readonly items: { cost: number; state: number }[] = [];

    get size(): number {
        return this.items.length;
    }

    push(cost: number, state: number): void {
        const items = this.items;
        let index = items.push({ cost, state }) - 1;
        while(index > 0) {
            const parent = (index - 1) >> 1;
            if(items[parent].cost <= items[index].cost) {
                break;
            }
            [items[parent], items[index]] = [items[index], items[parent]];
            index = parent;
        }
    }

    pop(): { cost: number; state: number } {
        const items = this.items;
        const top = items[0];
        const last = items.pop()!;
        if(items.length > 0) {
            items[0] = last;
            let index = 0;
            for(;;) {
                const left = index * 2 + 1;
                let least = index;
                if(left < items.length && items[left].cost < items[least].cost) least = left;
                if(left + 1 < items.length && items[left + 1].cost < items[least].cost) least = left + 1;
                if(least === index) {
                    break;
                }
                [items[least], items[index]] = [items[index], items[least]];
                index = least;
            }
        }
        return top;
    }
}

/**
 * Lines that turn at right angles and run between the cards, never over one.
 *
 * Flow:
 *  1) Grid: a line in every gap beside a card or frame, and through every card's middle
 *  2) Cheapest way per link: length, plus bends, titles, frame borders and passages already in use
 *  3) Lines sharing a passage are set side by side
 *  4) Rounded path, and a place for the label
 */
export function routeLines(links: RouteLink[], room: RoomShape): Map<string, RoutedLine> {
    const cards = [...room.cards.values()];

    // (1) Grid
    const xs = gridLines([
        ...cards.flatMap((card) => [card.x - OUT_X, card.x + card.w / 2, card.x + card.w + OUT_X]),
        ...room.frames.flatMap((frame) => [frame.x - FRAME_CLEARANCE, frame.x + frame.w + FRAME_CLEARANCE]),
    ]);
    const ys = gridLines([
        ...cards.flatMap((card) => [card.y - OUT_Y, card.y + card.h / 2, card.y + card.h + OUT_Y]),
        ...room.frames.flatMap((frame) => [frame.y - FRAME_CLEARANCE, frame.y + frame.h + FRAME_CLEARANCE]),
    ]);
    const columns = xs.length;
    const cellCount = columns * ys.length;
    const pointOf = (cell: number): Point => ({ x: xs[cell % columns], y: ys[Math.floor(cell / columns)] });
    const cellAt = (point: Point): number => nearestIndex(ys, point.y) * columns + nearestIndex(xs, point.x);
    const passageKey = (a: number, b: number): number => Math.min(a, b) * cellCount + Math.max(a, b);

    const passageCosts = new Map<number, number>();
    const passageCost = (key: number, from: number, to: number): number => {
        const known = passageCosts.get(key);
        if(known != null) {
            return known;
        }
        const a = pointOf(from);
        const b = pointOf(to);
        let cost = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
        if(cards.some((card) => touches(card, a, b, 1))) {
            cost = Infinity;
        }
        else {
            if(room.titles.some((title) => touches(title, a, b, 0))) cost *= TITLE_COST;
            if(room.frames.some((frame) => runsAlongBorder(frame, a, b))) cost *= BORDER_COST;
        }
        passageCosts.set(key, cost);
        return cost;
    };

    // (2) Cheapest way per link. A state is a cell and the direction it was entered in: cell * 2 + (vertical ? 1 : 0)
    const used = new Map<number, number>();
    const routes: { link: RouteLink; points: Point[] }[] = [];
    for(const link of links) {
        const source = room.cards.get(link.from);
        const target = room.cards.get(link.to);
        if(source == null || target == null) {
            continue;
        }
        const goals = new Map(portsOf(target).map((port) => [cellAt(port.out), port]));
        const costs = new Map<number, number>();
        const cameFrom = new Map<number, number>();
        const startedAt = new Map<number, ReturnType<typeof portsOf>[number]>();
        const open = new OpenList();
        for(const port of portsOf(source)) {
            const state = cellAt(port.out) * 2 + (port.vertical ? 1 : 0);
            costs.set(state, OUT_Y);
            startedAt.set(state, port);
            open.push(OUT_Y, state);
        }
        let end: { state: number; port: ReturnType<typeof portsOf>[number] } | null = null;
        let endCost = Infinity;
        while(open.size > 0) {
            const { cost, state } = open.pop();
            if(cost >= endCost) {
                break;
            }
            if(cost > costs.get(state)!) {
                continue;
            }
            const cell = Math.floor(state / 2);
            const direction = state % 2;
            const goal = goals.get(cell);
            if(goal != null) {
                const total = cost + OUT_Y + ((goal.vertical ? 1 : 0) === direction ? 0 : BEND_COST);
                if(total < endCost) {
                    endCost = total;
                    end = { state, port: goal };
                }
            }
            const column = cell % columns;
            const neighbours = [
                { cell: cell - 1, direction: 0, exists: column > 0 },
                { cell: cell + 1, direction: 0, exists: column < columns - 1 },
                { cell: cell - columns, direction: 1, exists: cell >= columns },
                { cell: cell + columns, direction: 1, exists: cell + columns < cellCount },
            ];
            for(const next of neighbours) {
                if(next.exists == false) {
                    continue;
                }
                const key = passageKey(cell, next.cell);
                const length = passageCost(key, cell, next.cell);
                if(length === Infinity) {
                    continue;
                }
                const nextCost = cost + length * (1 + CROWD_COST * (used.get(key) ?? 0)) + (next.direction === direction ? 0 : BEND_COST);
                const nextState = next.cell * 2 + next.direction;
                if(nextCost < (costs.get(nextState) ?? Infinity)) {
                    costs.set(nextState, nextCost);
                    cameFrom.set(nextState, state);
                    startedAt.delete(nextState);
                    open.push(nextCost, nextState);
                }
            }
        }
        if(end == null) {
            // a card dragged onto another can close every way out
            const middle = (card: Rect): Point => ({ x: card.x + card.w / 2, y: card.y + card.h / 2 });
            routes.push({ link, points: [middle(source), middle(target)] });
            continue;
        }

        const points: Point[] = [{ ...end.port.at }];
        let state = end.state;
        for(;;) {
            points.push(pointOf(Math.floor(state / 2)));
            const previous = cameFrom.get(state);
            if(previous == null || startedAt.has(state)) {
                break;
            }
            const key = passageKey(Math.floor(state / 2), Math.floor(previous / 2));
            used.set(key, (used.get(key) ?? 0) + 1);
            state = previous;
        }
        const start = startedAt.get(state)!;
        points.push({ ...start.at });
        points.reverse();
        // the grid line may lie a fraction off the card's middle
        const last = points.length - 1;
        if(start.vertical) points[0].x = points[1].x;
        else points[0].y = points[1].y;
        if(end.port.vertical) points[last].x = points[last - 1].x;
        else points[last].y = points[last - 1].y;
        routes.push({
            link,
            points: points.filter((point, index) => index === 0 || index === last
                || (points[index - 1].x === point.x && point.x === points[index + 1].x) == false
                && (points[index - 1].y === point.y && point.y === points[index + 1].y) == false),
        });
    }

    // (3) Side by side
    interface Segment { points: Point[]; index: number; vertical: boolean; at: number; from: number; to: number }
    const passages = new Map<string, Segment[]>();
    for(const { points } of routes) {
        for(let index = 0; index < points.length - 1; index++) {
            const a = points[index];
            const b = points[index + 1];
            const vertical = a.x === b.x;
            if(vertical == false && a.y !== b.y) {
                continue;
            }
            const segment: Segment = {
                points, index, vertical,
                at: vertical ? a.x : a.y,
                from: vertical ? Math.min(a.y, b.y) : Math.min(a.x, b.x),
                to: vertical ? Math.max(a.y, b.y) : Math.max(a.x, b.x),
            };
            const key = `${vertical}:${segment.at}`;
            passages.set(key, [...passages.get(key) ?? [], segment]);
        }
    }
    const spread = (group: Segment[]): void => {
        const laneEnds: number[] = [];
        const lanes = group.map((segment) => {
            let lane = laneEnds.findIndex((laneEnd) => laneEnd <= segment.from - CORNER_RADIUS);
            if(lane < 0) {
                lane = laneEnds.length;
            }
            laneEnds[lane] = segment.to;
            return lane;
        });
        if(laneEnds.length < 2) {
            return;
        }
        const { vertical, at } = group[0];
        // the ends reach a card on purpose; only the cards beside the line limit the room
        const from = Math.min(...group.map((segment) => segment.from)) + OUT_Y + 1;
        const to = Math.max(...group.map((segment) => segment.to)) - OUT_Y - 1;
        let width = MAX_SPREAD;
        for(const card of cards) {
            const along = vertical ? card.y : card.x;
            const alongEnd = along + (vertical ? card.h : card.w);
            if(along >= to || alongEnd <= from) {
                continue;
            }
            const side = vertical ? card.x : card.y;
            const sideEnd = side + (vertical ? card.w : card.h);
            width = Math.min(width, Math.max(4, 2 * (Math.min(Math.abs(at - side), Math.abs(at - sideEnd)) - 4)));
        }
        const gap = Math.min(LANE_GAP, width / (laneEnds.length - 1));
        group.forEach((segment, index) => {
            const moved = at + (lanes[index] - (laneEnds.length - 1) / 2) * gap;
            for(const point of [segment.points[segment.index], segment.points[segment.index + 1]]) {
                if(vertical) point.x = moved;
                else point.y = moved;
            }
        });
    };
    for(const segments of passages.values()) {
        segments.sort((a, b) => a.from - b.from || a.to - b.to);
        let group: Segment[] = [];
        let groupEnd = -Infinity;
        for(const segment of segments) {
            if(segment.from > groupEnd && group.length > 0) {
                spread(group);
                group = [];
            }
            groupEnd = group.length === 0 ? segment.to : Math.max(groupEnd, segment.to);
            group.push(segment);
        }
        spread(group);
    }

    // (4) Path and label
    const labels: Rect[] = [];
    const lines = new Map<string, RoutedLine>();
    for(const { link, points } of routes) {
        let label: Point | null = null;
        if(link.labelled) {
            const others = routes.filter((route) => route.points !== points).map((route) => route.points);
            label = labelPlace(points, [...cards, ...room.titles], labels, others);
            labels.push(labelRect(label));
        }
        lines.set(link.id, { points, path: roundedPath(points), label });
    }
    return lines;
}

function labelRect(middle: Point): Rect {
    return { x: middle.x - LABEL_SIZE.w / 2, y: middle.y - LABEL_SIZE.h / 2, ...LABEL_SIZE };
}

/** On the longest stretch where the label covers no card, title, other label or line, or covers the least. */
function labelPlace(points: Point[], covered: Rect[], labels: Rect[], otherLines: Point[][]): Point {
    let best = points[0];
    let bestCost = Infinity;
    for(let index = 0; index < points.length - 1; index++) {
        const a = points[index];
        const b = points[index + 1];
        const length = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
        // a label at the end of a stretch would hide the corner
        const clearance = a.x === b.x ? LABEL_SIZE.h : LABEL_SIZE.w / 2 + 12;
        for(const along of [0.5, 0.4, 0.6, 0.3, 0.7]) {
            const middle = { x: a.x + (b.x - a.x) * along, y: a.y + (b.y - a.y) * along };
            const rect = labelRect(middle);
            let cost = Math.abs(along - 0.5) * 60 - Math.min(length, 400) / 10;
            if(Math.min(along, 1 - along) * length < clearance) cost += 600;
            for(const line of otherLines) {
                if(line.some((point, at) => at > 0 && touches(rect, line[at - 1], point, 0))) cost += 300;
            }
            for(const other of covered) cost += overlapArea(rect, other);
            for(const other of labels) cost += overlapArea(rect, other) * 8;
            if(cost < bestCost) {
                bestCost = cost;
                best = middle;
            }
        }
    }
    return best;
}

function roundedPath(points: Point[]): string {
    let path = `M ${points[0].x} ${points[0].y}`;
    for(let index = 1; index < points.length - 1; index++) {
        const [before, corner, after] = [points[index - 1], points[index], points[index + 1]];
        const lengthIn = Math.hypot(before.x - corner.x, before.y - corner.y);
        const lengthOut = Math.hypot(after.x - corner.x, after.y - corner.y);
        const radius = Math.min(CORNER_RADIUS, lengthIn / 2, lengthOut / 2);
        if(radius < 0.5) {
            path += ` L ${corner.x} ${corner.y}`;
            continue;
        }
        const towards = (point: Point, length: number) =>
            `${corner.x + (point.x - corner.x) / length * radius} ${corner.y + (point.y - corner.y) / length * radius}`;
        path += ` L ${towards(before, lengthIn)} Q ${corner.x} ${corner.y} ${towards(after, lengthOut)}`;
    }
    const last = points[points.length - 1];
    return `${path} L ${last.x} ${last.y}`;
}

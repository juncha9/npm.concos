import { NO_INTERIOR, withInterior, type Interior } from "./interior.js";
import type { MessageSummary } from "../../_defs/types.js";
import { LOUNGE, STUDIO, variedLook, type OfficeLook } from "./looks.js";
import { blend, Model, type Point, type Vec3 } from "./model.js";
import { isPressed, Office, onScreen, PICKED_COLOR, PIXELS_PER_METRE, type Corner, type Seat } from "./office.js";
import { shortNames, UNNUMBERED_ROOM, type BoardCard, type OfficeAgent, type OfficeRoom, type OfficeState, type Report, type ReportDay } from "./office-data.js";
import { drawPerson, lookOf, PERSON_HEIGHT, type PersonLook, type PersonPose, type PersonState } from "./people.js";
import { OfficeRenderer } from "./renderer.js";
import type { Area } from "./room-plan.js";

export interface SceneData {
    agents: OfficeAgent[];
    rooms: OfficeRoom[];
    board: BoardCard[];
    messages: MessageSummary[];
}

export interface SceneReports {
    days: ReportDay[];
    unread: Report[];
}

export interface SceneHandlers {
    onSelectAgent: (agentId: string) => void;
    onSelectTask: (taskId: number) => void;
    onOpenCorner: (corner: Corner) => void;
    onPressFloor: () => void;
}

const STATE_LABELS: Record<OfficeState, string> = { working: "작업 중", waiting: "대기 중", blocked: "막힘" };
const STATE_DOTS: Record<OfficeState, string> = { working: "var(--accent)", waiting: "var(--warning)", blocked: "var(--danger)" };

const QUARTER_TURN = Math.PI / 2;
/** Metres per second. */
const WALK_SPEED = 2.8;
/** Radians per second. */
const TURN_SPEED = 9;
const HAND_HEIGHT = 1.3;
const MAIL_COLOR = "#3f5fe8";
/** Towards whoever looks at the screen. */
const TO_VIEWER = Math.PI / 4;
/** Between two pictures while everyone stays where they are. */
const QUIET_FRAME_MS = 90;
/** No sooner than this after the last picture: a fast screen asks for twice as many as movement needs. */
const LEAST_FRAME_MS = 12;
const MAX_ZOOM = 4;
const MIN_ZOOM = 0.2;
/** A small office is not made larger than this to fill the window. */
const MAX_FIT = 1.7;
/** Below it names shrink to their dot and room signs to their number. */
const FAR_ZOOM = 0.36;
/** Kept free below the office for the sign of the room in front. */
const SIGN_SPACE = 50;
const SIGN_GAP = 3;
/** From the edge of the window. */
const SIGN_MARGIN = 6;
/** Where else a sign may go: this much of its width to the side, and pixels up or down. */
const SIGN_ASIDE = [0, -0.25, 0.25, -0.5, 0.5, -0.75, 0.75, -1, 1];
const SIGN_STEP = 10;
const SIGN_STEPS = 12;
/** Rather this many pixels away than over someone. */
const COVERED_COST = 400;
/** Half of how wide someone is, in pixels when nothing is zoomed. */
const PERSON_HALF = 15;
const NARROW_WIDTH = 720;
/** The sign of a room is at most this much of the room's width, in pixels within these two. */
const SIGN_SHARE = 0.85;
const SHORTEST_SIGN = 84;
const LONGEST_SIGN = 150;
/** About how wide a sign is that is only a number. */
const SHORT_SIGN = 40;
/** Between the card of the opened room and the room. */
const CARD_GAP = 10;
/** How many of the 25 places looked at in a room one covered name counts as. */
const COVERED_NAME_COST = 5;
const NAME_HEIGHT = 18;
/** Seconds until the other rooms have lost their color. */
const FOCUS_SECONDS = 0.22;
/** Dots drawn for each one of the page: twice as many give smooth edges. */
const SHARPNESS = 2;
const MAX_DOTS = 6_000_000;
/** When this many moving pictures in a row take longer than this on average, fewer dots are drawn. */
const MEASURED_FRAMES = 20;
const SLOW_FRAME_MS = 34;
/** New messages shown at once; after a long pause the rest are left to the message list. */
const MESSAGES_AT_ONCE = 6;
const SAY_LENGTH = 64;

interface Bubble {
    element: HTMLElement;
    /** In seconds of the scene; null stays until taken away. */
    until: number | null;
    width: number;
    height: number;
}

interface Actor {
    info: OfficeAgent | null;
    look: PersonLook;
    at: Point;
    pose: PersonPose;
    yaw: number;
    /** It turns to this yaw. */
    goalYaw: number;
    /** Metres walked since it came. */
    walked: number;
    /** Where it gets up to from the seat it is on now; null on its feet. */
    up: Point | null;
    way: Point[] | null;
    onArrive: (() => void) | null;
    seat: Seat | null;
    /** Away from the seat for a moment: it goes back by itself. */
    errand: boolean;
    /** Color of the report in hand. */
    carry: string | null;
    say: Bubble | null;
    /** Its name over its head; null for me. */
    tag: HTMLElement | null;
    tagWidth: number | null;
}

interface Sign {
    element: HTMLElement;
    /** On screen when nothing is zoomed or moved. */
    at: Point;
    room: number | null;
    corner: Corner | null;
    /** As it is while nobody points at it; measured when null. */
    size: { w: number; h: number } | null;
    /** What a room sign was last written from. */
    written: string;
}

type Effect = { start: number; life: number; onEnd?: () => void } & (
    | { kind: "mail"; from: Actor; to: Actor }
    | { kind: "sheet" | "note"; from: Vec3; to: Vec3; color: string }
    | { kind: "bit"; from: Vec3; speed: Vec3; color: string }
);

/** On the page, in pixels. */
interface Rect {
    left: number;
    right: number;
    top: number;
    bottom: number;
}

interface Box extends Rect {
    kind: "sign" | "card" | "name" | "say";
}

/** How much of people a sign there covers, 1 for all of someone. */
function coverage(bodies: Rect[], sign: Rect): number {
    return bodies.reduce((sum, one) => {
        const across = Math.min(sign.right, one.right) - Math.max(sign.left, one.left);
        const down = Math.min(sign.bottom, one.bottom) - Math.max(sign.top, one.top);
        return across <= 0 || down <= 0 ? sum : sum + across * down / ((one.right - one.left) * (one.bottom - one.top));
    }, 0);
}

function clip(text: string): string {
    const line = text.replace(/\s+/g, " ").trim();
    return line.length > SAY_LENGTH ? `${line.slice(0, SAY_LENGTH - 1)}…` : line;
}

/** One more part of a sign. */
function addPart(to: HTMLElement, tag: "b" | "span" | "div", className: string, text = ""): HTMLElement {
    const part = document.createElement(tag);
    part.className = className;
    part.textContent = text;
    to.append(part);
    return part;
}

const mix = (from: number, to: number, amount: number) => from + (to - from) * amount;
const yawTo = (from: Point, to: Point) => Math.atan2(to[0] - from[0], to[1] - from[1]);
/** The shorter way round from one yaw to another. */
const turnTo = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

/** Draws the office on a canvas and keeps its people, signs and bubbles; React gives it data. */
export class OfficeScene {
    private office: Office;
    private rooms: OfficeRoom[] = [];
    private isNight = false;
    private interior = NO_INTERIOR;
    private look: OfficeLook;
    /** What the furniture was last drawn from; drawn again when it is something else. */
    private furnishedFrom = "";
    private sharpness = SHARPNESS;
    private measured = { frames: 0, milliseconds: 0 };
    private readonly actors = new Map<string, Actor>();
    private readonly me: Actor;
    private signs: Sign[] = [];
    /** Everything about the opened room. */
    private readonly card = document.createElement("div");
    private cardWritten = "";
    /** Where the card is: from which corner of the room, by how many pixels. */
    private cardPlace: { corner: Point; dx: number; dy: number; room: number; from: string; seen: string } | null = null;
    /** The room that keeps its color, and how far the others have lost theirs. */
    private focus: { area: Area; amount: number } | null = null;
    /** The room without a number is opened here: no task is picked for it. */
    private isUnnumberedOpen = false;
    /** Short names of the agents, by their name. */
    private names = new Map<string, string>();
    private effects: Effect[] = [];
    private timers: { at: number; run: () => void }[] = [];
    private reports: SceneReports = { days: [], unread: [] };
    /** Newest message seen; older ones that a cleared filter brings back are not shown again. */
    private lastMessage: number | null = null;
    /** Who sat in the room of a task that closed, by task. */
    private readonly formerCrews = new Map<number, string[]>();

    /** By room, how many notes its wall had at the last update. */
    private roomNotes = new Map<number, number>();
    /** Reports still on their way to the desk. */
    private readonly hiddenReports = new Set<string>();

    private time = 0;
    private view = { x: 0, y: 0, k: 1 };
    private size = { w: 0, h: 0 };
    private isMoved = false;
    private isStill = false;
    private selectedKey: string | null = null;
    private openCorner: Corner | null = null;
    private frameId = 0;
    private frameTimer = 0;
    private lastFrame = 0;
    private isDestroyed = false;
    private readonly pointers = new Map<number, { x: number; y: number }>();
    private press: { x: number; y: number; isDrag: boolean } | null = null;
    private readonly abort = new AbortController();
    private readonly resizeObserver: ResizeObserver;

    /** Null where the browser or the graphics card cannot draw it. */
    static create(canvas: HTMLCanvasElement, labels: HTMLElement, styles: Readonly<Record<string, string>>, handlers: SceneHandlers, seed: number): OfficeScene | null {
        const renderer = OfficeRenderer.create(canvas);
        return renderer == null ? null : new OfficeScene(renderer, canvas, labels, styles, handlers, seed);
    }

    private constructor(
        private readonly renderer: OfficeRenderer,
        private readonly canvas: HTMLCanvasElement,
        private readonly labels: HTMLElement,
        /** Class names of the labels put over the canvas. */
        private readonly styles: Readonly<Record<string, string>>,
        private readonly handlers: SceneHandlers,
        private seed: number,
    ) {
        this.office = new Office(seed);
        this.look = variedLook(STUDIO, seed);
        this.me = {
            info: null, look: { seed: 20, clothes: 4, hair: "#2b2430", skin: "#f6cfae", style: 0, wear: null },
            at: this.office.me.at, pose: this.office.me.pose, yaw: this.office.me.yaw, goalYaw: this.office.me.yaw, walked: 0, up: null, way: null, onArrive: null,
            seat: null, errand: false, carry: null, say: null, tag: null, tagWidth: null,
        };
        this.card.className = styles.room_card;
        this.card.hidden = true;
        labels.append(this.card);
        this.listen();
        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(canvas);
    }

    destroy(): void {
        this.isDestroyed = true;
        this.abort.abort();
        this.resizeObserver.disconnect();
        cancelAnimationFrame(this.frameId);
        window.clearTimeout(this.frameTimer);
        this.renderer.dispose();
        this.labels.replaceChildren();
    }

    // ---- data ----

    update(data: SceneData): void {
        const isFirst = this.lastMessage == null;
        const roomOfBefore = new Map([...this.actors].map(([id, actor]) => [id, actor.info?.room ?? null]));
        const notesBefore = this.roomNotes;
        for(const [room] of notesBefore) {
            if(data.rooms.some((one) => one.id === room) === false) {
                this.formerCrews.set(room, [...roomOfBefore].filter(([, at]) => at === room).map(([id]) => id));
            }
        }
        const takenFromBoard = new Set(this.office.board.map((card) => card.id));

        for(const [id, actor] of this.actors) {
            if(data.agents.some((agent) => agent.id === id) === false) {
                this.leaveSeat(actor);
                actor.say?.element.remove();
                actor.tag?.remove();
                this.effects = this.effects.filter((effect) => effect.kind !== "mail" || (effect.from !== actor && effect.to !== actor));
                this.actors.delete(id);
            }
        }
        const moving: Actor[] = [];
        for(const agent of data.agents) {
            const actor = this.actors.get(agent.id);
            if(actor == null) {
                moving.push(this.addActor(agent));
                continue;
            }
            const before = actor.info;
            actor.info = agent;
            if(before?.name !== agent.name || before.role !== agent.role) {
                actor.look = lookOf(agent.name, agent.role);
            }
            if(before?.state !== agent.state || before.room !== agent.room) {
                moving.push(actor);
            }
            if(before?.nextStep !== agent.nextStep && agent.nextStep !== "" && agent.state !== "blocked") {
                this.say(actor, agent.nextStep);
            }
            if(before?.blocker !== agent.blocker) {
                actor.say?.element.remove();
                actor.say = null;
            }
        }
        for(const actor of moving) {
            this.leaveSeat(actor);
        }

        this.office.board = data.board;
        this.roomNotes = new Map(data.rooms.map((room) => [room.id, room.notes]));
        this.rooms = data.rooms;
        if(isFirst || this.office.fits(data.rooms, this.countResting()) === false) {
            this.rebuild(data.rooms);
        }
        else {
            this.office.refresh(data.rooms);
        }
        for(const actor of this.actors.values()) {
            if(actor.seat == null) {
                this.takeSeat(actor, isFirst || this.isQuiet());
            }
            if(actor.info?.state === "blocked" && actor.say == null) {
                this.say(actor, actor.info.blocker, "stop", null);
            }
        }

        if(isFirst === false && this.isQuiet() === false) {
            for(const room of data.rooms) {
                if(notesBefore.has(room.id) === false && takenFromBoard.has(room.id)) {
                    const first = [...this.actors.values()].find((actor) => actor.info?.room === room.id);
                    if(first != null) {
                        this.addEffect({ kind: "sheet", from: this.office.boardSpot(), to: this.handsOf(first), color: this.accentOf(room.project), life: 1 });
                    }
                }
                else if(room.notes > (notesBefore.get(room.id) ?? room.notes)) {
                    this.pinNote(room.id);
                }
            }
        }
        this.showMessages(data.messages);
        this.writeLabels();
        this.invalidate();
    }

    setReports(reports: SceneReports): void {
        const before = this.reports;
        const isFirst = before.days.length === 0;
        this.reports = reports;
        this.office.days = reports.days;
        this.layReports();
        if(isFirst === false && this.isQuiet() === false) {
            const known = new Set(before.unread.map((report) => report.key));
            const arrived = reports.unread.filter((report) => known.has(report.key) === false);
            for(const report of arrived.slice(0, MESSAGES_AT_ONCE)) {
                this.bringReport(report);
            }
            const stillUnread = new Set(reports.unread.map((report) => report.key));
            for(const report of before.unread.filter((one) => stillUnread.has(one.key) === false).slice(0, MESSAGES_AT_ONCE)) {
                const day = reports.days.findIndex((one) => one.reports.some((candidate) => candidate.key === report.key));
                if(day >= 0) {
                    this.addEffect({ kind: "sheet", from: this.office.deskPile(), to: this.office.dayPile(day), color: this.accentOf(report.project), life: 0.9 });
                }
            }
        }
        this.writeLabels();
        this.invalidate();
    }

    /** One of those who finished a task carries the report to my desk. Until then it is not in the pile. */
    private bringReport(report: Report): void {
        const color = this.accentOf(report.project);
        const crew = (this.formerCrews.get(report.id) ?? []).map((id) => this.actors.get(id)).filter((actor) => actor != null);
        this.formerCrews.delete(report.id);
        for(const actor of crew) {
            this.celebrate(actor);
        }
        const lead = crew.find((actor) => actor.errand === false && actor.info?.state !== "blocked");
        if(lead == null) {
            return;
        }
        this.hiddenReports.add(report.key);
        this.layReports();
        lead.errand = true;
        lead.carry = color;
        this.say(lead, `#${report.id} 끝냈습니다`);
        this.walk(lead, this.office.handover, () => {
            lead.pose = "stand";
            lead.goalYaw = Math.PI;
            lead.carry = null;
            this.hiddenReports.delete(report.key);
            this.layReports();
            this.later(1, () => this.goBack(lead));
        });
    }

    private layReports(): void {
        this.office.unread = this.reports.unread.filter((report) => this.hiddenReports.has(report.key) === false);
    }

    private showMessages(messages: MessageSummary[]): void {
        const last = this.lastMessage;
        this.lastMessage = messages.reduce((newest, message) => Math.max(newest, message.id), last ?? 0);
        if(last == null || this.isQuiet()) {
            return;
        }
        const arrived = messages.filter((message) => message.id > last).sort((a, b) => a.id - b.id).slice(-MESSAGES_AT_ONCE);
        arrived.forEach((message, index) => this.later(index * 0.5, () => this.showMessage(message)));
    }

    private showMessage(message: MessageSummary): void {
        const actors = [...this.actors.values()];
        const from = (message.from_id != null ? this.actors.get(message.from_id) : undefined)
            ?? actors.find((actor) => actor.info?.name === message.from_name)
            ?? (message.from_human === true ? this.me : undefined);
        if(message.posted === true) {
            if(from != null) {
                this.say(from, message.text, "ask");
            }
            return;
        }
        const ids = message.to_ids ?? (message.to_agent_id != null ? [message.to_agent_id] : []);
        const names = new Set([message.to_name, ...(message.recipients ?? []).map((recipient) => recipient.name)]);
        const to = actors.filter((actor) => ids.includes(actor.info?.id ?? "") || names.has(actor.info?.name));
        if(to.length === 0 && message.to_human === true) {
            to.push(this.me);
        }
        if(from == null || to.length === 0) {
            return;
        }
        if(message.kind === "question" && to.length === 1 && to[0] !== this.me && from !== this.me && this.isFreeToWalk(from)) {
            this.visit(from, to[0], message.text);
            return;
        }
        for(const receiver of to) {
            if(receiver !== from) {
                this.addEffect({ kind: "mail", from, to: receiver, life: 1.5, onEnd: () => this.say(receiver === this.me ? from : receiver, receiver === this.me ? message.text : `✉ ${message.text}`) });
            }
        }
    }

    private isFreeToWalk(actor: Actor): boolean {
        return actor.errand === false && actor.way == null && actor.info?.state !== "blocked";
    }

    /** Walks over to ask, and back. */
    private visit(from: Actor, to: Actor, question: string): void {
        from.errand = true;
        this.walk(from, this.office.beside(to.at), () => {
            from.pose = "stand";
            from.goalYaw = yawTo(from.at, to.at);
            this.say(from, question, "ask", 4);
            this.later(4.2, () => this.goBack(from));
        });
    }

    private pinNote(room: number): void {
        const author = [...this.actors.values()].find((actor) => actor.info?.room === room && actor.info.state === "working")
            ?? [...this.actors.values()].find((actor) => actor.info?.room === room);
        const spot = this.office.newestNote(room);
        if(author == null || spot == null) {
            return;
        }
        this.addEffect({ kind: "note", from: this.handsOf(author), to: spot.at, color: spot.color, life: 1.3 });
    }

    private celebrate(actor: Actor): void {
        for(let i = 0; i < 26; i++) {
            const color = ["#ffce45", "#ff6b6b", "#5bb5ff", "#7bd88f", "#c58bff"][i % 5];
            const speed: Vec3 = [(Math.random() - 0.5) * 2.4, 2.2 + Math.random() * 2, (Math.random() - 0.5) * 2.4];
            this.addEffect({ kind: "bit", from: this.handsOf(actor), speed, color, life: 1.3 });
        }
    }

    private handsOf({ at }: Actor): Vec3 {
        return [at[0], HAND_HEIGHT, at[1]];
    }

    private accentOf(project: string): string {
        return this.look.accents[this.office.projectColor(project) % this.look.accents.length];
    }

    // ---- people ----

    private addActor(info: OfficeAgent): Actor {
        const tag = this.label("button", this.styles.name);
        const text = document.createElement("span");
        text.className = this.styles.name_text;
        tag.append(text);
        tag.addEventListener("click", () => this.handlers.onSelectAgent(info.id));
        const actor: Actor = {
            info, look: lookOf(info.name, info.role), at: this.office.entrance, pose: "stand", yaw: -QUARTER_TURN, goalYaw: -QUARTER_TURN, walked: 0, up: null, way: null, onArrive: null,
            seat: null, errand: false, carry: null, say: null, tag, tagWidth: null,
        };
        this.actors.set(info.id, actor);
        return actor;
    }

    private leaveSeat(actor: Actor): void {
        if(actor.seat != null) {
            actor.seat.by = null;
            actor.seat.busy = false;
            actor.seat = null;
        }
    }

    /** Gives an agent a place for its state; it walks there unless `jump`. */
    private takeSeat(actor: Actor, jump: boolean): void {
        if(actor.info == null) {
            return;
        }
        const seats = this.office.seats(actor.info.state, actor.info.room);
        const seat = seats.find((one) => one.by == null) ?? seats[0];
        seat.by = actor.info.id;
        actor.seat = seat;
        if(jump) {
            actor.at = seat.at;
            actor.way = null;
            actor.onArrive = null;
            actor.errand = false;
            actor.carry = null;
            this.sit(actor);
            actor.yaw = actor.goalYaw;
            return;
        }
        if(actor.errand === false) {
            this.goBack(actor);
        }
    }

    private sit(actor: Actor): void {
        if(actor.seat != null) {
            actor.pose = actor.seat.pose;
            actor.goalYaw = actor.seat.yaw;
            actor.up = actor.seat.out;
            actor.seat.busy = actor.info?.state === "working" && actor.seat.pose === "desk";
        }
    }

    private goBack(actor: Actor): void {
        actor.errand = false;
        if(actor.seat != null) {
            this.walk(actor, actor.seat.out, () => this.sit(actor));
            actor.way?.push(actor.seat.at);
        }
    }

    private walk(actor: Actor, to: Point, onArrive: () => void): void {
        if(actor.seat != null) {
            actor.seat.busy = false;
        }
        actor.way = actor.up == null ? this.office.route(actor.at, to) : [actor.up, ...this.office.route(actor.up, to)];
        actor.up = null;
        actor.onArrive = onArrive;
    }

    private move(actor: Actor, seconds: number): void {
        let left = WALK_SPEED * seconds;
        while(actor.way != null && left > 0) {
            const next = actor.way[0];
            const far = Math.hypot(next[0] - actor.at[0], next[1] - actor.at[1]);
            if(far > 0.01) {
                actor.goalYaw = yawTo(actor.at, next);
            }
            actor.walked += Math.min(far, left);
            if(far > left) {
                actor.at = [mix(actor.at[0], next[0], left / far), mix(actor.at[1], next[1], left / far)];
                break;
            }
            actor.at = next;
            left -= far;
            actor.way.shift();
            if(actor.way.length === 0) {
                actor.way = null;
                const arrive = actor.onArrive;
                actor.onArrive = null;
                arrive?.();
            }
        }
        const turn = turnTo(actor.yaw, actor.goalYaw);
        const most = TURN_SPEED * seconds;
        actor.yaw += Math.max(-most, Math.min(most, turn));
    }

    /** `seconds` null: until it is taken away. Nothing passing is said while nothing moves. */
    private say(actor: Actor, text: string, kind: "plain" | "ask" | "stop" = "plain", seconds: number | null = 3.6): void {
        if(text.trim() === "" || (seconds != null && (this.isQuiet() || actor.say?.until === null))) {
            return;
        }
        actor.say?.element.remove();
        const tone = { plain: "", ask: this.styles.say_ask, stop: this.styles.say_stop }[kind];
        const element = this.label("div", `${this.styles.say} ${tone}`);
        element.textContent = clip(text);
        actor.say = { element, until: seconds == null ? null : this.time + seconds, width: element.offsetWidth, height: element.offsetHeight };
    }

    // ---- floor and labels ----

    private rebuild(rooms: OfficeRoom[]): void {
        const held = new Map([...this.actors.values()].filter((actor) => actor.seat != null).map((actor) => [actor, actor.seat as Seat]));
        this.office.build(rooms, this.actors.size, this.countResting());
        for(const [actor, seat] of held) {
            const info = actor.info;
            const same = info == null ? undefined : this.office.seats(info.state, info.room).find((one) => one.by == null && one.at[0] === seat.at[0] && one.at[1] === seat.at[1]);
            actor.seat = same ?? null;
            if(same != null && info != null) {
                same.by = info.id;
                same.busy = seat.busy;
            }
        }
        this.furnishedFrom = "";
        for(const sign of this.signs) {
            sign.element.remove();
        }
        this.cardPlace = null;
        this.signs = [
            ...this.office.roomSigns().map(({ id, color, at }) => this.addRoomSign(id, color, at)),
            ...this.office.cornerSigns().map(({ corner, at }) => this.addCornerSign(corner, at)),
        ];
        if(this.isMoved === false) {
            this.fitView();
        }
    }

    private label(tag: "div" | "button", className: string): HTMLElement {
        const element = document.createElement(tag);
        element.className = className;
        if(element instanceof HTMLButtonElement) {
            element.type = "button";
        }
        this.labels.append(element);
        return element;
    }

    /** The number and the title of a room in one line. */
    private addRoomSign(room: number, color: number, at: Point): Sign {
        const element = this.label("button", `${this.styles.sign} ${this.styles.room_sign}`);
        element.addEventListener("click", () => this.pressRoom(room));
        element.style.setProperty("--room", this.look.accents[color % this.look.accents.length]);
        return { element, at, room, corner: null, size: null, written: "" };
    }

    private writeRoomSign(sign: Sign): void {
        const room = this.rooms.find((one) => one.id === sign.room);
        if(room == null) {
            return;
        }
        const { element } = sign;
        const crew = this.crewOf(room.id).map(({ name, state }) => `${name} ${STATE_LABELS[state]}`).join(", ");
        element.setAttribute("aria-label", `${room.id === UNNUMBERED_ROOM ? "" : `#${room.id} `}${room.title}, ${crew}`);
        element.setAttribute("aria-pressed", String(this.focusedRoom() === room.id));
        if(sign.written === room.title) {
            return;
        }
        sign.written = room.title;
        sign.size = null;
        element.title = room.title;
        element.replaceChildren();
        if(room.id === UNNUMBERED_ROOM) {
            addPart(element, "b", this.styles.sign_number, room.title);
            return;
        }
        addPart(element, "b", this.styles.sign_number, `#${room.id}`);
        addPart(element, "span", this.styles.sign_title, room.title);
    }

    private crewOf(room: number): OfficeAgent[] {
        return [...this.actors.values()].flatMap(({ info }) => info != null && info.room === room ? [info] : []);
    }

    /** The task, and what each of the crew is at. */
    private writeCard(): void {
        const id = this.focusedRoom();
        const room = this.rooms.find((one) => one.id === id);
        this.card.hidden = room == null;
        if(room == null) {
            return;
        }
        const { card, styles } = this;
        const color = this.office.roomSigns().find((one) => one.id === room.id)?.color ?? 0;
        card.style.setProperty("--room", this.look.accents[color % this.look.accents.length]);
        const crew = this.crewOf(room.id);
        const written = JSON.stringify([room, crew]);
        if(written === this.cardWritten) {
            return;
        }
        this.cardWritten = written;
        card.replaceChildren();
        if(room.id !== UNNUMBERED_ROOM) {
            const head = addPart(card, "div", styles.card_head);
            addPart(head, "b", styles.sign_number, `#${room.id}`);
            addPart(head, "span", styles.card_note, room.notes > 0 ? `${room.project} · 한 일 ${room.notes}` : room.project);
        }
        addPart(card, "b", styles.card_title, room.title);
        for(const { name, state, blocker, nextStep } of crew) {
            const row = addPart(card, "div", styles.card_row);
            row.style.setProperty("--dot", STATE_DOTS[state]);
            addPart(row, "b", styles.card_name, this.names.get(name) ?? name);
            addPart(row, "span", styles.card_note, STATE_LABELS[state]);
            const doing = state === "blocked" ? blocker : nextStep;
            if(doing !== "") {
                addPart(row, "span", styles.card_doing, doing);
            }
        }
    }

    private addCornerSign(corner: Corner, at: Point): Sign {
        const element = this.label("button", `${this.styles.sign} ${this.styles.corner_sign}`);
        element.dataset.officeCorner = corner;
        element.addEventListener("click", () => this.handlers.onOpenCorner(corner));
        return { element, at, room: null, corner, size: null, written: "" };
    }

    private writeLabels(): void {
        const today = this.reports.days[this.reports.days.length - 1]?.reports.length ?? 0;
        const cornerText: Record<Corner, string> = {
            reports: `읽을 보고서 ${this.reports.unread.length}`,
            week: `끝낸 작업 오늘 ${today}`,
            board: `게시판 ${this.office.board.length}`,
        };
        this.names = shortNames([...this.actors.values()].flatMap(({ info }) => info == null ? [] : [info.name]));
        for(const sign of this.signs) {
            if(sign.corner == null) {
                this.writeRoomSign(sign);
            }
            else if(sign.element.textContent !== cornerText[sign.corner]) {
                sign.element.textContent = cornerText[sign.corner];
                sign.size = null;
            }
            if(sign.corner != null) {
                sign.element.setAttribute("aria-pressed", String(sign.corner === this.openCorner));
            }
        }
        this.writeCard();
        for(const actor of this.actors.values()) {
            const { info, tag } = actor;
            if(info == null || tag == null) {
                continue;
            }
            const text = tag.firstElementChild;
            const name = this.names.get(info.name) ?? info.name;
            if(text != null && text.textContent !== name) {
                text.textContent = name;
                actor.tagWidth = null;
            }
            const task = info.room != null && info.room !== UNNUMBERED_ROOM ? `, 작업 #${info.room}` : "";
            tag.title = `${info.name} · ${STATE_LABELS[info.state]}`;
            tag.setAttribute("aria-label", `${info.name}, ${STATE_LABELS[info.state]}${task}`);
            tag.setAttribute("aria-pressed", String(this.selectedKey === `a:${info.id}`));
            tag.style.setProperty("--dot", STATE_DOTS[info.state]);
        }
    }

    /** The room that is opened, if it stands. */
    private focusedRoom(): number | null {
        const room = this.selectedKey?.startsWith("t:") === true ? Number(this.selectedKey.slice(2)) : this.isUnnumberedOpen ? UNNUMBERED_ROOM : null;
        return this.rooms.some(({ id }) => id === room) ? room : null;
    }

    /** Opens a room, or closes the one that is open. */
    private pressRoom(room: number): void {
        const isOpen = this.focusedRoom() === room;
        if(isOpen === false && room !== UNNUMBERED_ROOM) {
            this.handlers.onSelectTask(room);
            return;
        }
        this.pressFloor();
        this.isUnnumberedOpen = isOpen === false;
        this.writeLabels();
        this.invalidate();
    }

    private pressFloor(): void {
        this.isUnnumberedOpen = false;
        this.handlers.onPressFloor();
        this.writeLabels();
        this.invalidate();
    }

    setSelection(selectedKey: string | null, openCorner: Corner | null): void {
        this.selectedKey = selectedKey;
        this.openCorner = openCorner;
        this.isUnnumberedOpen &&= selectedKey == null;
        this.writeLabels();
        this.invalidate();
    }

    setNight(isNight: boolean): void {
        this.isNight = isNight;
        this.look = withInterior(variedLook(isNight ? LOUNGE : STUDIO, this.seed), this.interior, isNight);
        for(const { id, color } of this.office.roomSigns()) {
            this.signs.find((sign) => sign.room === id)?.element.style.setProperty("--room", this.look.accents[color % this.look.accents.length]);
        }
        this.writeCard();
        this.invalidate();
    }

    /** Draws the office with what was picked; the rest stays as its seed has it. */
    setInterior(interior: Interior): void {
        this.interior = interior;
        this.setNight(this.isNight);
    }

    /** Another office: everyone goes from where they are to their place in it. */
    setSeed(seed: number): void {
        if(seed === this.seed) {
            return;
        }
        this.finishMoves();
        const before = this.office;
        this.seed = seed;
        this.office = new Office(seed);
        this.office.board = before.board;
        this.office.days = before.days;
        this.layReports();
        this.me.at = this.office.me.at;
        for(const actor of this.actors.values()) {
            this.leaveSeat(actor);
            actor.up = null;
            actor.pose = "stand";
        }
        this.isMoved = false;
        this.rebuild(this.rooms);
        for(const actor of this.actors.values()) {
            if(this.office.isOpen(actor.at) === false) {
                actor.at = this.office.entrance;
            }
            this.takeSeat(actor, this.isQuiet());
        }
        this.setNight(this.isNight);
        this.writeLabels();
    }

    /** Agents without a task, who rest in the common room. */
    private countResting(): number {
        return [...this.actors.values()].filter(({ info }) => info != null && info.room == null && info.state !== "blocked").length;
    }

    /** Still: everyone is at once where they go, and the picture changes only with the data. */
    setStill(isStill: boolean): void {
        this.isStill = isStill;
        if(isStill) {
            this.finishMoves();
        }
        this.invalidate();
    }

    private isQuiet(): boolean {
        return this.isStill || document.hidden;
    }

    private finishMoves(): void {
        this.effects = [];
        this.timers = [];
        this.hiddenReports.clear();
        this.layReports();
        for(const actor of this.actors.values()) {
            actor.errand = false;
            actor.carry = null;
            actor.way = null;
            actor.onArrive = null;
            if(actor.seat != null) {
                actor.at = actor.seat.at;
                this.sit(actor);
                actor.yaw = actor.goalYaw;
            }
            if(actor.say?.until != null) {
                actor.say.element.remove();
                actor.say = null;
            }
        }
    }

    // ---- view ----

    fitView(): void {
        const area = this.office.bounds();
        const isNarrow = this.size.w < NARROW_WIDTH;
        let k = Math.min(MAX_FIT, this.size.w / area.w, (this.size.h - SIGN_SPACE) / area.h);
        if(isNarrow) {
            k = Math.max(k, 0.62);
        }
        this.view = {
            k: Math.max(MIN_ZOOM, k),
            // a narrow window starts at the common room instead of showing everything too small
            x: isNarrow ? this.size.w / 2 - onScreen([this.office.deskX - 1, 6])[0] * k : (this.size.w - area.w * k) / 2 - area.x * k,
            y: Math.max(0, (this.size.h - SIGN_SPACE - area.h * k) / 2) - area.y * k,
        };
        this.isMoved = false;
        this.invalidate();
    }

    zoomBy(factor: number, x = this.size.w / 2, y = this.size.h / 2): void {
        const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.view.k * factor));
        const ratio = k / this.view.k;
        this.view = { k, x: x - (x - this.view.x) * ratio, y: y - (y - this.view.y) * ratio };
        this.isMoved = true;
        this.invalidate();
    }

    /** Keeps part of the office on screen however far it is dragged. */
    private panBy(dx: number, dy: number): void {
        const area = this.office.bounds();
        const keep = 80;
        const { k } = this.view;
        this.view.x = Math.min(this.size.w - keep - area.x * k, Math.max(keep - (area.x + area.w) * k, this.view.x + dx));
        this.view.y = Math.min(this.size.h - keep - area.y * k, Math.max(keep - (area.y + area.h) * k, this.view.y + dy));
        this.isMoved = true;
        this.invalidate();
    }

    private resize(): void {
        this.size = { w: this.canvas.clientWidth, h: this.canvas.clientHeight };
        if(this.size.w === 0 || this.size.h === 0) {
            return;
        }
        this.setDots();
        if(this.isMoved === false) {
            this.fitView();
        }
        // at once: a canvas is empty after its size has changed
        this.paint();
    }

    private setDots(): void {
        const { w, h } = this.size;
        const scale = Math.max(1, Math.min(this.sharpness, Math.sqrt(MAX_DOTS / (w * h))));
        this.renderer.resize(w * scale, h * scale);
    }

    private listen(): void {
        const { canvas } = this;
        const options = { signal: this.abort.signal };
        canvas.addEventListener("pointerdown", (event) => {
            this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
            this.press = { x: event.clientX, y: event.clientY, isDrag: this.pointers.size > 1 };
            canvas.setPointerCapture(event.pointerId);
        }, options);
        canvas.addEventListener("pointermove", (event) => {
            const before = this.pointers.get(event.pointerId);
            if(before == null) {
                canvas.style.cursor = this.pick(event) == null ? "" : "pointer";
                return;
            }
            if(this.press != null && this.press.isDrag === false && Math.hypot(event.clientX - this.press.x, event.clientY - this.press.y) < 5) {
                return;
            }
            if(this.press != null) {
                this.press.isDrag = true;
            }
            canvas.style.cursor = "grabbing";
            const other = [...this.pointers].find(([id]) => id !== event.pointerId)?.[1];
            if(other != null) {
                const area = canvas.getBoundingClientRect();
                const spread = Math.hypot(event.clientX - other.x, event.clientY - other.y) / Math.max(1, Math.hypot(before.x - other.x, before.y - other.y));
                this.zoomBy(spread, (event.clientX + other.x) / 2 - area.left, (event.clientY + other.y) / 2 - area.top);
            }
            else {
                this.panBy(event.clientX - before.x, event.clientY - before.y);
            }
            this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        }, options);
        const release = (event: PointerEvent) => {
            const isPress = event.type === "pointerup" && this.press?.isDrag === false;
            this.pointers.delete(event.pointerId);
            canvas.style.cursor = "";
            if(isPress) {
                this.press = null;
                (this.pick(event) ?? (() => this.pressFloor()))();
            }
        };
        canvas.addEventListener("pointerup", release, options);
        canvas.addEventListener("pointercancel", release, options);
        canvas.addEventListener("wheel", (event) => {
            event.preventDefault();
            const area = canvas.getBoundingClientRect();
            this.zoomBy(event.deltaY < 0 ? 1.12 : 0.9, event.clientX - area.left, event.clientY - area.top);
        }, { ...options, passive: false });
        document.addEventListener("visibilitychange", () => {
            if(document.hidden) {
                this.finishMoves();
            }
            this.invalidate();
        }, options);
    }

    /** What pressing there does, or null over the bare floor. */
    private pick(event: PointerEvent): (() => void) | null {
        const area = this.canvas.getBoundingClientRect();
        const x = (event.clientX - area.left - this.view.x) / this.view.k;
        const y = (event.clientY - area.top - this.view.y) / this.view.k;
        const near = [...this.actors.values()].filter((actor) => {
            const [atX, atZ] = actor.at;
            return isPressed([x, y], { x0: atX - 0.32, z0: atZ - 0.32, x1: atX + 0.32, z1: atZ + 0.32, low: 0, high: this.heightOf(actor) });
        }).sort((a, b) => b.at[0] + b.at[1] - a.at[0] - a.at[1])[0];
        const agentId = near?.info?.id;
        if(agentId != null) {
            return () => this.handlers.onSelectAgent(agentId);
        }
        const hit = this.office.hit(x, y);
        if(hit == null) {
            return null;
        }
        if("corner" in hit) {
            return () => this.handlers.onOpenCorner(hit.corner);
        }
        return () => this.pressRoom(hit.room);
    }

    // ---- time ----

    private later(seconds: number, run: () => void): void {
        this.timers.push({ at: this.time + seconds, run });
    }

    private addEffect(effect: Omit<Extract<Effect, { kind: "mail" }>, "start"> | Omit<Extract<Effect, { kind: "sheet" | "note" }>, "start"> | Omit<Extract<Effect, { kind: "bit" }>, "start">): void {
        this.effects.push({ ...effect, start: this.time } as Effect);
    }

    private isBusy(): boolean {
        return this.effects.length > 0 || this.timers.length > 0 || this.pointers.size > 0 || this.isFocusing()
            || [...this.actors.values()].some((actor) => actor.way != null || Math.abs(turnTo(actor.yaw, actor.goalYaw)) > 0.01);
    }

    private isFocusing(): boolean {
        return this.focus != null && this.focus.amount !== (this.focusedRoom() == null ? 0 : 1);
    }

    private moveFocus(seconds: number): void {
        const room = this.focusedRoom();
        const area = this.office.roomAreas().find(({ id }) => id === room)?.area;
        if(area != null) {
            this.focus = { area, amount: this.isStill ? 1 : Math.min(1, (this.focus?.amount ?? 0) + seconds / FOCUS_SECONDS) };
        }
        else if(this.focus != null) {
            const amount = this.isStill ? 0 : this.focus.amount - seconds / FOCUS_SECONDS;
            this.focus = amount <= 0 ? null : { ...this.focus, amount };
        }
    }

    /** Draws the next picture soon: at once after a change, slowly while only hands and plants move. */
    private invalidate(): void {
        if(this.isDestroyed || document.hidden || this.size.w === 0) {
            return;
        }
        window.clearTimeout(this.frameTimer);
        if(this.frameId === 0) {
            this.frameId = requestAnimationFrame((stamp) => this.frame(stamp));
        }
    }

    private frame(stamp: number): void {
        this.frameId = 0;
        if(this.isDestroyed || document.hidden) {
            return;
        }
        if(stamp - this.lastFrame < LEAST_FRAME_MS) {
            this.invalidate();
            return;
        }
        if(this.isStill === false) {
            this.tick(Math.min(0.1, (stamp - this.lastFrame) / 1000));
        }
        const milliseconds = stamp - this.lastFrame;
        this.lastFrame = stamp;
        this.moveFocus(Math.min(0.1, milliseconds / 1000));
        this.paint();
        if(this.isBusy()) {
            this.measure(milliseconds);
            this.invalidate();
        }
        else if(this.isStill === false) {
            this.measured = { frames: 0, milliseconds: 0 };
            this.frameTimer = window.setTimeout(() => this.invalidate(), QUIET_FRAME_MS);
        }
    }

    /** Draws fewer dots from now on where the graphics card does not keep up. */
    private measure(milliseconds: number): void {
        // the first picture after a quiet while has waited for its turn
        if(this.sharpness === 1 || milliseconds > QUIET_FRAME_MS * 4) {
            return;
        }
        this.measured.frames += 1;
        this.measured.milliseconds += milliseconds;
        if(this.measured.frames < MEASURED_FRAMES) {
            return;
        }
        if(this.measured.milliseconds / this.measured.frames > SLOW_FRAME_MS) {
            this.sharpness = Math.max(1, this.sharpness - 0.5);
            this.setDots();
            this.invalidate();
        }
        this.measured = { frames: 0, milliseconds: 0 };
    }

    private tick(seconds: number): void {
        this.time += seconds;
        const due = this.timers.filter((timer) => timer.at <= this.time);
        this.timers = this.timers.filter((timer) => timer.at > this.time);
        for(const timer of due) {
            timer.run();
        }
        const over = this.effects.filter((effect) => this.time - effect.start >= effect.life);
        this.effects = this.effects.filter((effect) => this.time - effect.start < effect.life);
        for(const effect of over) {
            effect.onEnd?.();
        }
        for(const actor of this.actors.values()) {
            this.move(actor, seconds);
        }
    }

    // ---- picture ----

    private paint(): void {
        const { office, look, view, size } = this;
        if(this.size.w === 0) {
            return;
        }
        this.furnish();
        const model = new Model();
        office.drawLive(model, this.focusedRoom(), look);
        for(const actor of [...this.actors.values(), this.me]) {
            if(actor.info != null && this.selectedKey === `a:${actor.info.id}`) {
                model.spot(...actor.at).box(0, 0.08, 0, 1, 0.02, 1, PICKED_COLOR, { round: 0.5, roundY: 0.01, glow: 1.3 });
            }
            drawPerson(model, look, actor.look, this.stateOf(actor));
        }
        for(const effect of this.effects) {
            this.drawEffect(model, effect);
        }
        this.renderer.setMoving(model);
        const metre = view.k * PIXELS_PER_METRE;
        this.renderer.draw({
            centerX: (size.w / 2 - view.x) / metre, centerY: (view.y - size.h / 2) / metre,
            halfWidth: size.w / 2 / metre, halfHeight: size.h / 2 / metre,
        }, look, { width: office.width, depth: office.depth }, this.focus);
        this.placeLabels();
    }

    /** Draws the furniture again when a seat, a board, the shelf or my desk has changed, or the theme. */
    private furnish(): void {
        const { office, look } = this;
        const from = JSON.stringify([
            this.isNight, this.interior, office.takenSeats(), [...this.roomNotes], office.board.map((card) => card.project), office.unread.map((report) => report.project),
            office.days.map((day) => day.reports.map((report) => [report.project, report.unread])),
        ]);
        if(from !== this.furnishedFrom) {
            this.furnishedFrom = from;
            this.renderer.setStill(office.furnish(look));
        }
    }

    private stateOf(actor: Actor): PersonState {
        const isOnBreak = actor.way == null && actor.errand === false && actor.pose === "sit" && actor.info?.room == null;
        const cup: PersonState["carry"] = isOnBreak && actor.look.seed % 2 === 0
            ? { kind: "cup", color: this.look.accents[actor.look.seed % this.look.accents.length] } : null;
        return {
            at: actor.at, yaw: actor.yaw, pose: actor.pose, lift: this.liftOf(actor), walked: actor.way == null ? null : actor.walked,
            time: this.isStill ? 0.5 : this.time, carry: actor.carry == null ? cup : { kind: "report", color: actor.carry },
        };
    }

    private liftOf(actor: Actor): number {
        return actor.up == null ? 0 : actor.seat?.lift ?? 0;
    }

    private heightOf(actor: Actor): number {
        return PERSON_HEIGHT + this.liftOf(actor);
    }

    private drawEffect(model: Model, effect: Effect): void {
        const seconds = this.time - effect.start;
        const age = seconds / effect.life;
        if(effect.kind === "bit") {
            const [x, y, z] = effect.from;
            const [speedX, speedY, speedZ] = effect.speed;
            const height = Math.max(0.06, y + speedY * seconds - 4.5 * seconds * seconds);
            model.spot(x + speedX * seconds, z + speedZ * seconds, seconds * 7 + speedX).box(0, height, 0, 0.11, 0.07, 0.015, effect.color, { round: 0.005, pitch: seconds * 9, glow: 0.5 });
            return;
        }
        const from = effect.kind === "mail" ? this.handsOf(effect.from) : effect.from;
        const to = effect.kind === "mail" ? this.handsOf(effect.to) : effect.to;
        const t = age * age * (3 - 2 * age);
        const arc = effect.kind === "mail" ? Math.min(2.6, Math.hypot(to[0] - from[0], to[2] - from[2]) * 0.25 + 0.7) : 1.2;
        const height = mix(from[1], to[1], t) + Math.sin(age * Math.PI) * arc;
        const spot = model.spot(mix(from[0], to[0], t), mix(from[2], to[2], t), TO_VIEWER + Math.sin(age * 9) * 0.25);
        if(effect.kind === "mail") {
            spot.box(0, height, 0, 0.6, 0.4, 0.03, "#ffffff", { round: 0.03, glow: 0.35 });
            spot.box(0, height + 0.2, 0.012, 0.56, 0.17, 0.03, blend(MAIL_COLOR, "#ffffff", 0.45), { round: 0.03, glow: 0.35 });
            spot.box(0, height + 0.14, 0.02, 0.12, 0.12, 0.03, MAIL_COLOR, { round: 0.05, glow: 0.6 });
        }
        else if(effect.kind === "sheet") {
            spot.box(0, height, 0, 0.42, 0.54, 0.02, "#ffffff", { round: 0.02, glow: 0.35 });
            spot.box(0, height + 0.38, 0.008, 0.42, 0.16, 0.02, effect.color, { round: 0.02, glow: 0.35 });
            for(const line of [0.1, 0.19, 0.28]) {
                spot.box(0, height + line, 0.008, 0.3, 0.03, 0.02, "#b9bfcc", { round: 0.005 });
            }
        }
        else {
            spot.box(0, height, 0, 0.26, 0.26, 0.02, effect.color, { round: 0.01, glow: 0.4 });
        }
    }

    /** Signs first, then the names in the opened room and its card, then whoever speaks; the other names move up out of the way. */
    private placeLabels(): void {
        const { view, labels, styles } = this;
        const isFar = view.k < FAR_ZOOM;
        const focused = this.focusedRoom();
        labels.classList.toggle(styles.focused, focused != null);
        if(labels.classList.contains(styles.far) !== isFar) {
            labels.classList.toggle(styles.far, isFar);
            for(const one of this.actors.values()) {
                one.tagWidth = null;
            }
        }
        const taken: Box[] = [];
        // from the front to the back: where two would meet, the one behind is its number
        for(const sign of this.signs.filter(({ room }) => room != null).sort((a, b) => b.at[1] - a.at[1])) {
            sign.element.classList.toggle(styles.in_focus, sign.room === focused);
            this.placeRoomSign(sign, taken, isFar);
        }
        const people = [...this.actors.values(), this.me]
            .map((actor) => ({ actor, head: onScreen(actor.at, this.heightOf(actor) + 0.08), isInFocus: focused != null && actor.info?.room === focused }))
            .sort((a, b) => Number(b.isInFocus) - Number(a.isInFocus) || Number(b.actor.say != null) - Number(a.actor.say != null) || b.head[1] - a.head[1]);
        const crew = people.filter(({ isInFocus }) => isInFocus);
        const signCount = taken.length;
        for(const { actor, head } of crew) {
            this.placeName(actor, head, true, taken);
        }
        this.placeCard(focused, taken, taken.slice(signCount));
        const bodies = [...this.actors.values(), this.me].filter(({ way }) => way == null).map((actor) => {
            const [x, top] = onScreen(actor.at, this.heightOf(actor));
            const [, bottom] = onScreen(actor.at);
            return { left: (x - PERSON_HALF) * view.k + view.x, right: (x + PERSON_HALF) * view.k + view.x, top: top * view.k + view.y, bottom: bottom * view.k + view.y };
        });
        for(const sign of this.signs.filter(({ corner }) => corner != null)) {
            this.placeCornerSign(sign, taken, bodies);
        }
        for(const { actor, head } of people.slice(crew.length)) {
            this.placeName(actor, head, false, taken);
        }
    }

    /** Over the head, or above what is there already. Under the card of the opened room a name stays where it is. */
    private placeName(actor: Actor, head: Point, isInFocus: boolean, taken: Box[]): void {
        const { view, size, styles } = this;
        const left = head[0] * view.k + view.x;
        let bottom = head[1] * view.k + view.y;
        if(actor.tag != null) {
            actor.tag.classList.toggle(styles.in_focus, isInFocus);
            actor.tagWidth ??= actor.tag.offsetWidth;
            const half = actor.tagWidth / 2;
            for(let n = 0; n < 5; n++) {
                const hit = taken.find((one) => one.kind !== "card" && left - half < one.right && left + half > one.left && bottom - NAME_HEIGHT < one.bottom && bottom > one.top);
                if(hit == null) {
                    break;
                }
                bottom = hit.top - 1;
            }
            taken.push({ left: left - half, right: left + half, top: bottom - NAME_HEIGHT, bottom, kind: "name" });
            this.put(actor.tag, left, bottom);
        }
        if(actor.say != null) {
            this.placeBubble(actor, actor.say, left, bottom, size.w, taken);
        }
    }

    /** By the middle of its lower edge, over the corner at the back of its room. */
    private placeRoomSign(sign: Sign, taken: Box[], isFar: boolean): void {
        const { element } = sign;
        const { view, styles } = this;
        if(sign.size == null) {
            element.classList.remove(styles.short);
            element.style.maxWidth = "";
            sign.size = { w: element.offsetWidth, h: element.offsetHeight };
        }
        const area = this.office.roomAreas().find(({ id }) => id === sign.room)?.area ?? [0, 0, 0, 0];
        const across = onScreen([area[2], area[1]])[0] - onScreen([area[0], area[3]])[0];
        const most = Math.round(Math.max(SHORTEST_SIGN, Math.min(LONGEST_SIGN, across * view.k * SIGN_SHARE)));
        const x = sign.at[0] * view.k + view.x;
        const bottom = sign.at[1] * view.k + view.y;
        const boxOf = (w: number): Box => ({ left: x - w / 2, right: x + w / 2, top: bottom - (sign.size?.h ?? 0), bottom, kind: "sign" });
        const long = boxOf(Math.min(most, sign.size.w));
        const isShort = sign.room !== UNNUMBERED_ROOM
            && (isFar || taken.some((one) => long.left < one.right + SIGN_GAP && long.right > one.left - SIGN_GAP && long.top < one.bottom + SIGN_GAP && long.bottom > one.top - SIGN_GAP));
        element.classList.toggle(styles.short, isShort);
        element.style.maxWidth = `${most}px`;
        taken.push(isShort ? boxOf(SHORT_SIGN) : long);
        this.put(element, x, bottom);
    }

    /** Beside the opened room on the side with the most place for it. From there it goes along with the room. */
    private placeCard(room: number | null, taken: Box[], names: Box[]): void {
        const { card, view, size } = this;
        const area = this.office.roomAreas().find(({ id }) => id === room)?.area;
        if(room == null || area == null) {
            this.cardPlace = null;
            return;
        }
        const w = card.offsetWidth;
        const h = card.offsetHeight;
        const from = JSON.stringify([w, h, size, area]);
        const onPage = ([x, y]: Point): Point => [x * view.k + view.x, y * view.k + view.y];
        if(this.cardPlace == null || this.cardPlace.room !== room || this.cardPlace.from !== from || (this.isMoved === false && this.cardPlace.seen !== JSON.stringify(view))) {
            const [x0, z0, x1, z1] = area;
            const sign = this.signs.find((one) => one.room === room);
            const back = sign?.at ?? onScreen([x0, z0]);
            const [backX, backY] = onPage(back);
            const aboveNames = Math.min(backY, ...names.filter((one) => one.left < backX + w / 2 && one.right > backX - w / 2).map((one) => one.top - 2));
            const sides: [corner: Point, dx: number, dy: number][] = [
                [back, -w / 2, aboveNames - backY - h],
                [onScreen([x1, z0]), CARD_GAP, -h / 2],
                [onScreen([x0, z1]), -w - CARD_GAP, -h / 2],
                [onScreen([x1, z1]), -w / 2, CARD_GAP],
            ];
            const inRoom = [0, 0.25, 0.5, 0.75, 1].flatMap((across) => [0, 0.25, 0.5, 0.75, 1].map((down) => onPage(onScreen([mix(x0, x1, across), mix(z0, z1, down)], 0.5))));
            let least = Infinity;
            for(const [corner, dx, dy] of sides) {
                const [x, y] = onPage(corner);
                const left = Math.max(SIGN_MARGIN, Math.min(size.w - w - SIGN_MARGIN, x + dx));
                const top = Math.max(SIGN_MARGIN, Math.min(size.h - h - SIGN_MARGIN, y + dy));
                const cost = inRoom.filter((one) => one[0] > left && one[0] < left + w && one[1] > top && one[1] < top + h).length
                    + names.filter((one) => one.left < left + w && one.right > left && one.top < top + h && one.bottom > top).length * COVERED_NAME_COST;
                if(cost < least) {
                    least = cost;
                    this.cardPlace = { corner, dx: left - x, dy: top - y, room, from, seen: JSON.stringify(view) };
                }
            }
        }
        if(this.cardPlace == null) {
            return;
        }
        const [x, y] = onPage(this.cardPlace.corner);
        const left = x + this.cardPlace.dx;
        const top = y + this.cardPlace.dy;
        card.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
        taken.push({ left, right: left + w, top, bottom: top + h, kind: "card" });
    }

    /** By the middle of its lower edge. Where it would be over someone or another sign, it goes to the nearest place that is free. */
    private placeCornerSign(sign: Sign, taken: Box[], bodies: Rect[]): void {
        const { view } = this;
        sign.size ??= { w: sign.element.offsetWidth, h: sign.element.offsetHeight };
        const { w, h } = sign.size;
        const wished: Point = [sign.at[0] * view.k + view.x, sign.at[1] * view.k + view.y - h];
        const isTaken = (x: number, top: number) => taken.some((one) => one.kind !== "card" &&
            x - w / 2 < one.right + SIGN_GAP && x + w / 2 > one.left - SIGN_GAP && top < one.bottom + SIGN_GAP && top + h > one.top - SIGN_GAP);
        let place = wished;
        let least = Infinity;
        for(const aside of SIGN_ASIDE) {
            for(let step = -SIGN_STEPS; step <= SIGN_STEPS; step++) {
                const x = wished[0] + aside * w;
                const top = wished[1] + step * SIGN_STEP;
                const far = Math.hypot(x - wished[0], top - wished[1]);
                if(far >= least || isTaken(x, top)) {
                    continue;
                }
                const cost = far + coverage(bodies, { left: x - w / 2, right: x + w / 2, top, bottom: top + h }) * COVERED_COST;
                if(cost < least) {
                    least = cost;
                    place = [x, top];
                }
            }
        }
        taken.push({ left: place[0] - w / 2, right: place[0] + w / 2, top: place[1], bottom: place[1] + h, kind: "sign" });
        this.put(sign.element, place[0], place[1] + h);
    }

    private placeBubble(actor: Actor, bubble: Bubble, left: number, nameBottom: number, width: number, taken: Box[]): void {
        if(bubble.until != null && this.time > bubble.until) {
            bubble.element.remove();
            actor.say = null;
            return;
        }
        const half = bubble.width / 2;
        const nameTop = nameBottom - 26;
        let middle = left < 0 || left > width ? left : Math.max(half + 6, Math.min(width - half - 6, left));
        // beside a sign rather than over it, as long as its tail still points at the speaker
        for(const one of taken) {
            if(one.kind !== "sign" || nameTop - bubble.height > one.bottom || nameTop < one.top) {
                continue;
            }
            if(one.left > left && middle + half > one.left) {
                middle = Math.max(left - half + 14, one.left - half - 4);
            }
        }
        let low = nameTop;
        for(let n = 0; n < 4; n++) {
            const other = taken.find((one) => one.kind === "say" && middle - half < one.right && middle + half > one.left && low - bubble.height < one.bottom && low > one.top);
            if(other == null) {
                break;
            }
            low = other.top - 8;
        }
        this.put(bubble.element, middle, low);
        bubble.element.style.setProperty("--tail", `${Math.round(half + left - middle)}px`);
        taken.push({ left: middle - half, right: middle + half, top: low - bubble.height, bottom: low + 6, kind: "say" });
    }

    /** By the middle of its lower edge. */
    private put(element: HTMLElement, x: number, y: number): void {
        element.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
    }
}

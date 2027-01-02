import type { BoardCard, OfficeRoom, ReportDay } from "./office-data.js";
import {
    bar, bookshelf, coffeeTable, cushion, desk, deskScreen, floorLamp, hedge, kitchen, MY_DESK_TRAY, myDesk, NOTE_COLORS, noteBoard, notePlace, outerWalls,
    partition, pendant, plant, reportPile, rug, serverRack, sofa, stool, TASK_BOARD, taskBoard, WEEK_SHELF, weekShelf,
} from "./furniture.js";
import type { OfficeLook } from "./looks.js";
import { blend, lighter, MATERIAL, Model, type Light, type Paint, type Point, type Vec3 } from "./model.js";
import type { PersonPose } from "./people.js";

/** Pixels of a metre across the floor's diagonal when nothing is zoomed. */
export const PIXELS_PER_METRE = 40;
const HALF_TURN = Math.PI;
const QUARTER_TURN = Math.PI / 2;
/** Seen from 45 degrees to the side and 30 degrees above. */
const ACROSS = Math.SQRT1_2;
const DOWN = ACROSS / 2;
const UP = Math.cos(Math.PI / 6);
/** What is a metre higher looks this much farther back along both x and z. */
const BACK_PER_HEIGHT = UP / (2 * DOWN);

/** Shines around the room, and under the person, that is picked. */
export const PICKED_COLOR = "#5f7dff";

const WALL_HEIGHT = 2.7;
/** Side of a cell people walk over. */
const CELL = 0.5;
const CELLS_ACROSS = 1000;
const MIN_WIDTH = 20;
const MAX_WIDTH = 44;
/** The common room is at the back; rows of rooms begin here. */
const ROOMS_FROM = 9;
const ROOM_DEPTH = 5.8;
const AISLE = 1;
const ROOM_PITCH = ROOM_DEPTH + AISLE;
const DESK_PITCH = 2.5;
/** More desks than this stand in two rows. */
const ROW_OF_DESKS = 2;
const DOOR = 1.5;
/** From the middle of a desk back to who sits at it, and to where they get up. */
const DESK_SEAT = 0.72;
const DESK_OUT = 1.3;
const NOTES_ON_BOARD = 12;
/** Width of a further group of seats where the common room is wider than its furniture. */
const LOUNGE_PITCH = 5;

const MY_DESK = { x: 9, z: 3.5, width: 3, depth: 1, height: 0.78 };
const PILE = { x: MY_DESK.x + MY_DESK_TRAY[0], y: MY_DESK_TRAY[1], z: MY_DESK.z + MY_DESK_TRAY[2], sheets: 16, sheet: 0.042 };
/** How much lower than a chair a cushion on the floor is. */
const CUSHION_LIFT = -0.2;
const SHELF = { x: 13.4, z: 0.3 };
const BOARD = { x: 9, cards: 24 };
const SHELF_SHEETS = 28;

/** Where those who are blocked stand, before my desk. */
const LINE: Point[] = [[8.1, 5.2], [9.7, 5.4], [6.6, 4.8], [11.2, 5], [7.3, 6.6], [8.9, 6.9], [10.5, 6.7], [5.9, 6.2]];

export interface Seat {
    at: Point;
    /** Where one stands after getting up; the same place for those who stand. */
    out: Point;
    yaw: number;
    pose: PersonPose;
    /** How much higher than a chair it is. */
    lift: number;
    /** Agent id. */
    by: string | null;
    /** Who sits here is there and at work. */
    busy: boolean;
}

interface DeskSeat extends Seat {
    /** Middle of the desk. */
    desk: Point;
    screen: "laptop" | "monitor";
}

interface Place {
    x: number;
    z: number;
    desks: number;
}

interface PlacedRoom extends Place {
    width: number;
    room: OfficeRoom;
    color: number;
    desk: DeskSeat[];
    cushion: Seat[];
}

export type Corner = "reports" | "week" | "board";

interface Box {
    x0: number;
    z0: number;
    x1: number;
    z1: number;
    low: number;
    high: number;
}

/** Where a place on the floor, or above it, is on screen. */
export function onScreen([x, z]: Point, height = 0): Point {
    return [(x - z) * ACROSS * PIXELS_PER_METRE, ((x + z) * DOWN - height * UP) * PIXELS_PER_METRE];
}

/** Whether a press on screen meets a box standing on the floor. */
export function isPressed([left, top]: Point, { x0, z0, x1, z1, low, high }: Box): boolean {
    const across = left / (ACROSS * PIXELS_PER_METRE);
    const down = top / (DOWN * PIXELS_PER_METRE);
    const x = (down + across) / 2;
    const z = (down - across) / 2;
    const from = Math.max(low, (x0 - x) / BACK_PER_HEIGHT, (z0 - z) / BACK_PER_HEIGHT);
    const to = Math.min(high, (x1 - x) / BACK_PER_HEIGHT, (z1 - z) / BACK_PER_HEIGHT);
    return from <= to;
}

const around = ([x, z]: Point, width: number, depth: number, high: number, low = 0): Box => ({
    x0: x - width / 2, z0: z - depth / 2, x1: x + width / 2, z1: z + depth / 2, low, high,
});

const widthOf = (desks: number) => Math.ceil(desks > ROW_OF_DESKS ? desks / 2 : desks) * DESK_PITCH + 1.2;
const desksFor = (room: OfficeRoom) => Math.max(ROW_OF_DESKS, room.crew);

function seat(at: Point, yaw: number, pose: PersonPose, out: Point = at, lift = 0): Seat {
    return { at, out, yaw, pose, lift, by: null, busy: false };
}

const lightBox = ({ x, z, width }: PlacedRoom): Light["box"] => [x, z, x + width, z + ROOM_DEPTH];

function append(to: Model, part: Model, box: Light["box"]): void {
    for(const value of part.solid) {
        to.solid.push(value);
    }
    for(const value of part.glass) {
        to.glass.push(value);
    }
    for(const light of part.lights) {
        to.lights.push({ ...light, box: light.box ?? box });
    }
}

/**
 * One floor seen from a corner. The common room is at the back; rooms for tasks fill the floor
 * before it, which grows with them. Places are in metres; `onScreen` gives where one is on screen.
 */
export class Office {
    width = MIN_WIDTH;
    depth = ROOMS_FROM + ROOM_DEPTH;
    private readonly places = new Map<number, Place>();
    /** Accent of each room and project while the office is open. */
    private readonly roomColors = new Map<number, number>();
    private readonly projectColors = new Map<string, number>();
    private blocked = new Set<number>();
    private rooms: PlacedRoom[] = [];
    private lounge: Seat[] = [];
    private line: Seat[] = [];

    /** What lies on my desk, stands on the shelf and hangs on the board. */
    unread: { project: string }[] = [];
    days: ReportDay[] = [];
    board: BoardCard[] = [];

    readonly me = seat([MY_DESK.x, MY_DESK.z - 0.9], 0, "desk");
    /** Where a report is handed over. */
    readonly handover: Point = [PILE.x - 0.5, MY_DESK.z + 1.1];

    /** Where a new agent comes in: on the open side of the common room. */
    get entrance(): Point {
        return [this.width - 0.4, ROOMS_FROM - 0.5];
    }

    /** Number of a project's accent; the look has the color. */
    projectColor(project: string): number {
        const color = this.projectColors.get(project) ?? this.projectColors.size;
        this.projectColors.set(project, color);
        return color;
    }

    /** Whether these rooms stand as they are needed, so that nothing has to be built. */
    fits(rooms: OfficeRoom[]): boolean {
        return rooms.length === this.rooms.length && rooms.every((room) => {
            const placed = this.rooms.find((one) => one.room.id === room.id);
            return placed != null && placed.desks >= room.crew;
        });
    }

    /** New titles and notes for the rooms that stand. */
    refresh(rooms: OfficeRoom[]): void {
        for(const placed of this.rooms) {
            placed.room = rooms.find((room) => room.id === placed.room.id) ?? placed.room;
        }
    }

    // ---- plan ----

    /** Rooms that are open keep their places; a new one takes the first gap wide enough, or a new row. */
    private plan(rooms: OfficeRoom[]): void {
        this.width = Math.max(this.width, this.bestWidth(rooms));
        for(const [id, place] of this.places) {
            const room = rooms.find((one) => one.id === id);
            if(room == null || place.desks < room.crew) {
                this.places.delete(id);
            }
        }
        for(const room of rooms) {
            if(this.places.has(room.id) === false) {
                this.places.set(room.id, Office.findPlace(desksFor(room), [...this.places.values()], this.width));
            }
            if(this.roomColors.has(room.id) === false) {
                this.roomColors.set(room.id, this.roomColors.size);
            }
        }
        this.depth = Math.max(ROOMS_FROM, ...[...this.places.values()].map((place) => place.z)) + ROOM_DEPTH;
    }

    /** The width with which the whole floor is seen largest. */
    private bestWidth(rooms: OfficeRoom[]): number {
        const widest = Math.max(MIN_WIDTH, ...rooms.map((room) => widthOf(desksFor(room))));
        let best = widest;
        let bestSize = Infinity;
        for(let width = widest; width <= Math.max(widest, MAX_WIDTH); width++) {
            const places: Place[] = [];
            for(const room of rooms) {
                places.push(Office.findPlace(desksFor(room), places, width));
            }
            const size = width + Math.max(ROOMS_FROM, ...places.map((place) => place.z));
            if(size < bestSize) {
                best = width;
                bestSize = size;
            }
        }
        return best;
    }

    private static findPlace(desks: number, others: Place[], floorWidth: number): Place {
        const width = widthOf(desks);
        for(let z = ROOMS_FROM; ; z += ROOM_PITCH) {
            const row = others.filter((place) => place.z === z);
            for(let x = 0; x + width <= floorWidth + 0.01; x += CELL) {
                if(row.every((place) => x + width + AISLE <= place.x || x >= place.x + widthOf(place.desks) + AISLE)) {
                    return { x, z, desks };
                }
            }
        }
    }

    build(rooms: OfficeRoom[], agentCount: number): void {
        this.plan(rooms);
        this.blocked = new Set();
        this.rooms = rooms.map((room) => this.planRoom(room));
        this.planCommonRoom(agentCount);
    }

    private block(x0: number, z0: number, x1: number, z1: number): void {
        // what reaches less than a third into a cell leaves it free
        for(let x = Math.floor(x0 / CELL + 0.35); x < Math.ceil(x1 / CELL - 0.35); x++) {
            for(let z = Math.floor(z0 / CELL + 0.35); z < Math.ceil(z1 / CELL - 0.35); z++) {
                this.blocked.add(z * CELLS_ACROSS + x);
            }
        }
    }

    private blockAround([x, z]: Point, width: number, depth: number): void {
        this.block(x - width / 2, z - depth / 2, x + width / 2, z + depth / 2);
    }

    private planRoom(room: OfficeRoom): PlacedRoom {
        const place = this.places.get(room.id) ?? Office.findPlace(desksFor(room), [], this.width);
        const placed: PlacedRoom = { ...place, room, width: widthOf(place.desks), color: this.roomColors.get(room.id) ?? 0, desk: [], cushion: [] };
        const { x, z, width } = placed;
        const isTwoRows = place.desks > ROW_OF_DESKS;
        // face to face, or one row behind the other
        const isFacing = isTwoRows && room.id % 3 === 0;
        const perRow = Math.ceil(isTwoRows ? place.desks / 2 : place.desks);
        for(let i = 0; i < perRow * (isTwoRows ? 2 : 1); i++) {
            const isSecond = i >= perRow;
            const at: Point = [x + 1.7 + (i % perRow) * DESK_PITCH, z + 1.95 + (isSecond ? (isFacing ? 0.9 : 1.95) : 0)];
            const isTurned = isSecond && isFacing;
            const back = isTurned ? -1 : 1;
            placed.desk.push({
                ...seat([at[0], at[1] - DESK_SEAT * back], isTurned ? HALF_TURN : 0, "desk", [at[0], at[1] - DESK_OUT * back]),
                desk: at, screen: isTurned || (room.id + i) % 4 === 1 ? "monitor" : "laptop",
            });
            this.blockAround(at, 1.7, 0.8);
        }
        const cushions = Math.max(2, place.desks);
        for(let i = 0; i < cushions; i++) {
            placed.cushion.push(seat([x + 1.3 + i * (width - 2.6) / (cushions - 1), z + 5 + (i % 2) * 0.16], (0.5 - i / (cushions - 1)) * 0.7, "sit", undefined, CUSHION_LIFT));
        }
        this.block(x, z, x + width - DOOR, z + CELL);
        if(x > 0) {
            this.block(x, z, x + CELL, z + ROOM_DEPTH - 1.1);
        }
        return placed;
    }

    private planCommonRoom(agentCount: number): void {
        const sofaSeats = (x: number, z: number, yaw: number, count: number): Seat[] => Array.from({ length: count }, (_, i) => {
            const beside = (i - (count - 1) / 2) * 0.75;
            const to = (front: number): Point => [x + Math.cos(yaw) * beside + Math.sin(yaw) * front, z - Math.sin(yaw) * beside + Math.cos(yaw) * front];
            return seat(to(0.02), yaw, "sit", to(0.9), -0.02);
        });
        this.lounge = [
            ...sofaSeats(3.1, 2.5, 0, 3), ...sofaSeats(1, 4.5, QUARTER_TURN, 2), ...sofaSeats(13.6, 4.5, 0, 3),
            ...[[5.4, 3.6], [5.2, 5]].map(([x, z]) => seat([x, z], -QUARTER_TURN, "sit", undefined, CUSHION_LIFT)),
            ...[[16.4, 6.9], [17.5, 7.1], [18.6, 6.9]].map(([x, z]) => seat([x, z], 0, "sit", undefined, CUSHION_LIFT)),
            ...[-0.9, 0, 0.9].map((beside) => seat([17.5 + beside, 4.35], HALF_TURN, "sit", [17.5 + beside, 5], 0.24)),
        ];
        this.blockAround([3.1, 2.5], 2.7, 0.9);
        this.blockAround([1, 4.5], 0.9, 1.9);
        this.blockAround([3.2, 4.4], 1.3, 0.8);
        this.blockAround([13.6, 4.5], 2.7, 0.9);
        this.blockAround([13.6, 6.2], 1.3, 0.8);
        for(const x of this.furtherLounges()) {
            this.lounge.push(...sofaSeats(x + 2.3, 2.5, 0, 3));
            this.blockAround([x + 2.3, 2.5], 2.7, 0.9);
            this.blockAround([x + 2.3, 4.3], 1.3, 0.8);
        }
        const standing = Math.max(12, agentCount);
        for(let i = 0; i < standing; i++) {
            const row = Math.floor(i / 12);
            this.lounge.push(seat([1.6 + (i % 12) * 1.15 + (row % 2) * 0.5, 7.5 + (row % 4) * 0.25], (i % 3 - 1) * 0.5, "stand"));
        }

        this.line = Array.from({ length: Math.max(LINE.length, agentCount) }, (_, i) => {
            const [x, z] = LINE[i % LINE.length];
            const again = Math.floor(i / LINE.length) * 0.3;
            return seat([x + again, z + again], Math.atan2(MY_DESK.x - x, MY_DESK.z - 1.4 - z), "ask");
        });
        this.blockAround([MY_DESK.x, MY_DESK.z], MY_DESK.width, MY_DESK.depth);
        this.blockAround([SHELF.x, SHELF.z], WEEK_SHELF.width, 0.5);
        this.blockAround([17.7, 0.45], 3.9, 0.8);
        this.blockAround([17.5, 3.4], 3, 0.8);
        for(const [x, z] of this.plants()) {
            this.blockAround([x, z], 0.5, 0.5);
        }
    }

    /** Where further groups of seats begin in a common room wider than its furniture. */
    private furtherLounges(): number[] {
        const starts: number[] = [];
        for(let x = MIN_WIDTH + 0.4; x + LOUNGE_PITCH - 0.6 <= this.width; x += LOUNGE_PITCH) {
            starts.push(x);
        }
        return starts;
    }

    private plants(): [number, number, number, "leafy" | "tree" | "tall"][] {
        return [
            [5.4, 1, 1.25, "leafy"], [0.6, 6.5, 1.1, "tree"], [0.6, 0.7, 1.3, "tree"], [11.3, 0.7, 1.2, "tall"], [15.45, 0.6, 1.1, "leafy"],
            [11.75, 7, 1, "leafy"], [this.width - 0.6, 7.6, 1.2, "tree"], ...this.furtherLounges().map((x) => [x + 4.3, 0.8, 1.2, "tree"] as [number, number, number, "tree"]),
        ];
    }

    // ---- places ----

    seats(state: string, room: number | null): Seat[] {
        if(state === "blocked") {
            return this.line;
        }
        const placed = this.rooms.find((one) => one.room.id === room);
        if(placed == null) {
            return this.lounge;
        }
        return state === "working" ? placed.desk : placed.cushion;
    }

    private isFree(x: number, z: number): boolean {
        return x >= 0 && z >= 0 && x < this.width / CELL && z < this.depth / CELL && this.blocked.has(z * CELLS_ACROSS + x) === false;
    }

    /** The corners to walk by; the last one is the exact place. Straight there should there be no way. */
    route(from: Point, to: Point): Point[] {
        const steps = this.steps(from, to) ?? [];
        const corners = steps.filter((cell, i) => {
            const before = steps[i - 1];
            const after = steps[i + 1];
            return before != null && after != null && (after[0] - cell[0] !== cell[0] - before[0] || after[1] - cell[1] !== cell[1] - before[1]);
        });
        return [...corners.map(([x, z]): Point => [(x + 0.5) * CELL, (z + 0.5) * CELL]), to];
    }

    /** Shortest way over free cells, both ends included, or null where there is none. */
    steps(from: Point, to: Point): Point[] | null {
        const cellOf = ([x, z]: Point): Point => [
            Math.max(0, Math.min(Math.ceil(this.width / CELL) - 1, Math.floor(x / CELL))),
            Math.max(0, Math.min(Math.ceil(this.depth / CELL) - 1, Math.floor(z / CELL))),
        ];
        const key = ([x, z]: Point) => z * CELLS_ACROSS + x;
        const start = cellOf(from);
        const goal = cellOf(to);
        // from the goal back to the start, so that the steps come out in order
        const next = new Map<number, Point | null>([[key(goal), null]]);
        const queue: Point[] = [goal];
        const canEnter = (x: number, z: number) => this.isFree(x, z) || (x === start[0] && z === start[1]);
        for(let index = 0; index < queue.length && next.has(key(start)) === false; index++) {
            const [x, z] = queue[index];
            for(const [dx, dz] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
                const cell: Point = [x + dx, z + dz];
                const isCorner = dx !== 0 && dz !== 0;
                if(next.has(key(cell)) || canEnter(...cell) === false || (isCorner && (canEnter(x + dx, z) === false || canEnter(x, z + dz) === false))) {
                    continue;
                }
                next.set(key(cell), [x, z]);
                queue.push(cell);
            }
        }
        if(next.has(key(start)) === false) {
            return null;
        }
        const steps: Point[] = [];
        for(let cell: Point | null | undefined = start; cell != null; cell = next.get(key(cell))) {
            steps.push(cell);
        }
        return steps;
    }

    /** A free place next to someone, to talk from. */
    beside(at: Point): Point {
        for(const [dx, dz] of [[0.9, 0.5], [-0.9, 0.5], [0.9, -0.5], [0, 1.1], [-0.9, -0.5], [0, -1]]) {
            const place: Point = [at[0] + dx, at[1] + dz];
            if(this.isFree(Math.floor(place[0] / CELL), Math.floor(place[1] / CELL))) {
                return place;
            }
        }
        return at;
    }

    /** What the whole office takes on screen. */
    bounds(): { x: number; y: number; w: number; h: number } {
        const margin = 1.1;
        const [left] = onScreen([0, this.depth + margin]);
        const [right] = onScreen([this.width + margin, 0]);
        const [, top] = onScreen([0, 0], WALL_HEIGHT + 0.2);
        const [, bottom] = onScreen([this.width + margin, this.depth + margin]);
        return { x: left, y: top, w: right - left, h: bottom - top };
    }

    /** What is at a place on screen besides the people. */
    hit(x: number, y: number): { room: number } | { corner: Corner } | null {
        const press: Point = [x, y];
        const pile = this.pileHeight();
        if(isPressed(press, around([MY_DESK.x, MY_DESK.z], MY_DESK.width, MY_DESK.depth, MY_DESK.height)) || isPressed(press, around([PILE.x, PILE.z], 0.6, 0.6, pile + 0.1))) {
            return { corner: "reports" };
        }
        if(isPressed(press, around([SHELF.x, SHELF.z], WEEK_SHELF.width, WEEK_SHELF.depth + 0.1, WEEK_SHELF.height))) {
            return { corner: "week" };
        }
        if(isPressed(press, around([BOARD.x, 0.1], TASK_BOARD.width, 0.2, TASK_BOARD.top, TASK_BOARD.bottom))) {
            return { corner: "board" };
        }
        const placed = this.rooms.find((one) => isPressed(press, { x0: one.x, z0: one.z, x1: one.x + one.width, z1: one.z + ROOM_DEPTH, low: 0, high: 0 }));
        return placed == null ? null : { room: placed.room.id };
    }

    /** At the front corner of each room, where nobody sits. */
    roomSigns(): { id: number; title: string; color: number; at: Point }[] {
        return this.rooms.map(({ room, x, z, width, color }) => ({ id: room.id, title: room.title, color, at: onScreen([x + width - 0.1, z + ROOM_DEPTH - 0.1]) }));
    }

    cornerSigns(): { corner: Corner | null; at: Point }[] {
        return [
            { corner: "week", at: onScreen([SHELF.x + 0.6, SHELF.z], WEEK_SHELF.height + 0.35) },
            { corner: "board", at: onScreen([BOARD.x, 0], TASK_BOARD.top + 0.2) },
            { corner: "reports", at: onScreen([PILE.x + 1.2, PILE.z + 0.6]) },
            { corner: null, at: onScreen([3.1, 6.3]) },
        ];
    }

    private pileHeight(): number {
        return PILE.y + Math.min(PILE.sheets, this.unread.length) * PILE.sheet;
    }

    deskPile(): Vec3 {
        return [PILE.x, this.pileHeight(), PILE.z];
    }

    dayPile(day: number): Vec3 {
        return [SHELF.x + ((day + 0.5) / 7 - 0.5) * WEEK_SHELF.width, 1.1, SHELF.z + 0.2];
    }

    boardSpot(): Vec3 {
        return [BOARD.x, (TASK_BOARD.bottom + TASK_BOARD.top) / 2, 0.2];
    }

    private notes({ x, z }: Place): { x: number; z: number; yaw: number } {
        return { x: x + 0.42, z: z + 3.75, yaw: QUARTER_TURN };
    }

    /** Where the newest note of a room hangs. */
    newestNote(room: number): { at: Vec3; color: string } | null {
        const placed = this.rooms.find((one) => one.room.id === room);
        if(placed == null) {
            return null;
        }
        const index = Math.min(NOTES_ON_BOARD, Math.max(1, placed.room.notes)) - 1;
        const board = this.notes(placed);
        return { at: notePlace(board.x, board.z, board.yaw, index), color: NOTE_COLORS[index % NOTE_COLORS.length] };
    }

    // ---- picture ----

    /** All that stands still, with the reports, cards and notes as they are now. */
    furnish(look: OfficeLook): Model {
        const model = new Model();
        const accent = (color: number) => look.accents[color % look.accents.length];
        this.drawGround(model, look);
        append(model, this.drawCommonRoom(look, accent), [0, 0, this.width, ROOMS_FROM - 0.2]);
        for(const placed of this.rooms) {
            append(model, this.drawRoom(placed, look, accent(placed.color)), lightBox(placed));
        }
        return model;
    }

    private drawGround(model: Model, look: OfficeLook): void {
        const { width, depth } = this;
        const middle = model.spot(width / 2, depth / 2);
        middle.box(0, -0.42, 0, 240, 0.02, 240, look.outside, { round: 0 });
        middle.box(0, -0.4, 0, width + 0.7, 0.34, depth + 0.7, look.base, { round: 0.08 });
        middle.box(0, -0.08, 0, width + 0.04, 0.1, depth + 0.04, look.floor, { round: 0, material: MATERIAL.PLANKS });
        const windowsAlongX: Point[] = [[1, 5.6], [16, 19.4], ...this.furtherLounges().map((x): Point => [x + 0.4, x + 3.8])];
        const windowsAlongZ: Point[] = [[1, 7]];
        for(let z = ROOMS_FROM; z < depth; z += ROOM_PITCH) {
            windowsAlongZ.push([z + 0.9, z + 4.7]);
        }
        outerWalls(model, look, width, depth, windowsAlongX, windowsAlongZ);
        hedge(model, look, width, depth);
    }

    private drawCommonRoom(look: OfficeLook, accent: (color: number) => string): Model {
        const model = new Model();
        rug(model, 3.1, 4.2, 4.4, 3.6, look.loungeRug);
        sofa(model, look, 3.1, 2.5, 0, 2.7, look.sofa);
        sofa(model, look, 1, 4.5, QUARTER_TURN, 1.9, look.secondSofa);
        coffeeTable(model, look, 3.2, 4.4);
        floorLamp(model, look, 0.9, 2.3);
        cushion(model, look, 5.4, 3.6, accent(2));
        cushion(model, look, 5.2, 5, accent(1));
        rug(model, 13.6, 5.7, 3.8, 3, look.loungeRug);
        sofa(model, look, 13.6, 4.5, 0, 2.7, look.secondSofa);
        coffeeTable(model, look, 13.6, 6.2);
        for(const x of this.furtherLounges()) {
            rug(model, x + 2.3, 4, 4, 3.4, look.deskRug);
            sofa(model, look, x + 2.3, 2.5, 0, 2.7, look.sofa);
            coffeeTable(model, look, x + 2.3, 4.3);
            floorLamp(model, look, x + 0.5, 2.3);
        }

        rug(model, MY_DESK.x, 3.7, 4.2, 3.2, look.deskRug);
        myDesk(model, look, MY_DESK.x, MY_DESK.z);
        reportPile(model, PILE.x, PILE.y, PILE.z, this.colorsOf(this.unread.slice(0, PILE.sheets), accent).reverse(), PILE.sheet);
        weekShelf(model, look, SHELF.x, SHELF.z, this.days.map((day) => this.colorsOf(day.reports.filter((report) => report.unread === false).slice(0, SHELF_SHEETS), accent)));
        taskBoard(model, look, BOARD.x, this.colorsOf(this.board.slice(0, BOARD.cards), accent));

        kitchen(model, look, 17.7, 0.45);
        bar(model, look, 17.5, 3.4);
        [-0.9, 0, 0.9].forEach((beside, i) => {
            stool(model, look, 17.5 + beside, 4.35, accent([2, 0, 3][i]));
            pendant(model, look, 17.5 + beside, 3.4, 2, accent([0, 2, 3][i]));
        });
        [16.4, 17.5, 18.6].forEach((x, i) => cushion(model, look, x, i === 1 ? 7.1 : 6.9, accent(i + 3)));
        for(const [x, z, size, kind] of this.plants()) {
            plant(model, look, x, z, size, kind);
        }
        return model;
    }

    private colorsOf(list: { project: string }[], accent: (color: number) => string): string[] {
        return list.map((one) => accent(this.projectColor(one.project)));
    }

    private drawRoom(placed: PlacedRoom, look: OfficeLook, accent: string): Model {
        const { room, x, z, width, color, desks } = placed;
        // its own seed: the books of a room stay as they are when another one opens
        const model = new Model(room.id * 31 + 7);
        const middle = model.spot(x + width / 2, z + ROOM_DEPTH / 2);
        const tint = (amount: number): Paint => look.hasStrips ? blend(accent, "#2b3240", 0.68) : lighter(accent, amount);
        middle.box(0, 0, 0, width, 0.04, ROOM_DEPTH, look.carpets[color % look.carpets.length], { round: 0, material: MATERIAL.CARPET });
        this.drawBorder(model, placed, look.hasStrips ? accent : look.trim, look.hasStrips ? 1.1 : 0, 0.03, 0.05);
        partition(model, look, [x, z], [x + width - DOOR, z], accent);
        if(x > 0) {
            partition(model, look, [x, z], [x, z + ROOM_DEPTH - 1.1], accent);
        }
        middle.light(0, 2.5, 0, 3 + width / 3, look.hasStrips ? [0.95, 0.66, 0.42] : [1, 0.84, 0.62]);

        if(desks <= ROW_OF_DESKS) {
            rug(model, x + width / 2 + 0.2, z + 4.5, width - 2.4, 1.9, tint(0.55));
        }
        placed.desk.forEach((one, i) => desk(model, look, ...one.desk, one.yaw, accent, { hasLamp: (i + room.id) % 3 === 0, screen: one.screen }));
        placed.cushion.forEach((one, i) => cushion(model, look, ...one.at, i % 2 === 0 ? accent : look.sofa));
        const board = this.notes(placed);
        noteBoard(model, look, board.x, board.z, board.yaw, Math.min(NOTES_ON_BOARD, room.notes));
        if(room.id % 2 === 0) {
            bookshelf(model, look, x + width / 2 - 0.5, z + 0.3, 0, Math.min(3.2, width - 3), 1.25);
        }
        if(room.id % 4 === 1) {
            serverRack(model, look, x + width - 0.5, z + 2.2, 0);
        }
        plant(model, look, x + width - 0.5, z + 3.4, 0.95, (["leafy", "tree", "tall"] as const)[room.id % 3]);
        return model;
    }

    /** Lines on the two open sides of a room. */
    private drawBorder(model: Model, { x, z, width }: PlacedRoom, color: Paint, glow: number, thickness: number, height: number): void {
        model.spot(x + width / 2, z + ROOM_DEPTH).box(0, 0.005, 0, width, height - 0.005, thickness * 2, color, { round: 0, glow });
        model.spot(x + width, z + ROOM_DEPTH / 2).box(0, 0.005, 0, thickness * 2, height - 0.005, ROOM_DEPTH, color, { round: 0, glow });
    }

    /** Screens of those at work, and the lines of the picked room. */
    drawLive(model: Model, pickedRoom: number | null, look: OfficeLook): void {
        for(const placed of this.rooms) {
            for(const one of placed.desk) {
                if(one.busy) {
                    deskScreen(model, ...one.desk, one.yaw, one.screen, lightBox(placed));
                }
            }
            if(placed.room.id === pickedRoom) {
                this.drawBorder(model, placed, PICKED_COLOR, 1.3, 0.07, 0.1);
            }
        }
    }
}

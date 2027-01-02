import type { BoardCard, OfficeRoom, ReportDay } from "./office-data.js";
import {
    coffeeTable, desk, deskScreen, MY_DESK_TRAY, myDesk, NOTE_COLORS, noteBoard, notePlace, outerWalls,
    partition, plant, reportPile, rug, sofa, TASK_BOARD, taskBoard, WEEK_SHELF, weekShelf,
} from "./furniture.js";
import type { OfficeLook } from "./looks.js";
import { blend, MATERIAL, Model, type Light, type Paint, type Point, type Vec3 } from "./model.js";
import { NOOKS, type Nook } from "./nooks.js";
import { CUSHION_LIFT, Dice, seat, sofaSeats, type Accent, type Piece, type Seat } from "./pieces.js";
import { ALONG_LEFT, poster, POSTER_WIDTH, ROOM_GROUPS, SIDE_THINGS } from "./room-basics.js";
import type { DrawThing } from "./room-furniture.js";
import { AISLE_TOP, areaOf, CARPET_TOP, isBeside, partOf, pickSize, placeRoom, SQUARE, squaresOf, type Area, type RoomPlace, type Square } from "./room-plan.js";
import { ROOM_THEMES, type RoomSpace, type RoomTheme } from "./room-themes.js";
import { planWalls, type RoomWalls } from "./room-walls.js";

export type { Seat } from "./pieces.js";

/** Pixels of a metre across the floor's diagonal when nothing is zoomed. */
export const PIXELS_PER_METRE = 40;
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
/** Just over the walls of the rooms. */
const SIGN_HEIGHT = 1.35;
/** Side of a cell people walk over. */
const CELL = 0.5;
const CELLS_ACROSS = 1000;
/** The common room is at the back; the grid for the rooms begins here. */
const ROOMS_FROM = 9;
const MIN_WIDTH = 5 * SQUARE;
const MAX_WIDTH = 44;
const MIN_DESKS = 2;
/** People who sit on cushions in one square of a room. */
const CUSHIONS_PER_SQUARE = 4;
/** Squares in which a small room has its desks, its cushions and something to look at. */
const MIN_SQUARES = 4;
/** Desks and cushions in a square keep to this much of it, in metres. */
const FREE = 2.5;
/** From the back wall to the middle of a desk, with furniture at the wall behind. */
const DESK_Z = 1.95;
/** The base of the building goes this far out from under its floor. */
const PLINTH = 0.35;
/** From the middle of a desk back to who sits at it, and to where they get up. */
const DESK_SEAT = 0.72;
const DESK_OUT = 1.3;
/** As many as a look has accents. */
const ROOM_COLORS = 6;
const NOTES_ON_BOARD = 12;

const MY_DESK = { z: 3.5, width: 3, depth: 1, height: 0.78 };
const PILE = { fromDesk: MY_DESK_TRAY[0], y: MY_DESK_TRAY[1], z: MY_DESK.z + MY_DESK_TRAY[2], sheets: 16, sheet: 0.042 };
const SHELF_Z = 0.3;
const BOARD_CARDS = 24;
const SHELF_SHEETS = 28;
/** Width of the parts of the common room with my desk below the board, and with the shelf of the week. */
const DESK_PART = 5.6;
const SHELF_PART = 4.2;
/** On the sofa before the shelf. */
const SHELF_SEATS = 3;
/** Seats to rest on that are there however few agents rest. */
const FEWEST_NOOKS = 2;

/** From a wall to the middle of what stands at it. */
const FROM_WALL = 0.32;
/** From what stands at a wall to the next, in metres. */
const SIDE_GAP = [0.15, 0.7] as const;

/** Cushions in a square, from where its free part begins: x, z and the way one looks. */
const CUSHIONS: [number, number, number][] = [[0.75, 1.9, 0.3], [1.85, 2, -0.25], [0.6, 1.05, 0.4], [1.9, 1.1, -0.35]];
const CUSHIONS_OF_TWO: [number, number, number][] = [[0.7, 1.5, 0.3], [1.8, 1.6, -0.3]];

const PLANT_KINDS = ["leafy", "tree", "tall"] as const;
type PlantKind = typeof PLANT_KINDS[number];

/** Where those who are blocked stand, from the middle of my desk. */
const LINE: Point[] = [[-0.9, 1.7], [0.7, 1.9], [-2.1, 1.4], [2.1, 1.5], [-1.6, 3.1], [0, 3.4], [1.5, 3.2], [-2.4, 2.5]];

/** Which numbers are thrown for what, so that one does not change the other. */
const THROW = { COMMON: 1, NOOK: 2, ROOM: 3, WINDOWS: 4, SIZE: 5, PLACE: 6, WALL: 7, FILL: 8 } as const;

interface DeskSeat extends Seat {
    /** Middle of the desk. */
    desk: Point;
    screen: "laptop" | "monitor";
}

interface Place extends RoomPlace {
    desks: number;
}

interface PlacedRoom extends Place {
    room: OfficeRoom;
    color: number;
    theme: RoomTheme;
    area: Area;
    desk: DeskSeat[];
    cushion: Seat[];
    /** Middle of the board with notes, which looks to the front. */
    board: Point;
    pieces: Piece[];
    walls: RoomWalls;
}

/** A part of the common room, along the back wall. */
type CommonPart = { left: number; width: number } & (
    | { kind: "desk" | "shelf" }
    | { kind: "nook"; nook: Nook; pieces: Piece[]; seats: Seat[] }
);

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

const rowAt = (row: number) => ROOMS_FROM + row * SQUARE;
const desksFor = (room: OfficeRoom) => Math.max(MIN_DESKS, room.crew);
const cushionSquares = (desks: number) => Math.ceil(desks / CUSHIONS_PER_SQUARE);
const rowsOf = (places: Map<number, Place>) => Math.max(0, ...[...places.values()].map(({ row, depth }) => row + depth));

const isIn = ([x0, z0, x1, z1]: Area, [x, z]: Point) => x >= x0 && x <= x1 && z >= z0 && z <= z1;
/** Someone sits at a desk, or is on the way to it. */
const isAtWork = ({ desk: desks }: PlacedRoom) => desks.some((one) => one.by != null);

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
 * One floor seen from a corner. The common room is at the back and as wide as those who rest need;
 * rooms for tasks are rectangles that are fitted together before it, and the building ends where they
 * end. Its seed decides what stands in the common room, how large each room is and how it is
 * furnished; the same seed gives the same office. Places are in metres; `onScreen` gives where one is
 * on screen.
 */
export class Office {
    width = MIN_WIDTH;
    depth = ROOMS_FROM;
    private readonly places = new Map<number, Place>();
    /** Accent of each room and project while the office is open. */
    private readonly roomColors = new Map<number, number>();
    private readonly projectColors = new Map<string, number>();
    private readonly roomThemes = new Map<number, RoomTheme>();
    private blocked = new Set<number>();
    private rooms: PlacedRoom[] = [];
    private common: CommonPart[] = [];
    private lounge: Seat[] = [];
    private line: Seat[] = [];
    /** Rows of squares that have a floor, for each column. */
    private floorRows: number[] = [];
    /** All of the floor; the common room comes first. */
    private outline: Area[] = [];

    /** What lies on my desk, stands on the shelf and hangs on the board. */
    unread: { project: string }[] = [];
    days: ReportDay[] = [];
    board: BoardCard[] = [];

    /** Middle of my desk, and of the shelf, along x. */
    readonly deskX: number;
    private readonly shelfX: number;
    readonly me: Seat;
    /** Where a report is handed over. */
    readonly handover: Point;

    constructor(private readonly seed = 0) {
        const first = this.planCommon(MIN_WIDTH, 0);
        const middleOf = (kind: CommonPart["kind"]) => first.filter((part) => part.kind === kind).map((part) => part.left + part.width / 2)[0];
        this.deskX = middleOf("desk");
        this.shelfX = middleOf("shelf");
        this.me = seat([this.deskX, MY_DESK.z - 0.9], 0, "desk");
        this.handover = [this.deskX + PILE.fromDesk - 0.5, MY_DESK.z + 1.1];
    }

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

    /** Whether these rooms stand as they are needed, with seats for those who rest, so that nothing has to be built. */
    fits(rooms: OfficeRoom[], resting: number): boolean {
        return this.widthToRest(resting) <= this.width && rooms.length === this.rooms.length && rooms.every((room) => {
            const placed = this.rooms.find((one) => one.room.id === room.id);
            return placed != null && placed.desks >= room.crew;
        });
    }

    themeOf(room: number): RoomTheme | null {
        return this.roomThemes.get(room) ?? null;
    }

    /** Where a room is on the grid, and how large. */
    placeOf(room: number): RoomPlace | null {
        return this.places.get(room) ?? null;
    }

    /** New titles and notes for the rooms that stand. */
    refresh(rooms: OfficeRoom[]): void {
        for(const placed of this.rooms) {
            placed.room = rooms.find((room) => room.id === placed.room.id) ?? placed.room;
        }
    }

    // ---- plan ----

    /**
     * The parts of the common room from left to right: my desk, the shelf and nooks to rest in. They
     * come in an order of their own in every office, which a wider floor only continues. With a width,
     * those that fit into it; always enough for `resting` agents as long as the floor may grow.
     */
    private planCommon(width: number, resting: number): CommonPart[] {
        const dice = new Dice(this.seed, THROW.COMMON);
        const fixed = dice.shuffled(["desk", "shelf"] as const);
        const order: ("desk" | "shelf" | "nook")[] = dice.pick([["nook", ...fixed], [...fixed, "nook"], [fixed[0], "nook", fixed[1]]]);
        let left = 0;
        let seats = SHELF_SEATS;
        let nooks = 0;
        let waiting: Nook[] = [];
        const parts: CommonPart[] = [];
        for(let index = 0; ; index++) {
            const kind = order[index] ?? "nook";
            if(kind !== "nook") {
                const part = { kind, left, width: kind === "desk" ? DESK_PART : SHELF_PART };
                parts.push(part);
                left += part.width;
                continue;
            }
            if(waiting.length === 0) {
                waiting = dice.shuffled(NOOKS);
            }
            const nook = waiting.shift() as Nook;
            const isNeeded = index < order.length || nooks < FEWEST_NOOKS || (seats < resting && left + nook.width <= MAX_WIDTH);
            if(isNeeded === false && left + nook.width > width) {
                return parts;
            }
            const plan = nook.plan(left, new Dice(this.seed, THROW.NOOK, index));
            parts.push({ kind, left, width: nook.width, nook, ...plan });
            left += nook.width;
            seats += plan.seats.length;
            nooks++;
        }
    }

    private widthToRest(resting: number): number {
        const last = this.planCommon(0, resting).at(-1);
        return last == null ? 0 : last.left + last.width;
    }

    /** Rooms that are open keep their places; a new one is fitted to them. */
    private plan(rooms: OfficeRoom[], resting: number): void {
        for(const [id, place] of this.places) {
            const room = rooms.find((one) => one.id === id);
            if(room == null || place.desks < room.crew) {
                this.places.delete(id);
            }
        }
        this.width = Math.max(this.width, this.bestWidth(rooms, this.widthToRest(resting)));
        this.placeRooms(rooms, this.places, this.width);
        this.chooseColors(rooms);
        this.chooseThemes(rooms);
        this.depth = rowAt(rowsOf(this.places));
    }

    /** Adds the rooms that have no place yet. */
    private placeRooms(rooms: OfficeRoom[], places: Map<number, Place>, width: number): void {
        for(const room of rooms) {
            if(places.has(room.id) === false) {
                const others = [...places.values()];
                const desks = desksFor(room);
                const size = pickSize(Math.max(MIN_SQUARES, desks + cushionSquares(desks)), new Dice(this.seed, THROW.SIZE, room.id));
                places.set(room.id, { ...placeRoom(size, others, Math.floor(width / SQUARE), new Dice(this.seed, THROW.PLACE, room.id)), desks });
            }
        }
    }

    /** Each room keeps its color while it is open; a new one takes one that no room beside it has. */
    private chooseColors(rooms: OfficeRoom[]): void {
        for(const id of [...this.roomColors.keys()]) {
            if(rooms.some((room) => room.id === id) === false) {
                this.roomColors.delete(id);
            }
        }
        for(const { id } of rooms) {
            if(this.roomColors.has(id) === false) {
                const place = this.places.get(id) as Place;
                const costs = Array.from({ length: ROOM_COLORS }, () => 0);
                for(const [other, color] of this.roomColors) {
                    costs[color] += isBeside(place, this.places.get(other) as Place) ? 100 : 1;
                }
                this.roomColors.set(id, costs.indexOf(Math.min(...costs)));
            }
        }
    }

    /** Each room keeps its theme while it is open; a new one takes one that no open room has. */
    private chooseThemes(rooms: OfficeRoom[]): void {
        for(const id of [...this.roomThemes.keys()]) {
            if(rooms.some((room) => room.id === id) === false) {
                this.roomThemes.delete(id);
            }
        }
        for(const { id } of rooms) {
            if(this.roomThemes.has(id) === false) {
                const taken = new Set(this.roomThemes.values());
                const wished = new Dice(this.seed, THROW.ROOM, id).shuffled(ROOM_THEMES);
                this.roomThemes.set(id, wished.find((theme) => taken.has(theme) === false) ?? wished[0]);
            }
        }
    }

    /** The width with which the whole floor is seen largest. */
    private bestWidth(rooms: OfficeRoom[], least: number): number {
        let best = MIN_WIDTH;
        let bestSize = Infinity;
        for(let columns = MIN_WIDTH / SQUARE; columns * SQUARE <= MAX_WIDTH; columns++) {
            const width = Math.max(columns * SQUARE, least);
            const places = new Map<number, Place>();
            this.placeRooms(rooms, places, width);
            const size = width + rowAt(rowsOf(places));
            if(size < bestSize) {
                best = width;
                bestSize = size;
            }
        }
        return best;
    }

    /** `resting`: how many agents are in the common room without a task. */
    build(rooms: OfficeRoom[], agentCount: number, resting = 0): void {
        this.plan(rooms, resting);
        this.blocked = new Set();
        this.rooms = rooms.map((room) => this.planRoom(room));
        this.planCommonRoom(agentCount, resting);
        this.planFloor();
    }

    /** Every column has a floor as far as its last room goes. */
    private planFloor(): void {
        const places = [...this.places.values()];
        this.floorRows = Array.from({ length: Math.floor(this.width / SQUARE) }, (_, column) =>
            Math.max(0, ...places.filter((place) => column >= place.column && column < place.column + place.width).map(({ row, depth }) => row + depth)));
        this.outline = [[0, 0, this.width, ROOMS_FROM]];
        this.floorRows.forEach((end, column) => {
            const before = this.outline[this.outline.length - 1];
            if(column > 0 && end === this.floorRows[column - 1]) {
                before[2] += end === 0 ? 0 : SQUARE;
            } else if(end > 0) {
                this.outline.push([column * SQUARE, ROOMS_FROM, (column + 1) * SQUARE, rowAt(end)]);
            }
        });
        for(let x = 0; x < this.width / CELL; x++) {
            for(let z = ROOMS_FROM / CELL; z < this.depth / CELL; z++) {
                const middle: Point = [(x + 0.5) * CELL, (z + 0.5) * CELL];
                if(this.outline.some(([x0, z0, x1, z1]) => middle[0] > x0 && middle[0] < x1 && middle[1] > z0 && middle[1] < z1) === false) {
                    this.blocked.add(z * CELLS_ACROSS + x);
                }
            }
        }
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

    private blockPieces(pieces: Piece[]): void {
        for(const { x, z, width, depth } of pieces) {
            if(width > 0 && depth > 0) {
                this.blockAround([x, z], width, depth);
            }
        }
    }

    private planRoom(room: OfficeRoom): PlacedRoom {
        const place = this.places.get(room.id) as Place;
        const { desks } = place;
        const squares = squaresOf(place);
        const dice = new Dice(this.seed, THROW.ROOM, room.id);
        const hasWall = ([, row]: Square) => row === place.row;

        // cushions are at the front, and leave furniture a piece of the back wall
        const forCushions = [...squares].sort((a, b) => Number(hasWall(a)) - Number(hasWall(b)) || b[1] - a[1]).slice(0, cushionSquares(desks));
        const others = dice.shuffled(squares.filter((square) => forCushions.includes(square) === false));
        // before one piece of the back wall is what makes the room different; a desk stands there too when none is to spare
        const shown = others.find(hasWall) as Square;
        const forDesks = others.length > desks ? others.filter((square) => square !== shown).slice(0, desks) : others;
        /** Where the free part of a square begins. */
        const cornerOf = (square: Square): Point => {
            const [x0, z0, x1, z1] = partOf(square, place, ROOMS_FROM);
            return [(x0 + x1 - FREE) / 2, hasWall(square) ? z0 : (z0 + z1 - FREE) / 2];
        };

        const style = dice.pick(["straight", "turned", "sideways"] as const);
        const desk = forDesks.map((square, i): DeskSeat => {
            const [x, z] = cornerOf(square);
            const isSideways = style === "sideways" && i % 2 === 0;
            const yaw = isSideways ? QUARTER_TURN : style !== "turned" ? 0 : i % 2 === 0 ? 0.2 : -0.2;
            const middle: Point = isSideways ? [x + 1.85, z + 1.5] : [x + 1.25, z + (hasWall(square) ? DESK_Z : 1.6)];
            const behind = (far: number): Point => [middle[0] - Math.sin(yaw) * far, middle[1] - Math.cos(yaw) * far];
            this.blockAround(middle, isSideways ? 0.8 : 1.7, isSideways ? 1.7 : 0.8);
            return { ...seat(behind(DESK_SEAT), yaw, "desk", behind(DESK_OUT)), desk: middle, screen: (room.id + i) % 4 === 1 ? "monitor" : "laptop" };
        });
        const cushionSeats = Array.from({ length: desks }, (_, i) => {
            const [x, z] = cornerOf(forCushions[Math.floor(i / CUSHIONS_PER_SQUARE)]);
            const isAlone = desks <= MIN_DESKS;
            const [dx, dz, yaw] = (isAlone ? CUSHIONS_OF_TWO : CUSHIONS)[i % CUSHIONS_PER_SQUARE];
            return seat([x + dx, z + dz], yaw, "sit", undefined, CUSHION_LIFT);
        });
        const [boardX, boardZ] = cornerOf(forCushions[0]);
        const board: Point = [boardX + 1.25, boardZ + 0.3];
        this.blockAround(board, 1.3, 0.5);

        const color = this.roomColors.get(room.id) ?? 0;
        const theme = this.roomThemes.get(room.id) ?? ROOM_THEMES[0];
        const area = areaOf(place, ROOMS_FROM);
        const [x0, z0, x1, z1] = area;
        const [shownFrom, , shownTo] = partOf(shown, place, ROOMS_FROM);
        const space: RoomSpace = { wall: { from: shownFrom + 0.15, to: shownTo - 0.15, z: z0 }, color };
        const covered: Point = [shownFrom - x0, shownTo - x0];
        const walls = planWalls({ back: x1 - x0, left: z1 - z0 }, [covered], new Dice(this.seed, THROW.WALL, room.id));
        const free = others.filter((square) => forDesks.includes(square) === false);
        const pieces = [...theme.plan(space, dice), ...this.fillRoom(room.id, place, theme, color, free, walls, covered)];
        this.blockPieces(pieces);
        this.block(x0, z0, x1, z0 + CELL);
        if(x0 > 0) {
            this.block(x0, z0, x0 + CELL, z1);
        }
        return { ...place, room, color, theme, area, desk, cushion: cushionSeats, board, pieces, walls };
    }

    /** What stands in a room besides its desks, cushions and what its theme has at the back wall: along both walls, on them and in the squares that are `free`. */
    private fillRoom(id: number, place: Place, theme: RoomTheme, color: number, free: Square[], walls: RoomWalls, [coveredFrom, coveredTo]: Point): Piece[] {
        const dice = new Dice(this.seed, THROW.FILL, id);
        const [x0, z0, x1, z1] = areaOf(place, ROOMS_FROM);
        const pieces: Piece[] = [];
        const put = (x: number, z: number, yaw: number, width: number, depth: number, draw: DrawThing) => {
            const kind = dice.pick([0, 1, 2]);
            pieces.push({ x, z, width, depth, draw: (model, look, accent) => draw(model.spot(x, z, yaw), look, accent(color), kind) });
        };

        // never the same again before all have been used
        const waiting: Record<"side" | "group" | "thing", unknown[]> = { side: [], group: [], thing: [] };
        const next = <T>(from: keyof typeof waiting, all: readonly T[]): T => {
            if(waiting[from].length === 0) {
                waiting[from] = dice.shuffled(all);
            }
            return waiting[from].shift() as T;
        };
        /** Things along a wall. Most are low and leave its glass free above them; where the tall ones stand goes into `tall`. */
        const alongWall = (from: number, to: number, tall: Point[], place: (at: number, width: number, draw: DrawThing) => void) => {
            let at = from + dice.between(0, 0.5);
            for(let thing = next("side", SIDE_THINGS); at + thing.width <= to; thing = next("side", SIDE_THINGS)) {
                place(at + thing.width / 2, thing.width, thing.draw);
                if(thing.isTall === true) {
                    tall.push([at, at + thing.width]);
                }
                at += thing.width + dice.between(...SIDE_GAP);
            }
        };
        const atBack = (at: number, width: number, draw: DrawThing) => put(x0 + at, z0 + FROM_WALL, 0, width, 0.5, draw);
        const tallAtBack: Point[] = [];
        const tallAtLeft: Point[] = [];
        alongWall(0.6, coveredFrom - 0.1, tallAtBack, atBack);
        alongWall(coveredTo + 0.1, x1 - x0 - 0.1, tallAtBack, atBack);
        // the board and the cushions are at the front of this wall
        alongWall(0.8, (z1 - z0) * (1 - 1 / place.depth) - 0.1, tallAtLeft, (at, width, draw) => put(x0 + FROM_WALL, z0 + at, ALONG_LEFT, 0, width, draw));

        /** In the middle of a stretch of wall, or beside it where something tall would hide it. */
        const hang = (from: number, to: number, tall: Point[], put: (at: number) => void) => {
            const half = POSTER_WIDTH / 2;
            const middle = (from + to) / 2;
            const at = [0, -0.4, 0.4, -0.8, 0.8].map((aside) => middle + aside).find((place) =>
                place - half >= from + 0.2 && place + half <= to - 0.2 && tall.every(([start, end]) => place + half < start || place - half > end));
            if(at != null && dice.chance(0.7)) {
                put(at);
            }
        };
        for(const { from, to, kind } of walls.back) {
            if(kind === "solid" && (to <= coveredFrom + 0.01 || from >= coveredTo - 0.01)) {
                hang(from, to, tallAtBack, (at) => put(x0 + at, z0 + 0.07, 0, 0, 0, poster));
            }
        }
        for(const { from, to, kind } of x0 > 0 ? walls.left : []) {
            if(kind === "solid") {
                hang(from, to, tallAtLeft, (at) => put(x0 + 0.07, z0 + at, ALONG_LEFT, 0, 0, poster));
            }
        }

        for(const square of free) {
            const [left, back, right, front] = partOf(square, place, ROOMS_FROM);
            const x = (left + right) / 2;
            if(square[1] === place.row) {
                // room to pass before the wall
                put(x, back + 1.9, 0, 1, 0.8, next("thing", theme.things));
                continue;
            }
            const isAtSign = square[0] === place.column + place.width - 1 && square[1] === place.row + place.depth - 1;
            if(isAtSign) {
                put(x - 0.4, back + 0.9, 0, 1, 0.8, next("thing", theme.things));
                continue;
            }
            const { width, depth, draw } = next("group", ROOM_GROUPS);
            put(x, (back + front) / 2, 0, width, depth, draw);
        }
        return pieces;
    }

    private planCommonRoom(agentCount: number, resting: number): void {
        this.common = this.planCommon(this.width, resting);
        this.lounge = [];
        for(const part of this.common) {
            if(part.kind === "nook") {
                this.lounge.push(...part.seats);
                this.blockPieces(part.pieces);
            }
        }
        this.lounge.push(...sofaSeats(this.shelfX, 4.5, 0, SHELF_SEATS));
        this.blockAround([this.shelfX, SHELF_Z], WEEK_SHELF.width, 0.5);
        this.blockAround([this.shelfX, 4.5], 2.7, 0.9);
        this.blockAround([this.shelfX, 6.2], 1.3, 0.8);
        this.blockAround([this.deskX, MY_DESK.z], MY_DESK.width, MY_DESK.depth);
        for(const [x, z] of this.plants()) {
            this.blockAround([x, z], 0.5, 0.5);
        }
        const perRow = 12;
        for(let i = 0; i < Math.max(perRow, agentCount); i++) {
            const row = Math.floor(i / perRow);
            this.lounge.push(seat([1.6 + (i % perRow) * 1.15 + (row % 2) * 0.5, 7.5 + (row % 4) * 0.25], (i % 3 - 1) * 0.5, "stand"));
        }

        this.line = Array.from({ length: Math.max(LINE.length, agentCount) }, (_, i) => {
            const [x, z] = LINE[i % LINE.length];
            const again = Math.floor(i / LINE.length);
            return seat([this.deskX + x + (again % 3) * 0.25, MY_DESK.z + z + again * 0.15], Math.atan2(-x, -1.4 - z), "ask");
        });
    }

    /** Beside my desk and the shelf, at the entrance, and along the wall where no nook fits any more. */
    private plants(): [number, number, number, PlantKind][] {
        const dice = new Dice(this.seed, THROW.COMMON, 1);
        const kind = () => dice.pick(PLANT_KINDS);
        const plants: [number, number, number, PlantKind][] = [
            [this.deskX - 2.4, 0.7, 1.2, kind()], [this.deskX + 2.4, 0.7, 1.2, kind()], [this.width - 0.6, 7.6, 1.2, "tree"],
        ];
        const last = this.common[this.common.length - 1];
        for(let x = last.left + last.width + 0.7; x < this.width - 0.5; x += 1.5) {
            plants.push([x, 0.8, dice.between(1, 1.4), kind()]);
        }
        return plants;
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

    /** Whether one can stand there. */
    isOpen([x, z]: Point): boolean {
        return this.isFree(Math.floor(x / CELL), Math.floor(z / CELL));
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
        const left = Math.min(...this.outline.map(([x0, , , z1]) => onScreen([x0, z1 + margin])[0]));
        const right = Math.max(...this.outline.map(([, z0, x1]) => onScreen([x1 + margin, z0])[0]));
        const [, top] = onScreen([0, 0], WALL_HEIGHT + 0.2);
        const bottom = Math.max(...this.outline.map(([, , x1, z1]) => onScreen([x1 + margin, z1 + margin])[1]));
        return { x: left, y: top, w: right - left, h: bottom - top };
    }

    /** What is at a place on screen besides the people. */
    hit(x: number, y: number): { room: number } | { corner: Corner } | null {
        const press: Point = [x, y];
        const across = x / (ACROSS * PIXELS_PER_METRE);
        const down = y / (DOWN * PIXELS_PER_METRE);
        const onFloor: Point = [(down + across) / 2, (down - across) / 2];
        const pile = this.pileHeight();
        if(isPressed(press, around([this.deskX, MY_DESK.z], MY_DESK.width, MY_DESK.depth, MY_DESK.height)) || isPressed(press, around([this.deskX + PILE.fromDesk, PILE.z], 0.6, 0.6, pile + 0.1))) {
            return { corner: "reports" };
        }
        if(isPressed(press, around([this.shelfX, SHELF_Z], WEEK_SHELF.width, WEEK_SHELF.depth + 0.1, WEEK_SHELF.height))) {
            return { corner: "week" };
        }
        if(isPressed(press, around([this.deskX, 0.1], TASK_BOARD.width, 0.2, TASK_BOARD.top, TASK_BOARD.bottom))) {
            return { corner: "board" };
        }
        const placed = this.rooms.find((one) => isIn(one.area, onFloor));
        return placed == null ? null : { room: placed.room.id };
    }

    roomAreas(): { id: number; area: Area }[] {
        return this.rooms.map(({ room, area }) => ({ id: room.id, area }));
    }

    /** Over the corner at the back of each room. */
    roomSigns(): { id: number; color: number; at: Point }[] {
        return this.rooms.map(({ room, area: [x, z], color }) => ({ id: room.id, color, at: onScreen([x, z], SIGN_HEIGHT) }));
    }

    cornerSigns(): { corner: Corner; at: Point }[] {
        return [
            { corner: "week", at: onScreen([this.shelfX + 0.6, SHELF_Z], WEEK_SHELF.height + 0.35) },
            { corner: "board", at: onScreen([this.deskX, 0], TASK_BOARD.top + 0.2) },
            { corner: "reports", at: onScreen([this.deskX + PILE.fromDesk + 1.2, PILE.z + 0.6]) },
        ];
    }

    private pileHeight(): number {
        return PILE.y + Math.min(PILE.sheets, this.unread.length) * PILE.sheet;
    }

    deskPile(): Vec3 {
        return [this.deskX + PILE.fromDesk, this.pileHeight(), PILE.z];
    }

    dayPile(day: number): Vec3 {
        return [this.shelfX + ((day + 0.5) / 7 - 0.5) * WEEK_SHELF.width, 1.1, SHELF_Z + 0.2];
    }

    boardSpot(): Vec3 {
        return [this.deskX, (TASK_BOARD.bottom + TASK_BOARD.top) / 2, 0.2];
    }

    /** Where the newest note of a room hangs. */
    newestNote(room: number): { at: Vec3; color: string } | null {
        const placed = this.rooms.find((one) => one.room.id === room);
        if(placed == null) {
            return null;
        }
        const index = Math.min(NOTES_ON_BOARD, Math.max(1, placed.room.notes)) - 1;
        return { at: notePlace(...placed.board, 0, index), color: NOTE_COLORS[index % NOTE_COLORS.length] };
    }

    // ---- picture ----

    /** How many work on each task and which seats are taken: the desks, the cushions and the colors of the rooms follow from it. */
    takenSeats(): string {
        return this.rooms.map(({ room, desk: desks, cushion }) => room.crew + [...desks, ...cushion].map((one) => one.by == null ? "-" : "+").join("")).join();
    }

    /** All that stands still, with the reports, cards and notes as they are now. */
    furnish(look: OfficeLook): Model {
        const model = new Model();
        const accent: Accent = (color) => look.accents[color % look.accents.length];
        this.drawGround(model, look);
        append(model, this.drawCommonRoom(look, accent), [0, 0, this.width, ROOMS_FROM - 0.2]);
        for(const placed of this.rooms) {
            append(model, this.drawRoom(placed, look, accent), undefined);
        }
        return model;
    }

    private drawGround(model: Model, look: OfficeLook): void {
        const { width, depth } = this;
        model.spot(width / 2, depth / 2).box(0, -0.42, 0, 240, 0.02, 240, look.outside, { round: 0 });
        for(const [x0, z0, x1, z1] of this.outline) {
            const middle = model.spot((x0 + x1) / 2, (z0 + z1) / 2);
            middle.box(0, -0.4, 0, x1 - x0 + 2 * PLINTH, 0.34, z1 - z0 + 2 * PLINTH, look.base, { round: 0.02 });
            middle.box(0, AISLE_TOP - 0.1, 0, x1 - x0 + 0.04, 0.1, z1 - z0 + 0.04, look.floor, { round: 0, material: look.floorMaterial });
        }
        const dice = new Dice(this.seed, THROW.WINDOWS);
        const isSplit = dice.chance(0.4);
        const split = ([from, to]: Point): Point[] => isSplit && to - from > 2.6 ? [[from, (from + to) / 2 - 0.3], [(from + to) / 2 + 0.3, to]] : [[from, to]];
        const windowsAlongX = this.common.flatMap((part) => part.kind !== "nook" || part.nook.window == null ? []
            : split([part.left + part.nook.window[0], part.left + part.nook.window[1]]));
        const windowsAlongZ: Point[] = split([1, 7]);
        const wallRows = this.floorRows[0] ?? 0;
        for(let row = 0; row < wallRows; row++) {
            windowsAlongZ.push(...split([rowAt(row) + 0.7, rowAt(row) + 2.8]));
        }
        outerWalls(model, look, width, rowAt(wallRows), windowsAlongX, windowsAlongZ);
    }

    private drawCommonRoom(look: OfficeLook, accent: Accent): Model {
        const model = new Model();
        for(const part of this.common) {
            if(part.kind === "nook") {
                // its own numbers: the books and leaves of a nook stay as they are when another is added
                const nook = new Model(part.left * 50 + 11);
                part.pieces.forEach((piece) => piece.draw(nook, look, accent));
                append(model, nook, undefined);
            }
        }
        rug(model, this.shelfX, 5.7, 3.8, 3, look.loungeRug);
        sofa(model, look, this.shelfX, 4.5, 0, 2.7, look.secondSofa);
        coffeeTable(model, look, this.shelfX, 6.2);
        weekShelf(model, look, this.shelfX, SHELF_Z, this.days.map((day) => this.colorsOf(day.reports.filter((report) => report.unread === false).slice(0, SHELF_SHEETS), accent)));

        rug(model, this.deskX, 3.7, 4.2, 3.2, look.deskRug);
        myDesk(model, look, this.deskX, MY_DESK.z);
        reportPile(model, this.deskX + PILE.fromDesk, PILE.y, PILE.z, this.colorsOf(this.unread.slice(0, PILE.sheets), accent).reverse(), PILE.sheet);
        taskBoard(model, look, this.deskX, this.colorsOf(this.board.slice(0, BOARD_CARDS), accent));
        for(const [x, z, size, kind] of this.plants()) {
            plant(model, look, x, z, size, kind);
        }
        return model;
    }

    private colorsOf(list: { project: string }[], accent: Accent): Paint[] {
        return list.map((one) => accent(this.projectColor(one.project)));
    }

    /** The colors of a room are for those at work; where everyone waits it is gray, and its things are pale. */
    private drawRoom(placed: PlacedRoom, look: OfficeLook, accentOf: Accent): Model {
        const { room, area, color, theme } = placed;
        const [x0, z0, x1, z1] = area;
        const isNight = look.hasStrips;
        const isUsed = isAtWork(placed);
        const accent = isUsed ? accentOf(color) : isNight ? "#4a5060" : "#c9cdd2";
        // its own seed: the books of a room stay as they are when another one opens
        const model = new Model(room.id * 31 + 7);
        const bare = look.carpet ?? (isNight ? "#343a48" : "#eceae5");
        const carpet = isUsed ? blend(accent, bare, isNight ? 0.8 : 0.84) : bare;
        const middle = model.spot((x0 + x1) / 2, (z0 + z1) / 2);
        middle.box(0, 0, 0, x1 - x0, CARPET_TOP, z1 - z0, carpet, { round: 0, material: MATERIAL.CARPET });
        middle.light(0, 2.5, 0, 3.2 + Math.max(x1 - x0, z1 - z0) * 0.45, isNight ? [0.95, 0.66, 0.42] : [1, 0.84, 0.62]);
        this.drawBorder(model, placed, accent, isNight && isUsed ? 1.1 : 0, isNight ? 0.03 : 0.09, 0.07);
        partition(model, look, [x0, z0], [x1, z0], placed.walls.back);
        if(x0 > 0) {
            partition(model, look, [x0, z0], [x0, z1], placed.walls.left);
        }
        const accentOfThings: Accent = (one) => isUsed ? accentOf(one) : blend(accentOf(one), bare, 0.6);
        placed.pieces.forEach((piece) => piece.draw(model, look, accentOfThings));
        noteBoard(model, look, ...placed.board, 0, Math.min(NOTES_ON_BOARD, room.notes));
        placed.desk.forEach((one, i) => {
            // one for each of the crew, also while they wait
            if(one.by != null || i < room.crew) {
                desk(model, look, ...one.desk, one.yaw, accent, { hasLamp: (i + room.id) % 3 === 0, screen: one.screen });
            }
        });
        placed.cushion.forEach((one, i) => {
            if(one.by != null || i < room.crew) {
                theme.drawCushion(model, look, ...one.at, i % 2 === 0 ? accent : look.sofa);
            }
        });
        for(const light of model.lights) {
            light.box ??= area;
        }
        return model;
    }

    /** A line along the open sides of a room. */
    private drawBorder(model: Model, { area: [x0, z0, x1, z1] }: PlacedRoom, color: Paint, glow: number, thickness: number, height: number): void {
        const options = { round: 0, glow };
        model.spot((x0 + x1) / 2, z1).box(0, 0.005, 0, x1 - x0 + thickness, height - 0.005, thickness, color, options);
        model.spot(x1, (z0 + z1) / 2).box(0, 0.005, 0, thickness, height - 0.005, z1 - z0 + thickness, color, options);
    }

    /** Screens of those at work, and the lines of the picked room. */
    drawLive(model: Model, pickedRoom: number | null, look: OfficeLook): void {
        for(const placed of this.rooms) {
            for(const one of placed.desk) {
                if(one.busy) {
                    deskScreen(model, ...one.desk, one.yaw, one.screen, placed.area);
                }
            }
            if(placed.room.id === pickedRoom) {
                this.drawBorder(model, placed, PICKED_COLOR, 1.3, 0.07, 0.1);
            }
        }
    }
}

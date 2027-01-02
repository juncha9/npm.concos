import type { OfficeLook } from "./looks.js";
import { darker, lighter, MATERIAL, Model, Spot, type Light, type Paint, type Point, type ShapeOptions, type Vec3 } from "./model.js";

/** Where the light of a lamp may reach; without it, everywhere. */
type LightBox = Light["box"];

export type DeskScreen = "laptop" | "monitor";

export interface DeskOptions {
    width?: number;
    hasLamp?: boolean;
    screen: DeskScreen;
    /** The room the light of the desk lamp stays in. */
    lightBox?: LightBox;
}

const DESK_HEIGHT = 0.74;
const DESK_WIDTH = 1.7;
/** Tilt of an open lid, and where its middle is. */
const LID = { pitch: 0.28, y: 0.16, z: 0.17 };
const MONITOR = { x: -0.1, z: 0.2, width: 0.84, height: 0.84 * 0.58 };
const BULB = "#ffe2ae";
const PAPER = "#ffffff";

/** Where a pile of reports starts on my desk, from the middle of the desk. */
export const MY_DESK_TRAY: Vec3 = [1.1, 0.82, 0.02];

const WHITEBOARD = { width: 1.34, bottom: 0.62, height: 0.86 };
const NOTE = { columns: 4, rows: 3, size: 0.19, stepX: 0.3, stepY: 0.23, left: -0.45, top: 1.24, z: 0.045 };
export const NOTE_COLORS = ["#ffd35c", "#ff9a7a", "#8fd6a4", "#8fbcf5", "#e5a3dc"];

export const WEEK_SHELF = { width: 3.55, height: 2.1, depth: 0.4 };
const SHELF_DAYS = 7;
const SHELF_ROWS = 4;
const FOLDERS_PER_CELL = 7;

export const TASK_BOARD = { width: 3.9, bottom: 0.85, top: 2.35 };
const MAX_CARDS = 24;

const WALL = { height: 2.7, thick: 0.2, sill: 0.7, lintel: 0.3 };

// ---- plants ----

export function plant(model: Model, look: OfficeLook, x: number, z: number, size: number, kind: "leafy" | "tree" | "tall"): void {
    const spot = model.spot(x, z, model.random() * 6);
    spot.box(0, 0, 0, 0.36 * size, 0.32 * size, 0.36 * size, look.pot, { round: 0.1 });
    spot.box(0, 0.3 * size, 0, 0.28 * size, 0.03 * size, 0.28 * size, "#4a3a30", { round: 0.12 });
    if(kind === "tree") {
        spot.box(0, 0.3 * size, 0, 0.06, 0.4 * size, 0.06, "#8a6a4d");
        for(const [ballX, y, ballZ, wide] of [[0, 0.62, 0, 0.56], [0.18, 0.9, 0.06, 0.4], [-0.16, 0.86, -0.1, 0.38], [0.02, 1.1, -0.04, 0.32]]) {
            spot.box(ballX * size, y * size, ballZ * size, wide * size, wide * size * 0.85, wide * size, look.leaf, { round: 0.3, material: MATERIAL.LEAVES });
        }
        return;
    }
    if(kind === "tall") {
        for(let i = 0; i < 5; i++) {
            const turn = i * 1.3;
            const blade = model.spot(x + Math.sin(turn) * 0.07 * size, z + Math.cos(turn) * 0.07 * size, turn);
            const height = (0.5 + model.random() * 0.35) * size;
            blade.box(0, 0.3 * size, 0, 0.1 * size, height, 0.04, i % 2 === 1 ? look.leaf : lighter(look.leaf, 0.2), { round: 0.05, pitch: 0.14 });
        }
        return;
    }
    for(let i = 0; i < 7; i++) {
        const turn = i * 0.9 + model.random();
        const height = 0.45 + model.random() * 0.5;
        const stem = model.spot(x + Math.sin(turn) * 0.14 * size, z + Math.cos(turn) * 0.14 * size, turn);
        stem.box(0, 0.3 * size, 0, 0.03, height * size, 0.03, darker(look.leaf, 0.3), { round: 0.01 });
        stem.box(0, (0.2 + height) * size, 0.06 * size, 0.2 * size, 0.06 * size, 0.36 * size, i % 2 === 1 ? look.leaf : lighter(look.leaf, 0.14), { round: 0.1, roundY: 0.03, pitch: 0.5 });
    }
}

// ---- desks ----

/** Looks along the front of `spot`, its back to the other side. */
function chair(spot: Spot, look: OfficeLook, color: Paint): void {
    spot.box(0, 0.05, 0, 0.44, 0.04, 0.1, look.legs, { round: 0.02 });
    spot.box(0, 0.05, 0, 0.1, 0.05, 0.44, look.legs, { round: 0.02 });
    spot.box(0, 0.08, 0, 0.06, 0.32, 0.06, look.legs, { round: 0.02 });
    spot.box(0, 0.38, 0, 0.48, 0.09, 0.46, color, { round: 0.1, roundY: 0.04 });
    spot.box(0, 0.52, -0.23, 0.44, 0.44, 0.07, color, { round: 0.05, roundY: 0.08 });
    spot.box(0, 0.42, -0.25, 0.06, 0.16, 0.04, look.legs);
}

function cup(spot: Spot, x: number, y: number, z: number, color: Paint, height = 0.12): void {
    spot.box(x, y, z, 0.1, height, 0.1, color, { round: 0.05, roundY: 0.01 });
}

function laptop(spot: Spot, look: OfficeLook, x: number, y: number, z: number, width: number): void {
    spot.box(x, y, z, width, 0.025, 0.36, look.metal, { round: 0.02 });
    spot.box(x, y + 0.01, z + 0.19, width, 0.32, 0.025, look.metal, { round: 0.02, pitch: LID.pitch });
}

/** Small things people leave on their desks. */
function belongings(model: Model, spot: Spot, look: OfficeLook, width: number, accent: Paint): void {
    const y = DESK_HEIGHT;
    if(model.random() < 0.7) {
        cup(spot, width / 2 - 0.2, y, -0.16, accent, 0.11);
    }
    if(model.random() < 0.6) {
        spot.box(-width / 2 + 0.25, y, 0.1, 0.3, 0.02, 0.22, look.white, { round: 0.005, yaw: 0.2 });
        spot.box(-width / 2 + 0.24, y + 0.02, 0.09, 0.28, 0.02, 0.2, PAPER, { round: 0.005, yaw: -0.1 });
    }
    if(model.random() < 0.45) {
        for(let i = 0; i < 3; i++) {
            spot.box(width / 2 - 0.28, y + i * 0.05, 0.2, 0.3 - i * 0.03, 0.045, 0.2, model.pick(look.accents), { round: 0.01, yaw: i * 0.15 - 0.1 });
        }
    }
    if(model.random() < 0.4) {
        spot.box(-width / 2 + 0.16, y, -0.2, 0.13, 0.11, 0.13, look.pot, { round: 0.04 });
        spot.box(-width / 2 + 0.16, y + 0.1, -0.2, 0.2, 0.18, 0.2, look.leaf, { round: 0.09, material: MATERIAL.LEAVES });
    }
}

/** With its chair, at z -0.72 of it, from which one looks along `yaw`. */
export function desk(model: Model, look: OfficeLook, x: number, z: number, yaw: number, accent: Paint, options: DeskOptions): void {
    const spot = model.spot(x, z, yaw);
    const width = options.width ?? DESK_WIDTH;
    spot.box(0, 0.68, 0, width, 0.06, 0.82, look.wood, { round: 0.05, roundY: 0.02 });
    for(const side of [-1, 1]) {
        const legX = side * (width / 2 - 0.1);
        spot.box(legX, 0, -0.3, 0.05, 0.69, 0.05, look.legs, { round: 0.02 });
        spot.box(legX, 0, 0.3, 0.05, 0.69, 0.05, look.legs, { round: 0.02 });
        spot.box(legX, 0.62, 0, 0.04, 0.05, 0.6, look.legs, { round: 0.02 });
    }
    spot.box(width / 2 - 0.3, 0.1, 0.02, 0.38, 0.6, 0.6, look.white, { round: 0.03 });
    spot.box(width / 2 - 0.3, 0.38, 0.325, 0.2, 0.025, 0.02, look.legs);
    if(look.hasStrips === true && options.screen === "laptop") {
        spot.box(0, 0.66, 0.415, width - 0.1, 0.025, 0.02, accent, { round: 0.005, glow: 1.3 });
    }
    if(options.screen === "monitor") {
        spot.box(MONITOR.x, DESK_HEIGHT, MONITOR.z, 0.26, 0.02, 0.18, look.legs, { round: 0.02 });
        spot.box(MONITOR.x, DESK_HEIGHT, MONITOR.z, 0.05, 0.16, 0.04, look.legs, { round: 0.01 });
        spot.box(MONITOR.x, DESK_HEIGHT + 0.13, MONITOR.z, MONITOR.width, MONITOR.height, 0.05, look.legs, { round: 0.02 });
        spot.box(MONITOR.x, DESK_HEIGHT + 0.155, MONITOR.z - 0.022, MONITOR.width - 0.06, MONITOR.height - 0.05, 0.02, "#151b26", { round: 0.005 });
        spot.box(-0.1, DESK_HEIGHT, -0.16, 0.5, 0.025, 0.16, look.white, { round: 0.02 });
        spot.box(0.3, DESK_HEIGHT, -0.16, 0.08, 0.03, 0.12, look.white, { round: 0.03 });
    }
    else {
        laptop(spot, look, -0.05, DESK_HEIGHT, -0.02, 0.5);
        spot.box(-0.05, DESK_HEIGHT + 0.12, 0.222, 0.07, 0.07, 0.01, accent, { round: 0.02, pitch: LID.pitch });
    }
    belongings(model, spot, look, width, accent);
    if(options.hasLamp === true) {
        const lampX = -width / 2 + 0.16;
        spot.box(lampX, DESK_HEIGHT, 0.24, 0.16, 0.03, 0.16, look.trim, { round: 0.06 });
        spot.box(lampX, DESK_HEIGHT + 0.02, 0.24, 0.03, 0.44, 0.03, look.trim);
        spot.box(lampX + 0.1, 1.17, 0.2, 0.26, 0.1, 0.18, look.trim, { round: 0.05 });
        spot.box(lampX + 0.1, 1.15, 0.2, 0.2, 0.03, 0.13, BULB, { round: 0.03, glow: 1.5 });
        spot.light(lampX + 0.14, 1.08, 0.05, 2.2, [1.1, 0.78, 0.46], options.lightBox);
    }
    chair(spot.spot(0, -0.78), look, look.chair);
}

/** The screen of such a desk while someone works at it, and its light. */
export function deskScreen(model: Model, x: number, z: number, yaw: number, screen: DeskScreen, lightBox?: LightBox): void {
    const spot = model.spot(x, z, yaw);
    if(screen === "monitor") {
        spot.box(MONITOR.x, DESK_HEIGHT + 0.16, MONITOR.z - 0.034, MONITOR.width - 0.07, MONITOR.height - 0.06, 0.02, "#24405c", { round: 0.005, material: MATERIAL.SCREEN, glow: 0.85 });
        spot.light(MONITOR.x, 1.05, -0.15, 1.3, [0.3, 0.45, 0.6], lightBox);
        return;
    }
    // on the side of the lid that faces the chair
    const out = 0.014;
    const middle = DESK_HEIGHT + 0.01 + LID.y + Math.sin(LID.pitch) * out;
    spot.box(-0.05, middle - 0.14, LID.z - Math.cos(LID.pitch) * out, 0.45, 0.28, 0.02, "#3c6488", { round: 0.005, pitch: LID.pitch, material: MATERIAL.SCREEN, glow: 0.85 });
    spot.light(-0.05, 1, -0.1, 1.3, [0.3, 0.45, 0.6], lightBox);
}

/** The large desk of the user. Reports lie on the dark tray at its left, whose top is at `MY_DESK_TRAY`. */
export function myDesk(model: Model, look: OfficeLook, x: number, z: number, lightBox?: LightBox): void {
    const spot = model.spot(x, z);
    const width = 3;
    spot.box(0, 0.7, 0, width, 0.08, 1, look.darkWood, { round: 0.06, roundY: 0.02 });
    for(const side of [-1, 1]) {
        spot.box(side * (width / 2 - 0.22), 0, 0, 0.34, 0.71, 0.84, darker(look.darkWood, 0.18), { round: 0.03 });
    }
    spot.box(0, 0.2, 0.36, width - 0.7, 0.52, 0.05, darker(look.darkWood, 0.1));
    if(look.hasStrips === true) {
        spot.box(0, 0.66, 0.5, width - 0.1, 0.03, 0.03, look.neon ?? look.strip, { round: 0.005, glow: 1.4 });
    }
    laptop(spot, look, -0.2, 0.78, -0.05, 0.56);
    spot.box(MY_DESK_TRAY[0], 0.78, MY_DESK_TRAY[2], 0.5, 0.04, 0.6, look.legs, { round: 0.02 });
    cup(spot, 0.5, 0.78, -0.1, look.accents[0]);
    const lampX = -1.25;
    spot.box(lampX, 0.78, 0.2, 0.18, 0.03, 0.18, look.trim, { round: 0.07 });
    spot.box(lampX, 0.8, 0.2, 0.03, 0.5, 0.03, look.trim);
    spot.box(lampX + 0.12, 1.26, 0.16, 0.3, 0.12, 0.22, look.trim, { round: 0.06 });
    spot.box(lampX + 0.12, 1.24, 0.16, 0.22, 0.03, 0.16, BULB, { round: 0.04, glow: 1.5 });
    spot.light(lampX + 0.2, 1.15, 0, 3, [1.2, 0.85, 0.5], lightBox);
    chair(spot.spot(0, -0.9), look, look.accents[0]);
}

/** From the lowest report up, each `sheet` high: white pages under a cover of its color. Returns the height of the top. */
export function reportPile(model: Model, x: number, y: number, z: number, colors: Paint[], sheet: number): number {
    const spot = model.spot(x, z);
    colors.forEach((color, i) => {
        const offset = ((i * 37) % 5 - 2) * 0.012;
        const yaw = ((i * 53) % 7 - 3) * 0.03;
        const from = y + i * sheet;
        spot.box(offset, from, 0, 0.37, sheet * 0.5, 0.49, PAPER, { round: 0.006, yaw });
        spot.box(offset, from + sheet * 0.48, 0, 0.38, sheet * 0.46, 0.5, color, { round: 0.008, yaw });
    });
    return y + colors.length * sheet;
}

// ---- lounge ----

export function sofa(model: Model, look: OfficeLook, x: number, z: number, yaw: number, width: number, color: Paint): void {
    const spot = model.spot(x, z, yaw);
    spot.box(0, 0.08, 0, width, 0.28, 0.86, color, { round: 0.1 });
    spot.box(0, 0.3, -0.34, width, 0.5, 0.22, color, { round: 0.1 });
    for(const side of [-1, 1]) {
        spot.box(side * (width / 2 - 0.1), 0.1, 0, 0.22, 0.5, 0.88, darker(color, 0.06), { round: 0.1 });
        spot.box(side * (width / 2 - 0.14), 0, 0.32, 0.06, 0.12, 0.06, look.legs);
    }
    const seats = Math.max(1, Math.round((width - 0.4) / 0.8));
    for(let i = 0; i < seats; i++) {
        spot.box((i - (seats - 1) / 2) * ((width - 0.44) / seats), 0.33, 0.06, (width - 0.5) / seats, 0.14, 0.64, lighter(color, 0.1), { round: 0.09 });
    }
    spot.box(width / 2 - 0.42, 0.46, -0.14, 0.34, 0.32, 0.14, model.pick(look.accents), { round: 0.1, pitch: -0.3 });
}

/** To sit on. */
export function cushion(model: Model, _look: OfficeLook, x: number, z: number, color: Paint): void {
    model.spot(x, z).box(0, 0, 0, 0.62, 0.29, 0.62, color, { round: 0.16 });
}

export function coffeeTable(model: Model, look: OfficeLook, x: number, z: number): void {
    const spot = model.spot(x, z);
    spot.box(0, 0.3, 0, 1.3, 0.06, 0.8, look.wood, { round: 0.2, roundY: 0.02 });
    spot.box(0, 0, 0, 0.8, 0.31, 0.4, look.legs, { round: 0.1 });
    cup(spot, -0.3, 0.36, 0.1, look.accents[0], 0.1);
    spot.box(0.25, 0.36, -0.05, 0.36, 0.03, 0.26, look.accents[3], { round: 0.01, yaw: 0.4 });
}

export function floorLamp(model: Model, look: OfficeLook, x: number, z: number, lightBox?: LightBox): void {
    const spot = model.spot(x, z, 0.4);
    spot.box(0, 0, 0, 0.34, 0.04, 0.34, look.legs, { round: 0.14 });
    spot.box(0, 0.03, 0, 0.035, 1.46, 0.035, look.trim);
    spot.box(0, 1.4, 0, 0.42, 0.3, 0.42, "#f6dfb4", { round: 0.14, roundY: 0.04, glow: 0.95 });
    spot.light(0, 1.25, 0.1, 4.2, [1.15, 0.82, 0.5], lightBox);
}

/** Hangs with its lower edge at `height`. */
export function pendant(model: Model, look: OfficeLook, x: number, z: number, height: number, color: Paint, lightBox?: LightBox): void {
    const spot = model.spot(x, z);
    spot.box(0, height + 0.16, 0, 0.02, 2.9 - height, 0.02, look.legs);
    spot.box(0, height, 0, 0.34, 0.2, 0.34, color, { round: 0.14, roundY: 0.08 });
    spot.box(0, height - 0.015, 0, 0.24, 0.03, 0.24, "#ffe5b5", { round: 0.1, glow: 1.5 });
    spot.light(0, height - 0.1, 0, 3.4, [1, 0.73, 0.43], lightBox);
}

export function rug(model: Model, x: number, z: number, width: number, depth: number, color: Paint): void {
    model.spot(x, z).box(0, 0.015, 0, width, 0.06, depth, color, { round: 0.05, roundY: 0.01, material: MATERIAL.RUG });
}

// ---- shelves and boards ----

export function bookshelf(model: Model, look: OfficeLook, x: number, z: number, yaw: number, width: number, height: number): void {
    const spot = model.spot(x, z, yaw);
    spot.box(0, 0.01, -0.14, width - 0.02, height - 0.03, 0.03, darker(look.wood, 0.25));
    for(const side of [-1, 1]) {
        spot.box(side * (width / 2 - 0.02), 0, 0, 0.05, height, 0.32, look.wood, { round: 0.01 });
    }
    const rows = Math.max(1, Math.round(height / 0.42));
    const step = (height - 0.04) / rows;
    for(let row = 0; row <= rows; row++) {
        // the top board covers the sides, the others end between them
        const isTop = row === rows;
        spot.box(0, row * step, 0, isTop === true ? width + 0.03 : width - 0.04, 0.05, isTop === true ? 0.34 : 0.3, look.wood, { round: 0.01 });
        if(isTop === true) {
            break;
        }
        let along = -width / 2 + 0.1;
        while(along < width / 2 - 0.16) {
            const thick = 0.05 + model.random() * 0.05;
            const tall = Math.min(0.2 + model.random() * 0.12, step - 0.07);
            if(model.random() < 0.82) {
                const color = model.random() < 0.55 ? model.pick(look.accents) : model.pick([look.white, look.sofa, look.secondSofa, look.darkWood]);
                spot.box(along + thick / 2, row * step + 0.045, 0.01, thick, tall, 0.2, color, { round: 0.008 });
            }
            else {
                along += 0.1;
            }
            along += thick + 0.008;
        }
    }
}

export function serverRack(model: Model, look: OfficeLook, x: number, z: number, yaw: number): void {
    const spot = model.spot(x, z, yaw);
    spot.box(0, 0, 0, 0.5, 1.3, 0.5, look.hasStrips === true ? "#20242e" : "#565d68", { round: 0.03 });
    for(let i = 0; i < 5; i++) {
        spot.box(0, 0.15 + i * 0.22, 0.25, 0.4, 0.14, 0.02, "#2d333e", { round: 0.01 });
        spot.box(0.12, 0.2 + i * 0.22, 0.26, 0.05, 0.04, 0.02, i % 2 === 1 ? "#7dffb0" : "#6fd0ff", { round: 0.005, glow: 1.4 });
    }
}

/** A whiteboard on legs; its notes fill rows of four from the upper left. */
export function noteBoard(model: Model, look: OfficeLook, x: number, z: number, yaw: number, notes: number): void {
    const spot = model.spot(x, z, yaw);
    for(const side of [-1, 1]) {
        spot.box(side * 0.62, 0, 0, 0.05, 1.45, 0.04, look.legs);
        spot.box(side * 0.62, 0.02, 0, 0.06, 0.04, 0.5, look.legs);
    }
    spot.box(0, WHITEBOARD.bottom, 0, WHITEBOARD.width, WHITEBOARD.height, 0.06, look.trim, { round: 0.03 });
    spot.box(0, WHITEBOARD.bottom + 0.04, 0.03, WHITEBOARD.width - 0.08, WHITEBOARD.height - 0.08, 0.02, "#fdfdfb", { round: 0.01 });
    for(let i = 0; i < Math.min(notes, NOTE.columns * NOTE.rows); i++) {
        const [noteX, noteY] = noteOnBoard(i);
        spot.box(noteX, noteY - NOTE.size / 2, NOTE.z, NOTE.size, NOTE.size, 0.02, NOTE_COLORS[i % NOTE_COLORS.length], { round: 0.005 });
    }
}

function noteOnBoard(index: number): [number, number] {
    const place = Math.max(0, Math.min(index, NOTE.columns * NOTE.rows - 1));
    return [NOTE.left + (place % NOTE.columns) * NOTE.stepX, NOTE.top + NOTE.size / 2 - Math.floor(place / NOTE.columns) * NOTE.stepY - 0.02];
}

/** The middle of a note on a board that stands there. */
export function notePlace(x: number, z: number, yaw: number, index: number): Vec3 {
    const [noteX, noteY] = noteOnBoard(index);
    const [atX, atZ] = new Spot(new Model(), x, z, yaw).at(noteX, NOTE.z);
    return [atX, noteY, atZ];
}

/** Seven bays, the last one for today; `days` holds the colors of the reports of each, from the bottom up. */
export function weekShelf(model: Model, look: OfficeLook, x: number, z: number, days: Paint[][], lightBox?: LightBox): void {
    const spot = model.spot(x, z);
    const width = WEEK_SHELF.width - 0.05;
    const bay = width / SHELF_DAYS;
    const step = (WEEK_SHELF.height - 0.05) / SHELF_ROWS;
    spot.box(0, 0.01, -0.17, width, WEEK_SHELF.height - 0.03, 0.03, darker(look.wood, 0.3));
    for(let i = 0; i <= SHELF_DAYS; i++) {
        spot.box(-width / 2 + i * bay, 0, 0, 0.05, WEEK_SHELF.height - 0.01, WEEK_SHELF.depth - 0.02, look.wood, { round: 0.01 });
    }
    for(let row = 0; row <= SHELF_ROWS; row++) {
        spot.box(0, row * step, 0, WEEK_SHELF.width + 0.02, 0.05, WEEK_SHELF.depth, look.wood, { round: 0.01 });
    }
    for(let day = 0; day < SHELF_DAYS; day++) {
        const isToday = day === SHELF_DAYS - 1;
        const left = -width / 2 + day * bay;
        spot.box(left + bay / 2, WEEK_SHELF.height - 0.02, 0.2, 0.3, 0.1, 0.03, isToday === true ? look.accents[0] : look.trim, { round: 0.01, glow: isToday === true ? 0.9 : 0 });
        (days[day] ?? []).slice(-SHELF_ROWS * FOLDERS_PER_CELL).forEach((color, i) => {
            const row = Math.floor(i / FOLDERS_PER_CELL);
            // as tall as before when more are put beside it
            const tall = 0.28 + ((i * 47 + day * 31) % 11) * 0.01;
            spot.box(left + 0.075 + (i % FOLDERS_PER_CELL) * 0.056, row * step + 0.045, 0.03, 0.048, tall, 0.28, color, { round: 0.008 });
        });
    }
    spot.light(0, 2.3, 1.1, 3, [0.5, 0.36, 0.2], lightBox);
}

/** A screen on the wall at z 0, with a card for every task that nobody is on. */
export function taskBoard(model: Model, look: OfficeLook, x: number, cards: Paint[], lightBox?: LightBox): void {
    const spot = model.spot(x, 0.06);
    const isDark = look.hasStrips;
    spot.box(0, TASK_BOARD.bottom, 0, TASK_BOARD.width, TASK_BOARD.top - TASK_BOARD.bottom, 0.08, look.legs, { round: 0.04 });
    spot.box(0, 0.9, 0.04, 3.78, 1.4, 0.02, isDark === true ? "#131a28" : "#f3f6f8", { round: 0.01, glow: isDark === true ? 0.9 : 0.75 });
    const shown = cards.slice(0, MAX_CARDS);
    const isDense = shown.length > 12;
    const columns = isDense === true ? 4 : 3;
    const stepX = isDense === true ? 0.93 : 1.25;
    const stepY = isDense === true ? 0.19 : 0.25;
    const width = isDense === true ? 0.83 : 1.05;
    const height = isDense === true ? 0.14 : 0.18;
    const dot = isDense === true ? 0.065 : 0.08;
    const columnX = (column: number) => (column - (columns - 1) / 2) * stepX;
    for(let column = 0; column < columns; column++) {
        spot.box(columnX(column), 2.13, 0.05, width, 0.07, 0.02, look.accents[[2, 3, 5, 0][column]], { round: 0.005, glow: 0.95 });
    }
    shown.forEach((color, i) => {
        const column = i % columns;
        const cardX = columnX(column);
        const row = Math.floor(i / columns);
        const middle = 2.1 - height / 2 - 0.04 - row * stepY;
        const line = (0.6 - 0.1 * ((row + column) % 3)) * (width / 1.05);
        spot.box(cardX, middle - height / 2, 0.05, width, height, 0.02, isDark === true ? "#2a3850" : PAPER, { round: 0.01, glow: 0.95 });
        spot.box(cardX - width / 2 + 0.05 + dot / 2, middle - dot / 2, 0.06, dot, dot, 0.02, color, { round: 0.01, glow: 1 });
        spot.box(cardX - width / 2 + 0.09 + dot + line / 2, middle - 0.02, 0.06, line, 0.04, 0.02, isDark === true ? "#8fa3c6" : "#a9b4bf", { round: 0, glow: 0.95 });
    });
    spot.light(0, 1.6, 0.9, 3, isDark === true ? [0.25, 0.4, 0.7] : [0.3, 0.35, 0.4], lightBox);
}

// ---- kitchen ----

/** A row of cupboards, 3.9 wide, with a coffee machine, a sink and fruit. */
export function kitchen(model: Model, look: OfficeLook, x: number, z: number): void {
    const spot = model.spot(x, z);
    const width = 3.9;
    const doors = 5;
    spot.box(0, 0, 0, width, 0.85, 0.66, look.kitchen, { round: 0.03 });
    for(let i = 0; i < doors; i++) {
        const doorX = -width / 2 + (i + 0.5) * width / doors;
        spot.box(doorX, 0.1, 0.33, width / doors - 0.06, 0.66, 0.03, lighter(look.kitchen, 0.08), { round: 0.01 });
        spot.box(doorX, 0.64, 0.35, 0.22, 0.025, 0.03, look.trim, { round: 0.01 });
    }
    spot.box(0, 0.84, 0.02, width + 0.06, 0.07, 0.74, look.counter, { round: 0.02 });
    spot.box(-1.2, 0.9, 0, 0.44, 0.51, 0.4, look.hasStrips === true ? "#1c2029" : "#474e58", { round: 0.05 });
    spot.box(-1.2, 1.1, 0.2, 0.3, 0.1, 0.03, "#ffd59a", { round: 0.01, glow: 1 });
    cup(spot, -1.2, 0.91, 0.27, look.white, 0.1);
    for(let i = 0; i < 4; i++) {
        cup(spot, -0.6 + i * 0.17, 0.91, 0.08, look.accents[i]);
    }
    spot.box(0.6, 0.9, 0.05, 0.6, 0.03, 0.4, look.metal, { round: 0.06 });
    spot.box(0.6, 0.91, -0.18, 0.04, 0.3, 0.04, look.metal);
    spot.box(0.6, 1.18, -0.08, 0.05, 0.04, 0.24, look.metal);
    spot.box(1.5, 0.91, 0, 0.3, 0.14, 0.3, look.darkWood, { round: 0.14, roundY: 0.06 });
    [[-0.06, 0], [0.07, 0.04], [0, -0.07]].forEach(([fruitX, fruitZ], i) => {
        spot.box(1.5 + fruitX, 1.02, fruitZ, 0.12, 0.12, 0.12, ["#f08a4b", "#e2574c", "#f4c04e"][i], { round: 0.06 });
    });
}

/** A counter to drink coffee at; stools go at its front, 0.95 from its middle. */
export function bar(model: Model, look: OfficeLook, x: number, z: number): void {
    const spot = model.spot(x, z);
    spot.box(0, 0, 0, 2.8, 0.95, 0.5, look.darkWood, { round: 0.04 });
    for(let i = 0; i < 14; i++) {
        spot.box(-1.3 + i * 0.2, 0.05, 0.25, 0.06, 0.84, 0.04, darker(look.darkWood, 0.22), { round: 0.01 });
    }
    spot.box(0, 0.94, 0.04, 3, 0.07, 0.74, look.wood, { round: 0.06, roundY: 0.02 });
    if(look.hasStrips === true) {
        spot.box(0, 0.9, 0.4, 2.8, 0.025, 0.02, look.neon ?? look.strip, { round: 0.005, glow: 1.5 });
    }
    cup(spot, -0.8, 1.01, 0, look.accents[1]);
    spot.box(0.9, 1.01, 0.05, 0.12, 0.24, 0.12, look.leaf, { round: 0.05 });
    spot.box(0.9, 1.2, 0.05, 0.24, 0.2, 0.24, lighter(look.leaf, 0.15), { round: 0.1, material: MATERIAL.LEAVES });
}

export function stool(model: Model, look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z);
    spot.box(0, 0, 0, 0.34, 0.04, 0.34, look.legs, { round: 0.14 });
    spot.box(0, 0.03, 0, 0.05, 0.63, 0.05, look.legs);
    spot.box(0, 0.64, 0, 0.38, 0.09, 0.38, color, { round: 0.16, roundY: 0.03 });
}

// ---- walls ----

/** One outer wall on the line `spot` looks away from; `side` is 1 when it runs to the left of the spot, -1 to the right. */
function outerWall(spot: Spot, look: OfficeLook, length: number, side: 1 | -1, windows: [number, number][]): void {
    // parts that lie over others stand out by `out` on both sides
    const part = (from: number, to: number, y: number, height: number, color: Paint, out = 0, options: ShapeOptions = {}) => {
        spot.box(side * (from + to) / 2, y, -WALL.thick / 2, to - from, height, WALL.thick + out * 2, color, { round: 0.01, ...options });
    };
    const windowTop = WALL.height - WALL.lintel;
    let solidFrom = 0;
    for(const [from, to] of [...windows].sort((a, b) => a[0] - b[0])) {
        part(solidFrom, from, 0, WALL.height, look.wall);
        part(from, to, 0, WALL.sill, look.wall);
        part(from, to, windowTop, WALL.lintel, look.wall);
        part(from - 0.04, to + 0.04, WALL.sill - 0.02, 0.06, look.trim, 0.03);
        part(from - 0.01, to + 0.01, windowTop - 0.04, 0.05, look.trim, 0.01);
        const panes = Math.max(1, Math.round((to - from) / 1.1));
        for(let i = 0; i <= panes; i++) {
            const at = from + (to - from) * i / panes;
            part(at - 0.025, at + 0.025, WALL.sill, windowTop - WALL.sill + 0.005, look.trim, 0.016);
        }
        part(from, to, 1.75, 0.04, look.trim, 0.005);
        spot.pane(side * (from + to) / 2, WALL.sill + 0.03, -WALL.thick / 2, to - from, windowTop - WALL.sill - 0.06, 0.02, look.glass.color, look.glass.seen + 0.1);
        solidFrom = to;
    }
    part(solidFrom, length, 0, WALL.height, look.wall);
    if(look.panel != null && look.panel.outer > 0) {
        const { color, outer } = look.panel;
        const boards = { round: 0, material: MATERIAL.BOARDS };
        // below the windows all along, and between them when the boards reach higher
        part(0, length, 0, Math.min(outer, WALL.sill - 0.03), color, 0.012, boards);
        if(outer > WALL.sill) {
            let from = 0;
            for(const [start, end] of [...[...windows].sort((a, b) => a[0] - b[0]), [length, length]]) {
                part(from, start, WALL.sill - 0.03, outer - WALL.sill + 0.03, color, 0.012, boards);
                from = end;
            }
        }
        else {
            part(0, length, outer, 0.05, darker(color, 0.2), 0.03);
        }
    }
    part(-0.01, length + 0.01, 0, 0.12, look.hasStrips === true ? look.trim : darker(look.wall, 0.12), 0.02);
    part(-0.01, length + 0.01, WALL.height - 0.01, 0.07, look.trim, 0.02);
    if(look.hasStrips === true) {
        const thickness = look.neon == null ? 0.03 : 0.08;
        part(0.02, length - 0.02, WALL.height - 0.07 - thickness, thickness, look.neon ?? look.strip, 0.012, { glow: look.neon == null ? 1.2 : 1.6 });
    }
}

/** The two walls at the back, along z 0 and x 0. Windows are given from and to, along each wall. */
export function outerWalls(model: Model, look: OfficeLook, width: number, depth: number, windowsX: [number, number][], windowsZ: [number, number][]): void {
    outerWall(model.spot(0, 0), look, width, 1, windowsX);
    outerWall(model.spot(0, 0, Math.PI / 2), look, depth, -1, windowsZ);
    const corner = model.spot(-WALL.thick / 2, -WALL.thick / 2);
    corner.box(0, 0, 0, WALL.thick, WALL.height, WALL.thick, look.wall, { round: 0 });
    corner.box(0, WALL.height - 0.01, 0, WALL.thick + 0.04, 0.07, WALL.thick + 0.04, look.trim, { round: 0.01 });
}

/** A stretch of a wall between two places, in metres along it. "half" is solid below and glass above, "window" has a pane in its middle. */
export interface WallPart {
    from: number;
    to: number;
    kind: "solid" | "glass" | "half" | "window";
}

const PARTITION = { height: 1.5, thick: 0.14, half: 0.62, sill: 0.55, lintel: 0.2, side: 0.28 };
/** Slim metal bars hold sheets of glass about this wide; a milky film is at the height of who sits. */
const SHEET = { width: 1.15, bar: 0.05, deep: 0.08, film: [0.62, 0.95] };

/** A wall between two places, up to the heads of people. */
export function partition(model: Model, look: OfficeLook, from: Point, to: Point, parts: WallPart[]): void {
    const { height, thick, half, sill, lintel, side } = PARTITION;
    const isNight = look.hasStrips === true;
    const body = look.partition ?? (isNight ? "#525a6c" : "#f5f3ee");
    const metal = look.panel != null ? darker(look.panel.color, isNight ? 0 : 0.35) : isNight ? "#aab2c2" : "#474d57";
    const boardsUpTo = look.panel?.inner ?? 0;
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const spot = model.spot((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, Math.atan2(from[1] - to[1], to[0] - from[0]));
    const box = (start: number, end: number, low: number, high: number, deep: number, color: Paint) =>
        spot.box((start + end) / 2 - length / 2, low, 0, end - start, high - low, deep, color, { round: 0.008 });
    const boards = (start: number, end: number, high: number) => {
        if(boardsUpTo > 0) {
            spot.box((start + end) / 2 - length / 2, 0, 0, end - start, Math.min(high, boardsUpTo), thick + 0.02, look.panel!.color, { round: 0, material: MATERIAL.BOARDS });
        }
    };
    const glass = (start: number, end: number, low: number, high: number) => {
        const { bar, deep } = SHEET;
        const sheets = Math.max(1, Math.round((end - start) / SHEET.width));
        box(start, end, low, low + bar, deep, metal);
        box(start, end, high - bar, high, deep, metal);
        for(let i = 0; i <= sheets; i++) {
            const at = start + (end - start - bar) * i / sheets;
            box(at, at + bar, low, high, deep, metal);
        }
        spot.pane((start + end) / 2 - length / 2, low + bar, 0, end - start, high - low - 2 * bar, 0.02, isNight ? "#a9dbe6" : "#a8d3dc", isNight ? 0.2 : 0.3);
    };
    for(const { from: start, to: end, kind } of parts) {
        if(kind === "glass") {
            glass(start, end, 0, height);
            const [low, high] = SHEET.film;
            spot.pane((start + end) / 2 - length / 2, low, 0, end - start - 2 * SHEET.bar, high - low, 0.05, isNight ? "#dfe8f2" : "#ffffff", isNight ? 0.24 : 0.6);
        }
        else if(kind === "half") {
            box(start, end, 0, half, thick, body);
            boards(start, end, half);
            glass(start, end, half, height);
        }
        else if(kind === "window") {
            box(start, end, 0, sill, thick, body);
            boards(start, end, sill);
            box(start, start + side, sill, height, thick, body);
            box(end - side, end, sill, height, thick, body);
            box(start + side, end - side, height - lintel, height, thick, body);
            glass(start + side, end - side, sill, height - lintel);
        }
        else {
            box(start, end, 0, height, thick, body);
            boards(start, end, height);
        }
    }
    box(-thick / 2, length + thick / 2, height - 0.01, height + 0.04, thick + 0.02, look.partitionTop ?? (isNight ? "#6f788b" : "#d3d6d8"));
    if(look.neon != null) {
        spot.box(0, height + 0.04, 0, length, 0.03, 0.05, look.neon, { round: 0.005, glow: 1.5 });
    }
}

import { bookshelf, coffeeTable, plant, sofa } from "./furniture.js";
import type { OfficeLook } from "./looks.js";
import { darker, lighter, MATERIAL, type Paint, type Spot } from "./model.js";
import { cafeChair } from "./nook-furniture.js";
import { pulled, type DrawThing } from "./room-furniture.js";

/** What every kind of room has: storage, machines, pictures and places to sit together. */

const QUARTER_TURN = Math.PI / 2;
const PAPER = "#ffffff";

/** Something against a wall, less than 0.5 deep and low enough to stand before glass. */
export interface SideThing {
    width: number;
    draw: DrawThing;
    /** Hides what hangs on the wall behind it. */
    isTall?: boolean;
}

/** Far enough from the wall that no leaf goes through it. */
export const wallPlant = (size: number): DrawThing => pulled(0.17, (spot, look, _accent, kind) => plant(spot.model, look, spot.x, spot.z, size, (["leafy", "tree", "tall"] as const)[kind]));

/** Drawers, with something on top. */
const cabinet: DrawThing = (spot, look, accent, kind) => {
    const body = look.hasStrips ? "#6b7385" : "#e4e6e8";
    for(const side of [-1, 1]) {
        spot.box(side * 0.26, 0, 0, 0.5, 0.78, 0.42, body, { round: 0.02 });
        for(let i = 0; i < 3; i++) {
            spot.box(side * 0.26, 0.06 + i * 0.24, 0.212, 0.44, 0.21, 0.015, i === kind && side === 1 ? accent : lighter(body, 0.3), { round: 0.01 });
            spot.box(side * 0.26, 0.17 + i * 0.24, 0.225, 0.14, 0.02, 0.015, look.legs);
        }
    }
    if(kind === 0) {
        spot.box(-0.24, 0.78, 0, 0.2, 0.17, 0.2, look.pot, { round: 0.08 });
        spot.box(-0.24, 0.92, 0, 0.34, 0.26, 0.32, look.leaf, { round: 0.14, material: MATERIAL.LEAVES });
        spot.box(0.24, 0.78, 0, 0.3, 0.06, 0.24, accent, { round: 0.01, yaw: 0.2 });
    }
    else if(kind === 1) {
        printer(spot, look, 0, 0.78);
    }
    else {
        for(let i = 0; i < 5; i++) {
            spot.box(-0.38 + i * 0.1, 0.78, -0.02, 0.085, 0.28, 0.24, [accent, look.white, look.sofa, look.accents[3], look.white][i], { round: 0.01 });
        }
        spot.box(0.3, 0.78, 0, 0.26, 0.12, 0.2, look.wood, { round: 0.02 });
    }
};

function printer(spot: Spot, look: OfficeLook, x: number, y: number): void {
    spot.box(x, y, 0, 0.56, 0.2, 0.38, look.white, { round: 0.04 });
    spot.box(x, y + 0.2, -0.04, 0.5, 0.07, 0.3, "#4b525d", { round: 0.03 });
    spot.box(x, y + 0.08, 0.2, 0.36, 0.05, 0.03, "#2d333e", { round: 0.01 });
    spot.box(x, y + 0.07, 0.25, 0.28, 0.015, 0.16, PAPER, { round: 0 });
    spot.box(x + 0.2, y + 0.15, 0.192, 0.05, 0.03, 0.01, "#7dffb0", { round: 0.005, glow: 1.2 });
}

const waterCooler: DrawThing = (spot, look) => {
    spot.box(0, 0, 0, 0.36, 0.9, 0.36, look.white, { round: 0.04 });
    spot.box(0, 0.5, 0.17, 0.24, 0.24, 0.03, "#4b525d", { round: 0.02 });
    spot.box(-0.05, 0.66, 0.2, 0.04, 0.05, 0.05, "#4f8ff0", { round: 0.01 });
    spot.box(0.05, 0.66, 0.2, 0.04, 0.05, 0.05, "#e8584c", { round: 0.01 });
    spot.box(0, 0.9, 0, 0.16, 0.06, 0.16, look.white, { round: 0.06 });
    spot.box(0, 0.94, 0, 0.3, 0.38, 0.3, "#7cc4ee", { round: 0.12, roundY: 0.06 });
};

const coatStand: DrawThing = (spot, look, accent, kind) => {
    spot.box(0, 0, 0, 0.4, 0.05, 0.4, look.darkWood, { round: 0.18, roundY: 0.02 });
    spot.box(0, 0.04, 0, 0.05, 1.5, 0.05, look.darkWood, { round: 0.02 });
    for(const side of [-1, 1]) {
        spot.box(side * 0.1, 1.36, 0, 0.2, 0.04, 0.04, look.darkWood, { round: 0.01 });
    }
    spot.box(-0.15, 0.72, 0.02, 0.24, 0.64, 0.2, accent, { round: 0.08 });
    if(kind !== 0) {
        spot.box(0.16, 1, 0.02, 0.18, 0.36, 0.14, look.secondSofa, { round: 0.06 });
    }
    spot.box(0, 1.52, 0, 0.28, 0.03, 0.28, look.sofa, { round: 0.13, roundY: 0.01 });
    spot.box(0, 1.54, 0, 0.17, 0.11, 0.17, look.sofa, { round: 0.07 });
};

const boxes: DrawThing = (spot, look, accent, kind) => {
    const card = "#cfa172";
    const carton = (x: number, y: number, size: number, yaw: number) => {
        spot.box(x, y, 0, size, size * 0.75, size * 0.85, card, { round: 0.01, yaw });
        spot.box(x, y + size * 0.75, 0, size * 0.18, 0.012, size * 0.86, lighter(card, 0.45), { round: 0, yaw });
    };
    carton(-0.2, 0, 0.48, 0.08);
    carton(0.26, 0, 0.38, -0.15);
    if(kind !== 1) {
        carton(-0.16, 0.36, 0.36, -0.2);
    }
    spot.box(0.26, 0.29, 0, 0.24, 0.05, 0.18, kind === 2 ? accent : look.accents[1], { round: 0.01, yaw: 0.3 });
};

/** Coffee, with the cups for it. */
const coffeeCorner: DrawThing = (spot, look, accent, kind) => {
    spot.box(0, 0.06, 0, 1, 0.62, 0.42, look.wood, { round: 0.03 });
    spot.box(0, 0, 0, 0.9, 0.08, 0.34, look.legs, { round: 0 });
    for(const side of [-1, 1]) {
        spot.box(side * 0.245, 0.12, 0.212, 0.45, 0.5, 0.015, lighter(look.wood, 0.25), { round: 0.01 });
    }
    const at = kind === 1 ? 0.24 : -0.24;
    spot.box(at, 0.68, -0.02, 0.34, 0.38, 0.3, "#4b525d", { round: 0.04 });
    spot.box(at, 0.74, 0.135, 0.22, 0.17, 0.02, "#2d333e", { round: 0.02 });
    spot.box(at, 0.74, 0.15, 0.09, 0.1, 0.09, look.white, { round: 0.04, roundY: 0.01 });
    for(const [beside, color] of [[0, accent], [0.13, look.white], [0.26, accent]] as const) {
        spot.box(-at - 0.13 + beside, 0.68, 0.04, 0.1, 0.11, 0.1, color, { round: 0.045, roundY: 0.01 });
    }
};

/** A small fridge, and on it what warms up lunch. */
const fridge: DrawThing = (spot, look, accent, kind) => {
    const body = kind === 1 ? look.sofa : look.white;
    spot.box(0, 0.02, 0, 0.56, 0.84, 0.44, body, { round: 0.05 });
    spot.box(0, 0.58, 0.215, 0.52, 0.015, 0.02, look.legs, { round: 0 });
    spot.box(-0.2, 0.34, 0.235, 0.03, 0.2, 0.03, look.legs, { round: 0.01 });
    spot.box(0.1, 0.66, 0.222, 0.12, 0.12, 0.01, accent, { round: 0 });
    spot.box(0, 0.86, 0, 0.5, 0.28, 0.34, "#4b525d", { round: 0.03 });
    spot.box(-0.06, 0.9, 0.17, 0.3, 0.2, 0.015, "#2d333e", { round: 0.02 });
};

/** One bin for each kind of waste. */
const bins: DrawThing = (spot, look, _accent, kind) => {
    for(let i = 0; i < 3; i++) {
        const x = (i - 1) * 0.33;
        spot.box(x, 0, 0, 0.29, 0.56, 0.34, look.metal, { round: 0.04 });
        spot.box(x, 0.54, 0, 0.31, 0.09, 0.36, look.accents[[1, 2, 3][(i + kind) % 3]], { round: 0.04 });
        spot.box(x, 0.625, 0.02, 0.16, 0.012, 0.08, "#2d333e", { round: 0.03 });
    }
};

/** Leans in its stand until someone plays. */
const guitar: DrawThing = (spot, look, accent, kind) => {
    const body = [look.sofa, accent, look.darkWood][kind];
    spot.box(0, 0, 0.02, 0.36, 0.05, 0.3, look.legs, { round: 0.03 });
    spot.box(0, 0.06, 0.04, 0.42, 0.36, 0.11, body, { round: 0.05, roundY: 0.17, pitch: -0.14 });
    spot.box(0, 0.34, 0, 0.32, 0.28, 0.11, body, { round: 0.05, roundY: 0.13, pitch: -0.14 });
    spot.box(0, 0.28, 0.07, 0.12, 0.12, 0.05, "#2d333e", { round: 0.02, roundY: 0.06, pitch: -0.14 });
    spot.box(0, 0.5, -0.02, 0.06, 0.62, 0.04, look.darkWood, { round: 0.01, pitch: -0.14 });
    spot.box(0, 1.08, -0.07, 0.11, 0.16, 0.04, look.darkWood, { round: 0.02, pitch: -0.14 });
};

/** A bench to put on shoes, with the shoes below it. */
const bench: DrawThing = (spot, look, accent, kind) => {
    for(const side of [-1, 1]) {
        spot.box(side * 0.46, 0, 0, 0.06, 0.4, 0.38, look.darkWood, { round: 0.01 });
    }
    spot.box(0, 0.1, 0, 0.9, 0.04, 0.36, look.darkWood, { round: 0.01 });
    spot.box(0, 0.38, 0, 1.06, 0.07, 0.42, look.wood, { round: 0.02 });
    spot.box(0, 0.44, 0, 0.98, 0.07, 0.38, look.secondSofa, { round: 0.03 });
    spot.box(kind === 1 ? -0.28 : 0.28, 0.5, -0.06, 0.32, 0.3, 0.13, accent, { round: 0.06, pitch: -0.2 });
    for(const x of [-0.26, -0.13, 0.14, 0.27]) {
        spot.box(x, 0.14, 0.04, 0.1, 0.09, 0.24, x < 0 ? look.white : look.sofa, { round: 0.04 });
    }
};

export const SIDE_THINGS: SideThing[] = [
    { width: 1.05, draw: cabinet },
    { width: 1.05, draw: coffeeCorner },
    { width: 0.6, draw: fridge, isTall: true },
    { width: 1, draw: bins },
    { width: 0.5, draw: guitar, isTall: true },
    { width: 1.1, draw: bench },
    { width: 1.3, draw: (spot, look) => bookshelf(spot.model, look, spot.x, spot.z, spot.yaw, 1.3, 0.86) },
    { width: 0.45, draw: waterCooler, isTall: true },
    { width: 0.5, draw: coatStand, isTall: true },
    { width: 0.9, draw: boxes },
    { width: 0.6, draw: wallPlant(0.95), isTall: true },
];

/** Hangs on a solid wall with its back at the spot: a picture, a clock or a board with slips. */
export const POSTER_WIDTH = 0.72;
export const poster: DrawThing = (spot, look, accent, kind) => {
    if(kind === 1) {
        for(const [size, out, color] of [[0.44, 0.02, look.legs], [0.37, 0.035, PAPER]] as const) {
            spot.box(0, 1.1, out, size, 0.03, size, color, { round: size / 2, roundY: 0.005, pitch: QUARTER_TURN });
        }
        spot.box(0, 1.11, 0.06, 0.025, 0.14, 0.01, look.legs, { round: 0 });
        spot.box(0.05, 1.1, 0.06, 0.1, 0.025, 0.01, look.legs, { round: 0 });
        return;
    }
    spot.box(0, 0.82, 0.02, POSTER_WIDTH, 0.52, 0.03, kind === 0 ? look.wood : look.legs, { round: 0.01 });
    spot.box(0, 0.86, 0.034, POSTER_WIDTH - 0.08, 0.44, 0.02, kind === 0 ? "#d9b88c" : PAPER, { round: 0.005 });
    if(kind === 0) {
        for(const [x, y, color] of [[-0.2, 1.1, 0], [0.02, 1.12, 1], [0.22, 1.08, 3], [-0.14, 0.92, 2], [0.12, 0.9, 4]] as const) {
            spot.box(x, y, 0.048, 0.14, 0.13, 0.01, look.accents[color], { round: 0 });
        }
        return;
    }
    spot.box(0, 0.88, 0.046, POSTER_WIDTH - 0.14, 0.18, 0.01, accent, { round: 0 });
    spot.box(0.12, 1.08, 0.046, 0.16, 0.16, 0.012, look.accents[1], { round: 0.07 });
};

/** A place for several people or something to do, on a rug; its front is open. */
export interface RoomGroup {
    width: number;
    depth: number;
    draw: DrawThing;
}

function carpet(spot: Spot, width: number, depth: number, color: Paint): void {
    spot.box(0, 0.015, 0, width, 0.05, depth, color, { round: 0.05, roundY: 0.01, material: MATERIAL.RUG });
}

const meeting: RoomGroup = {
    width: 2, depth: 1.7,
    draw: (spot, look, accent, kind) => {
        const { model, x, z } = spot;
        carpet(spot, 2.4, 2.1, look.loungeRug);
        for(const side of [-1, 1]) {
            spot.box(side * 0.45, 0.03, 0, 0.08, 0.66, 0.5, look.legs, { round: 0.02 });
            cafeChair(model, look, x + side * 0.38, z - 0.72, 0, accent);
            cafeChair(model, look, x + side * 0.38, z + 0.72, Math.PI, look.sofa);
        }
        spot.box(0, 0.68, 0, 1.6, 0.06, 0.86, look.wood, { round: 0.25, roundY: 0.02 });
        spot.box(-0.4, 0.74, -0.14, 0.24, 0.012, 0.32, PAPER, { round: 0, yaw: 0.2 });
        spot.box(0.42, 0.74, 0.16, 0.24, 0.012, 0.32, PAPER, { round: 0, yaw: -0.3 });
        for(const [cupX, cupZ] of [[-0.1, 0.24], [0.62, -0.1]]) {
            spot.box(cupX, 0.74, cupZ, 0.09, 0.1, 0.09, accent, { round: 0.04, roundY: 0.01 });
        }
        if(kind === 1) {
            spot.box(0, 0.74, 0, 0.16, 0.12, 0.16, look.pot, { round: 0.06 });
            spot.box(0, 0.84, 0, 0.3, 0.22, 0.3, look.leaf, { round: 0.13, material: MATERIAL.LEAVES });
            return;
        }
        spot.box(0.12, 0.74, -0.16, 0.42, 0.02, 0.28, "#aab4bf", { round: 0.01 });
        spot.box(0.12, 0.75, -0.02, 0.42, 0.26, 0.02, "#56616c", { round: 0.01, pitch: 0.28 });
    },
};

const sitting: RoomGroup = {
    width: 2, depth: 1.8,
    draw: (spot, look, accent, kind) => {
        const { model, x, z } = spot;
        carpet(spot, 2.3, 2.1, kind === 0 ? look.deskRug : look.loungeRug);
        sofa(model, look, x, z - 0.52, 0, 1.9, kind === 2 ? look.secondSofa : look.sofa);
        coffeeTable(model, look, x, z + 0.52);
        spot.box(0.25, 0.39, 0.5, 0.26, 0.03, 0.2, accent, { round: 0.01, yaw: 0.1 });
    },
};

const armchairs: RoomGroup = {
    width: 2.1, depth: 1.2,
    draw: (middle, look, accent, kind) => {
        // what stands at the left wall keeps its place
        const spot = middle.spot(0.2, 0);
        const { model, x, z } = spot;
        carpet(spot, 2.2, 1.6, look.deskRug);
        for(const side of [-1, 1]) {
            sofa(model, look, x + side * 0.64, z - 0.1, -side * 0.3, 0.88, side === 1 ? look.sofa : look.secondSofa);
        }
        spot.box(0, 0, 0.3, 0.3, 0.04, 0.3, look.legs, { round: 0.14, roundY: 0.01 });
        spot.box(0, 0.03, 0.3, 0.05, 0.42, 0.05, look.legs);
        spot.box(0, 0.44, 0.3, 0.52, 0.05, 0.52, look.wood, { round: 0.25, roundY: 0.02 });
        spot.box(0, 0.49, 0.3, 0.14, 0.12, 0.14, kind === 0 ? accent : darker(accent, 0.2), { round: 0.05 });
        spot.box(0, 0.58, 0.3, 0.24, 0.2, 0.24, look.leaf, { round: 0.1, material: MATERIAL.LEAVES });
    },
};

export const ROOM_GROUPS: RoomGroup[] = [meeting, sitting, armchairs];

/** At the left wall of a room things look along x. */
export const ALONG_LEFT = QUARTER_TURN;

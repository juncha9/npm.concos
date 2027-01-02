import { sofa } from "./furniture.js";
import type { OfficeLook } from "./looks.js";
import { blend, darker, lighter, MATERIAL, type Model, type Paint, type ShapeOptions, type Spot } from "./model.js";

/** Draws one thing at its spot, its front along z. `kind` is 0, 1 or 2, for things that differ a little. */
export type DrawThing = (spot: Spot, look: OfficeLook, accent: Paint, kind: number) => void;

/** The same thing, further from the wall behind it. */
export const pulled = (far: number, draw: DrawThing): DrawThing => (spot, look, accent, kind) => draw(spot.spot(0, far), look, accent, kind);

const QUARTER_TURN = Math.PI / 2;
const SEAT_HEIGHT = 0.29;
const BARK = "#8a6144";
const CUT_WOOD = "#e3bd85";
const STEEL = "#aab4bf";
const NIGHT = "#1d2640";
const SUN_YELLOW = "#ffd25e";
const CORAL = "#ff7f6b";
const SNOW_WHITE = "#f7f4ee";
const PAINTS = ["#ef5b4c", "#ffc53d", "#3fa7e0", "#55b96a", "#b06fd0"];

// ---- shapes ----

function ball(spot: Spot, x: number, y: number, z: number, size: number, color: Paint, options: ShapeOptions = {}): void {
    spot.box(x, y, z, size, size, size, color, { round: size / 2, ...options });
}

/** An upright tube, or a flat disc. */
function tube(spot: Spot, x: number, y: number, z: number, size: number, height: number, color: Paint, options: ShapeOptions = {}): void {
    spot.box(x, y, z, size, height, size, color, { round: size / 2, roundY: 0.015, ...options });
}

/** A disc that looks along z; `y` is its middle. */
function dial(spot: Spot, x: number, y: number, z: number, size: number, thick: number, color: Paint, options: ShapeOptions = {}): void {
    spot.box(x, y - thick / 2, z, size, thick, size, color, { round: size / 2, roundY: 0.01, pitch: QUARTER_TURN, ...options });
}

/** A beam whose top leans towards x by `angle`; `y` is its middle. A quarter turn lays it along x. */
function beam(spot: Spot, x: number, y: number, z: number, length: number, thick: number, depth: number, angle: number, color: Paint, options: ShapeOptions = {}): void {
    spot.spot(x, z, QUARTER_TURN).box(0, y - length / 2, 0, depth, length, thick, color, { pitch: angle, ...options });
}

const leaves = (size: number): ShapeOptions => ({ round: size / 2, material: MATERIAL.LEAVES });

// ---- study ----

export const globe: DrawThing = (spot, look) => {
    tube(spot, 0, 0, 0, 0.44, 0.06, look.darkWood);
    tube(spot, 0, 0.05, 0, 0.07, 0.42, look.darkWood);
    dial(spot, 0, 0.78, 0, 0.74, 0.035, look.trim);
    ball(spot, 0, 0.46, 0, 0.64, "#5aa9d6");
    spot.box(-0.1, 0.72, 0.2, 0.28, 0.24, 0.16, "#7fbf6a", { round: 0.1 });
    spot.box(0.13, 0.56, 0.2, 0.2, 0.22, 0.16, "#7fbf6a", { round: 0.09 });
    spot.box(0.2, 0.84, 0.06, 0.18, 0.16, 0.26, "#7fbf6a", { round: 0.08 });
};

/** Two sit down to it: a board half way through a game. */
export const chessTable: DrawThing = (spot, look, _accent, kind) => {
    tube(spot, 0, 0, 0, 0.46, 0.05, look.darkWood);
    tube(spot, 0, 0.04, 0, 0.12, 0.56, look.darkWood);
    spot.box(0, 0.58, 0, 0.78, 0.06, 0.78, look.wood, { round: 0.04, roundY: 0.02 });
    spot.box(0, 0.63, 0, 0.64, 0.025, 0.64, SNOW_WHITE, { round: 0 });
    for(let i = 0; i < 8; i++) {
        const row = Math.floor(i / 2);
        spot.box(-0.24 + (i % 2) * 0.32 + (row % 2) * 0.16, 0.64, -0.24 + row * 0.16, 0.16, 0.02, 0.16, look.darkWood, { round: 0 });
    }
    [[-0.24, -0.24, 0.2], [0.08, -0.24, 0.26], [0.24, -0.08, 0.14], [-0.08, 0.08, 0.14], [0.08, 0.24, 0.26], [-0.24, 0.24, 0.16]].forEach(([x, z, high], i) => {
        tube(spot, x * (kind === 1 ? -1 : 1), 0.655, z, 0.1, high, i < 3 ? NIGHT : "#fffdf6", { roundY: 0.05 });
    });
};

/** A chair to read in, with the books that wait beside it. */
export const readingChair: DrawThing = (spot, look, accent, kind) => {
    const turned = spot.spot(-0.1, 0, kind === 1 ? -0.3 : 0.3);
    sofa(spot.model, look, turned.x, turned.z, turned.yaw, 0.9, kind === 2 ? look.secondSofa : look.sofa);
    [accent, look.white, look.accents[3], look.accents[1]].forEach((color, i) => {
        spot.box(0.56, i * 0.075, 0.2, 0.3 - (i % 2) * 0.04, 0.075, 0.22, color, { round: 0.01, yaw: i * 0.25 });
    });
};

// ---- greenhouse ----

export const plantStand: DrawThing = (spot, look, accent, kind) => {
    for(const side of [-1, 1]) {
        spot.box(side * 0.92, 0, -0.06, 0.06, 1.5, 0.36, look.darkWood, { round: 0.02 });
    }
    [0.2, 0.78, 1.36].forEach((y, row) => {
        spot.box(0, y, -0.02, 1.86, 0.05, 0.4, look.wood, { round: 0.02 });
        for(let i = 0; i < 3; i++) {
            const x = (i - 1) * 0.58 + (row - 1) * 0.06;
            tube(spot, x, y + 0.05, 0, 0.24, 0.17, (i + row) % 2 === 0 ? look.pot : "#cf7d55");
            if((i + row + kind) % 3 === 0) {
                // a cactus with its flower
                spot.box(x, y + 0.2, 0, 0.17, 0.28, 0.17, "#5fa37a", { round: 0.085 });
                ball(spot, x, y + 0.44, 0, 0.09, accent);
            }
            else {
                spot.box(x, y + 0.18, 0, 0.38, 0.27, 0.34, (i + row) % 2 === 0 ? look.leaf : lighter(look.leaf, 0.2), leaves(0.26));
            }
        }
    });
};

/** A palm with wide leaves that hang over, `reach` of 0.6 to each side. */
const palmOf = (reach: number): DrawThing => (spot, look, _accent, kind) => {
    tube(spot, 0, 0, 0, 0.46, 0.34, kind === 1 ? "#cf7d55" : look.pot, { roundY: 0.05 });
    tube(spot, 0, 0.32, 0, 0.38, 0.04, "#4a3a30");
    spot.box(0, 0.32, 0, 0.1, 0.62, 0.1, BARK, { round: 0.04 });
    for(let i = 0; i < 7; i++) {
        const leaf = spot.spot(0, 0, i * Math.PI * 2 / 7 + kind);
        const color = i % 2 === 0 ? look.leaf : lighter(look.leaf, 0.16);
        leaf.box(0, 0.86, 0.17 * reach, 0.2, 0.05, 0.4 * reach, color, { round: 0.09, roundY: 0.02, pitch: -0.6 });
        leaf.box(0, 0.88, 0.43 * reach, 0.17, 0.05, 0.34 * reach, color, { round: 0.08, roundY: 0.02, pitch: 0.55 });
    }
    spot.box(0, 0.9, 0, 0.13, 0.42, 0.06, lighter(look.leaf, 0.3), { round: 0.06 });
};
export const palm = palmOf(1);
/** Its leaves stay clear of the wall behind it. */
export const wallPalm = palmOf(0.75);

export const trellis: DrawThing = (spot, look, accent, kind) => {
    spot.box(0, 0, 0, 0.96, 0.3, 0.36, look.wood, { round: 0.03 });
    for(const x of [-0.4, 0, 0.4]) {
        spot.box(x, 0.25, -0.08, 0.05, 1.6, 0.04, look.white, { round: 0.01 });
    }
    for(const y of [0.65, 1.1, 1.55]) {
        spot.box(0, y, -0.08, 0.96, 0.05, 0.04, look.white, { round: 0.01 });
    }
    [[-0.28, 0.24, 0.5], [0.26, 0.26, 0.44], [-0.36, 0.66, 0.36], [0.02, 0.84, 0.34], [0.32, 1.08, 0.36], [-0.06, 1.34, 0.34], [-0.34, 1.5, 0.3]].forEach(([x, y, size], i) => {
        spot.box(x, y, 0.01, size, size, 0.28, i % 2 === 0 ? look.leaf : lighter(look.leaf, 0.14), leaves(0.28));
        ball(spot, x + 0.06, y + size * 0.5, 0.15, 0.11, (i + kind) % 2 === 0 ? accent : SNOW_WHITE);
    });
};

/** A planter with flowers, to walk around. */
export const flowerBed: DrawThing = (spot, look, accent, kind) => {
    tube(spot, 0, 0, 0, 0.92, 0.3, look.wood);
    tube(spot, 0, 0.27, 0, 0.82, 0.06, "#4a3a30");
    for(let i = 0; i < 7; i++) {
        const turn = i * Math.PI / 3;
        const out = i === 6 ? 0 : 0.27;
        const x = Math.sin(turn) * out;
        const z = Math.cos(turn) * out;
        const height = i === 6 ? 0.42 : 0.24 + ((i + kind) % 3) * 0.06;
        const color = [accent, SUN_YELLOW, SNOW_WHITE][(i + kind) % 3];
        spot.box(x, 0.28, z, 0.24, 0.16, 0.24, look.leaf, leaves(0.16));
        spot.box(x, 0.3, z, 0.03, height, 0.03, darker(look.leaf, 0.2));
        tube(spot, x, 0.3 + height, z, 0.22, 0.07, color, { roundY: 0.03 });
        ball(spot, x, 0.33 + height, z, 0.09, i % 3 === 1 ? CORAL : "#f2a93b");
    }
};

/** A barrow with a load of earth and young plants. */
export const wheelbarrow: DrawThing = (spot, look, accent, kind) => {
    const barrow = spot.spot(0, 0, kind === 1 ? 0.25 : -0.25);
    dial(barrow.spot(-0.44, 0, QUARTER_TURN), 0, 0.17, 0, 0.34, 0.1, look.legs);
    for(const side of [-1, 1]) {
        beam(barrow, 0.08, 0.3, side * 0.2, 1.1, 0.05, 0.05, QUARTER_TURN - 0.14, look.darkWood, { round: 0.02 });
        barrow.box(0.24, 0, side * 0.2, 0.05, 0.3, 0.05, look.legs, { round: 0.02 });
    }
    barrow.box(0, 0.3, 0, 0.74, 0.26, 0.56, accent, { round: 0.06 });
    barrow.box(0, 0.5, 0, 0.64, 0.08, 0.46, "#4a3a30", { round: 0.08 });
    [[-0.2, -0.06, 0.28], [0.04, 0.08, 0.34], [0.22, -0.08, 0.26]].forEach(([x, z, size], i) => {
        barrow.box(x, 0.54, z, size, size, size, i === 1 ? lighter(look.leaf, 0.18) : look.leaf, leaves(size));
    });
};

/** Water runs from a bowl into the one below. */
export const fountain: DrawThing = (spot, look, _accent, kind) => {
    const stone = look.hasStrips ? "#8d93a3" : "#cfcac0";
    const water = "#7cc4ee";
    tube(spot, 0, 0, 0, 0.94, 0.22, stone, { roundY: 0.05 });
    tube(spot, 0, 0.2, 0, 0.8, 0.03, water, { glow: 0.15 });
    tube(spot, 0, 0.2, 0, 0.16, 0.42, stone);
    tube(spot, 0, 0.58, 0, 0.56, 0.12, stone, { roundY: 0.05 });
    tube(spot, 0, 0.69, 0, 0.44, 0.02, water, { glow: 0.15 });
    tube(spot, 0, 0.68, 0, 0.08, 0.28, lighter(water, 0.5), { roundY: 0.04, glow: 0.3 });
    for(let i = 0; i < 3; i++) {
        const turn = i * Math.PI * 2 / 3 + kind;
        spot.box(Math.sin(turn) * 0.29, 0.21, Math.cos(turn) * 0.29, 0.05, 0.42, 0.05, lighter(water, 0.5), { round: 0.025, glow: 0.2 });
    }
};

export function mushroom(model: Model, _look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z);
    tube(spot, 0, 0, 0, 0.36, 0.16, SNOW_WHITE);
    spot.box(0, 0.09, 0, 0.66, SEAT_HEIGHT - 0.09, 0.66, color, { round: 0.33, roundY: 0.1 });
    for(const [dotX, dotZ] of [[0.25, 0.13], [-0.21, 0.2], [0.03, 0.29], [0.24, -0.14], [-0.28, -0.05]]) {
        ball(spot, dotX, 0.17, dotZ, 0.1, SNOW_WHITE);
    }
}

// ---- laboratory ----

/** Screens over a desk full of switches. */
export const controls: DrawThing = (spot, look, accent, kind) => {
    spot.box(0, 0, 0, 2, 0.62, 0.4, look.white, { round: 0.04 });
    spot.box(0, 0.58, 0.05, 2.04, 0.08, 0.44, STEEL, { round: 0.03, pitch: 0.25 });
    spot.box(0, 0.74, -0.14, 2, 1, 0.12, look.legs, { round: 0.05 });
    const colors = ["#2f8fb5", "#2f9c7c", "#6a62c4"];
    spot.box(-0.45, 0.84, -0.07, 0.96, 0.8, 0.03, colors[kind], { round: 0.03, material: MATERIAL.SCREEN, glow: 0.8 });
    spot.box(0.55, 1.28, -0.07, 0.76, 0.36, 0.03, colors[(kind + 1) % 3], { round: 0.03, material: MATERIAL.SCREEN, glow: 0.8 });
    dial(spot, 0.37, 1.03, -0.07, 0.34, 0.03, "#7df0c8", { glow: 0.7 });
    dial(spot, 0.37, 1.03, -0.05, 0.22, 0.03, "#1f6d5b");
    for(let i = 0; i < 3; i++) {
        spot.box(0.66 + i * 0.11, 0.87, -0.06, 0.07, 0.14 + ((i + kind) % 3) * 0.08, 0.03, [accent, SUN_YELLOW, "#7df0c8"][i], { round: 0.01, glow: 0.9 });
    }
    for(let i = 0; i < 6; i++) {
        tube(spot, -0.8 + i * 0.32, 0.66, 0.1, 0.1, 0.05, [CORAL, SUN_YELLOW, "#7df0c8"][(i + kind) % 3], { glow: 0.7 });
    }
    spot.light(0, 1.2, 0.5, 2.2, [0.3, 0.6, 0.65]);
};

/** A tall glass tube in which something bubbles. */
export const bubbleTube: DrawThing = (spot, look, accent, kind) => {
    const color: Paint = ["#62e0b6", "#6fc4ff", "#c592ff"][kind];
    tube(spot, 0, 0, 0, 0.52, 0.3, look.white);
    tube(spot, 0, 0.29, 0, 0.56, 0.06, STEEL);
    tube(spot, 0, 0.34, 0, 0.4, 1.2, color, { glow: 0.55 });
    tube(spot, 0, 1.53, 0, 0.56, 0.06, STEEL);
    tube(spot, 0, 1.58, 0, 0.44, 0.16, look.white, { roundY: 0.07 });
    [[0.06, 0.5, 0.13], [-0.08, 0.78, 0.09], [0.05, 1, 0.11], [-0.04, 1.28, 0.14]].forEach(([x, y, size]) => {
        ball(spot, x, y, 0.17, size, lighter(color, 0.7), { glow: 0.9 });
    });
    dial(spot, 0, 0.16, 0.26, 0.13, 0.03, accent, { glow: 0.8 });
};

/** A round helper on one wheel. */
export const robot: DrawThing = (spot, look, accent, kind) => {
    dial(spot.spot(0, 0, QUARTER_TURN), 0, 0.15, 0, 0.3, 0.16, look.legs);
    spot.box(0, 0.26, 0, 0.5, 0.5, 0.42, look.white, { round: 0.16 });
    spot.box(0, 0.4, 0.2, 0.26, 0.18, 0.04, accent, { round: 0.03, glow: 0.4 });
    for(const side of [-1, 1]) {
        beam(spot, side * 0.31, 0.5, 0.03, 0.34, 0.1, 0.1, side * -0.35, STEEL, { round: 0.05 });
        ball(spot, side * 0.37, 0.28, 0.03, 0.14, accent);
        spot.box(side * 0.13, 0.95, 0.19, 0.09, kind === 2 ? 0.05 : 0.13, 0.04, "#7df0ff", { round: 0.02, glow: 1.2 });
    }
    tube(spot, 0, 0.75, 0, 0.16, 0.08, STEEL);
    spot.box(0, 0.81, 0, 0.58, 0.4, 0.42, look.white, { round: 0.14 });
    spot.box(0, 0.87, 0.18, 0.44, 0.27, 0.06, NIGHT, { round: 0.06 });
    spot.box(0, 1.2, 0, 0.03, 0.16, 0.03, STEEL);
    ball(spot, 0, 1.33, 0, 0.12, accent, { glow: 1.1 });
};

/** A table over which a small world floats. */
export const hologram: DrawThing = (spot, look, accent, kind) => {
    tube(spot, 0, 0, 0, 0.64, 0.4, look.white);
    tube(spot, 0, 0.38, 0, 0.94, 0.08, look.legs);
    tube(spot, 0, 0.45, 0, 0.72, 0.02, "#7df0ff", { glow: 1 });
    const color = ["#7df0ff", "#9dffcb", "#d2b0ff"][kind];
    ball(spot, 0, 0.62, 0, 0.32, color, { glow: 0.8 });
    spot.box(0, 0.77, 0, 0.66, 0.025, 0.66, accent, { round: 0.33, roundY: 0.01, pitch: 0.35, glow: 0.8 });
};

/** A table with flasks in which something brews. */
export const flasks: DrawThing = (spot, look, accent, kind) => {
    for(const side of [-1, 1]) {
        spot.box(side * 0.42, 0, 0, 0.08, 0.6, 0.48, STEEL, { round: 0.02 });
    }
    spot.box(0, 0.58, 0, 1.04, 0.07, 0.62, look.white, { round: 0.03 });
    const colors = ["#62e0b6", "#6fc4ff", "#c592ff"];
    [[-0.32, 0.06, 0.3], [0, -0.1, 0.36], [0.33, 0.08, 0.24]].forEach(([x, z, size], i) => {
        ball(spot, x, 0.64, z, size, colors[(i + kind) % 3], { glow: 0.5 });
        tube(spot, x, 0.62 + size, z, size * 0.36, 0.16, lighter(colors[(i + kind) % 3], 0.6));
    });
    spot.box(0.08, 0.65, 0.18, 0.24, 0.02, 0.18, accent, { round: 0.01, yaw: 0.2 });
};

export function lightStool(model: Model, look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z);
    tube(spot, 0, 0, 0, 0.5, 0.1, look.legs);
    tube(spot, 0, 0.09, 0, 0.56, 0.06, color, { glow: 1 });
    tube(spot, 0, 0.14, 0, 0.62, SEAT_HEIGHT - 0.14, look.white, { roundY: 0.06 });
}

// ---- arcade ----

export const arcadeMachine: DrawThing = (spot, look, accent, kind) => {
    const color: Paint = [accent, "#5a6fe0", "#e0528f"][kind];
    spot.box(0, 0, -0.04, 0.78, 0.8, 0.44, color, { round: 0.04 });
    spot.box(0, 0.7, -0.16, 0.78, 1, 0.22, color, { round: 0.04 });
    for(const side of [-1, 1]) {
        spot.box(side * 0.38, 0.1, -0.03, 0.06, 1.72, 0.46, darker(color, 0.25), { round: 0.03 });
    }
    spot.box(0, 0.92, -0.02, 0.66, 0.54, 0.05, NIGHT, { round: 0.02, pitch: -0.15 });
    spot.box(0, 0.97, 0.01, 0.56, 0.44, 0.03, "#2b3f86", { round: 0.01, pitch: -0.15, glow: 0.6 });
    // a small invader on the screen
    const alien = [SUN_YELLOW, "#7df0c8", "#ff9fc4"][kind];
    spot.box(0, 1.16, 0.02, 0.24, 0.1, 0.03, alien, { round: 0.01, glow: 1 });
    for(const side of [-1, 1]) {
        spot.box(side * 0.09, 1.08, 0.03, 0.06, 0.09, 0.03, alien, { round: 0.01, glow: 1 });
        spot.box(side * 0.07, 1.25, 0.01, 0.05, 0.07, 0.03, alien, { round: 0.01, glow: 1 });
    }
    spot.box(0, 0.78, 0.13, 0.72, 0.08, 0.3, look.legs, { round: 0.03, pitch: 0.15 });
    spot.box(-0.18, 0.84, 0.14, 0.03, 0.12, 0.03, STEEL);
    ball(spot, -0.18, 0.93, 0.14, 0.1, CORAL);
    tube(spot, 0.08, 0.84, 0.14, 0.09, 0.04, SUN_YELLOW, { glow: 0.5 });
    tube(spot, 0.22, 0.84, 0.14, 0.09, 0.04, "#7df0c8", { glow: 0.5 });
    spot.box(0, 1.52, 0.04, 0.7, 0.24, 0.12, SUN_YELLOW, { round: 0.03, glow: 0.85 });
    spot.box(-0.13, 0.3, 0.18, 0.12, 0.16, 0.03, look.legs, { round: 0.01 });
    spot.box(0.13, 0.3, 0.18, 0.12, 0.16, 0.03, look.legs, { round: 0.01 });
};

/** Toys behind glass, under a claw. */
export const clawMachine: DrawThing = (spot, look, _accent, kind) => {
    const color = ["#ff8fb3", "#7cc7f2", "#b79cf0"][kind];
    spot.box(0, 0, 0, 0.96, 0.66, 0.48, color, { round: 0.06 });
    spot.box(-0.24, 0.14, 0.24, 0.3, 0.28, 0.03, look.legs, { round: 0.03 });
    spot.box(0.24, 0.46, 0.25, 0.3, 0.07, 0.1, look.white, { round: 0.02 });
    ball(spot, 0.18, 0.52, 0.27, 0.09, CORAL);
    for(const side of [-1, 1]) {
        spot.box(side * 0.45, 0.62, 0.2, 0.05, 1, 0.05, look.white, { round: 0.02 });
    }
    spot.box(0, 0.64, -0.2, 0.94, 1, 0.05, lighter(color, 0.6), { glow: 0.3 });
    spot.box(0, 1.6, 0, 0.98, 0.22, 0.5, color, { round: 0.06 });
    for(let i = 0; i < 4; i++) {
        ball(spot, -0.3 + i * 0.2, 1.66, 0.24, 0.09, SUN_YELLOW, { glow: 1.1 });
    }
    [[-0.3, 0.05], [-0.08, 0.1], [0.14, 0.04], [0.32, 0.1], [0.02, -0.08]].forEach(([x, z], i) => {
        ball(spot, x, i === 4 ? 0.78 : 0.64, z, 0.24, PAINTS[(i + kind) % PAINTS.length]);
    });
    spot.box(0.1, 1.24, 0, 0.03, 0.38, 0.03, STEEL);
    beam(spot, 0.04, 1.18, 0, 0.18, 0.03, 0.04, 0.5, STEEL);
    beam(spot, 0.16, 1.18, 0, 0.18, 0.03, 0.04, -0.5, STEEL);
    spot.pane(0, 0.66, 0.22, 0.86, 0.94, 0.02, look.glass.color, look.glass.seen);
};

export const gumballs: DrawThing = (spot, look, accent, kind) => {
    tube(spot, 0, 0, 0, 0.46, 0.08, look.legs);
    tube(spot, 0, 0.07, 0, 0.14, 0.4, STEEL);
    spot.box(0, 0.42, 0, 0.42, 0.3, 0.42, CORAL, { round: 0.08 });
    dial(spot, 0, 0.58, 0.22, 0.16, 0.04, STEEL);
    ball(spot, 0, 0.68, 0, 0.58, lighter(accent, 0.75));
    for(let i = 0; i < 14; i++) {
        const turn = i * 2.4 + kind;
        const y = 0.76 + (i % 4) * 0.1;
        const out = Math.sqrt(Math.max(0, 0.29 ** 2 - (y + 0.07 - 0.97) ** 2)) - 0.02;
        ball(spot, Math.sin(turn) * out, y, Math.cos(turn) * out, 0.14, PAINTS[i % PAINTS.length]);
    }
    tube(spot, 0, 1.2, 0, 0.3, 0.1, CORAL, { roundY: 0.04 });
};

export const airHockey: DrawThing = (spot, look, accent) => {
    for(const [x, z] of [[-0.44, -0.24], [0.44, -0.24], [-0.44, 0.24], [0.44, 0.24]]) {
        spot.box(x, 0, z, 0.12, 0.5, 0.12, look.legs, { round: 0.03 });
    }
    spot.box(0, 0.46, 0, 1.2, 0.2, 0.76, accent, { round: 0.1, roundY: 0.03 });
    spot.box(0, 0.6, 0, 1.06, 0.075, 0.62, "#eaf6fb", { round: 0.06, roundY: 0.01, glow: 0.2 });
    spot.box(0, 0.62, 0, 0.03, 0.06, 0.6, CORAL, { round: 0 });
    tube(spot, 0, 0.625, 0, 0.24, 0.055, CORAL);
    tube(spot, 0, 0.63, 0, 0.19, 0.053, "#eaf6fb");
    for(const [x, z, color] of [[-0.34, 0.08, "#3fa7e0"], [0.36, -0.1, "#ef5b4c"]] as const) {
        tube(spot, x, 0.67, z, 0.17, 0.04, color);
        tube(spot, x, 0.69, z, 0.07, 0.09, color, { roundY: 0.03 });
    }
    tube(spot, 0.1, 0.67, 0.14, 0.1, 0.025, NIGHT);
};

/** One dances on its lights. */
export const danceFloor: DrawThing = (spot, look, accent, kind) => {
    spot.box(0, 0, 0.04, 1, 0.1, 0.8, look.legs, { round: 0.03 });
    for(let i = 0; i < 9; i++) {
        const isLit = (i + kind) % 2 === 0;
        spot.box(((i % 3) - 1) * 0.31, 0.09, 0.04 + (Math.floor(i / 3) - 1) * 0.25, 0.28, 0.03, 0.22, isLit ? ["#e0528f", "#5a6fe0", "#7df0c8"][Math.floor(i / 3)] : NIGHT, { round: 0.02, glow: isLit ? 0.8 : 0 });
    }
    for(const side of [-1, 1]) {
        spot.box(side * 0.36, 0.05, -0.4, 0.06, 0.86, 0.06, accent, { round: 0.03 });
    }
    spot.box(0, 0.86, -0.4, 0.78, 0.07, 0.07, accent, { round: 0.03 });
};

export function beanBag(model: Model, _look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z);
    spot.box(0, 0, 0.02, 0.78, SEAT_HEIGHT, 0.74, color, { round: 0.34, roundY: 0.14 });
    spot.box(0, 0.06, -0.27, 0.66, 0.5, 0.32, lighter(color, 0.08), { round: 0.16, roundY: 0.24, pitch: -0.2 });
}

// ---- camp ----

export const tent: DrawThing = (spot, look, accent, kind) => {
    const half = 0.95;
    const height = 1.5;
    const lean = Math.atan(half / height);
    const length = Math.hypot(half, height);
    const color: Paint = [accent, "#e8894a", "#4f9fa8"][kind];
    const rows = 9;
    for(let row = 0; row < rows; row++) {
        const wide = (1 - (row + 1.3) / rows) * half * 2;
        spot.box(0, row * height / rows, -0.16, wide, height / rows + 0.01, 0.06, row < 6 ? "#3a2f33" : darker(color, 0.15), { round: 0 });
    }
    for(const side of [-1, 1]) {
        beam(spot, side * half / 2, height / 2, 0, length + 0.06, 0.07, 0.56, -side * lean, color, { round: 0.02 });
        beam(spot, side * half / 2, height / 2 + 0.01, 0.27, length + 0.08, 0.08, 0.05, -side * lean, lighter(color, 0.5), { round: 0.02 });
        // a flap of the door, tied to the side
        beam(spot, side * 0.5, 0.48, 0.2, 1.05, 0.26, 0.05, -side * lean, lighter(color, 0.22), { round: 0.05 });
    }
    spot.box(0, 0, 0.02, 1.2, 0.1, 0.36, "#7d9ad0", { round: 0.05 });
    spot.box(-0.42, 0.08, 0.02, 0.28, 0.1, 0.28, look.white, { round: 0.05 });
    spot.box(0, height, 0.26, 0.03, 0.34, 0.03, look.darkWood);
    spot.box(0.13, height + 0.18, 0.26, 0.24, 0.15, 0.02, SUN_YELLOW, { round: 0.02 });
};

export const pine: DrawThing = (spot, look, _accent, kind) => {
    const size = [1, 0.88, 1.08][kind];
    const green = blend(look.leaf, "#2f6b56", 0.45);
    tube(spot, 0, 0, 0, 0.16, 0.4, BARK);
    [[0.26, 0.86, 0.5], [0.62, 0.68, 0.46], [0.96, 0.5, 0.42], [1.28, 0.32, 0.4]].forEach(([y, wide, high], i) => {
        spot.box(0, y * size, 0, wide * size, high * size, Math.min(0.56, wide * size), i % 2 === 0 ? green : lighter(green, 0.12), { round: 0.3, roundY: 0.16, material: MATERIAL.LEAVES });
    });
};

/** Firewood under a small roof. */
export const woodPile: DrawThing = (spot, look, _accent, kind) => {
    for(const side of [-1, 1]) {
        for(const z of [-0.18, 0.2]) {
            spot.box(side * 0.52, 0, z, 0.06, 1.08, 0.06, look.darkWood, { round: 0.02 });
        }
    }
    beam(spot, 0, 1.12, 0, 1.24, 0.06, 0.52, QUARTER_TURN - 0.08, look.darkWood, { round: 0.02 });
    for(let row = 0; row < 4; row++) {
        const count = row % 2 === 0 ? 4 : 3;
        for(let i = 0; i < count; i++) {
            const x = (i - (count - 1) / 2) * 0.235;
            const y = 0.13 + row * 0.205;
            dial(spot, x, y, 0, 0.23, 0.38, BARK);
            dial(spot, x, y, 0.19, 0.17, 0.03, (i + row + kind) % 3 === 0 ? lighter(CUT_WOOD, 0.25) : CUT_WOOD);
        }
    }
};

export const campfire: DrawThing = (spot) => {
    for(let i = 0; i < 8; i++) {
        const turn = i * Math.PI / 4;
        spot.box(Math.sin(turn) * 0.42, 0, Math.cos(turn) * 0.42, 0.24, 0.17, 0.2, i % 2 === 0 ? "#9a9a9c" : "#82858a", { round: 0.08, yaw: turn });
    }
    for(let i = 0; i < 3; i++) {
        beam(spot.spot(0, 0, i * 2.1), 0.02, 0.17, 0, 0.62, 0.11, 0.11, 1.25, BARK, { round: 0.05 });
    }
    spot.box(0, 0.16, 0, 0.36, 0.46, 0.36, "#ff7a2e", { round: 0.18, roundY: 0.22, glow: 1.1 });
    spot.box(0.1, 0.2, 0.06, 0.2, 0.52, 0.2, "#ff9a3c", { round: 0.1, roundY: 0.24, glow: 1.2 });
    spot.box(-0.04, 0.2, 0.13, 0.2, 0.3, 0.16, "#ffe07a", { round: 0.08, roundY: 0.14, glow: 1.4 });
    spot.light(0, 0.6, 0, 3, [1.3, 0.62, 0.25]);
};

/** A lantern that hangs from a pole. */
export const lantern: DrawThing = (spot, look, _accent, kind) => {
    tube(spot, 0, 0, 0, 0.5, 0.16, "#8f9194", { roundY: 0.06 });
    spot.box(-0.12, 0.1, 0, 0.08, 1.34, 0.08, BARK, { round: 0.03 });
    beam(spot, 0.08, 1.38, 0, 0.54, 0.07, 0.07, QUARTER_TURN, BARK, { round: 0.03 });
    spot.box(0.24, 1.22, 0, 0.02, 0.16, 0.02, look.legs);
    const frame = ["#c9503f", "#3f7f8f", "#5c7a4a"][kind];
    tube(spot, 0.24, 1.16, 0, 0.24, 0.08, frame, { roundY: 0.03 });
    tube(spot, 0.24, 0.92, 0, 0.19, 0.25, "#ffdf8c", { glow: 1.3 });
    tube(spot, 0.24, 0.86, 0, 0.26, 0.08, frame);
    spot.light(0.24, 1, 0.1, 2.6, [1.1, 0.75, 0.4]);
};

/** A table and its two benches in one, with something to eat. */
export const picnicTable: DrawThing = (spot, look, accent, kind) => {
    for(const side of [-1, 1]) {
        spot.box(side * 0.36, 0, 0, 0.08, 0.56, 0.3, look.darkWood, { round: 0.02 });
        spot.box(side * 0.36, 0.22, 0, 0.07, 0.07, 0.86, look.darkWood, { round: 0.02 });
        spot.box(0, 0.28, side * 0.38, 1.1, 0.06, 0.2, look.wood, { round: 0.03 });
    }
    spot.box(0, 0.55, 0, 1.1, 0.07, 0.46, look.wood, { round: 0.03 });
    spot.box(0, 0.6, 0, 0.4, 0.03, 0.48, accent, { round: 0 });
    tube(spot, 0.36, 0.62, 0.02, 0.14, 0.24, ["#c9503f", "#3f7f8f", "#5c7a4a"][kind]);
    tube(spot, 0.36, 0.85, 0.02, 0.1, 0.05, STEEL);
    spot.box(-0.02, 0.63, 0, 0.3, 0.14, 0.22, CUT_WOOD, { round: 0.05 });
};

export function stump(model: Model, _look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z, model.random() * 6);
    tube(spot, 0, 0, 0, 0.6, SEAT_HEIGHT - 0.02, BARK);
    tube(spot, 0, 0.1, 0, 0.52, SEAT_HEIGHT - 0.1, CUT_WOOD);
    tube(spot, 0, 0.1, 0, 0.36, SEAT_HEIGHT - 0.095, darker(CUT_WOOD, 0.14));
    tube(spot, 0, 0.1, 0, 0.28, SEAT_HEIGHT - 0.09, CUT_WOOD);
    tube(spot, 0, 0.07, 0, 0.63, 0.06, color);
    for(const turn of [0.4, 2.5, 4.4]) {
        spot.box(Math.sin(turn) * 0.3, 0, Math.cos(turn) * 0.3, 0.14, 0.12, 0.2, BARK, { round: 0.05, yaw: turn });
    }
}

// ---- studio of a painter ----

/** One of three pictures, its lower edge at y. */
function picture(spot: Spot, y: number, z: number, width: number, height: number, kind: number, pitch: number): void {
    spot.box(0, y, z, width, height, 0.05, SNOW_WHITE, { round: 0.01, pitch });
    const front = spot.spot(0, z + 0.03);
    // what is higher leans further back
    const back = (at: number) => (at - height / 2) * pitch;
    if(kind === 0) {
        front.box(0, y + height * 0.06, back(height * 0.5), width * 0.88, height * 0.88, 0.02, "#8fd0ee", { round: 0, pitch });
        front.box(0, y + height * 0.06, 0.012 + back(height * 0.2), width * 0.88, height * 0.3, 0.02, "#6cb56a", { round: 0, pitch });
        dial(front, width * 0.2, y + height * 0.72, 0.014 + back(height * 0.72), height * 0.24, 0.02, SUN_YELLOW, { pitch: QUARTER_TURN + pitch });
        return;
    }
    if(kind === 1) {
        PAINTS.slice(0, 4).forEach((color, i) => {
            const size = height * [0.44, 0.34, 0.38, 0.28][i];
            const at = height * [0.64, 0.7, 0.3, 0.3][i];
            dial(front, width * [-0.18, 0.2, 0.12, -0.24][i], y + at, 0.004 * i + back(at), size, 0.02, color, { pitch: QUARTER_TURN + pitch });
        });
        return;
    }
    PAINTS.forEach((color, i) => {
        const at = height * (0.17 + i * 0.165);
        front.box(0, y + at - height * 0.08, back(at), width * 0.86, height * 0.16, 0.02, color, { round: 0, pitch });
    });
}

export const easel: DrawThing = (spot, look, _accent, kind) => {
    for(const side of [-1, 1]) {
        beam(spot, side * 0.25, 0.78, 0.02, 1.6, 0.06, 0.06, side * -0.2, look.darkWood, { round: 0.02 });
    }
    spot.box(0, 0, -0.16, 0.06, 1.5, 0.05, look.darkWood, { round: 0.02, pitch: 0.12 });
    spot.box(0, 0.54, 0.1, 0.84, 0.06, 0.14, look.wood, { round: 0.02 });
    picture(spot, 0.6, 0.08, 0.84, 0.86, kind, -0.1);
};

/** Pictures on the wall and jars of paint under them. */
export const gallery: DrawThing = (spot, look, _accent, kind) => {
    spot.box(0, 0, 0, 1.8, 0.72, 0.42, look.white, { round: 0.03 });
    spot.box(0, 0.7, 0, 1.86, 0.05, 0.46, look.wood, { round: 0.02 });
    for(const x of [-0.45, 0.45]) {
        spot.box(x, 0.12, 0.215, 0.82, 0.24, 0.02, lighter(look.wood, 0.3), { round: 0.02 });
        spot.box(x, 0.4, 0.215, 0.82, 0.24, 0.02, lighter(look.wood, 0.3), { round: 0.02 });
    }
    spot.box(0, 0.74, -0.22, 1.84, 1.24, 0.04, look.hasStrips ? "#5b5160" : "#e7d3c4", { round: 0.02 });
    PAINTS.forEach((color, i) => {
        const x = -0.72 + i * 0.27;
        tube(spot, x, 0.75, 0.08, 0.19, 0.2, look.white);
        tube(spot, x, 0.93, 0.08, 0.2, 0.05, color);
    });
    tube(spot, 0.7, 0.75, 0.06, 0.18, 0.22, look.metal);
    for(const [x, lean, color] of [[0.66, -0.2, PAINTS[0]], [0.72, 0.1, PAINTS[2]], [0.76, 0.3, PAINTS[3]]] as const) {
        beam(spot, x, 1.06, 0.06, 0.34, 0.03, 0.03, lean, look.wood, { round: 0.01 });
        ball(spot, x + lean * 0.18, 1.2, 0.06, 0.07, color);
    }
    picture(spot.spot(-0.42, 0), 1.18, -0.2, 0.86, 0.72, (kind + 1) % 3, 0);
    picture(spot.spot(0.46, 0), 1.3, -0.2, 0.56, 0.6, (kind + 2) % 3, 0);
};

/** A head of plaster on a column. */
export const plasterHead: DrawThing = (spot, look, accent, kind) => {
    const plaster = "#f4f0e8";
    spot.box(0, 0, 0, 0.5, 0.1, 0.5, look.white, { round: 0.03 });
    tube(spot, 0, 0.08, 0, 0.36, 0.56, look.white);
    spot.box(0, 0.62, 0, 0.48, 0.08, 0.48, look.white, { round: 0.03 });
    spot.box(0, 0.68, 0, 0.44, 0.18, 0.26, plaster, { round: 0.1 });
    tube(spot, 0, 0.8, 0, 0.16, 0.16, plaster);
    spot.box(0, 0.92, 0.01, 0.34, 0.4, 0.34, plaster, { round: 0.15 });
    spot.box(0, 1.08, 0.19, 0.06, 0.12, 0.07, plaster, { round: 0.03 });
    for(let i = 0; i < 5; i++) {
        ball(spot, (i - 2) * 0.085, 1.2 - Math.abs(i - 2) * 0.03, 0.08, 0.16, plaster);
    }
    ball(spot, 0, 1.16, -0.08, 0.3, plaster);
    if(kind === 1) {
        spot.box(0, 1.3, 0, 0.44, 0.1, 0.42, accent, { round: 0.2, roundY: 0.05 });
    }
    if(kind === 2) {
        for(const side of [-1, 1]) {
            dial(spot, side * 0.09, 1.14, 0.19, 0.14, 0.03, NIGHT);
        }
    }
};

export const paintTable: DrawThing = (spot, look, _accent, kind) => {
    tube(spot, 0, 0, 0, 0.5, 0.06, look.legs);
    tube(spot, 0, 0.05, 0, 0.12, 0.4, look.legs);
    tube(spot, 0, 0.44, 0, 0.98, 0.07, look.wood);
    spot.box(-0.1, 0.51, 0.1, 0.56, 0.03, 0.4, CUT_WOOD, { round: 0.18, roundY: 0.01 });
    PAINTS.forEach((color, i) => tube(spot, -0.3 + i * 0.1, 0.53, 0.1 + Math.sin(i * 0.8) * 0.1, 0.1, 0.04, color, { roundY: 0.02 }));
    for(let i = 0; i < 3; i++) {
        const color = PAINTS[(i + kind) % PAINTS.length];
        const x = [0.3, 0.12, -0.18][i];
        const z = [0.02, -0.24, -0.26][i];
        tube(spot, x, 0.51, z, 0.21, 0.22, look.metal);
        tube(spot, x, 0.71, z, 0.19, 0.03, color);
        spot.box(x + 0.02, 0.58, z + 0.1, 0.06, 0.13, 0.03, color, { round: 0.02 });
    }
};

/** A pot on the wheel, and one that is done. */
export const potteryWheel: DrawThing = (spot, look, accent, kind) => {
    const clay = "#cf7d55";
    spot.box(-0.1, 0, 0, 0.7, 0.44, 0.62, look.white, { round: 0.08 });
    tube(spot, -0.1, 0.43, 0, 0.56, 0.05, look.legs);
    tube(spot, -0.1, 0.47, 0, 0.44, 0.04, STEEL);
    tube(spot, -0.1, 0.5, 0, 0.3, 0.2, clay, { roundY: 0.08 });
    tube(spot, -0.1, 0.66, 0, [0.16, 0.34, 0.22][kind], 0.16, clay, { roundY: 0.03 });
    tube(spot, 0.44, 0, 0.14, 0.28, 0.34, accent, { roundY: 0.12 });
    tube(spot, 0.44, 0.3, 0.14, 0.16, 0.14, accent, { roundY: 0.03 });
};

export function paintBucket(model: Model, look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z);
    tube(spot, 0, 0, 0, 0.56, SEAT_HEIGHT - 0.05, look.metal);
    tube(spot, 0, SEAT_HEIGHT - 0.1, 0, 0.62, 0.1, color, { roundY: 0.04 });
    for(const [turn, long] of [[0.2, 0.16], [0.75, 0.1], [1.35, 0.18], [-0.5, 0.12]]) {
        spot.box(Math.sin(turn) * 0.285, SEAT_HEIGHT - 0.06 - long, Math.cos(turn) * 0.285, 0.1, long, 0.05, color, { round: 0.025, yaw: turn });
    }
}

// ---- under the sea ----

function fish(spot: Spot, x: number, y: number, z: number, size: number, color: Paint, way: number): void {
    spot.box(x, y, z, size, size * 0.66, size * 0.4, color, { round: size * 0.2, roundY: size * 0.33, glow: 0.25 });
    spot.box(x - way * size * 0.58, y + size * 0.1, z, size * 0.3, size * 0.46, size * 0.14, lighter(color, 0.25), { round: 0.02, glow: 0.25 });
    ball(spot, x + way * size * 0.26, y + size * 0.34, z + size * 0.18, size * 0.16, NIGHT);
}

export const aquarium: DrawThing = (spot, look, _accent, kind) => {
    spot.box(0, 0, 0, 2.1, 0.52, 0.46, look.darkWood, { round: 0.03 });
    spot.box(0, 0.54, -0.19, 2.02, 1.04, 0.04, "#2f9fd0", { round: 0.01, glow: 0.45 });
    spot.box(0, 0.52, 0, 2.06, 0.12, 0.42, "#ecd9a6", { round: 0.03 });
    for(const side of [-1, 1]) {
        spot.box(side * 1.02, 0.52, 0, 0.05, 1.08, 0.44, look.legs, { round: 0.01 });
    }
    spot.box(0, 1.58, 0, 2.12, 0.1, 0.48, look.legs, { round: 0.03 });
    fish(spot, -0.5, 1.16, 0.06, 0.34, "#ff9a3c", 1);
    fish(spot, 0.35, 1.3, 0, 0.26, SUN_YELLOW, -1);
    fish(spot, 0.1, 0.9, 0.1, 0.28, ["#ff7fa8", "#8f7bea", "#f4f4f4"][kind], 1);
    for(const [x, high] of [[-0.86, 0.66], [-0.74, 0.44], [0.62, 0.5], [0.74, 0.74]]) {
        spot.box(x, 0.6, 0.02, 0.08, high, 0.06, "#4fbf7f", { round: 0.03 });
    }
    spot.box(-0.24, 0.6, -0.02, 0.3, 0.2, 0.24, CORAL, { round: 0.1 });
    ball(spot, 0.9, 0.84, 0.08, 0.07, SNOW_WHITE, { glow: 0.8 });
    ball(spot, 0.88, 1.04, 0.08, 0.09, SNOW_WHITE, { glow: 0.8 });
    ball(spot, 0.91, 1.28, 0.08, 0.11, SNOW_WHITE, { glow: 0.8 });
    spot.pane(0, 0.56, 0.2, 2, 1.02, 0.02, "#8fdcf5", look.glass.seen);
    spot.light(0, 1.1, 0.5, 2.4, [0.25, 0.6, 0.8]);
};

export const corals: DrawThing = (spot, _look, _accent, kind) => {
    const [first, second] = [["#ff7f8f", "#ffb45c"], ["#b77be0", "#ff7f8f"], ["#ffb45c", "#4fc2b8"]][kind];
    spot.box(0, 0, 0, 0.84, 0.2, 0.44, "#a99f95", { round: 0.1 });
    spot.box(-0.16, 0.12, 0, 0.13, 0.95, 0.13, first, { round: 0.06 });
    for(const [x, y, long, lean] of [[-0.3, 0.72, 0.5, -0.6], [0, 0.84, 0.52, 0.6], [-0.22, 1.2, 0.4, -0.3], [-0.06, 1.2, 0.34, 0.4]]) {
        beam(spot, x, y, 0, long, 0.11, 0.11, lean, first, { round: 0.05 });
    }
    [[0.26, 0.5], [0.16, 0.34], [0.36, 0.3]].forEach(([x, high], i) => {
        tube(spot, x, 0.12, 0.06 + i * 0.05, 0.17, high, second, { roundY: 0.04 });
        tube(spot, x, 0.12 + high - 0.02, 0.06 + i * 0.05, 0.1, 0.025, darker(second, 0.4));
    });
};

export const treasure: DrawThing = (spot, look, _accent, kind) => {
    spot.box(0, 0, 0.02, 0.9, 0.42, 0.44, "#9a6238", { round: 0.03 });
    spot.box(0, 0.42, 0.02, 0.8, 0.1, 0.36, SUN_YELLOW, { round: 0.05, glow: 0.25 });
    for(let i = 0; i < 6; i++) {
        ball(spot, -0.3 + i * 0.12, 0.45, 0.08 - (i % 2) * 0.12, 0.15, (i + kind) % 3 === 0 ? PAINTS[(i + kind) % PAINTS.length] : SUN_YELLOW, { glow: 0.25 });
    }
    spot.box(0, 0.46, -0.2, 0.92, 0.46, 0.16, "#84512d", { round: 0.07, pitch: -0.2 });
    for(const x of [-0.34, 0.34]) {
        spot.box(x, 0, 0.02, 0.09, 0.44, 0.47, look.trim, { round: 0.02 });
    }
    spot.box(0, 0.24, 0.25, 0.15, 0.17, 0.04, SUN_YELLOW, { round: 0.03 });
};

export const anchor: DrawThing = (spot, look, accent, kind) => {
    const iron: Paint = look.hasStrips ? "#7f8ca3" : "#4d5d73";
    spot.box(0, 0, 0, 0.84, 0.14, 0.5, "#ecd9a6", { round: 0.2, roundY: 0.06 });
    spot.box(0, 0.12, 0, 0.12, 1.08, 0.1, iron, { round: 0.04 });
    beam(spot, 0, 1, 0, 0.5, 0.1, 0.1, QUARTER_TURN, iron, { round: 0.04 });
    dial(spot, 0, 1.28, 0, 0.28, 0.08, iron);
    dial(spot, 0, 1.28, 0, 0.14, 0.1, look.white);
    for(const side of [-1, 1]) {
        beam(spot, side * 0.15, 0.23, 0, 0.36, 0.11, 0.1, side * 1.15, iron, { round: 0.04 });
        beam(spot, side * 0.34, 0.42, 0, 0.32, 0.11, 0.1, side * 0.3, iron, { round: 0.04 });
        ball(spot, side * 0.38, 0.52, 0, 0.16, iron);
    }
    spot.box(-0.24, 0.1, 0.16, 0.24, 0.14, 0.2, [CORAL, accent, "#f5b9c9"][kind], { round: 0.08 });
};

/** A large shell that is open, with its pearl. */
export const clam: DrawThing = (spot, _look, _accent, kind) => {
    const color = ["#f3a6b8", "#b9a5e8", "#8fd0d8"][kind];
    spot.box(0, 0, 0.06, 1, 0.2, 0.74, color, { round: 0.36, roundY: 0.09 });
    spot.box(0, 0.15, 0.06, 0.84, 0.08, 0.58, lighter(color, 0.6), { round: 0.28, roundY: 0.03 });
    for(let i = -2; i <= 2; i++) {
        beam(spot, i * 0.17, 0.5 - Math.abs(i) * 0.05, -0.3, 0.76 - Math.abs(i) * 0.1, 0.22, 0.14, i * 0.2, i % 2 === 0 ? color : lighter(color, 0.2), { round: 0.07, roundY: 0.1 });
    }
    ball(spot, 0, 0.2, 0.08, 0.3, "#fffaf2", { glow: 0.5 });
};

export function starfish(model: Model, _look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z);
    tube(spot, 0, 0, 0, 0.44, SEAT_HEIGHT, color, { roundY: 0.08 });
    for(let i = 0; i < 5; i++) {
        const arm = spot.spot(0, 0, i * Math.PI * 2 / 5);
        arm.box(0, 0.02, 0.2, 0.26, 0.23, 0.34, color, { round: 0.12, roundY: 0.1 });
        arm.box(0, 0.02, 0.36, 0.17, 0.17, 0.26, color, { round: 0.08 });
        ball(arm, 0, 0.2, 0.25, 0.08, lighter(color, 0.55));
        ball(arm, 0, 0.14, 0.38, 0.07, lighter(color, 0.55));
    }
}

// ---- space ----

export const rocket: DrawThing = (spot, look, accent, kind) => {
    const color: Paint = [CORAL, accent, "#5a8fe0"][kind];
    tube(spot, 0, 0, 0, 0.8, 0.07, look.legs);
    tube(spot, 0, 0.06, 0, 0.3, 0.24, STEEL);
    for(const side of [-1, 1]) {
        beam(spot, side * 0.32, 0.36, 0, 0.56, 0.12, 0.1, side * -0.45, color, { round: 0.04 });
    }
    spot.box(0, 0.26, 0, 0.54, 1.5, 0.5, SNOW_WHITE, { round: 0.25, roundY: 0.42 });
    spot.box(0, 1.46, 0, 0.35, 0.42, 0.33, color, { round: 0.165, roundY: 0.2 });
    ball(spot, 0, 1.84, 0, 0.1, SUN_YELLOW, { glow: 0.9 });
    dial(spot, 0, 1.12, 0.24, 0.32, 0.06, STEEL);
    dial(spot, 0, 1.12, 0.265, 0.22, 0.05, "#7fd8ff", { glow: 0.7 });
    spot.box(0, 0.56, 0, 0.56, 0.1, 0.52, color, { round: 0.25, roundY: 0.01 });
    spot.box(0, 0.2, 0.26, 0.09, 0.42, 0.14, color, { round: 0.04 });
};

/** Worlds on rods, side by side. */
export const planets: DrawThing = (spot, look, _accent, kind) => {
    spot.box(0, 0, 0, 1.6, 0.5, 0.4, NIGHT, { round: 0.05 });
    for(let i = 0; i < 7; i++) {
        ball(spot, -0.68 + i * 0.225, 0.1 + (i * 5 % 4) * 0.085, 0.19, 0.045, SUN_YELLOW, { glow: 1.1 });
    }
    spot.box(0, 0.49, 0, 1.64, 0.04, 0.44, look.metal, { round: 0.02 });
    const worlds: [number, number, number, Paint][] = [[-0.52, 1, 0.42, "#ef8a5a"], [0.06, 1.24, 0.5, "#e8c27a"], [0.58, 0.86, 0.32, "#62a8e5"]];
    worlds.forEach(([x, y, size, color], i) => {
        spot.box(x, 0.5, 0, 0.035, y - 0.48, 0.035, STEEL);
        ball(spot, x, y, 0, size, color);
        if(i === kind) {
            spot.box(x, y + size / 2 - 0.015, 0, size * 1.7, 0.03, size * 1.3, lighter(color, 0.5), { round: size * 0.65, roundY: 0.01, pitch: 0.3 });
        }
        else {
            spot.box(x, y + size * 0.4, 0, size * 1.01, size * 0.16, size * 1.01, darker(color, 0.14), { round: size / 2, roundY: 0.02 });
        }
    });
};

export const telescope: DrawThing = (spot, look, accent) => {
    for(let i = 0; i < 3; i++) {
        const leg = spot.spot(0, 0, i * Math.PI * 2 / 3 + 0.5);
        leg.box(0, 0, 0.17, 0.05, 0.9, 0.05, look.darkWood, { round: 0.02, pitch: -0.34 });
    }
    ball(spot, 0, 0.82, 0, 0.16, STEEL);
    const along = 1.05;
    beam(spot, 0.06, 1.12, 0, 0.72, 0.24, 0.24, along, look.white, { round: 0.12, roundY: 0.02 });
    beam(spot, 0.34, 1.28, 0, 0.16, 0.3, 0.3, along, accent, { round: 0.15, roundY: 0.02 });
    beam(spot, -0.27, 0.93, 0, 0.18, 0.16, 0.16, along, look.legs, { round: 0.08, roundY: 0.02 });
};

/** The moon as a lamp. */
export const moonLamp: DrawThing = (spot, look, _accent, kind) => {
    tube(spot, 0, 0, 0, 0.44, 0.07, look.legs);
    tube(spot, 0, 0.06, 0, 0.07, 0.66, STEEL);
    tube(spot, 0, 0.66, 0, 0.3, 0.07, STEEL);
    const color: Paint = ["#ffeebf", "#dfe8ff", "#ffd9c4"][kind];
    ball(spot, 0, 0.7, 0, 0.72, color, { glow: 0.85 });
    for(const [x, y, z, size] of [[-0.14, 1.12, 0.25, 0.16], [0.16, 1, 0.28, 0.12], [-0.02, 0.84, 0.28, 0.14], [0.24, 1.2, 0.12, 0.14]]) {
        ball(spot, x, y, z, size, darker(color, 0.16), { glow: 0.7 });
    }
    spot.light(0, 1.05, 0.3, 2.8, [0.9, 0.8, 0.6]);
};

/** A round saucer on its feet, with someone looking out. */
export const saucer: DrawThing = (spot, look, accent, kind) => {
    for(let i = 0; i < 3; i++) {
        const leg = spot.spot(0, 0, i * Math.PI * 2 / 3);
        leg.box(0, 0, 0.32, 0.06, 0.34, 0.06, look.legs, { round: 0.02, pitch: -0.3 });
        tube(leg, 0, 0, 0.37, 0.15, 0.04, look.legs);
    }
    spot.box(0, 0.28, 0, 1.1, 0.26, 0.98, STEEL, { round: 0.49, roundY: 0.12 });
    spot.box(0, 0.38, 0, 1.14, 0.06, 1.02, accent, { round: 0.5, roundY: 0.02 });
    for(let i = 0; i < 8; i++) {
        const turn = i * Math.PI / 4 + 0.39;
        ball(spot, Math.sin(turn) * 0.44, 0.45, Math.cos(turn) * 0.39, 0.1, SUN_YELLOW, { glow: 1.1 });
    }
    tube(spot, 0, 0.5, 0, 0.56, 0.06, look.white);
    const skin = ["#8fd66b", "#b79cf0", "#6fd0d8"][kind];
    spot.box(0, 0.52, 0, 0.38, 0.38, 0.34, skin, { round: 0.17 });
    for(const side of [-1, 1]) {
        spot.box(side * 0.09, 0.68, 0.155, 0.09, 0.13, 0.05, NIGHT, { round: 0.02 });
        spot.box(side * 0.1, 0.87, 0, 0.025, 0.12, 0.025, skin);
        ball(spot, side * 0.1, 0.96, 0, 0.08, skin);
    }
};

/** Drives over other worlds. */
export const rover: DrawThing = (spot, look, accent, kind) => {
    const car = spot.spot(0, 0, kind === 1 ? 0.35 : -0.35);
    for(const side of [-1, 1]) {
        for(const x of [-0.36, 0, 0.36]) {
            dial(car, x, 0.13, side * 0.28, 0.26, 0.12, look.legs);
        }
    }
    car.box(0, 0.2, 0, 0.84, 0.2, 0.44, look.white, { round: 0.05 });
    car.box(-0.16, 0.44, 0, 0.56, 0.03, 0.66, "#3b57b0", { round: 0.01, pitch: 0.12 });
    car.box(0.32, 0.38, 0, 0.05, 0.46, 0.05, STEEL, { round: 0.02 });
    car.box(0.32, 0.8, 0.02, 0.3, 0.17, 0.18, look.white, { round: 0.04 });
    for(const side of [-1, 1]) {
        dial(car, 0.32 + side * 0.07, 0.885, 0.11, 0.1, 0.03, "#7df0ff", { glow: 0.9 });
    }
    car.box(0, 0.24, 0.225, 0.3, 0.1, 0.02, accent, { round: 0.02 });
};

export function planetSeat(model: Model, _look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z);
    spot.box(0, 0, 0, 0.62, SEAT_HEIGHT, 0.62, color, { round: 0.31, roundY: 0.14 });
    spot.box(0, 0.11, 0, 0.86, 0.045, 0.86, lighter(color, 0.55), { round: 0.43, roundY: 0.015 });
}

// ---- workshop ----

export const toolWall: DrawThing = (spot, look, accent, kind) => {
    spot.box(0, 0.62, 0, 2.1, 0.1, 0.48, look.wood, { round: 0.03 });
    for(const x of [-0.94, 0.94]) {
        spot.box(x, 0, 0, 0.1, 0.63, 0.4, look.darkWood, { round: 0.02 });
    }
    spot.box(0, 0.16, 0, 1.9, 0.05, 0.38, look.darkWood, { round: 0.01 });
    spot.box(-0.45, 0.2, 0.02, 0.46, 0.28, 0.3, [CORAL, accent, "#5a8fe0"][kind], { round: 0.04 });
    spot.box(0.4, 0.2, 0.02, 0.56, 0.22, 0.3, CUT_WOOD, { round: 0.02 });
    spot.box(0, 0.86, -0.2, 2.1, 1.08, 0.05, look.hasStrips ? "#5f6f74" : "#9fc0b8", { round: 0.02 });
    const wall = spot.spot(0, -0.15);
    // hammer
    wall.box(-0.82, 1, 0, 0.07, 0.6, 0.05, CUT_WOOD, { round: 0.02 });
    wall.box(-0.82, 1.56, 0, 0.32, 0.15, 0.09, "#56616c", { round: 0.03 });
    // wrench
    wall.box(-0.4, 1.12, 0, 0.09, 0.48, 0.04, STEEL, { round: 0.02 });
    dial(wall, -0.4, 1.68, 0, 0.26, 0.05, STEEL);
    dial(wall, -0.4, 1.72, 0.01, 0.12, 0.05, look.legs);
    dial(wall, -0.4, 1.1, 0, 0.18, 0.05, STEEL);
    // saw
    wall.box(0.2, 1.42, 0, 0.66, 0.2, 0.03, lighter(STEEL, 0.3), { round: 0.02 });
    wall.box(0.6, 1.36, 0, 0.2, 0.3, 0.06, CORAL, { round: 0.06 });
    // screwdrivers
    [PAINTS[1], PAINTS[2], PAINTS[3]].forEach((color, i) => {
        wall.box(0.06 + i * 0.17, 1.08, 0, 0.08, 0.18, 0.06, color, { round: 0.03 });
        wall.box(0.06 + i * 0.17, 0.94, 0, 0.03, 0.15, 0.03, STEEL);
    });
    dial(wall, 0.86, 1.1, 0, 0.3, 0.06, SUN_YELLOW);
    dial(wall, 0.86, 1.1, 0.02, 0.14, 0.06, look.legs);
    spot.box(-0.6, 0.72, 0.06, 0.34, 0.14, 0.2, STEEL, { round: 0.03 });
    spot.box(0.66, 0.72, 0.06, 0.4, 0.07, 0.18, CUT_WOOD, { round: 0.01, yaw: 0.2 });
};

export const toolChest: DrawThing = (spot, look, accent, kind) => {
    const color: Paint = ["#d9483c", "#3f7fc4", accent][kind];
    for(const x of [-0.32, 0.32]) {
        dial(spot.spot(x, 0.1, QUARTER_TURN), 0, 0.06, 0, 0.12, 0.06, look.legs);
    }
    spot.box(0, 0.1, 0, 0.86, 1.06, 0.44, color, { round: 0.04 });
    [0.16, 0.42, 0.64, 0.82, 0.98].forEach((y, i) => {
        const high = i === 0 ? 0.23 : i === 1 ? 0.19 : 0.14;
        spot.box(0, y, 0.215, 0.76, high, 0.03, lighter(color, 0.14), { round: 0.02 });
        spot.box(0, y + high - 0.06, 0.235, 0.4, 0.03, 0.03, look.white, { round: 0.01 });
    });
    spot.box(0, 1.16, 0, 0.6, 0.26, 0.3, SUN_YELLOW, { round: 0.04 });
    spot.box(0, 1.28, 0.005, 0.62, 0.04, 0.31, look.legs, { round: 0.01 });
    spot.box(0, 1.42, 0, 0.3, 0.06, 0.06, look.legs, { round: 0.03 });
};

/** Planks that lean on the wall. */
export const planks: DrawThing = (spot, look, _accent, kind) => {
    const woods: Paint[] = [CUT_WOOD, "#b98352", look.wood, "#d6a56c", "#a06d47"];
    for(let i = 0; i < 5; i++) {
        const height = 1.25 + ((i * 3 + kind) % 5) * 0.14;
        spot.box(-0.36 + i * 0.18, 0, -0.04 + (i % 2) * 0.07, 0.16, height, 0.06, woods[i], { round: 0.01, pitch: -0.13 });
    }
    spot.box(0.1, 0, 0.16, 0.7, 0.16, 0.16, woods[1], { round: 0.02 });
    spot.box(0, 0.16, 0.15, 0.6, 0.13, 0.14, woods[0], { round: 0.02 });
};

/** Cones and a crate. */
export const cones: DrawThing = (spot, look, _accent, kind) => {
    const cone = (x: number, y: number, z: number) => {
        spot.box(x, y, z, 0.42, 0.05, 0.42, "#e8622c", { round: 0.05, roundY: 0.02 });
        [[0.3, 0.17], [0.235, 0.15], [0.17, 0.15], [0.11, 0.14]].reduce((at, [size, high], i) => {
            tube(spot, x, at, z, size, high + 0.02, i % 2 === 1 ? SNOW_WHITE : "#f5763a", { roundY: 0.01 });
            return at + high;
        }, y + 0.04);
    };
    if(kind === 0) {
        cone(-0.2, 0, -0.1);
        cone(0.22, 0, 0.16);
        return;
    }
    spot.box(0, 0, 0, 0.66, 0.58, 0.6, CUT_WOOD, { round: 0.02 });
    for(const y of [0.02, 0.45]) {
        spot.box(0, y, 0, 0.7, 0.11, 0.64, look.darkWood, { round: 0.02 });
    }
    if(kind === 1) {
        cone(0, 0.57, 0);
        return;
    }
    spot.box(0, 0.57, 0, 0.5, 0.26, 0.28, "#d9483c", { round: 0.04 });
    spot.box(0, 0.86, 0, 0.3, 0.05, 0.05, look.legs, { round: 0.02 });
    for(const x of [-0.13, 0.13]) {
        spot.box(x, 0.8, 0, 0.04, 0.1, 0.04, look.legs, { round: 0.01 });
    }
};

/** A bench with something half built on it: a house for birds, a boat or a robot of wood. */
export const workbench: DrawThing = (spot, look, accent, kind) => {
    for(const [x, z] of [[-0.46, -0.24], [0.46, -0.24], [-0.46, 0.24], [0.46, 0.24]]) {
        spot.box(x, 0, z, 0.1, 0.52, 0.1, look.darkWood, { round: 0.02 });
    }
    spot.box(0, 0.12, 0, 1, 0.05, 0.52, look.darkWood, { round: 0.01 });
    spot.box(0, 0.5, 0, 1.18, 0.1, 0.7, look.wood, { round: 0.03 });
    spot.box(0.42, 0.6, 0.18, 0.24, 0.12, 0.14, "#56616c", { round: 0.03 });
    spot.box(-0.4, 0.6, 0.2, 0.22, 0.04, 0.09, STEEL, { round: 0.02, yaw: 0.5 });
    if(kind === 0) {
        spot.box(-0.06, 0.6, -0.06, 0.28, 0.26, 0.26, CUT_WOOD, { round: 0.01 });
        dial(spot, -0.06, 0.74, 0.075, 0.1, 0.02, NIGHT);
        beam(spot, -0.16, 0.92, -0.06, 0.28, 0.04, 0.34, 0.85, accent, { round: 0.01 });
        beam(spot, 0.04, 0.92, -0.06, 0.28, 0.04, 0.34, -0.85, accent, { round: 0.01 });
        return;
    }
    if(kind === 1) {
        spot.box(-0.04, 0.6, -0.06, 0.56, 0.13, 0.22, CUT_WOOD, { round: 0.1, roundY: 0.03 });
        spot.box(-0.04, 0.72, -0.06, 0.03, 0.36, 0.03, look.darkWood);
        spot.box(0.08, 0.78, -0.06, 0.2, 0.24, 0.02, SNOW_WHITE, { round: 0.02 });
        return;
    }
    spot.box(-0.04, 0.66, -0.06, 0.24, 0.2, 0.18, CUT_WOOD, { round: 0.02 });
    spot.box(-0.04, 0.87, -0.06, 0.2, 0.17, 0.17, accent, { round: 0.03 });
    for(const side of [-1, 1]) {
        spot.box(-0.04 + side * 0.07, 0.6, -0.06, 0.07, 0.08, 0.1, look.darkWood, { round: 0.01 });
        ball(spot, -0.04 + side * 0.05, 0.94, 0.02, 0.05, SNOW_WHITE);
    }
};

/** A car of wood that someone builds to roll down a hill. */
export const soapbox: DrawThing = (spot, look, accent, kind) => {
    const car = spot.spot(0, 0, kind === 1 ? 0.3 : -0.3);
    for(const x of [-0.36, 0.36]) {
        for(const side of [-1, 1]) {
            dial(car, x, 0.15, side * 0.28, 0.3, 0.08, look.legs);
            dial(car, x, 0.15, side * 0.3, 0.14, 0.08, STEEL);
        }
    }
    car.box(0, 0.16, 0, 1.06, 0.2, 0.42, accent, { round: 0.06 });
    car.box(0.34, 0.34, 0, 0.36, 0.12, 0.38, accent, { round: 0.05 });
    car.box(-0.3, 0.34, 0, 0.1, 0.34, 0.36, CUT_WOOD, { round: 0.03 });
    dial(car.spot(0.1, 0, QUARTER_TURN), 0, 0.5, 0, 0.24, 0.04, look.legs, { pitch: QUARTER_TURN - 0.4 });
    dial(car, 0.1, 0.27, 0.215, 0.16, 0.02, SNOW_WHITE);
};

export function tyre(model: Model, look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z);
    tube(spot, 0, 0, 0, 0.7, 0.14, "#3a3f47", { roundY: 0.06 });
    tube(spot, 0, 0.13, 0, 0.7, 0.14, look.hasStrips ? "#4a505b" : "#454b55", { roundY: 0.06 });
    tube(spot, 0, 0.1, 0, 0.44, SEAT_HEIGHT - 0.1, color, { roundY: 0.04 });
}

import type { OfficeLook } from "./looks.js";
import { blend, darker, lighter, MATERIAL, type Model, type Paint, type ShapeOptions, type Spot } from "./model.js";

const QUARTER_TURN = Math.PI / 2;
/** As high as the seat of a chair, for what people sit on without a `lift`. */
const SEAT_TOP = 0.47;
const INK = "#22252d";
const IVORY = "#fbf7ec";
const GOLD = "#e0b04a";
const WARM: [number, number, number] = [1.1, 0.78, 0.46];

/** A round plate that faces the front of `spot`; x and y give its middle, z its back. */
function disc(spot: Spot, x: number, y: number, z: number, size: number, thick: number, color: Paint, options: ShapeOptions = {}): void {
    spot.box(x, y - thick / 2, z + thick / 2, size, thick, size, color, { round: size / 2, roundY: Math.min(0.01, thick / 3), pitch: QUARTER_TURN, ...options });
}

// ---- cinema ----

export const MOVIES = ["sunset", "space", "sea"] as const;
export type Movie = typeof MOVIES[number];

/** A wide screen on the wall at z 0. */
export function movieScreen(model: Model, look: OfficeLook, x: number, movie: Movie): void {
    const spot = model.spot(x, 0);
    const shining = (at: number): ShapeOptions => ({ round: 0.005, glow: at });
    spot.box(0, 0.72, 0.06, 4.3, 1.82, 0.1, INK, { round: 0.03 });
    const sky = { sunset: "#f29a6b", space: "#1d2452", sea: "#8fd3ec" }[movie];
    spot.box(0, 0.8, 0.11, 4.1, 1.66, 0.02, sky, shining(0.9));
    if(movie === "sunset") {
        disc(spot, 0.6, 1.5, 0.115, 0.8, 0.02, "#ffe08a", { glow: 1.1 });
        spot.box(0, 0.8, 0.14, 4.1, 0.48, 0.02, "#b5526b", shining(0.8));
        spot.box(-1.095, 0.8, 0.15, 1.9, 0.72, 0.02, "#7d3f68", { glow: 0.8, round: 0.005, roundY: 0.005 });
        spot.box(1.295, 0.8, 0.16, 1.5, 0.34, 0.02, "#5b3160", shining(0.8));
    }
    else if(movie === "space") {
        disc(spot, 1.1, 1.7, 0.115, 0.9, 0.02, "#f0a35e", { glow: 1 });
        spot.box(1.1, 1.66, 0.14, 1.5, 0.07, 0.02, "#ffe3b0", shining(1));
        for(const [starX, starY] of [[-1.7, 2.2], [-1.2, 1.3], [-0.2, 2.25], [0.2, 1.2], [1.8, 1.05], [-1.8, 1], [1.8, 2.3]]) {
            spot.box(starX, starY, 0.12, 0.06, 0.06, 0.02, "#ffffff", shining(1.3));
        }
        // a rocket
        disc(spot, -0.8, 1.95, 0.12, 0.3, 0.02, "#ef6a5a", { glow: 0.95 });
        spot.box(-0.8, 1.35, 0.13, 0.3, 0.6, 0.02, "#f5f7ff", shining(0.95));
        disc(spot, -0.8, 1.74, 0.145, 0.16, 0.02, "#5fb4e8", { glow: 1 });
        spot.box(-0.8, 1.32, 0.125, 0.56, 0.2, 0.02, "#ef6a5a", shining(0.95));
        spot.box(-0.8, 1.08, 0.12, 0.18, 0.25, 0.02, "#ffc861", shining(1.3));
    }
    else {
        disc(spot, -1.4, 2.05, 0.115, 0.44, 0.02, "#fff0a8", { glow: 1.1 });
        spot.box(0, 0.8, 0.13, 4.1, 0.66, 0.02, "#3c8fc4", shining(0.85));
        spot.box(0, 0.8, 0.14, 4.1, 0.24, 0.02, "#f2d69a", shining(0.9));
        // a boat
        spot.box(0.7, 1.34, 0.145, 0.9, 0.18, 0.02, "#d9573f", shining(0.9));
        spot.box(0.66, 1.52, 0.145, 0.05, 0.62, 0.02, "#6b4a38", shining(0.8));
        spot.box(0.92, 1.58, 0.145, 0.44, 0.46, 0.02, "#ffffff", shining(0.95));
    }
    spot.light(0, 1.5, 1.3, 3.6, movie === "sunset" ? [0.9, 0.5, 0.35] : [0.35, 0.5, 0.8]);
}

/** A cart with a warm case full of popcorn. */
export function popcornCart(model: Model, look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z);
    spot.box(0, 0.14, 0, 0.66, 0.6, 0.52, color, { round: 0.04 });
    for(const side of [-1, 1]) {
        spot.box(side * 0.18, 0.15, 0.255, 0.12, 0.57, 0.03, look.white, { round: 0.01 });
        disc(spot, side * 0.24, 0.16, 0.26, 0.32, 0.05, INK);
        spot.box(side * 0.29, 0.74, 0.21, 0.04, 0.52, 0.04, GOLD, { round: 0.01 });
        spot.box(side * 0.29, 0.74, -0.21, 0.04, 0.52, 0.04, GOLD, { round: 0.01 });
    }
    for(const [cornX, cornZ, size] of [[-0.14, 0.04, 0.3], [0.12, -0.04, 0.34], [0, 0.1, 0.24], [0.17, 0.12, 0.2]]) {
        spot.box(cornX, 0.72, cornZ, size, size * 0.8, size, "#ffe9a6", { round: size * 0.4, glow: 0.35 });
    }
    spot.pane(0, 0.76, 0, 0.56, 0.48, 0.4, look.glass.color, look.glass.seen);
    spot.box(0, 1.25, 0, 0.74, 0.1, 0.6, color, { round: 0.05 });
    spot.box(0, 1.34, 0, 0.4, 0.09, 0.32, look.white, { round: 0.04 });
}

// ---- games on a table ----

export function pingPongTable(model: Model, look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z);
    spot.box(0, 0.68, 0, 2.5, 0.06, 1.4, color, { round: 0.02, roundY: 0.01 });
    for(const side of [-1, 1]) {
        spot.box(0, 0.725, side * 0.66, 2.44, 0.02, 0.04, IVORY, { round: 0 });
        spot.box(side * 1.205, 0.725, 0, 0.04, 0.02, 1.28, IVORY, { round: 0 });
        for(const front of [-1, 1]) {
            spot.box(side * 0.95, 0, front * 0.5, 0.06, 0.69, 0.06, look.legs, { round: 0.02 });
        }
        spot.box(0, 0.7, side * 0.74, 0.04, 0.2, 0.04, look.legs, { round: 0.01 });
        const bat = spot.spot(side * 0.95, side * 0.3, side * 0.7);
        bat.box(0, 0.735, 0, 0.2, 0.03, 0.2, side === 1 ? "#d9483b" : INK, { round: 0.1, roundY: 0.01 });
        bat.box(0, 0.735, 0.14, 0.05, 0.025, 0.14, look.wood, { round: 0.01 });
    }
    spot.box(0, 0.722, 0, 2.38, 0.02, 0.025, IVORY, { round: 0 });
    spot.pane(0, 0.74, 0, 0.02, 0.14, 1.44, "#ffffff", 0.45);
    spot.box(0, 0.87, 0, 0.03, 0.03, 1.46, IVORY, { round: 0.01 });
    spot.box(-0.45, 0.8, -0.12, 0.07, 0.07, 0.07, "#ffb347", { round: 0.035, glow: 0.3 });
}

export function poolTable(model: Model, look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z);
    spot.box(0, 0.42, 0, 2.3, 0.3, 1.2, darker(look.darkWood, 0.2), { round: 0.04 });
    spot.box(0, 0.7, 0, 2.26, 0.05, 1.16, color, { round: 0, material: MATERIAL.CARPET });
    for(const side of [-1, 1]) {
        spot.box(0, 0.66, side * 0.61, 2.48, 0.15, 0.14, look.darkWood, { round: 0.03 });
        spot.box(side * 1.17, 0.665, 0, 0.14, 0.14, 1.12, look.darkWood, { round: 0.03 });
        for(const front of [-1, 1]) {
            spot.box(side * 0.98, 0, front * 0.44, 0.16, 0.43, 0.16, look.darkWood, { round: 0.05 });
            spot.box(side * 1.05, 0.74, front * 0.49, 0.15, 0.02, 0.15, INK, { round: 0.07, roundY: 0.005 });
        }
        spot.box(0, 0.74, side * 0.49, 0.13, 0.02, 0.13, INK, { round: 0.06, roundY: 0.005 });
    }
    const balls = ["#ffcf3f", "#3f6fd1", "#e2504a", "#8a57b8", "#f08a3c", "#3fa35f"];
    let ball = 0;
    for(let row = 0; row < 3; row++) {
        for(let i = 0; i <= row; i++) {
            spot.box(0.4 + row * 0.1, 0.75, (i - row / 2) * 0.115, 0.1, 0.1, 0.1, balls[ball], { round: 0.05 });
            ball++;
        }
    }
    spot.box(-0.45, 0.75, 0.06, 0.1, 0.1, 0.1, "#ffffff", { round: 0.05 });
    spot.box(-0.78, 0.83, 0.3, 1.2, 0.03, 0.035, look.wood, { round: 0.01, yaw: 0.35 });
}

/** To sit on without a back, `width` wide. */
export function bench(model: Model, look: OfficeLook, x: number, z: number, yaw: number, width: number, cloth?: Paint): void {
    const spot = model.spot(x, z, yaw);
    for(const side of [-1, 1]) {
        spot.box(side * (width / 2 - 0.2), 0, 0, 0.1, SEAT_TOP - 0.1, 0.4, look.legs, { round: 0.02 });
    }
    spot.box(0, SEAT_TOP - 0.12, 0, width, cloth == null ? 0.12 : 0.07, 0.5, look.wood, { round: 0.04, roundY: 0.02 });
    if(cloth != null) {
        spot.box(0, SEAT_TOP - 0.07, 0, width - 0.06, 0.08, 0.46, cloth, { round: 0.05, roundY: 0.03 });
    }
}

// ---- music ----

/** Against a wall at its back; one plays it from its front. */
export function piano(model: Model, look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z);
    spot.box(0, 0.06, -0.12, 1.7, 1.14, 0.42, color, { round: 0.03 });
    spot.box(0, 1.19, -0.11, 1.78, 0.06, 0.5, lighter(color, 0.1), { round: 0.02 });
    spot.box(0, 0.6, 0.2, 1.7, 0.1, 0.36, color, { round: 0.02 });
    spot.box(0, 0.69, 0.22, 1.48, 0.04, 0.26, IVORY, { round: 0.005 });
    for(let i = 0; i < 15; i++) {
        if(i % 7 !== 2 && i % 7 !== 6) {
            spot.box(-0.66 + i * 0.094, 0.72, 0.17, 0.05, 0.035, 0.15, INK, { round: 0.005 });
        }
    }
    for(const side of [-1, 1]) {
        spot.box(side * 0.805, 0.595, 0.205, 0.1, 0.19, 0.38, lighter(color, 0.06), { round: 0.02 });
        spot.box(side * 0.78, 0, 0.3, 0.08, 0.61, 0.08, color, { round: 0.02 });
        spot.box(side * 0.14, 0.86, 0.13, 0.26, 0.28, 0.02, "#ffffff", { round: 0.005, pitch: -0.12 });
    }
    spot.box(0.62, 1.25, -0.1, 0.12, 0.14, 0.12, look.pot, { round: 0.05 });
    spot.box(0.62, 1.36, -0.1, 0.26, 0.22, 0.26, look.leaf, { round: 0.11, material: MATERIAL.LEAVES });
}

/** Upright, seen from its front; `y` is its lower end. */
export function guitar(spot: Spot, x: number, y: number, z: number, color: Paint, isElectric: boolean): void {
    disc(spot, x, y + 0.19, z, 0.38, 0.09, color);
    disc(spot, x, y + 0.42, z + 0.005, 0.29, 0.08, color);
    if(isElectric === true) {
        spot.box(x, y + 0.2, z + 0.08, 0.16, 0.2, 0.02, IVORY, { round: 0.01 });
        spot.box(x, y + 0.3, z + 0.09, 0.12, 0.03, 0.02, INK, { round: 0.005 });
    }
    else {
        disc(spot, x, y + 0.34, z + 0.078, 0.14, 0.02, INK);
        spot.box(x, y + 0.14, z + 0.09, 0.16, 0.035, 0.02, INK, { round: 0.005 });
    }
    spot.box(x, y + 0.42, z + 0.09, 0.055, 0.55, 0.03, "#5b3b2a", { round: 0.005 });
    spot.box(x, y + 0.96, z + 0.085, 0.1, 0.15, 0.035, darker(color, 0.3), { round: 0.01 });
}

/** Two guitars on the wall at z 0. */
export function guitarWall(model: Model, x: number, colors: Paint[]): void {
    const spot = model.spot(x, 0);
    colors.forEach((color, i) => {
        const at = (i - (colors.length - 1) / 2) * 0.62;
        spot.box(at, 2.16, 0.05, 0.16, 0.08, 0.1, INK, { round: 0.02 });
        guitar(spot, at, 1.16, 0.03, color, i % 2 === 0);
    });
}

/** The drummer sits behind it, at z -0.85. */
export function drums(model: Model, look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z);
    const drum = (atX: number, y: number, atZ: number, size: number, height: number) => {
        spot.box(atX, y, atZ, size, height, size, color, { round: size / 2, roundY: 0.01 });
        spot.box(atX, y + height - 0.03, atZ, size + 0.03, 0.05, size + 0.03, look.metal, { round: size / 2, roundY: 0.01 });
        spot.box(atX, y + height + 0.01, atZ, size - 0.03, 0.02, size - 0.03, IVORY, { round: size / 2, roundY: 0.005 });
    };
    disc(spot, 0, 0.3, -0.12, 0.6, 0.36, color);
    disc(spot, 0, 0.3, 0.22, 0.63, 0.05, look.metal);
    disc(spot, 0, 0.3, 0.255, 0.54, 0.025, IVORY);
    disc(spot, 0, 0.3, 0.27, 0.2, 0.02, color);
    drum(-0.2, 0.62, 0.02, 0.32, 0.2);
    drum(0.2, 0.62, 0.02, 0.32, 0.2);
    drum(0.56, 0.2, -0.3, 0.42, 0.38);
    drum(-0.54, 0.44, -0.36, 0.34, 0.16);
    spot.box(-0.54, 0, -0.36, 0.04, 0.45, 0.04, look.metal, { round: 0.01 });
    for(const [atX, y, atZ, size] of [[-0.72, 0.98, 0.04, 0.46], [0.74, 1.04, 0.06, 0.52]]) {
        spot.box(atX, 0, atZ, 0.03, y + 0.04, 0.03, look.metal, { round: 0.01 });
        spot.box(atX, y, atZ, size, 0.025, size, GOLD, { round: size / 2, roundY: 0.008, pitch: 0.14 });
    }
}

/** A box to sing from, with a microphone at its front; the singer stands at its middle. */
export function singingStage(model: Model, look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z);
    spot.box(0, 0.015, 0, 1.9, 0.055, 1.5, color, { round: 0.3, roundY: 0.01 });
    spot.box(0.1, 0.07, 0.5, 0.28, 0.03, 0.28, INK, { round: 0.13, roundY: 0.01 });
    spot.box(0.1, 0.09, 0.5, 0.03, 0.74, 0.03, look.metal, { round: 0.01 });
    spot.box(0.1, 0.81, 0.47, 0.1, 0.13, 0.1, INK, { round: 0.05 });
    for(const side of [-1, 1]) {
        const speaker = spot.spot(side * 1.02, -0.55);
        speaker.box(0, 0, 0, 0.4, 0.95, 0.36, INK, { round: 0.03 });
        disc(speaker, 0, 0.3, 0.175, 0.3, 0.02, look.metal);
        disc(speaker, 0, 0.3, 0.19, 0.2, 0.02, "#3a3f4b");
        disc(speaker, 0, 0.7, 0.175, 0.18, 0.02, look.metal);
    }
}

// ---- reading ----

/** Leans on shelves at its back. */
export function ladder(model: Model, look: OfficeLook, x: number, z: number, height: number): void {
    const spot = model.spot(x, z);
    const lean = -0.16;
    for(const side of [-1, 1]) {
        spot.box(side * 0.22, 0.01, 0, 0.05, height, 0.06, look.darkWood, { round: 0.01, pitch: lean });
    }
    for(let y = 0.28; y < height - 0.1; y += 0.32) {
        spot.box(0, y, (height / 2 - y) * 0.16, 0.42, 0.04, 0.07, look.darkWood, { round: 0.01 });
    }
}

/** With a clock over it, against the wall at z 0. */
export function fireplace(model: Model, look: OfficeLook, x: number): void {
    const spot = model.spot(x, 0.27);
    const stone = look.hasStrips === true ? "#59606e" : "#e9e2d5";
    for(const side of [-1, 1]) {
        spot.box(side * 0.57, 0, 0, 0.3, 1.02, 0.48, stone, { round: 0.03 });
        spot.box(side * 0.52, 1.14, 0.02, 0.1, 0.16, 0.1, IVORY, { round: 0.04 });
        spot.box(side * 0.52, 1.3, 0.02, 0.04, 0.07, 0.04, "#ffc35a", { round: 0.02, glow: 1.5 });
    }
    spot.box(0, 0.74, 0.005, 0.9, 0.27, 0.45, stone, { round: 0.02 });
    spot.box(0, 0, -0.17, 0.86, 0.76, 0.06, "#241a1a", { round: 0 });
    spot.box(0, 0, 0.03, 0.87, 0.06, 0.5, "#3a2c2a", { round: 0.01 });
    spot.box(0, 1.01, 0.03, 1.56, 0.1, 0.6, look.darkWood, { round: 0.02 });
    spot.box(0, 0.06, 0.02, 0.56, 0.11, 0.11, "#6b4630", { round: 0.05, yaw: 0.2 });
    spot.box(0, 0.12, -0.02, 0.5, 0.11, 0.11, "#7d5338", { round: 0.05, yaw: -0.3 });
    for(const [fireX, height, width, color] of [[-0.13, 0.3, 0.17, "#ff8a3c"], [0.13, 0.34, 0.18, "#ff7a32"], [0, 0.44, 0.2, "#ffab45"]] as const) {
        spot.box(fireX, 0.16, -0.05, width, height, width * 0.7, color, { round: 0.06, roundY: 0.08, glow: 1.5 });
    }
    spot.box(0, 0.17, 0.03, 0.12, 0.22, 0.08, "#ffe58a", { round: 0.04, roundY: 0.06, glow: 1.7 });
    disc(spot, 0, 1.72, -0.26, 0.54, 0.06, look.darkWood);
    disc(spot, 0, 1.72, -0.205, 0.44, 0.02, IVORY);
    spot.box(0, 1.72, -0.18, 0.03, 0.16, 0.015, INK, { round: 0.005 });
    spot.box(0.055, 1.705, -0.18, 0.12, 0.03, 0.013, INK, { round: 0.005 });
    spot.light(0, 0.5, 0.8, 3.2, [1.25, 0.6, 0.28]);
}

export function globe(model: Model, look: OfficeLook, x: number, z: number): void {
    const spot = model.spot(x, z, 0.5);
    spot.box(0, 0, 0, 0.4, 0.05, 0.4, look.darkWood, { round: 0.18, roundY: 0.02 });
    spot.box(0, 0.04, 0, 0.07, 0.45, 0.07, look.darkWood, { round: 0.03 });
    spot.box(0, 0.47, 0, 0.5, 0.5, 0.5, "#5aa9d6", { round: 0.25 });
    // land stands a little out of the sea
    spot.box(0.1, 0.66, 0.11, 0.24, 0.2, 0.26, "#7fb85f", { round: 0.1 });
    spot.box(-0.13, 0.54, 0.1, 0.2, 0.17, 0.24, "#7fb85f", { round: 0.08 });
    spot.box(0.02, 0.86, 0, 0.26, 0.12, 0.26, IVORY, { round: 0.12, roundY: 0.06 });
}

// ---- café ----

export const TREATS = ["cake", "flowers", "pancakes"] as const;
export type Treat = typeof TREATS[number];

export function cafeTable(model: Model, look: OfficeLook, x: number, z: number, treat: Treat, color: Paint): void {
    const spot = model.spot(x, z);
    spot.box(0, 0, 0, 0.5, 0.05, 0.5, look.legs, { round: 0.24, roundY: 0.02 });
    spot.box(0, 0.04, 0, 0.08, 0.65, 0.08, look.legs, { round: 0.03 });
    spot.box(0, 0.68, 0, 0.92, 0.06, 0.92, look.counter, { round: 0.45, roundY: 0.02 });
    for(const side of [-1, 1]) {
        spot.box(side * 0.28, 0.735, side * 0.1, 0.2, 0.02, 0.2, look.white, { round: 0.1, roundY: 0.005 });
        spot.box(side * 0.28, 0.75, side * 0.1, 0.11, 0.1, 0.11, color, { round: 0.05, roundY: 0.01 });
    }
    if(treat === "flowers") {
        spot.box(0, 0.735, 0, 0.13, 0.17, 0.13, look.glass.color, { round: 0.05 });
        for(const [flowerX, y, flowerZ, petal] of [[-0.08, 0.98, 0.03, 0], [0.08, 0.96, 0.06, 2], [0.01, 1.05, -0.05, 4]]) {
            spot.box(flowerX * 0.6, 0.88, flowerZ * 0.6, 0.02, y - 0.86, 0.02, look.leaf, { round: 0.005 });
            spot.box(flowerX, y, flowerZ, 0.14, 0.12, 0.14, look.accents[petal], { round: 0.06 });
        }
        return;
    }
    spot.box(0, 0.735, 0, 0.34, 0.025, 0.34, look.white, { round: 0.16, roundY: 0.01 });
    if(treat === "cake") {
        spot.box(0, 0.755, 0, 0.26, 0.09, 0.26, "#f6d9a8", { round: 0.12, roundY: 0.01 });
        spot.box(0, 0.84, 0, 0.27, 0.05, 0.27, "#fff6ee", { round: 0.12, roundY: 0.02 });
        for(let i = 0; i < 4; i++) {
            spot.box(Math.sin(i * QUARTER_TURN) * 0.075, 0.875, Math.cos(i * QUARTER_TURN) * 0.075, 0.06, 0.07, 0.06, "#e2504a", { round: 0.03 });
        }
        return;
    }
    for(let i = 0; i < 3; i++) {
        spot.box((i % 2) * 0.012, 0.755 + i * 0.045, 0, 0.25, 0.045, 0.25, i % 2 === 0 ? "#d99a52" : "#e8b06a", { round: 0.12, roundY: 0.02 });
    }
    spot.box(0, 0.885, 0, 0.1, 0.04, 0.1, "#ffe98a", { round: 0.01, yaw: 0.4 });
}

/** One sits at its middle and looks along `yaw`. */
export function cafeChair(model: Model, look: OfficeLook, x: number, z: number, yaw: number, color: Paint): void {
    const spot = model.spot(x, z, yaw);
    for(const side of [-1, 1]) {
        for(const front of [-1, 1]) {
            spot.box(side * 0.17, 0, front * 0.16, 0.04, 0.4, 0.04, look.legs, { round: 0.01 });
        }
        spot.box(side * 0.17, 0.44, -0.21, 0.04, 0.42, 0.04, look.legs, { round: 0.01 });
    }
    spot.box(0, 0.39, 0, 0.46, 0.08, 0.44, color, { round: 0.16, roundY: 0.03 });
    spot.box(0, 0.68, -0.21, 0.44, 0.2, 0.06, color, { round: 0.03, roundY: 0.08 });
}

/** A counter with cakes behind glass and a striped roof, before a wall at its back. */
export function cakeCounter(model: Model, look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z);
    spot.box(0, 0, 0, 2.2, 0.5, 0.6, look.darkWood, { round: 0.03 });
    spot.box(0, 0.49, 0, 2.26, 0.05, 0.64, look.counter, { round: 0.02 });
    spot.box(0, 1.02, -0.02, 2.24, 0.05, 0.58, look.counter, { round: 0.02 });
    spot.box(0, 0.53, -0.25, 2.14, 0.5, 0.04, IVORY, { round: 0.005, glow: 0.3 });
    for(const side of [-1, 1]) {
        spot.box(side * 1.07, 0.53, 0, 0.05, 0.5, 0.5, look.legs, { round: 0.01 });
    }
    const cakes: Paint[] = ["#f3a9b5", "#8a5638", "#fff1d8", "#a9cf7a", "#f2b950"];
    cakes.forEach((cake, i) => {
        const at = (i - 2) * 0.4;
        spot.box(at, 0.54, 0.03, 0.29, 0.17, 0.29, cake, { round: 0.13, roundY: 0.03 });
        spot.box(at, 0.69, 0.03, 0.09, 0.09, 0.09, i % 2 === 0 ? "#e2504a" : "#fff6ee", { round: 0.045 });
    });
    spot.pane(0, 0.54, 0.24, 2.1, 0.48, 0.02, look.glass.color, look.glass.seen);
    for(let i = 0; i < 8; i++) {
        spot.box((i - 3.5) * 0.28, 2.42, 0.12, 0.28, 0.06, 0.86, i % 2 === 0 ? color : IVORY, { round: 0.01, pitch: 0.28 });
    }
    spot.box(-0.75, 1.06, 0, 0.34, 0.28, 0.3, look.metal, { round: 0.05 });
    spot.box(0.7, 1.06, 0, 0.16, 0.2, 0.16, look.leaf, { round: 0.07, material: MATERIAL.LEAVES });
    spot.light(0, 1.6, 0.9, 3, WARM);
}

// ---- garden ----

const LEAVES: ShapeOptions = { round: 0.5, material: MATERIAL.LEAVES };

/** Grass to walk on. */
export function lawn(model: Model, look: OfficeLook, x: number, z: number, width: number, depth: number): void {
    const green = look.hasStrips === true ? "#3f6f4c" : "#a5cf86";
    model.spot(x, z).box(0, 0.01, 0, width, 0.05, depth, green, { round: 0.5, roundY: 0.01, material: MATERIAL.CARPET });
}

export function pond(model: Model, look: OfficeLook, x: number, z: number): void {
    const spot = model.spot(x, z);
    const water = look.hasStrips === true ? "#2f7c93" : "#6cc3d8";
    spot.box(0, 0.02, 0, 2.3, 0.1, 1.5, water, { round: 0.5, roundY: 0.01, glow: 0.25 });
    spot.box(-0.2, 0.108, 0.1, 1.5, 0.02, 0.8, lighter(water, 0.14), { round: 0.38, roundY: 0.005, glow: 0.3 });
    for(let i = 0; i < 13; i++) {
        const turn = i * Math.PI * 2 / 13;
        const size = 0.3 + model.random() * 0.14;
        // along the rounded edge of the water
        const atX = Math.max(-1.16, Math.min(1.16, Math.sin(turn) * 1.38));
        const atZ = Math.max(-0.76, Math.min(0.76, Math.cos(turn) * 0.95));
        spot.box(atX, 0, atZ, size, 0.15 + model.random() * 0.1, size * 0.85, model.pick(["#a7abae", "#8d9398", "#bdbdb6"]), { round: 0.12, roundY: 0.06, yaw: turn });
    }
    for(const [fishX, fishZ, yaw, color] of [[-0.45, 0.25, 0.6, "#f0743c"], [0.35, -0.1, 2.2, "#fff4e6"], [0.1, 0.42, -0.9, "#f2a03c"]] as const) {
        const fish = spot.spot(fishX, fishZ, yaw);
        fish.box(0, 0.1, 0, 0.11, 0.05, 0.26, color, { round: 0.05, roundY: 0.02 });
        fish.box(0, 0.105, -0.16, 0.14, 0.035, 0.07, color, { round: 0.02, roundY: 0.01 });
    }
    for(const [padX, padZ, size] of [[0.7, 0.3, 0.32], [0.82, 0, 0.22], [-0.8, -0.25, 0.3]]) {
        spot.box(padX, 0.125, padZ, size, 0.02, size, look.leaf, { round: size / 2, roundY: 0.005 });
    }
    spot.box(0.7, 0.14, 0.3, 0.15, 0.1, 0.15, "#f6a9c0", { round: 0.06 });
}

export const TREES = ["blossom", "maple", "green"] as const;
export type Tree = typeof TREES[number];

export function gardenTree(model: Model, look: OfficeLook, x: number, z: number, tree: Tree): void {
    const spot = model.spot(x, z, 0.4);
    const color: Paint = { blossom: "#f4b3c6", maple: "#e0703a", green: look.leaf }[tree];
    spot.box(0, 0, 0, 0.16, 1.2, 0.16, "#80604a", { round: 0.06 });
    spot.box(0.16, 0.85, 0, 0.1, 0.55, 0.1, "#80604a", { round: 0.04 });
    for(const [ballX, y, ballZ, size, light] of [[0, 1.15, 0, 1, 0], [0.42, 1.35, 0.1, 0.68, 0.14], [-0.38, 1.4, -0.08, 0.7, 0.08], [0.04, 1.72, 0, 0.72, 0.2]]) {
        spot.box(ballX, y, ballZ, size, size * 0.8, size, lighter(color, light), { ...LEAVES, round: size * 0.45 });
    }
    for(let i = 0; i < 6; i++) {
        // fallen leaves
        spot.box(-0.5 + model.random() * 1.3, 0.058, 0.2 + model.random() * 0.6, 0.08, 0.015, 0.06, color, { round: 0.02, roundY: 0.005, yaw: i });
    }
}

export function stoneLantern(model: Model, look: OfficeLook, x: number, z: number): void {
    const spot = model.spot(x, z);
    const stone = look.hasStrips === true ? "#8b909c" : "#b9bab4";
    spot.box(0, 0, 0, 0.46, 0.14, 0.46, stone, { round: 0.06 });
    spot.box(0, 0.12, 0, 0.18, 0.4, 0.18, stone, { round: 0.06 });
    spot.box(0, 0.5, 0, 0.44, 0.09, 0.44, stone, { round: 0.06 });
    spot.box(0, 0.58, 0, 0.28, 0.24, 0.28, "#ffdc94", { round: 0.02, glow: 1.25 });
    for(const [side, front] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
        spot.box(side * 0.14, 0.58, front * 0.14, 0.06, 0.25, 0.06, stone, { round: 0.01 });
    }
    spot.box(0, 0.82, 0, 0.6, 0.12, 0.6, stone, { round: 0.1, roundY: 0.05 });
    spot.box(0, 0.92, 0, 0.16, 0.13, 0.16, stone, { round: 0.06 });
    spot.light(0, 0.7, 0.4, 2.4, WARM);
}

export function bamboo(model: Model, look: OfficeLook, x: number, z: number): void {
    const spot = model.spot(x, z);
    const green = look.hasStrips === true ? "#6ba65c" : "#8fbf62";
    spot.box(0, 0, 0, 0.9, 0.24, 0.36, look.darkWood, { round: 0.04 });
    for(let i = 0; i < 5; i++) {
        const at = (i - 2) * 0.17;
        const front = (i % 2) * 0.12 - 0.06;
        const height = 1.35 + model.random() * 0.6;
        spot.box(at, 0.2, front, 0.07, height, 0.07, green, { round: 0.03 });
        for(let knot = 0.6; knot < height; knot += 0.42) {
            spot.box(at, knot, front, 0.085, 0.025, 0.085, darker(green, 0.25), { round: 0.04, roundY: 0.005 });
        }
        spot.box(at + 0.08, height - 0.05, front + 0.08, 0.3, 0.1, 0.16, look.leaf, { round: 0.07, roundY: 0.03, yaw: i * 1.1 });
    }
}

// ---- floor seats ----

/** Woven mats with a dark edge; people walk over them. */
export function strawMat(model: Model, look: OfficeLook, x: number, z: number, width: number, depth: number): void {
    const spot = model.spot(x, z);
    const straw = look.hasStrips === true ? "#a39a63" : "#d3cd92";
    spot.box(0, 0.01, 0, width, 0.05, depth, darker(look.darkWood, 0.25), { round: 0.02, roundY: 0.01 });
    for(const side of [-1, 1]) {
        spot.box(side * (width - 0.06) / 4, 0.02, 0, (width - 0.2) / 2, 0.055, depth - 0.16, side === 1 ? straw : lighter(straw, 0.06), { round: 0.01, material: MATERIAL.CARPET });
    }
}

export const LOW_TABLES = ["tea", "go", "tangerines"] as const;
export type LowTable = typeof LOW_TABLES[number];

export function lowTable(model: Model, look: OfficeLook, x: number, z: number, on: LowTable): void {
    const spot = model.spot(x, z);
    const top = 0.4;
    spot.box(0, top - 0.07, 0, 1.6, 0.07, 0.9, look.darkWood, { round: 0.06, roundY: 0.02 });
    for(const [side, front] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
        spot.box(side * 0.66, 0, front * 0.33, 0.1, top - 0.06, 0.1, darker(look.darkWood, 0.2), { round: 0.03 });
    }
    if(on === "go") {
        spot.box(0, top, 0, 0.68, 0.09, 0.68, "#e2b76a", { round: 0.01 });
        for(let i = 0; i < 4; i++) {
            spot.box((i - 1.5) * 0.18, top + 0.078, 0, 0.012, 0.016, 0.58, INK, { round: 0 });
            spot.box(0, top + 0.0775, (i - 1.5) * 0.18, 0.58, 0.016, 0.012, INK, { round: 0 });
        }
        for(const [column, row, isBlack] of [[0, 1, 1], [1, 1, 0], [1, 2, 1], [2, 1, 1], [2, 2, 0], [3, 2, 1], [2, 0, 0], [0, 3, 0]]) {
            spot.box((column - 1.5) * 0.18, top + 0.092, (row - 1.5) * 0.18, 0.13, 0.04, 0.13, isBlack === 1 ? INK : "#ffffff", { round: 0.06, roundY: 0.02 });
        }
        for(const side of [-1, 1]) {
            spot.box(side * 0.56, top, side * 0.2, 0.22, 0.12, 0.22, look.wood, { round: 0.1, roundY: 0.04 });
            spot.box(side * 0.56, top + 0.1, side * 0.2, 0.15, 0.04, 0.15, side === 1 ? INK : "#ffffff", { round: 0.07, roundY: 0.02 });
        }
        return;
    }
    for(const [side, front] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
        spot.box(side * 0.5, top, front * 0.27, 0.12, 0.09, 0.12, look.white, { round: 0.05, roundY: 0.01 });
    }
    if(on === "tea") {
        spot.box(0, top, 0, 0.6, 0.03, 0.4, look.wood, { round: 0.04, roundY: 0.01 });
        spot.box(-0.08, top + 0.03, 0, 0.28, 0.2, 0.28, look.accents[1], { round: 0.13, roundY: 0.08 });
        spot.box(-0.08, top + 0.22, 0, 0.07, 0.06, 0.07, look.accents[1], { round: 0.03 });
        spot.box(0.1, top + 0.11, 0, 0.16, 0.05, 0.05, look.accents[1], { round: 0.02 });
        ["#f3a9b5", "#a9cf7a", "#fff6ee"].forEach((cake, i) => {
            spot.box(0.23, top + 0.03, (i - 1) * 0.11, 0.09, 0.07, 0.09, cake, { round: 0.04 });
        });
        return;
    }
    spot.box(0, top, 0, 0.46, 0.1, 0.46, look.wood, { round: 0.2, roundY: 0.04 });
    for(const [atX, y, atZ] of [[-0.1, 0.07, 0.08], [0.1, 0.07, 0.08], [0, 0.07, -0.1], [0, 0.17, 0.02]]) {
        spot.box(atX, top + y, atZ, 0.17, 0.14, 0.17, "#f59a33", { round: 0.07 });
    }
    spot.box(0, top + 0.3, 0.02, 0.07, 0.02, 0.05, look.leaf, { round: 0.01 });
}

/** A folding screen of six leaves, painted with mountains and a red sun, before the wall at z 0. */
export function foldingScreen(model: Model, look: OfficeLook, x: number): void {
    const paper = look.hasStrips === true ? "#d8c9a8" : "#f7eed8";
    const wide = 0.56;
    const heights = [0.5, 0.78, 0.98, 0.7, 0.9, 0.55];
    for(let i = 0; i < 6; i++) {
        const leaf = model.spot(x + (i - 2.5) * wide * 0.97, 0.3, i % 2 === 0 ? 0.24 : -0.24);
        leaf.box(0, 0.02, 0, wide, 1.72, 0.05, look.darkWood, { round: 0.01 });
        leaf.box(0, 0.1, 0.02, wide - 0.08, 1.56, 0.02, paper, { round: 0.005 });
        leaf.box(0, 0.1, 0.03, wide - 0.086, heights[i], 0.02, blend("#5f8f9c", paper, 0.35), { round: 0.005 });
        leaf.box(0, 0.1, 0.04, wide - 0.092, heights[(i + 3) % 6] * 0.55, 0.02, "#4f7f6e", { round: 0.005 });
        if(i === 3) {
            disc(leaf, 0.02, 1.36, 0.028, 0.3, 0.02, "#d9503f");
        }
    }
}

/** Stands on the floor: there is no ceiling to hang it from. */
export function paperLantern(model: Model, look: OfficeLook, x: number, z: number): void {
    const spot = model.spot(x, z);
    spot.box(0, 0, 0, 0.42, 0.07, 0.42, look.darkWood, { round: 0.02 });
    spot.box(0, 0.07, 0, 0.34, 0.86, 0.34, "#ffe7b8", { round: 0.02, glow: 1.05 });
    spot.box(0, 0.48, 0, 0.36, 0.04, 0.36, look.darkWood, { round: 0.01 });
    spot.box(0, 0.92, 0, 0.42, 0.06, 0.42, look.darkWood, { round: 0.02 });
    spot.light(0, 0.9, 0.3, 3.8, WARM);
}

// ---- arcade ----

/** One plays it from its front. */
export function arcadeMachine(model: Model, look: OfficeLook, x: number, z: number, color: Paint, game: number): void {
    const spot = model.spot(x, z);
    spot.box(0, 0, -0.06, 0.78, 1.72, 0.6, color, { round: 0.04 });
    for(const side of [-1, 1]) {
        spot.box(side * 0.4, 0, 0, 0.06, 1.78, 0.76, darker(color, 0.25), { round: 0.03 });
    }
    spot.box(0, 0.62, 0.3, 0.74, 0.14, 0.34, INK, { round: 0.03, pitch: 0.16 });
    spot.box(-0.2, 0.74, 0.32, 0.03, 0.12, 0.03, look.metal, { round: 0.01 });
    spot.box(-0.2, 0.84, 0.32, 0.09, 0.09, 0.09, "#ef4b45", { round: 0.045 });
    for(let i = 0; i < 3; i++) {
        spot.box(0.02 + i * 0.12, 0.745, 0.32, 0.08, 0.04, 0.08, ["#ffd23f", "#4fd07a", "#4aa8ff"][i], { round: 0.035, roundY: 0.01, glow: 0.8 });
    }
    spot.box(0, 0.86, 0.235, 0.7, 0.6, 0.02, "#14182a", { round: 0.005, glow: 0.7 });
    const dot = (dotX: number, y: number, width: number, height: number, paint: Paint) => {
        spot.box(dotX, 0.86 + y, 0.25, width, height, 0.02, paint, { round: 0.005, glow: 1.15 });
    };
    if(game === 0) {
        // falling blocks
        for(const [dotX, y, paint] of [[-0.24, 0.05, 0], [-0.12, 0.05, 0], [0, 0.05, 2], [0.24, 0.05, 1], [-0.24, 0.17, 0], [0.24, 0.17, 1], [0, 0.4, 4], [0.12, 0.4, 4], [0.12, 0.28, 4]]) {
            dot(dotX, y, 0.105, 0.105, look.accents[paint]);
        }
    }
    else if(game === 1) {
        // ships from above, one from below
        for(let i = 0; i < 6; i++) {
            dot((i % 3 - 1) * 0.2, 0.44 - Math.floor(i / 3) * 0.14, 0.12, 0.08, i < 3 ? "#ff7ab8" : "#7dffb0");
        }
        dot(0.1, 0.06, 0.16, 0.07, "#6fd0ff");
        dot(0.1, 0.17, 0.03, 0.08, "#ffffff");
    }
    else {
        // a road into the evening
        dot(0, 0.33, 0.66, 0.24, "#ff8f6b");
        dot(0, 0.03, 0.66, 0.3, "#4c5a8a");
        spot.box(0, 0.89, 0.262, 0.05, 0.1, 0.02, "#ffffff", { round: 0.005, glow: 1.1 });
        spot.box(0.12, 0.92, 0.264, 0.18, 0.11, 0.02, "#ffd23f", { round: 0.02, glow: 1.15 });
    }
    spot.box(0, 1.5, 0.22, 0.74, 0.2, 0.12, lighter(color, 0.55), { round: 0.03, glow: 1.05 });
}

/** A glass box full of dolls, and a claw over them. */
export function clawMachine(model: Model, look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z);
    spot.box(0, 0, 0, 0.9, 0.7, 0.8, color, { round: 0.04 });
    spot.box(0, 1.66, 0, 0.94, 0.2, 0.84, color, { round: 0.04 });
    spot.box(0, 1.7, 0.42, 0.76, 0.12, 0.02, "#ffe9a6", { round: 0.005, glow: 1.2 });
    spot.box(0, 0.69, -0.38, 0.86, 0.98, 0.03, lighter(color, 0.7), { round: 0, glow: 0.5 });
    for(const [side, front] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
        spot.box(side * 0.43, 0.68, front * 0.38, 0.05, 1, 0.05, look.white, { round: 0.01 });
    }
    spot.box(-0.2, 0.2, 0.395, 0.34, 0.3, 0.03, INK, { round: 0.02 });
    spot.box(0.22, 0.52, 0.45, 0.34, 0.06, 0.16, INK, { round: 0.02 });
    spot.box(0.16, 0.57, 0.46, 0.06, 0.13, 0.06, "#ef4b45", { round: 0.03 });
    for(const [dollX, y, dollZ, paint] of [[-0.26, 0.68, 0.16, 0], [0.02, 0.68, 0.2, 2], [0.27, 0.68, 0.14, 4], [-0.14, 0.68, -0.14, 1], [0.18, 0.68, -0.14, 3]]) {
        spot.box(dollX, y, dollZ, 0.25, 0.25, 0.25, look.accents[paint], { round: 0.11 });
        for(const side of [-1, 1]) {
            spot.box(dollX + side * 0.08, y + 0.2, dollZ, 0.09, 0.09, 0.07, look.accents[paint], { round: 0.035 });
        }
    }
    spot.box(0.05, 1.36, 0, 0.03, 0.31, 0.03, look.metal, { round: 0.01 });
    spot.box(0.05, 1.28, 0, 0.16, 0.1, 0.16, look.metal, { round: 0.06 });
    for(const side of [-1, 1]) {
        spot.box(0.05 + side * 0.09, 1.14, 0, 0.03, 0.17, 0.04, look.metal, { round: 0.01 });
    }
    spot.pane(0, 0.7, 0.39, 0.8, 0.96, 0.02, look.glass.color, look.glass.seen);
    spot.pane(0.44, 0.7, 0, 0.02, 0.96, 0.7, look.glass.color, look.glass.seen);
}

/** People stand at its left and right. */
export function airHockey(model: Model, look: OfficeLook, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z);
    spot.box(0, 0.1, 0, 1.3, 0.52, 0.7, darker(color, 0.25), { round: 0.05 });
    spot.box(0, 0, 0, 1, 0.12, 0.5, INK, { round: 0.02 });
    spot.box(0, 0.6, 0, 1.7, 0.12, 1, color, { round: 0.1, roundY: 0.03 });
    spot.box(0, 0.705, 0, 1.52, 0.03, 0.82, "#eef8ff", { round: 0.06, roundY: 0.005, glow: 0.7 });
    spot.box(0, 0.722, 0, 0.04, 0.02, 0.8, "#ef5a50", { round: 0 });
    spot.box(0.3, 0.73, 0.12, 0.11, 0.025, 0.11, "#ffb02e", { round: 0.05, roundY: 0.005, glow: 0.9 });
    for(const side of [-1, 1]) {
        spot.box(side * 0.74, 0.724, 0, 0.05, 0.02, 0.34, INK, { round: 0 });
        spot.box(side * 0.55, 0.73, side * -0.1, 0.17, 0.04, 0.17, side === 1 ? "#ef5a50" : "#4a86ff", { round: 0.08, roundY: 0.01 });
        spot.box(side * 0.55, 0.76, side * -0.1, 0.07, 0.08, 0.07, side === 1 ? "#ef5a50" : "#4a86ff", { round: 0.03 });
    }
}

/** Shapes of light on the wall at z 0. */
export function wallLights(model: Model, x: number, colors: Paint[]): void {
    const spot = model.spot(x, 0);
    colors.forEach((color, i) => {
        const at = (i - (colors.length - 1) / 2) * 1.05;
        if(i % 2 === 0) {
            // a cross of a game pad
            spot.box(at, 2.06, 0.03, 0.42, 0.14, 0.05, color, { round: 0.02, glow: 1.3 });
            spot.box(at, 1.92, 0.03, 0.14, 0.42, 0.06, color, { round: 0.02, glow: 1.3 });
            return;
        }
        // a heart of a game with few dots
        for(const [dotX, y, width] of [[-0.12, 0.26, 0.14], [0.12, 0.26, 0.14], [0, 0.16, 0.44], [0, 0.06, 0.28], [0, -0.04, 0.12]]) {
            spot.box(at + dotX, 1.96 + y, 0.03, width, 0.1, 0.05, color, { round: 0.005, glow: 1.3 });
        }
    });
}

// ---- cats ----

export const CAT_COLORS = ["#e9a257", "#8d919c", "#f6efe3", "#3b3742", "#c98f6a"];

/** Curled up, its middle on the floor at `y`. */
export function sleepingCat(spot: Spot, x: number, y: number, z: number, yaw: number, color: Paint): void {
    const cat = spot.spot(x, z, yaw);
    const stripe = darker(color, 0.22);
    cat.box(0, y, 0, 0.46, 0.2, 0.36, color, { round: 0.17, roundY: 0.09 });
    cat.box(0.02, y + 0.145, -0.03, 0.06, 0.065, 0.24, stripe, { round: 0.03 });
    cat.box(-0.1, y + 0.14, -0.03, 0.06, 0.065, 0.22, stripe, { round: 0.03 });
    cat.box(0.2, y + 0.02, 0.12, 0.23, 0.19, 0.21, color, { round: 0.09 });
    for(const side of [-1, 1]) {
        cat.box(0.2 + side * 0.07, y + 0.18, 0.11, 0.065, 0.085, 0.04, stripe, { round: 0.015 });
        cat.box(0.2 + side * 0.05, y + 0.1, 0.222, 0.05, 0.014, 0.012, INK, { round: 0.004 });
    }
    cat.box(-0.08, y, 0.19, 0.38, 0.08, 0.09, stripe, { round: 0.04 });
}

/** Sits up and looks along `yaw`. */
export function sittingCat(spot: Spot, x: number, y: number, z: number, yaw: number, color: Paint): void {
    const cat = spot.spot(x, z, yaw);
    const stripe = darker(color, 0.22);
    cat.box(0, y, -0.03, 0.24, 0.3, 0.27, color, { round: 0.1 });
    cat.box(0, y + 0.25, 0.03, 0.26, 0.22, 0.23, color, { round: 0.09 });
    for(const side of [-1, 1]) {
        cat.box(side * 0.08, y + 0.44, 0.02, 0.075, 0.095, 0.045, stripe, { round: 0.015 });
        cat.box(side * 0.06, y + 0.35, 0.142, 0.035, 0.055, 0.012, INK, { round: 0.01 });
        cat.box(side * 0.06, y, 0.11, 0.08, 0.07, 0.11, lighter(color, 0.3), { round: 0.03 });
    }
    cat.box(0, y + 0.315, 0.145, 0.03, 0.02, 0.012, "#e58a8a", { round: 0.005 });
    cat.box(0.14, y, -0.1, 0.08, 0.08, 0.3, stripe, { round: 0.035, yaw: 0.5 });
}

/** Posts with boards at three heights, a house below, and a cat on top and inside. */
export function catTower(model: Model, look: OfficeLook, x: number, z: number, cloth: Paint, cats: Paint[]): void {
    const spot = model.spot(x, z);
    const rope = "#d9bd8c";
    const soft = lighter(cloth, 0.3);
    spot.box(0, 0, 0, 1.3, 0.08, 0.8, soft, { round: 0.06, roundY: 0.03 });
    spot.box(-0.32, 0.07, -0.02, 0.58, 0.5, 0.6, cloth, { round: 0.06 });
    disc(spot, -0.32, 0.31, 0.272, 0.34, 0.02, INK);
    spot.box(-0.32, 0.56, 0, 0.66, 0.06, 0.68, soft, { round: 0.06, roundY: 0.02 });
    spot.box(0.4, 0.07, -0.05, 0.14, 0.95, 0.14, rope, { round: 0.06 });
    spot.box(0.36, 1, 0, 0.56, 0.07, 0.58, soft, { round: 0.1, roundY: 0.03 });
    spot.box(-0.4, 0.6, -0.16, 0.14, 0.95, 0.14, rope, { round: 0.06 });
    spot.box(-0.34, 1.53, -0.08, 0.6, 0.07, 0.56, soft, { round: 0.14, roundY: 0.03 });
    for(let i = 0; i < 4; i++) {
        spot.box(0.4, 0.2 + i * 0.2, -0.05, 0.155, 0.03, 0.155, darker(rope, 0.2), { round: 0.07, roundY: 0.01 });
    }
    spot.box(0.56, 0.74, 0.2, 0.012, 0.27, 0.012, INK, { round: 0 });
    spot.box(0.56, 0.64, 0.2, 0.11, 0.11, 0.11, look.accents[0], { round: 0.055 });
    sittingCat(spot, -0.32, 1.59, -0.06, 0.5, cats[0]);
    sleepingCat(spot, 0.36, 1.06, 0, 0.2, cats[1]);
}

/** A round bed with a sleeping cat. */
export function catBed(model: Model, x: number, z: number, cloth: Paint, cat: Paint): void {
    const spot = model.spot(x, z);
    spot.box(0, 0.01, 0, 0.84, 0.17, 0.74, cloth, { round: 0.34, roundY: 0.08 });
    spot.box(0, 0.165, 0, 0.62, 0.03, 0.52, lighter(cloth, 0.5), { round: 0.25, roundY: 0.01 });
    sleepingCat(spot, 0, 0.18, 0, 0.5, cat);
}

export function yarn(model: Model, x: number, z: number, color: Paint): void {
    const spot = model.spot(x, z, 0.5);
    spot.box(0, 0, 0, 0.22, 0.22, 0.22, color, { round: 0.11 });
    spot.box(0, 0.095, 0, 0.228, 0.03, 0.228, darker(color, 0.18), { round: 0.11, roundY: 0.01 });
    spot.box(0.22, 0.005, 0.1, 0.34, 0.02, 0.025, color, { round: 0.01, yaw: 0.5 });
}

/** A wide picture on the wall at z 0, of hills under a sun. */
export function wallPicture(model: Model, look: OfficeLook, x: number, color: Paint): void {
    const spot = model.spot(x, 0);
    spot.box(0, 1.34, 0.03, 1.3, 0.9, 0.05, look.darkWood, { round: 0.01 });
    spot.box(0, 1.4, 0.05, 1.18, 0.78, 0.02, IVORY, { round: 0.005 });
    disc(spot, 0.28, 1.88, 0.055, 0.26, 0.02, GOLD);
    spot.box(0, 1.4, 0.07, 1.18, 0.3, 0.02, color, { round: 0.005 });
    spot.box(-0.277, 1.4, 0.08, 0.62, 0.46, 0.02, darker(color, 0.2), { round: 0.005 });
}

import type { OfficeLook } from "./looks.js";
import { blend, darker, lighter, type Model, type Paint, type Point, type Spot } from "./model.js";

/** ask: on their feet with one hand up. */
export type PersonPose = "desk" | "sit" | "stand" | "ask";
type Wear = "crown" | "phones" | "beret" | "glasses" | "cap" | null;

export interface PersonLook {
    seed: number;
    /** Which of `OfficeLook.clothes`. */
    clothes: number;
    hair: string;
    skin: string;
    /** One of HAIR_STYLE. */
    style: number;
    wear: Wear;
}

export interface PersonState {
    at: Point;
    yaw: number;
    pose: PersonPose;
    /** How much higher than on a desk chair, or than on the floor for who stands. */
    lift: number;
    /** Metres walked so far, or null on the spot. */
    walked: number | null;
    /** Seconds. */
    time: number;
    carry: { kind: "report"; color: string } | { kind: "cup"; color: string } | null;
}

const SKINS = ["#f6cfae", "#eebb94", "#d99a6c", "#a86f49", "#fbdcc2"];
const HAIRS = ["#2b2430", "#4a2f27", "#7a4a2c", "#c98a45", "#1f2b3d", "#8c3f33", "#d9c6a5"];
const PANTS = ["#37405a", "#4b4a52", "#7a6248", "#2c3038"];
const SHOES = ["#f4f1ea", "#2b2e36", "#c8553d"];
const EYE = "#2a2230";
const GOLD = "#f0b93a";

const HAIR_STYLE = { SHORT: 0, BOB: 1, LONG: 2, BUN: 3, CURLS: 4 } as const;
const ALL_STYLES = Object.values(HAIR_STYLE);
/** A bun and curls stand where a hat or the band of the headphones goes. */
const FLAT_STYLES = [HAIR_STYLE.SHORT, HAIR_STYLE.BOB, HAIR_STYLE.LONG];

/** What a role's words put on its head; the first match counts. */
const WEARS: [RegExp, Wear][] = [
    [/마스터|총괄|master|coordinat|lead/i, "crown"],
    [/검토|review|법무|legal|qa/i, "glasses"],
    [/설계|기획|디자인|design|plan/i, "beret"],
    [/개발|구현|develop|engineer|cod(e|ing)/i, "phones"],
];

/** The same agent looks the same on every visit. */
export function lookOf(name: string, role: string): PersonLook {
    let hash = 7;
    for(const letter of name) {
        hash = (hash * 31 + (letter.codePointAt(0) ?? 0)) % 1_000_003;
    }
    const named = WEARS.find(([words]) => words.test(name)) ?? WEARS.find(([words]) => words.test(role));
    const wear = named == null ? "cap" : named[1];
    const styles: readonly number[] = wear === "glasses" ? ALL_STYLES : FLAT_STYLES;
    return {
        seed: hash % 97,
        clothes: hash % 8,
        hair: HAIRS[Math.floor(hash / 13) % HAIRS.length],
        skin: SKINS[Math.floor(hash / 101) % SKINS.length],
        style: styles[Math.floor(hash / 7) % styles.length],
        wear,
    };
}

const STANDING_HIP = 0.43;
const SITTING_HIP = 0.5;
/** Lower than this the legs are crossed on a cushion. */
const LOW_HIP = 0.4;
const NECK = 0.47;
const SHOULDER = 0.4;
const SHOULDER_SIDE = 0.275;
const ARM = 0.36;
const HEAD = { width: 0.61, height: 0.54, depth: 0.57 };
const SIDE = HEAD.width / 2;
const FACE = HEAD.depth / 2;
const EYE_SIDE = 0.139;

/** From the floor to over a crown or a bun. */
export const PERSON_HEIGHT = 1.7;

export function drawPerson(model: Model, office: OfficeLook, look: PersonLook, state: PersonState): void {
    const spot = model.spot(state.at[0], state.at[1], state.yaw);
    const isWalking = state.walked != null;
    const isSitting = isWalking === false && (state.pose === "desk" || state.pose === "sit");
    const stride = (state.walked ?? 0) * 5.2;
    const swing = isWalking ? Math.sin(stride) * 0.62 : 0;
    const bob = isWalking ? Math.abs(Math.cos(stride)) * 0.045 : Math.sin(state.time * 1.9 + look.seed) * 0.008;
    const hip = state.lift + (isSitting ? SITTING_HIP : STANDING_HIP + bob);

    drawLegs(spot, look, hip, isSitting, swing);
    drawBody(spot, office, look, hip);
    drawArms(spot, office, look, state, hip + SHOULDER, swing);

    const nod = state.pose === "desk" && isWalking === false ? Math.sin(state.time * 1.3 + look.seed) * 0.012 : 0;
    const chin = hip + NECK + nod;
    spot.box(0, hip + 0.41, 0, 0.15, 0.12, 0.15, darker(look.skin, 0.1), { round: 0.05 });
    drawFace(spot, look, chin, (state.time * 0.6 + look.seed * 0.37) % 3 < 0.06);
    drawHair(spot, look, chin);
    drawWear(spot, office, look, chin);
}

/** An arm or a leg that hangs from its upper end; a pitch below 0 lifts it to the front. */
function limb(spot: Spot, x: number, top: number, z: number, width: number, length: number, pitch: number, color: Paint): { y: number; z: number } {
    const down = Math.cos(pitch);
    const back = Math.sin(pitch);
    spot.box(x, top - down * length / 2 - length / 2, z - back * length / 2, width, length, width * 1.05, color, { round: 0.05, pitch });
    return { y: top - down * length, z: z - back * length };
}

function drawLegs(spot: Spot, look: PersonLook, hip: number, isSitting: boolean, swing: number): void {
    const pants = PANTS[look.seed % PANTS.length];
    const shoe = SHOES[look.seed % SHOES.length];
    for(const side of [-1, 1]) {
        if(isSitting === false) {
            const pitch = swing * side;
            const end = limb(spot, side * 0.11, hip + 0.04, 0, 0.175, 0.39, pitch, pants);
            spot.box(side * 0.11, end.y - 0.05, end.z + 0.05, 0.17, 0.1, 0.27, shoe, { round: 0.04, pitch });
        }
        else if(hip < LOW_HIP) {
            spot.box(side * 0.17, hip - 0.04, 0.14, 0.17, 0.15, 0.36, pants, { round: 0.06, yaw: side * 0.55 });
            spot.box(side * 0.1, hip - 0.05, 0.32, 0.32, 0.13, 0.14, pants, { round: 0.06, yaw: side * 0.3 });
            spot.box(side * -0.07, hip - 0.06, 0.38, 0.2, 0.1, 0.13, shoe, { round: 0.04, yaw: side * 0.3 });
        }
        else {
            spot.box(side * 0.1, hip - 0.04, 0.2, 0.16, 0.16, 0.42, pants, { round: 0.06 });
            spot.box(side * 0.1, hip - 0.4, 0.37, 0.14, 0.38, 0.15, pants, { round: 0.05 });
            spot.box(side * 0.1, hip - 0.47, 0.42, 0.15, 0.09, 0.25, shoe, { round: 0.04 });
        }
    }
}

function clothesOf(office: OfficeLook, index: number): string {
    return office.clothes[index % office.clothes.length];
}

function drawBody(spot: Spot, office: OfficeLook, look: PersonLook, hip: number): void {
    const shirt = clothesOf(office, look.clothes);
    spot.box(0, hip, 0, 0.46, 0.46, 0.3, shirt, { round: 0.14 });
    spot.box(0, hip - 0.02, 0, 0.43, 0.12, 0.29, darker(PANTS[look.seed % PANTS.length], 0.1), { round: 0.08 });
    const kind = look.seed % 4;
    if(kind === 0) {
        spot.box(0, hip + 0.12, 0.147, 0.13, 0.34, 0.02, lighter(shirt, 0.75), { round: 0.01 });
    }
    else if(kind === 1) {
        spot.box(0, hip + 0.3, 0.147, 0.2, 0.05, 0.02, clothesOf(office, look.clothes + 2), { round: 0.01 });
    }
    else if(kind === 2) {
        spot.box(0, hip + 0.42, 0.02, 0.3, 0.08, 0.28, darker(shirt, 0.18), { round: 0.06 });
    }
}

function drawArms(spot: Spot, office: OfficeLook, look: PersonLook, state: PersonState, shoulder: number, swing: number): void {
    const { time, carry } = state;
    const isWalking = state.walked != null;
    const sleeve = look.seed % 5 === 3 ? look.skin : darker(clothesOf(office, look.clothes), 0.06);
    let first = 0.03 - swing * 0.8;
    let second = 0.03 + swing * 0.8;
    if(carry?.kind === "report") {
        first = -1.25;
        second = -1.25;
    }
    else if(carry?.kind === "cup") {
        const isSipping = state.pose === "sit" && isWalking === false && Math.sin(time * 0.9 + look.seed) > 0.55;
        first = isWalking ? -swing * 0.7 : 0.05;
        second = isSipping ? -1.9 : -1.15;
    }
    else if(isWalking === false && state.pose === "desk") {
        const key = Math.sin(time * 11 + look.seed * 2) * 0.09;
        const isThinking = Math.sin(time * 0.7 + look.seed * 1.7) > 0.72;
        first = isThinking ? -0.9 : key - 1.12;
        second = -1.12 - key;
    }
    else if(isWalking === false && state.pose === "sit") {
        first = -0.7;
        second = -0.7;
    }

    const isAsking = isWalking === false && state.pose === "ask";
    for(const [side, pitch] of [[-1, first], [1, second]]) {
        if(side === 1 && isAsking) {
            drawRaisedArm(spot, look, sleeve, shoulder, Math.sin(time * 5 + look.seed) * 0.16);
            continue;
        }
        const wrist = limb(spot, side * SHOULDER_SIDE, shoulder, 0, 0.13, ARM, pitch, sleeve);
        spot.box(side * SHOULDER_SIDE, wrist.y - 0.06, wrist.z, 0.12, 0.12, 0.12, look.skin, { round: 0.04, pitch });
    }
    if(carry?.kind === "report") {
        spot.box(0, shoulder - 0.2, 0.42, 0.36, 0.03, 0.46, "#ffffff", { round: 0.01, pitch: 0.2, glow: 0.25 });
        spot.box(0, shoulder - 0.17, 0.42, 0.32, 0.02, 0.42, carry.color, { round: 0.01, pitch: 0.2 });
    }
    else if(carry?.kind === "cup" && isAsking === false) {
        const reach = 0.44;
        spot.box(SHOULDER_SIDE - 0.02, shoulder - Math.cos(second) * reach - 0.02, 0.06 - Math.sin(second) * reach, 0.11, 0.13, 0.11, carry.color, { round: 0.05, roundY: 0.01 });
    }
}

/** Out to the side and then up, so that it passes the head; `wave` tilts what is above the elbow. */
function drawRaisedArm(spot: Spot, look: PersonLook, sleeve: Paint, shoulder: number, wave: number): void {
    const elbow: Point = [SHOULDER_SIDE + 0.2, shoulder + 0.02];
    const wrist: Point = [elbow[0] + 0.05 + Math.sin(wave) * 0.3, elbow[1] + Math.cos(wave) * 0.3];
    bar(spot, [SHOULDER_SIDE - 0.02, shoulder - 0.04], elbow, 0, 0.13, 0.13, sleeve, 0.05);
    bar(spot, [elbow[0], elbow[1] - 0.04], wrist, 0, 0.13, 0.13, sleeve, 0.05);
    spot.box(wrist[0], wrist[1] - 0.02, 0, 0.13, 0.15, 0.12, look.skin, { round: 0.05 });
}

/** A bar between two places given as side and height, seen from the front. */
function bar(spot: Spot, from: Point, to: Point, z: number, depth: number, thickness: number, color: Paint, round: number): void {
    const across = to[0] - from[0];
    const up = to[1] - from[1];
    const length = Math.hypot(across, up) + round;
    // turned a quarter, a pitch leans to the side
    spot.spot((from[0] + to[0]) / 2, z, Math.PI / 2)
        .box(0, (from[1] + to[1]) / 2 - length / 2, 0, depth, length, thickness, color, { round, pitch: Math.atan2(across, up) });
}

function drawFace(spot: Spot, look: PersonLook, chin: number, isBlinking: boolean): void {
    const { skin } = look;
    spot.box(0, chin, 0, HEAD.width, HEAD.height, HEAD.depth, skin, { round: 0.2 });
    spot.box(0, chin + 0.085, FACE + 0.004, 0.05, 0.016, 0.012, blend(skin, [0.55, 0.2, 0.2], 0.6), { round: 0.006 });
    const hasGlasses = look.wear === "glasses";
    // the eyes stand before the lenses
    const eyeZ = FACE + (hasGlasses ? 0.026 : 0.002);
    for(const side of [-1, 1]) {
        spot.box(side * (SIDE + 0.005), chin + 0.14, 0, 0.05, 0.1, 0.09, darker(skin, 0.04), { round: 0.03 });
        spot.box(side * 0.22, chin + 0.092, FACE - 0.012, 0.08, 0.045, 0.03, blend(skin, [0.95, 0.45, 0.4], 0.4), { round: 0.01 });
        if(hasGlasses) {
            spot.box(side * EYE_SIDE, chin + 0.132, FACE + 0.008, 0.222, 0.236, 0.016, "#33363f", { round: 0.05 });
            spot.box(side * EYE_SIDE, chin + 0.15, FACE + 0.014, 0.186, 0.2, 0.016, "#dcf0f6", { round: 0.04 });
            spot.box(side * (SIDE + 0.008), chin + 0.25, FACE / 2, 0.016, 0.024, FACE, "#33363f", { round: 0.006 });
        }
        if(isBlinking) {
            spot.box(side * EYE_SIDE, chin + 0.234, eyeZ, 0.1, 0.028, 0.02, EYE, { round: 0.01 });
        }
        else {
            spot.box(side * EYE_SIDE, chin + 0.156, eyeZ, 0.1, 0.185, 0.02, EYE, { round: 0.03 });
            spot.box(side * EYE_SIDE + 0.014, chin + 0.263, eyeZ + 0.012, 0.028, 0.036, 0.008, "#ffffff", { round: 0.01, glow: 0.9 });
        }
    }
    if(hasGlasses) {
        spot.box(0, chin + 0.25, FACE + 0.01, 0.07, 0.022, 0.016, "#33363f", { round: 0.006 });
    }
}

/** Nothing of it hangs lower over the face than the top of the eyes. */
function drawHair(spot: Spot, look: PersonLook, chin: number): void {
    const { hair, style } = look;
    const crown = chin + HEAD.height;
    const back = -FACE;
    spot.box(0, chin + 0.05, back + 0.05, HEAD.width + 0.05, HEAD.height - 0.08, 0.2, hair, { round: 0.1 });
    if(look.wear === "cap") {
        // only what shows below the cap
        spot.box(0, crown - 0.175, -0.01, HEAD.width + 0.03, 0.1, HEAD.depth + 0.03, hair, { round: 0.2, roundY: 0.02 });
    }
    else {
        spot.box(0, crown - 0.18, -0.015, HEAD.width + 0.06, 0.24, HEAD.depth + 0.05, hair, { round: 0.21, roundY: 0.13 });
    }

    if(style === HAIR_STYLE.BOB) {
        spot.box(0, crown - 0.165, FACE - 0.005, HEAD.width * 0.86, 0.09, 0.05, hair, { round: 0.03 });
        for(const side of [-1, 1]) {
            spot.box(side * SIDE, chin - 0.01, -0.05, 0.11, 0.44, 0.32, hair, { round: 0.055 });
        }
        return;
    }
    if(style === HAIR_STYLE.LONG) {
        spot.box(0.07, crown - 0.165, FACE - 0.01, HEAD.width * 0.62, 0.1, 0.05, hair, { round: 0.04 });
        spot.box(0, chin - 0.28, back - 0.02, HEAD.width - 0.12, 0.56, 0.14, hair, { round: 0.06 });
        for(const side of [-1, 1]) {
            spot.box(side * SIDE, chin - 0.01, -0.12, 0.08, 0.4, 0.18, hair, { round: 0.04 });
        }
        return;
    }
    for(const side of [-1, 1]) {
        spot.box(side * SIDE, chin + 0.2, -0.05, 0.07, 0.22, 0.26, hair, { round: 0.035 });
    }
    if(style === HAIR_STYLE.BUN) {
        spot.box(-0.06, crown - 0.165, FACE - 0.01, HEAD.width * 0.6, 0.09, 0.05, hair, { round: 0.04 });
        spot.box(0, crown - 0.02, -0.06, 0.27, 0.22, 0.27, hair, { round: 0.13, roundY: 0.11 });
    }
    else if(style === HAIR_STYLE.CURLS) {
        for(const [x, up, z] of [[-0.17, -0.06, 0.13], [0.17, -0.05, 0.11], [0, -0.03, 0.17], [-0.21, -0.1, -0.1], [0.21, -0.09, -0.1], [0, -0.06, -0.18], [0, -0.01, -0.02]]) {
            spot.box(x, crown + up, z, 0.27, 0.2, 0.27, lighter(hair, 0.05), { round: 0.13, roundY: 0.1 });
        }
    }
    else {
        spot.box(0.05, crown - 0.165, FACE - 0.01, HEAD.width * 0.72, 0.1, 0.05, hair, { round: 0.04 });
    }
}

function drawWear(spot: Spot, office: OfficeLook, look: PersonLook, chin: number): void {
    const crown = chin + HEAD.height;
    if(look.wear === "crown") {
        spot.box(0, crown + 0.02, -0.02, 0.42, 0.1, 0.4, GOLD, { round: 0.19, roundY: 0.01, glow: 0.12 });
        spot.box(0, crown + 0.1, -0.02, 0.34, 0.03, 0.32, "#b8394a", { round: 0.15, roundY: 0.01 });
        for(let i = 0; i < 8; i++) {
            const turn = i * Math.PI / 4;
            const point = spot.spot(Math.sin(turn) * 0.19, Math.cos(turn) * 0.18 - 0.02, turn);
            point.box(0, crown + 0.08, 0, 0.075, 0.1, 0.03, GOLD, { round: 0.012, glow: 0.12 });
            point.box(0, crown + 0.16, 0, 0.045, 0.045, 0.045, lighter(GOLD, 0.4), { round: 0.022, glow: 0.2 });
        }
    }
    else if(look.wear === "phones") {
        const color = office.accents[look.seed % office.accents.length];
        const side = SIDE + 0.06;
        bar(spot, [-0.22, crown + 0.075], [0.22, crown + 0.075], 0, 0.08, 0.04, "#f4f1ea", 0.015);
        for(const turn of [-1, 1]) {
            bar(spot, [turn * side, chin + 0.28], [turn * side, crown - 0.06], 0, 0.08, 0.04, "#f4f1ea", 0.015);
            bar(spot, [turn * side, crown - 0.06], [turn * 0.22, crown + 0.075], 0, 0.08, 0.04, "#f4f1ea", 0.015);
            spot.box(turn * (SIDE + 0.07), chin + 0.1, 0, 0.09, 0.2, 0.2, color, { round: 0.045 });
        }
    }
    else if(look.wear === "beret") {
        const color = clothesOf(office, look.clothes + 3);
        spot.box(-0.03, crown - 0.045, -0.05, HEAD.width + 0.11, 0.15, HEAD.depth + 0.08, color, { round: 0.3, roundY: 0.075 });
        spot.box(-0.07, crown + 0.05, -0.07, HEAD.width - 0.08, 0.08, HEAD.depth - 0.1, color, { round: 0.24, roundY: 0.04 });
        spot.box(-0.07, crown + 0.11, -0.07, 0.03, 0.06, 0.03, darker(color, 0.2), { round: 0.012 });
    }
    else if(look.wear === "cap") {
        const color = clothesOf(office, look.clothes + 5);
        spot.box(0, crown - 0.13, -0.01, HEAD.width + 0.08, 0.23, HEAD.depth + 0.08, color, { round: 0.22, roundY: 0.11 });
        // short and high, or it would hide the eyes from above
        spot.box(0, crown - 0.1, FACE + 0.06, HEAD.width * 0.74, 0.035, 0.2, darker(color, 0.16), { round: 0.09, roundY: 0.015 });
        spot.box(0, crown + 0.09, -0.01, 0.08, 0.03, 0.08, darker(color, 0.16), { round: 0.03, roundY: 0.015 });
    }
}

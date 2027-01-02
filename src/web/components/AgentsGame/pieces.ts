import type { OfficeLook } from "./looks.js";
import type { Model, Paint, Point } from "./model.js";
import type { PersonPose } from "./people.js";

/** Chance that comes out the same again for the same numbers, such as the seed of the office and the id of a room. */
export class Dice {
    private state: number;

    constructor(...from: number[]) {
        let state = 2166136261;
        for(const value of from) {
            state = Math.imul(state ^ value, 16777619);
            state = Math.imul(state ^ (state >>> 15), 2246822519);
        }
        this.state = state >>> 0;
    }

    /** From 0 up to, not including, 1. */
    random(): number {
        this.state = (this.state + 0x6d2b79f5) >>> 0;
        let value = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
        value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    }

    between(from: number, to: number): number {
        return from + this.random() * (to - from);
    }

    chance(of: number): boolean {
        return this.random() < of;
    }

    pick<T>(list: readonly T[]): T {
        return list[Math.floor(this.random() * list.length)];
    }

    shuffled<T>(list: readonly T[]): T[] {
        return list.map((value) => ({ value, order: this.random() })).sort((a, b) => a.order - b.order).map(({ value }) => value);
    }
}

/** Gives the color of a number, as rooms and projects have them. */
export type Accent = (color: number) => Paint;

/** Something on the floor. People walk around it, or over it when its width is 0. */
export interface Piece {
    /** Its middle, and how much of the floor it takes. */
    x: number;
    z: number;
    width: number;
    depth: number;
    draw(model: Model, look: OfficeLook, accent: Accent): void;
}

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

/** How much lower than a chair a cushion on the floor is, and how much higher a bar stool. */
export const CUSHION_LIFT = -0.2;
export const STOOL_LIFT = 0.24;
const SOFA_LIFT = -0.02;

export function seat(at: Point, yaw: number, pose: PersonPose, out: Point = at, lift = 0): Seat {
    return { at, out, yaw, pose, lift, by: null, busy: false };
}

/** The seats of a sofa that looks along `yaw`; one gets up to its front. */
export function sofaSeats(x: number, z: number, yaw: number, count: number): Seat[] {
    return Array.from({ length: count }, (_, i) => {
        const beside = (i - (count - 1) / 2) * 0.75;
        const to = (front: number): Point => [x + Math.cos(yaw) * beside + Math.sin(yaw) * front, z - Math.sin(yaw) * beside + Math.cos(yaw) * front];
        return seat(to(0.02), yaw, "sit", to(0.9), SOFA_LIFT);
    });
}

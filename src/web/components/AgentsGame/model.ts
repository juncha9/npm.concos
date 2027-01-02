/** Metres on the floor: x runs to the lower right of the screen, z to the lower left. */
export type Point = [number, number];
/** x, height, z. */
export type Vec3 = [number, number, number];
/** "#rrggbb", or red, green and blue from 0 to 1. */
export type Paint = string | Vec3;

/** What a surface looks like close up; the numbers are the ones the shader knows. */
export const MATERIAL = {
    PLAIN: 0, PLANKS: 1, CARPET: 2, HERRINGBONE: 3, SCREEN: 4, RUG: 5, LEAVES: 6, TILES: 7, TERRAZZO: 8,
    CHECK: 9, HEXAGONS: 10, STONE: 11, PARQUET: 12, BOARDS: 13,
} as const;
export type Material = typeof MATERIAL[keyof typeof MATERIAL];

/** Numbers one shape takes in a list: middle 3, half size 3, rounding 2, turn 2, color 3, material, glow. */
export const SHAPE_SIZE = 15;
const DEFAULT_ROUNDING = 0.03;
const MAX_ROUNDING = 0.5;

export interface ShapeOptions {
    /** Radius of the upright edges. */
    round?: number;
    /** Radius of the upper and lower edges; the same as `round` unless given. */
    roundY?: number;
    /** Further turn about the upright axis, over the one of the spot. */
    yaw?: number;
    /** Leans forward, about its own x axis. */
    pitch?: number;
    material?: Material;
    /** 0 is lit by the lamps and the sun, 1 shines by itself, more blooms. For glass: how much of it is seen. */
    glow?: number;
}

/** A lamp. Its light stays inside `box`, so that it does not pass the walls of a room. */
export interface Light {
    at: Vec3;
    reach: number;
    color: Vec3;
    /** x0, z0, x1, z1. */
    box?: [number, number, number, number];
}

export function rgb(paint: Paint): Vec3 {
    if(typeof paint !== "string") {
        return paint;
    }
    const value = parseInt(paint.slice(1), 16);
    return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

export function blend(from: Paint, to: Paint, amount: number): Vec3 {
    const a = rgb(from);
    const b = rgb(to);
    return [a[0] + (b[0] - a[0]) * amount, a[1] + (b[1] - a[1]) * amount, a[2] + (b[2] - a[2]) * amount];
}

export const darker = (paint: Paint, amount: number): Vec3 => blend(paint, "#000000", amount);
export const lighter = (paint: Paint, amount: number): Vec3 => blend(paint, "#ffffff", amount);

/** What the renderer draws: rounded boxes (also balls and tubes, when rounded all the way), panes of glass and lamps. */
export class Model {
    readonly solid: number[] = [];
    readonly glass: number[] = [];
    readonly lights: Light[] = [];
    private seed: number;

    /** The same seed gives the same books and leaves again. */
    constructor(seed = 7) {
        this.seed = seed;
    }

    random(): number {
        this.seed = (this.seed * 16807) % 2147483647;
        return this.seed / 2147483647;
    }

    pick<T>(list: readonly T[]): T {
        return list[Math.floor(this.random() * list.length)];
    }

    /** A place on the floor to build from. `yaw` 0 looks along z, a quarter turn looks along x. */
    spot(x: number, z: number, yaw = 0): Spot {
        return new Spot(this, x, z, yaw);
    }
}

/** Builds in the directions of one piece: x to its left side, y up, z to its front. */
export class Spot {
    private readonly cos: number;
    private readonly sin: number;

    constructor(readonly model: Model, readonly x: number, readonly z: number, readonly yaw: number) {
        this.cos = Math.cos(yaw);
        this.sin = Math.sin(yaw);
    }

    /** Where a place beside the spot is on the floor. */
    at(x: number, z: number): Point {
        return [this.x + this.cos * x + this.sin * z, this.z - this.sin * x + this.cos * z];
    }

    /** A spot beside this one, turned further by `yaw`. */
    spot(x: number, z: number, yaw = 0): Spot {
        const [atX, atZ] = this.at(x, z);
        return new Spot(this.model, atX, atZ, this.yaw + yaw);
    }

    /** x and z give the middle, y the lower side; then width, height and depth. */
    box(x: number, y: number, z: number, width: number, height: number, depth: number, color: Paint, options: ShapeOptions = {}): void {
        this.add(this.model.solid, x, y, z, width, height, depth, color, options);
    }

    pane(x: number, y: number, z: number, width: number, height: number, depth: number, color: Paint, seen: number): void {
        this.add(this.model.glass, x, y, z, width, height, depth, color, { round: 0, glow: seen });
    }

    light(x: number, y: number, z: number, reach: number, color: Vec3, box?: Light["box"]): void {
        const [atX, atZ] = this.at(x, z);
        this.model.lights.push({ at: [atX, y, atZ], reach, color, box });
    }

    private add(list: number[], x: number, y: number, z: number, width: number, height: number, depth: number, color: Paint, options: ShapeOptions): void {
        const [atX, atZ] = this.at(x, z);
        const [red, green, blue] = rgb(color);
        const round = Math.min(options.round ?? DEFAULT_ROUNDING, MAX_ROUNDING);
        list.push(
            atX, y + height / 2, atZ,
            width / 2, height / 2, depth / 2,
            round, Math.min(options.roundY ?? round, MAX_ROUNDING),
            this.yaw + (options.yaw ?? 0), options.pitch ?? 0,
            red, green, blue,
            options.material ?? MATERIAL.PLAIN, options.glow ?? 0,
        );
    }
}

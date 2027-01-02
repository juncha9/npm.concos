import type { WallPart } from "./furniture.js";
import type { Point } from "./model.js";
import type { Dice } from "./pieces.js";

/** How much of the walls of a room is solid where nothing stands before them; each room has its own share. */
const SOLID_SHARE = [0.5, 0.8] as const;
/** About how long a stretch is, in metres, and the shortest one that can have glass. */
const STRETCH = [1.3, 2.8] as const;
const SHORTEST = 0.7;
const OPEN_KINDS = ["glass", "half", "window"] as const;

export interface RoomWalls {
    back: WallPart[];
    left: WallPart[];
}

/**
 * Cuts the walls of a room into stretches of chance kinds and lengths. The back wall is solid where
 * `covered` says that high furniture stands, and somewhere one can always see in.
 */
export function planWalls(length: { back: number; left: number }, covered: Point[], dice: Dice): RoomWalls {
    const share = dice.between(...SOLID_SHARE);
    /** Stretches that are free to have glass. */
    const free: WallPart[] = [];
    const cut = (from: number, to: number): WallPart[] => {
        if(to - from < SHORTEST) {
            return to > from ? [{ from, to, kind: "solid" }] : [];
        }
        const count = Math.max(1, Math.min(Math.floor((to - from) / SHORTEST / 1.5), Math.round((to - from) / dice.between(...STRETCH))));
        const weights = Array.from({ length: count }, () => dice.between(0.75, 1.25));
        const unit = (to - from) / weights.reduce((sum, weight) => sum + weight, 0);
        let at = from;
        const parts = weights.map((weight): WallPart => {
            const start = at;
            at += weight * unit;
            return { from: start, to: at, kind: dice.chance(share) ? "solid" : dice.pick(OPEN_KINDS) };
        });
        free.push(...parts);
        return parts;
    };
    const back: WallPart[] = [];
    let at = 0;
    for(const [from, to] of [...covered].sort((a, b) => a[0] - b[0])) {
        back.push(...cut(at, from), { from: Math.max(at, from), to, kind: "solid" });
        at = to;
    }
    back.push(...cut(at, length.back));
    const left = cut(0, length.left);
    if(free.length > 0 && free.every(({ kind }) => kind === "solid")) {
        dice.pick(free).kind = dice.pick(OPEN_KINDS);
    }
    return { back, left };
}

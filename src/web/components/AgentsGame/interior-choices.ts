import { FLOOR_COLORS, FLOOR_PATTERNS, LIGHTS, NO_INTERIOR, RUGS, SOFAS, WALLS, WOOD_WALLS, WOODS, type Interior, type Option } from "./interior.js";

export type InteriorKey = keyof Interior;

export const COLORS: Record<Exclude<InteriorKey, "floorPattern">, Option[]> = {
    floorColor: FLOOR_COLORS, wall: WALLS, panel: WOOD_WALLS, wood: WOODS, sofa: SOFAS, rug: RUGS, light: LIGHTS,
};
const KEYS = Object.keys(NO_INTERIOR) as InteriorKey[];

export function isSameInterior(one: Interior, other: Interior): boolean {
    return KEYS.every((key) => one[key] === other[key]);
}

/** What was saved; anything broken, or not in the lists any more, is left to the office. */
export function readInterior(text: string | null): Interior {
    let saved: Partial<Record<InteriorKey, unknown>> | null = null;
    try {
        saved = JSON.parse(text ?? "null") as Partial<Record<InteriorKey, unknown>> | null;
    }
    catch {
        // not written by this page: nothing is picked
    }
    const interior = { ...NO_INTERIOR };
    for(const key of KEYS) {
        const options: { id: string }[] = key === "floorPattern" ? FLOOR_PATTERNS : COLORS[key];
        interior[key] = options.find(({ id }) => id === saved?.[key])?.id ?? null;
    }
    return interior;
}

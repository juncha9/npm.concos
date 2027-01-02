import { MATERIAL, type Material, type Paint, type Vec3 } from "./model.js";
import { Dice } from "./pieces.js";

/** The sun, the sky and how the picture is finished. */
export interface Lighting {
    /** Direction to the sun. */
    sun: Vec3;
    sunColor: Vec3;
    /** Light from above and from below where no sun reaches. */
    sky: Vec3;
    ground: Vec3;
    /** Brightness of the lamps, and what is left of red, green and blue of their own colors. */
    lamps: number;
    lampColor: Vec3;
    /** How dark corners get. */
    corners: number;
    /** Light along edges. */
    edges: number;
    /** Line around shapes. */
    outline: number;
    /** Brightness of what shines by itself, and how much of it blooms from which brightness on. */
    glow: number;
    bloom: number;
    bloomFrom: number;
    /** Brightness of reflections in glass. */
    shine: number;
    vignette: number;
    saturation: number;
    tint: Vec3;
}

/** The materials of the office in one theme. */
export interface OfficeLook {
    floor: string;
    floorMaterial: Material;
    wall: string;
    /** Window frames and the top of the walls. */
    trim: string;
    base: string;
    /** The ground outside. */
    outside: string;
    /** The carpet of a room before its own color is mixed in, and the walls between rooms with the rail on top. */
    carpet?: string;
    partition?: string;
    partitionTop?: string;
    /** Wooden boards on the walls: their color, and up to where, in metres, on the outer walls and on those between rooms. */
    panel?: { color: string; outer: number; inner: number };
    wood: string;
    darkWood: string;
    legs: string;
    chair: string;
    sofa: string;
    secondSofa: string;
    metal: string;
    white: string;
    leaf: string;
    pot: string;
    kitchen: string;
    counter: string;
    loungeRug: string;
    deskRug: string;
    /** Strips of light along desks, walls and the floor of each room. */
    hasStrips: boolean;
    strip: string;
    /** Instead of `strip`: a brighter color, in broader strips and along the walls between rooms too. */
    neon?: string;
    glass: { color: Paint; seen: number };
    /** One per room and per project: signs, reports, books and cups. */
    accents: string[];
    clothes: string[];
    lighting: Lighting;
}

/** Light theme. */
export const STUDIO: OfficeLook = {
    floor: "#d8b384", floorMaterial: MATERIAL.PLANKS,
    wall: "#f6f2ea", trim: "#3b4049", base: "#efe9dd", outside: "#d5dfe0",
    wood: "#e6c594", darkWood: "#c99c66", legs: "#3b4049", chair: "#56616c",
    sofa: "#6f9484", secondSofa: "#e0a063", metal: "#c9ced3", white: "#fbf9f4",
    leaf: "#5d9e62", pot: "#f2ede3", kitchen: "#8fb0a5", counter: "#fbf8f2",
    loungeRug: "#e8ddcb", deskRug: "#c6d3cf",
    hasStrips: false, strip: "#ffbe78",
    glass: { color: "#dff1f5", seen: 0.16 },
    accents: ["#ef7b57", "#3f9d8f", "#e3ab3f", "#5b7fd1", "#b86fa6", "#6aa55d"],
    clothes: ["#ef7b57", "#3f8f9d", "#e9b949", "#5874c4", "#f3efe6", "#7fae7a", "#2f3a4d", "#d77f92"],
    lighting: {
        sun: [-0.42, 0.8, 0.42], sunColor: [0.7, 0.62, 0.48], sky: [0.6, 0.62, 0.69], ground: [0.56, 0.5, 0.46],
        lamps: 0.18, lampColor: [1, 1, 1], corners: 0.75, edges: 0.16, outline: 0.056, glow: 1, bloom: 0.35, bloomFrom: 0.97,
        shine: 1, vignette: 0.25, saturation: 1.08, tint: [1, 1, 1],
    },
};

/** Dark theme. */
export const LOUNGE: OfficeLook = {
    floor: "#73503b", floorMaterial: MATERIAL.PLANKS,
    wall: "#39404e", trim: "#c6965a", base: "#262b36", outside: "#171c29",
    wood: "#96694a", darkWood: "#6f4c38", legs: "#22262f", chair: "#272c37",
    sofa: "#a4523f", secondSofa: "#3b7378", metal: "#8d93a0", white: "#d9d4ca",
    leaf: "#4c9a72", pot: "#c6965a", kitchen: "#2d4247", counter: "#d8cdbd",
    loungeRug: "#5d3a44", deskRug: "#33495a",
    hasStrips: true, strip: "#ffbe78",
    glass: { color: "#9ad4de", seen: 0.1 },
    accents: ["#ff8c5a", "#38d0c4", "#ffc25c", "#6f93ff", "#dd7fd0", "#7fdc8c"],
    clothes: ["#ff8c5a", "#39a9a4", "#f0bc55", "#6f86e0", "#e8e2d6", "#6eb07f", "#8d5a86", "#d66a6a"],
    lighting: {
        sun: [-0.5, 0.72, 0.45], sunColor: [0.78, 0.58, 0.42], sky: [0.62, 0.62, 0.76], ground: [0.5, 0.42, 0.44],
        lamps: 0.75, lampColor: [1, 1, 1], corners: 0.8, edges: 0.3, outline: 0.035, glow: 1.2, bloom: 0.75, bloomFrom: 0.72,
        shine: 0.6, vignette: 0.5, saturation: 1.12, tint: [1.03, 1, 0.97],
    },
};

/** Keeps the colors apart from what else an office takes from its seed. */
const COLORS_DICE = 811;

type Colors = Pick<OfficeLook, "floor" | "floorMaterial" | "wall" | "wood" | "darkWood" | "sofa" | "secondSofa" | "kitchen" | "counter" | "loungeRug" | "deskRug">;

/** Besides the colors of `STUDIO`: all bright, with soft colors on light floors. */
const STUDIO_COLORS: Colors[] = [
    {
        // mint and apricot
        floor: "#e3c79c", floorMaterial: MATERIAL.HERRINGBONE, wall: "#e1f0e4",
        wood: "#ecd2a6", darkWood: "#cfa673", sofa: "#e39a72", secondSofa: "#6fa596", kitchen: "#f0c9a4", counter: "#fdfaf3",
        loungeRug: "#f0e2cb", deskRug: "#bfd8cb",
    },
    {
        // sky and lemon
        floor: "#e4e6e4", floorMaterial: MATERIAL.TILES, wall: "#c6e0f6",
        wood: "#ead0a4", darkWood: "#c8a06d", sofa: "#6c93b8", secondSofa: "#e8bd58", kitchen: "#9dbcd3", counter: "#fbfaf6",
        loungeRug: "#f1e6c3", deskRug: "#c3d5e2",
    },
    {
        // rose and plum
        floor: "#ece5da", floorMaterial: MATERIAL.TERRAZZO, wall: "#f9e8e2",
        wood: "#e2bd94", darkWood: "#bd8b66", sofa: "#c47f86", secondSofa: "#8a86b5", kitchen: "#d7a5a0", counter: "#fdf8f4",
        loungeRug: "#f2dcd3", deskRug: "#d8cfe2",
    },
    {
        // olive and terracotta on a darker wood
        floor: "#c6966a", floorMaterial: MATERIAL.HERRINGBONE, wall: "#f1ead8",
        wood: "#d8ab78", darkWood: "#a87650", sofa: "#8b9a5b", secondSofa: "#cf7a56", kitchen: "#a9b27c", counter: "#faf5e9",
        loungeRug: "#ecdcbd", deskRug: "#d2d5b4",
    },
];

/** Besides the colors of `LOUNGE`: all as in the evening, with warm wood and deep colors. */
const LOUNGE_COLORS: Colors[] = [
    {
        // pine and brass
        floor: "#6b4a35", floorMaterial: MATERIAL.HERRINGBONE, wall: "#2f4a47",
        wood: "#a0724c", darkWood: "#704d36", sofa: "#c08a3e", secondSofa: "#3f7a68", kitchen: "#274540", counter: "#d9cfbc",
        loungeRug: "#3a5a4e", deskRug: "#5a4a36",
    },
    {
        // plum and rose
        floor: "#57505c", floorMaterial: MATERIAL.TERRAZZO, wall: "#4a3a52",
        wood: "#9b6a55", darkWood: "#6c4a41", sofa: "#b0587a", secondSofa: "#5a64a0", kitchen: "#453650", counter: "#dacdc8",
        loungeRug: "#5f3a58", deskRug: "#3f4068",
    },
    {
        // midnight and amber
        floor: "#4a5362", floorMaterial: MATERIAL.TILES, wall: "#2e3c5c",
        wood: "#a87850", darkWood: "#74513a", sofa: "#3f6ea0", secondSofa: "#c9853f", kitchen: "#2b3d5e", counter: "#d6d0c4",
        loungeRug: "#5a4630", deskRug: "#2f4a6c",
    },
    {
        // brick and moss
        floor: "#7d5238", floorMaterial: MATERIAL.PLANKS, wall: "#5a3c36",
        wood: "#a87147", darkWood: "#734a32", sofa: "#66804a", secondSofa: "#b5603f", kitchen: "#4a3430", counter: "#dccfb9",
        loungeRug: "#465236", deskRug: "#623e34",
    },
];

/** The look with the colors and the floor of one office; the same seed gives the same ones again. */
export function variedLook(base: OfficeLook, seed: number): OfficeLook {
    const colors = base.hasStrips === true ? LOUNGE_COLORS : STUDIO_COLORS;
    return { ...base, ...new Dice(seed, COLORS_DICE).pick([base, ...colors]) };
}

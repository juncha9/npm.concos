import type { Paint, Vec3 } from "./model.js";

/** The sun, the sky and how the picture is finished. */
export interface Lighting {
    /** Direction to the sun. */
    sun: Vec3;
    sunColor: Vec3;
    /** Light from above and from below where no sun reaches. */
    sky: Vec3;
    ground: Vec3;
    /** Brightness of the lamps. */
    lamps: number;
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
    /** Carpets of the rooms, one after the other. */
    carpets: string[];
    wall: string;
    /** Window frames and the top of the walls. */
    trim: string;
    base: string;
    /** The ground outside. */
    outside: string;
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
    glass: { color: Paint; seen: number };
    /** One per room and per project: signs, reports, books and cups. */
    accents: string[];
    clothes: string[];
    lighting: Lighting;
}

/** Light theme. */
export const STUDIO: OfficeLook = {
    floor: "#d8b384",
    carpets: ["#b9c8cf", "#d9c7ae", "#b9ccb9", "#d6c0bd", "#c3c3d6", "#cfd0c4"],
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
        lamps: 0.18, corners: 0.75, edges: 0.16, outline: 0.056, glow: 1, bloom: 0.35, bloomFrom: 0.97,
        shine: 1, vignette: 0.25, saturation: 1.08, tint: [1, 1, 1],
    },
};

/** Dark theme. */
export const LOUNGE: OfficeLook = {
    floor: "#73503b",
    carpets: ["#3d4654", "#50404f", "#2f4d50", "#54473a", "#3b4260", "#454b46"],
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
        lamps: 0.75, corners: 0.8, edges: 0.3, outline: 0.035, glow: 1.2, bloom: 0.75, bloomFrom: 0.72,
        shine: 0.6, vignette: 0.5, saturation: 1.12, tint: [1.03, 1, 0.97],
    },
};

import type { Lighting, OfficeLook } from "./looks.js";
import { MATERIAL, type Material } from "./model.js";

/** One thing to pick in the panel. Each has a color for the light and one for the dark theme, so one choice fits both. */
export interface Option {
    id: string;
    /** On screen, in Korean. */
    label: string;
    light: string;
    dark: string;
}

export interface FloorPattern {
    id: string;
    label: string;
    material: Material;
}

/** What someone picked, as ids of the lists below; null leaves it to the office, which takes it from its seed. */
export interface Interior {
    floorPattern: string | null;
    floorColor: string | null;
    wall: string | null;
    wood: string | null;
    sofa: string | null;
    rug: string | null;
    light: string | null;
    /** How much wood is on the walls. */
    panel: string | null;
}

/** All of them picked at once. */
export interface InteriorSet {
    id: string;
    label: string;
    interior: Interior;
}

export const NO_INTERIOR: Interior = { floorPattern: null, floorColor: null, wall: null, wood: null, sofa: null, rug: null, light: null, panel: null };

export const FLOOR_PATTERNS: FloorPattern[] = [
    { id: "planks", label: "마루", material: MATERIAL.PLANKS },
    { id: "herringbone", label: "헤링본", material: MATERIAL.HERRINGBONE },
    { id: "parquet", label: "쪽마루", material: MATERIAL.PARQUET },
    { id: "tiles", label: "타일", material: MATERIAL.TILES },
    { id: "check", label: "체크", material: MATERIAL.CHECK },
    { id: "hexagons", label: "육각 타일", material: MATERIAL.HEXAGONS },
    { id: "stone", label: "석재", material: MATERIAL.STONE },
    { id: "terrazzo", label: "테라조", material: MATERIAL.TERRAZZO },
    { id: "concrete", label: "콘크리트", material: MATERIAL.PLAIN },
];
export const FLOOR_COLORS: Option[] = [
    { id: "white", label: "흰색", light: "#f7f8f9", dark: "#87929f" },
    { id: "oak", label: "참나무", light: "#d8b384", dark: "#73503b" },
    { id: "walnut", label: "호두나무", light: "#a68a74", dark: "#55433a" },
    { id: "ash", label: "밝은 회색", light: "#cad0d3", dark: "#6f7888" },
    { id: "cream", label: "크림", light: "#dfceb0", dark: "#857666" },
    { id: "terracotta", label: "테라코타", light: "#d9a083", dark: "#7d4a38" },
    { id: "sage", label: "세이지", light: "#c3d0b8", dark: "#46584a" },
    { id: "sky", label: "하늘", light: "#c5d6e2", dark: "#3d5470" },
    { id: "charcoal", label: "짙은 회색", light: "#999fa6", dark: "#525968" },
    { id: "honey", label: "꿀색", light: "#d2a468", dark: "#7e5734" },
    { id: "natural", label: "내추럴", light: "#d3bfa4", dark: "#6e5a4b" },
    { id: "greige", label: "그레이지", light: "#d3cac0", dark: "#68605c" },
];
export const WALLS: Option[] = [
    { id: "ivory", label: "아이보리", light: "#f6f2ea", dark: "#39404e" },
    { id: "mint", label: "민트", light: "#e1f0e4", dark: "#2f4a47" },
    { id: "sky", label: "하늘", light: "#c6e0f6", dark: "#2e3c5c" },
    { id: "rose", label: "장미", light: "#f9e0da", dark: "#563846" },
    { id: "lemon", label: "레몬", light: "#f8ecc0", dark: "#574a30" },
    { id: "lavender", label: "라벤더", light: "#e4dcf2", dark: "#4a3a5c" },
    { id: "clay", label: "황토", light: "#ecd0b6", dark: "#5a3c36" },
    { id: "gray", label: "회색", light: "#dcdfe2", dark: "#454a54" },
    { id: "beige", label: "베이지", light: "#eadfce", dark: "#564a40" },
    { id: "cobalt", label: "코발트", light: "#3f68c4", dark: "#27418a" },
    { id: "olive", label: "올리브", light: "#7d8f6c", dark: "#3c4a38" },
    { id: "brick", label: "벽돌", light: "#b8604a", dark: "#6e3329" },
    { id: "mustard", label: "겨자", light: "#dfb25f", dark: "#6e5226" },
    { id: "forest", label: "깊은 초록", light: "#4f6b55", dark: "#2c4638" },
    { id: "terracotta", label: "테라코타", light: "#cf9479", dark: "#74432f" },
    { id: "sage", label: "세이지", light: "#aebb9f", dark: "#47553f" },
    { id: "dusk", label: "회청색", light: "#8ba3b0", dark: "#34495a" },
];
export const WOODS: Option[] = [
    { id: "oak", label: "참나무", light: "#e6c594", dark: "#96694a" },
    { id: "birch", label: "자작나무", light: "#f0dfc0", dark: "#b08c68" },
    { id: "walnut", label: "호두나무", light: "#b88a64", dark: "#74503c" },
    { id: "cherry", label: "벚나무", light: "#d9a07a", dark: "#96563e" },
    { id: "white", label: "흰색", light: "#f3efe8", dark: "#a39c94" },
];
export const SOFAS: Option[] = [
    { id: "sage", label: "세이지", light: "#6f9484", dark: "#3b7378" },
    { id: "apricot", label: "살구", light: "#e39a72", dark: "#a4523f" },
    { id: "blue", label: "파랑", light: "#6c93b8", dark: "#3f6ea0" },
    { id: "mustard", label: "겨자", light: "#e0b04e", dark: "#c08a3e" },
    { id: "rose", label: "장미", light: "#c47f86", dark: "#b0587a" },
    { id: "gray", label: "회색", light: "#8d949c", dark: "#666d7a" },
    { id: "linen", label: "리넨", light: "#e2d6c2", dark: "#a89a86" },
    { id: "leather", label: "가죽", light: "#a8643a", dark: "#8a4a2a" },
    { id: "green", label: "초록", light: "#3f6b4f", dark: "#2f5f48" },
    { id: "red", label: "빨강", light: "#c04a3c", dark: "#a83a34" },
];
export const RUGS: Option[] = [
    { id: "sand", label: "모래", light: "#e8ddcb", dark: "#5d3a44" },
    { id: "mint", label: "민트", light: "#bfd8cb", dark: "#3a5a4e" },
    { id: "sky", label: "하늘", light: "#c3d5e2", dark: "#2f4a6c" },
    { id: "rose", label: "장미", light: "#f0d0c8", dark: "#6a3a50" },
    { id: "lemon", label: "레몬", light: "#f1e2b0", dark: "#5e4c2c" },
    { id: "gray", label: "회색", light: "#d3d6d8", dark: "#454b57" },
    { id: "persian", label: "벽돌", light: "#b0644e", dark: "#70342e" },
    { id: "navy", label: "남색", light: "#54709c", dark: "#2a3f66" },
];
/** A light is the same in the light and the dark theme of the page: it says itself whether the office is bright or dark. */
export interface Light extends Option {
    isNight: boolean;
}

/** `picture` is only what the panel shows for it; what it does is in `MOODS`. */
const light = (id: string, label: string, picture: string, isNight: boolean): Light => ({ id, label, light: picture, dark: picture, isNight });

export const LIGHTS: Light[] = [
    light("morning", "아침", "linear-gradient(135deg,#ffe9a8,#cfe3f5)", false),
    light("day", "낮", "linear-gradient(#b5d5ea,#f4f8fa)", false),
    light("cloudy", "흐린 날", "linear-gradient(#a9b2ba,#d2d7db)", false),
    light("warm", "아늑하게", "#ffdc9f", false),
    light("sunset", "노을", "linear-gradient(#b79ad0,#f79a78 60%,#ffc978)", false),
    light("evening", "저녁", "radial-gradient(circle at 50% 30%,#f2b266 0 16%,#5d3f2c 62%)", true),
    light("night", "밤", "radial-gradient(circle at 68% 32%,#ffe7ae 0 13%,#253050 15%)", true),
    light("neon", "네온", "linear-gradient(135deg,#ff6fd0,#8a62f0 55%,#45c3f0)", true),
];
/** The colors are only what the panel shows for them, as with the lights. */
export const WOOD_WALLS: Option[] = [
    { id: "none", label: "없음", light: "#efe7da", dark: "#454a54" },
    { id: "low", label: "절반", light: "linear-gradient(#efe7da 50%,#a87448 50% 56%,#c79a68 56%)", dark: "linear-gradient(#454a54 50%,#6d4a32 50% 56%,#8d6244 56%)" },
    { id: "full", label: "전체", light: "repeating-linear-gradient(90deg,#c79a68 0 7px,#a87b4e 7px 8px)", dark: "repeating-linear-gradient(90deg,#8d6244 0 7px,#6d4a32 7px 8px)" },
];
export const SETS: InteriorSet[] = [
    { id: "basic", label: "기본", interior: { floorPattern: "planks", floorColor: "natural", wall: "beige", wood: "oak", sofa: "apricot", rug: "sand", light: "warm", panel: "none" } },
    { id: "modern", label: "모던", interior: { floorPattern: "stone", floorColor: "white", wall: "ivory", wood: "walnut", sofa: "gray", rug: "gray", light: "warm", panel: "none" } },
    { id: "nordic", label: "북유럽", interior: { floorPattern: "planks", floorColor: "cream", wall: "ivory", wood: "birch", sofa: "blue", rug: "gray", light: "warm", panel: "none" } },
    { id: "japandi", label: "재팬디", interior: { floorPattern: "planks", floorColor: "natural", wall: "beige", wood: "oak", sofa: "linen", rug: "sand", light: "warm", panel: "low" } },
    { id: "terracotta", label: "테라코타", interior: { floorPattern: "concrete", floorColor: "greige", wall: "terracotta", wood: "walnut", sofa: "leather", rug: "sand", light: "warm", panel: "none" } },
    { id: "sage", label: "세이지", interior: { floorPattern: "herringbone", floorColor: "natural", wall: "sage", wood: "birch", sofa: "linen", rug: "mint", light: "warm", panel: "none" } },
    { id: "midcentury", label: "미드센추리", interior: { floorPattern: "parquet", floorColor: "walnut", wall: "ivory", wood: "walnut", sofa: "mustard", rug: "persian", light: "warm", panel: "none" } },
    { id: "retro", label: "레트로 카페", interior: { floorPattern: "check", floorColor: "greige", wall: "brick", wood: "walnut", sofa: "green", rug: "sand", light: "warm", panel: "none" } },
    { id: "lounge", label: "블루 라운지", interior: { floorPattern: "concrete", floorColor: "greige", wall: "dusk", wood: "oak", sofa: "apricot", rug: "navy", light: "warm", panel: "none" } },
    { id: "library", label: "서재", interior: { floorPattern: "herringbone", floorColor: "walnut", wall: "forest", wood: "walnut", sofa: "leather", rug: "persian", light: "evening", panel: "none" } },
];

/** What a mood of light changes: the lamps and the sun, and the large pale surfaces that carry it. */
interface Mood extends Pick<OfficeLook, "outside" | "carpet" | "partition" | "partitionTop" | "neon"> {
    lighting: Partial<Lighting>;
}

const MOODS: Record<string, Mood> = {
    morning: {
        outside: "#dfe9e8", carpet: "#eeece2", partition: "#f7f4ee", partitionTop: "#cdc8c0",
        lighting: {
            sun: [0.7, 0.42, 0.56], sunColor: [1, 0.84, 0.54], sky: [0.53, 0.58, 0.7], ground: [0.5, 0.49, 0.5],
            lamps: 0.05, bloom: 0.55, bloomFrom: 0.9, vignette: 0.15, saturation: 1.1,
        },
    },
    day: {
        outside: "#bcd3e2", carpet: "#e2e3e2", partition: "#f1f2f1", partitionTop: "#bfc4c7",
        lighting: {
            sun: [-0.36, 0.88, 0.36], sunColor: [0.64, 0.63, 0.59], sky: [0.6, 0.62, 0.66], ground: [0.59, 0.59, 0.6],
            lamps: 0, bloom: 0.35, bloomFrom: 0.95, vignette: 0.12, saturation: 1.14,
        },
    },
    cloudy: {
        outside: "#aab2b9", carpet: "#dcdddd", partition: "#e3e4e4", partitionTop: "#a9adb0",
        lighting: {
            sunColor: [0.1, 0.11, 0.13], sky: [0.7, 0.75, 0.82], ground: [0.56, 0.58, 0.62],
            lamps: 0.42, bloom: 0.3, vignette: 0.35, saturation: 0.82,
        },
    },
    warm: {
        outside: "#dcd7cf", carpet: "#efe4d3", partition: "#f6ede0", partitionTop: "#cdbda8",
        lighting: {
            sunColor: [0.75, 0.64, 0.49], sky: [0.6, 0.59, 0.61], ground: [0.55, 0.49, 0.44],
            lamps: 0.3, bloom: 0.42, bloomFrom: 0.93, tint: [1.01, 1, 0.985],
        },
    },
    sunset: {
        outside: "#9d9dc2", carpet: "#eadfd6", partition: "#f1e6dd", partitionTop: "#c2ab9f",
        lighting: {
            sun: [-0.78, 0.44, 0.42], sunColor: [1, 0.66, 0.28], sky: [0.51, 0.5, 0.62], ground: [0.5, 0.44, 0.46],
            lamps: 0.35, bloom: 0.55, bloomFrom: 0.9, vignette: 0.34,
        },
    },
    evening: {
        outside: "#181417", carpet: "#3f302b", partition: "#584539", partitionTop: "#775f4e",
        lighting: {
            sunColor: [0.72, 0.55, 0.4], sky: [0.56, 0.55, 0.6], ground: [0.46, 0.4, 0.38],
            lamps: 1.25, bloom: 0.88, vignette: 0.55, saturation: 0.98, tint: [1.02, 1, 0.96],
        },
    },
    night: {
        outside: "#0e1320", carpet: "#31343f", partition: "#484d5b", partitionTop: "#666b7b",
        lighting: {
            sun: [-0.34, 0.82, 0.46], sunColor: [0.3, 0.36, 0.48], sky: [0.46, 0.5, 0.67], ground: [0.34, 0.35, 0.47],
            lamps: 1.5, lampColor: [1.12, 0.92, 0.64], bloom: 0.95, vignette: 0.6, saturation: 0.94, tint: [0.99, 1, 1.03],
        },
    },
    neon: {
        outside: "#15111f", carpet: "#352f44", partition: "#4b4362", partitionTop: "#6c5f8a", neon: "#ff5cc8",
        lighting: {
            sunColor: [0.34, 0.26, 0.5], sky: [0.52, 0.42, 0.76], ground: [0.5, 0.32, 0.6],
            lamps: 1.1, lampColor: [1.05, 0.66, 1.5], bloom: 1.15, bloomFrom: 0.7, vignette: 0.55, saturation: 1.15, tint: [1.01, 0.99, 1.04],
        },
    },
};

/** Up to where the boards go, in metres. */
const PANELS: Record<string, { outer: number; inner: number }> = { none: { outer: 0, inner: 0 }, low: { outer: 0.62, inner: 0.62 }, full: { outer: 2.6, inner: 1.48 } };
/** What is left of red, green and blue of the wood of the furniture on the walls. */
const PANEL_WOOD = [0.9, 0.86, 0.8];
/** How much of the color of the walls is in other surfaces. */
const PAINT_IN = { outside: 0.22, carpet: 0.14, partition: 0.42 };

/** The rugs under desks that go with the one picked. */
const DESK_RUGS: Record<string, string> = { sand: "mint", mint: "sand", sky: "lemon", rose: "gray", lemon: "sky", gray: "sky", persian: "sand", navy: "gray" };
/** What is left of red, green and blue in the darker parts of wooden furniture. */
const DARK_WOOD_LIGHT = [0.87, 0.79, 0.69];
const DARK_WOOD_DARK = [0.74, 0.72, 0.75];
/** The same for the other sofas, which are a shade of the one picked. */
const SECOND_SOFA = [0.82, 0.82, 0.84];

function darkerOf(color: string, parts: number[]): string {
    return "#" + parts.map((part, i) => Math.round(parseInt(color.slice(1 + i * 2, 3 + i * 2), 16) * part).toString(16).padStart(2, "0")).join("");
}

function mixed(color: string, other: string, part: number): string {
    const at = (text: string, i: number) => parseInt(text.slice(1 + i * 2, 3 + i * 2), 16);
    return "#" + [0, 1, 2].map((i) => Math.round(at(color, i) * (1 - part) + at(other, i) * part).toString(16).padStart(2, "0")).join("");
}

/** Whether the office is dark. A light that is picked says so; without one it goes with the theme of the page. */
export function isNightOffice(interior: Interior, isDarkTheme: boolean): boolean {
    return LIGHTS.find(({ id }) => id === interior.light)?.isNight ?? isDarkTheme;
}

/** The look with what was picked; `isNight` is what `isNightOffice` says. Anything not picked, or not in the lists any more, stays as it is. */
export function withInterior(look: OfficeLook, interior: Interior, isNight: boolean): OfficeLook {
    const colorOf = (options: Option[], id: string | null | undefined): string | undefined => {
        const option = options.find((one) => one.id === id);
        return isNight === true ? option?.dark : option?.light;
    };
    const wood = colorOf(WOODS, interior.wood);
    const sofa = colorOf(SOFAS, interior.sofa);
    const painted = colorOf(WALLS, interior.wall) ?? look.wall;
    const floor = colorOf(FLOOR_COLORS, interior.floorColor);
    const boards = PANELS[interior.panel ?? "none"];
    const mood = MOODS[interior.light ?? (isNight === true ? "evening" : "warm")];
    return {
        ...look,
        ...mood,
        ...(boards == null || boards.outer === 0 ? {} : { panel: { color: darkerOf(wood ?? look.wood, PANEL_WOOD), ...boards } }),
        // the color of the walls goes on, paler, in the walls between rooms, the carpets and the ground outside
        ...(mood == null ? {} : {
            outside: mixed(mood.outside, painted, PAINT_IN.outside), carpet: mixed(mood.carpet!, painted, PAINT_IN.carpet),
            partition: mixed(mood.partition!, painted, PAINT_IN.partition), partitionTop: mixed(mood.partitionTop!, painted, PAINT_IN.partition),
            trim: isNight === true ? look.trim : "#4b423b", base: isNight === true ? "#2c2726" : "#e6ddd0",
        }),
        lighting: { ...look.lighting, ...mood?.lighting },
        floorMaterial: FLOOR_PATTERNS.find(({ id }) => id === interior.floorPattern)?.material ?? look.floorMaterial,
        floor: floor ?? look.floor,
        wall: painted,
        wood: wood ?? look.wood,
        darkWood: wood == null ? look.darkWood : darkerOf(wood, isNight ? DARK_WOOD_DARK : DARK_WOOD_LIGHT),
        sofa: sofa ?? look.sofa,
        secondSofa: sofa == null ? look.secondSofa : darkerOf(sofa, SECOND_SOFA),
        loungeRug: colorOf(RUGS, interior.rug) ?? look.loungeRug,
        deskRug: colorOf(RUGS, DESK_RUGS[interior.rug ?? ""]) ?? look.deskRug,
    };
}

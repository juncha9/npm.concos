import type { ReactNode } from "react";
import { FLOOR_PATTERNS, type InteriorSet } from "./interior";
import { MATERIAL, type Material } from "./model";
import styles from "./InteriorMenu.module.scss";

interface Tile {
    width: number;
    height: number;
    drawing: ReactNode;
}

const line = (d: string, width = 1, opacity = 1) => <path d={d} fill="none" stroke="var(--ink)" strokeWidth={width} opacity={opacity} />;
const shade = (d: string, opacity = 0.28) => <path d={d} fill="var(--ink)" opacity={opacity} />;

/** One tile of each pattern; it repeats over the floor color. */
const TILES: Partial<Record<Material, Tile>> = {
    [MATERIAL.PLANKS]: { width: 40, height: 20, drawing: <>{shade("M0 0h22v10H0z")}{line("M0 .5h40M0 10.5h40M22 0v10M8 10v10")}</> },
    [MATERIAL.HERRINGBONE]: {
        width: 20, height: 12,
        drawing: <>{shade("M0 12L10 2v12L0 24zM0 0L10-10V2L0 12z")}{line("M0 12L10 2l10 10M0 0l10-10L20 0M10-10v24M0 0v12")}</>,
    },
    [MATERIAL.PARQUET]: {
        width: 24, height: 24,
        drawing: <>
            {shade("M0 0h12v12H0zM12 12h12v12H12z")}
            {line("M0 .5h24M0 12.5h24M.5 0v24M12.5 0v24M4.5 0v12M8.5 0v12M16.5 12v12M20.5 12v12M12 4.5h12M12 8.5h12M0 16.5h12M0 20.5h12", 1, 0.8)}
        </>,
    },
    [MATERIAL.TILES]: { width: 16, height: 16, drawing: line("M0 .5h16M.5 0v16") },
    [MATERIAL.CHECK]: { width: 20, height: 20, drawing: shade("M0 0h10v10H0zM10 10h10v10H10z", 1) },
    [MATERIAL.HEXAGONS]: { width: 18, height: 31.2, drawing: line("M9 0v5.2l9 5.2v10.4l-9 5.2v5.2M9 5.2l-9 5.2v10.4l9 5.2") },
    [MATERIAL.STONE]: {
        width: 44, height: 32,
        drawing: <>{line("M0 .5h44M0 16.5h44M18.5 0v16M34.5 16v16M6.5 16v16")}{line("M3 11l5-5 4 1M24 4l7 5 8-1M12 27l7-5 8 2", 1, 0.6)}</>,
    },
    [MATERIAL.TERRAZZO]: {
        width: 30, height: 26,
        drawing: <>
            {shade("M3 4l4-2 2 3-3 3zM17 2l3 1-1 3-3-1zM24 10l4 1-2 4-3-2zM11 13l4-1 1 3-3 2zM2 18l3-1 1 3-2 2zM19 20l4-1 1 3-4 2z", 1)}
            {shade("M12 6l2 1-1 2zM8 22l2-1 1 2zM20 14l1 2h-2z", 0.6)}
        </>,
    },
};

/** `name` has to differ between the pictures of a page. */
export function FloorPicture({ material, name }: { material: Material | undefined; name: string }) {
    const tile = material == null ? undefined : TILES[material];
    if(tile == null) {
        return null;
    }
    return (
        <svg width="100%" height="100%">
            <defs>
                <pattern id={`floor-${name}`} width={tile.width} height={tile.height} patternUnits="userSpaceOnUse">{tile.drawing}</pattern>
            </defs>
            <rect width="100%" height="100%" fill={`url(#floor-${name})`} />
        </svg>
    );
}

const SOFA_BACK = "M25 29a5 5 0 0 1 5-5h34a5 5 0 0 1 5 5v14H25z";
/** Where the wall of the picture ends, and where boards of half its height begin. */
const WALL_FOOT = 44;
const LOW_BOARDS = 27;
const BOARD_LINES = Array.from({ length: 15 }, (_, i) => i * 8 + 4);

/** A small room with everything of the set in it; its colors come from `--floor`, `--wall`, `--wood`, `--sofa` and `--rug`. */
export function RoomPicture({ set }: { set: InteriorSet }) {
    const { floorPattern, panel } = set.interior;
    const boardsFrom = panel === "full" ? 0 : LOW_BOARDS;
    return (
        <>
            <span className={styles.room_floor}>
                <FloorPicture material={FLOOR_PATTERNS.find(({ id }) => id === floorPattern)?.material} name={`set-${set.id}`} />
            </span>
            <svg className={styles.room_things} viewBox="0 0 120 68" preserveAspectRatio="xMidYMax slice">
                {(panel === "low" || panel === "full") && (
                    <>
                        <rect y={boardsFrom} width="120" height={WALL_FOOT - boardsFrom} fill="var(--wood)" />
                        <path d={`${BOARD_LINES.map((x) => `M${x} ${boardsFrom}V${WALL_FOOT}`).join("")}M0 ${boardsFrom}H120`} stroke="#000" strokeOpacity=".16" />
                    </>
                )}
                <rect x="74" y="8" width="26" height="18" rx="2" fill="#fff" opacity=".55" />
                <path d="M87 8v18M74 17h26" stroke="#000" strokeOpacity=".14" />
                <ellipse cx="50" cy="57" rx="40" ry="7.5" fill="var(--rug)" />
                <path d={SOFA_BACK} fill="var(--sofa)" />
                <path d={SOFA_BACK} fill="#000" opacity=".12" />
                <rect x="20" y="35" width="54" height="17" rx="4.5" fill="var(--sofa)" />
                <path d="M47 36v9M28 45h38" stroke="#000" strokeOpacity=".16" />
                <path d="M25 52v4M69 52v4M89 42v15M107 42v15" stroke="var(--wood)" strokeWidth="2.6" />
                <rect x="85" y="38" width="26" height="5" rx="1.5" fill="var(--wood)" />
                <path d="M85 42.4h26" stroke="#000" strokeOpacity=".18" />
                <path d="M95 38v-5h7v5z" fill="#fff" opacity=".85" />
                <path d="M98.5 33c-5-2-5-7-4-9 3 1 5 4 4 9 0-5 2-8 5-8 0 4-2 7-5 8z" fill="#5f9a62" />
            </svg>
        </>
    );
}

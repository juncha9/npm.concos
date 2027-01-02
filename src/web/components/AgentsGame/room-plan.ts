import type { Dice } from "./pieces.js";

/** Column and row on the grid that rooms are built on. */
export type Square = [number, number];
/** x0, z0, x1, z1 in metres. */
export type Area = [number, number, number, number];

/** Side of a square of the grid, in metres. */
export const SQUARE = 4;
/** A room ends this far inside its squares, so that there is an aisle of twice as much between two rooms. */
export const INSET = 1;
/** Height of the floor between the rooms, and of the carpet in them, in metres. */
export const AISLE_TOP = 0.02;
export const CARPET_TOP = 0.04;

const NARROWEST = 2;
/** A room is not wider than this, so that it fits on every floor. */
const WIDEST = 5;
/** How often a room is no larger than it has to be, and how much larger it is else. */
const SNUG = 0.6;
const LOOSEST = 1.5;

/** How many squares a room takes along x and z. */
export interface RoomSize {
    width: number;
    depth: number;
}

/** A room on the grid, from its back left square. */
export interface RoomPlace extends RoomSize {
    column: number;
    row: number;
}

/** A rectangle with at least `squares`, no more than twice as long as it is wide unless it has to be. */
export function pickSize(squares: number, dice: Dice): RoomSize {
    const sizes: RoomSize[] = [];
    for(let width = NARROWEST; width <= WIDEST; width++) {
        for(let depth = NARROWEST; depth <= width * 2; depth++) {
            if(width <= depth * 2 && width * depth >= squares) {
                sizes.push({ width, depth });
            }
        }
    }
    if(sizes.length === 0) {
        return { width: WIDEST, depth: Math.ceil(squares / WIDEST) };
    }
    const least = Math.min(...sizes.map(({ width, depth }) => width * depth));
    const snug = sizes.filter(({ width, depth }) => width * depth === least);
    const loose = sizes.filter(({ width, depth }) => width * depth > least && width * depth <= least * LOOSEST);
    return dice.chance(SNUG) || loose.length === 0 ? dice.pick(snug) : dice.pick(loose);
}

/** The squares of a room, from the back to the front. */
export function squaresOf({ column, row, width, depth }: RoomPlace): Square[] {
    return Array.from({ length: width * depth }, (_, i): Square => [column + i % width, row + Math.floor(i / width)]);
}

const isOver = (a: RoomPlace, b: RoomPlace) =>
    a.column < b.column + b.width && b.column < a.column + a.width && a.row < b.row + b.depth && b.row < a.row + a.depth;

/** Whether two rooms have only an aisle between them somewhere. */
export function isBeside(a: RoomPlace, b: RoomPlace): boolean {
    return isOver({ ...a, column: a.column - 1, width: a.width + 2 }, b) || isOver({ ...a, row: a.row - 1, depth: a.depth + 2 }, b);
}

/**
 * Where a room goes on a floor of `columns`: as far back as it can, with few gaps behind it and
 * against many others. `others` stay where they are.
 */
export function placeRoom(size: RoomSize, others: RoomPlace[], columns: number, dice: Dice): RoomPlace {
    const taken = new Set(others.flatMap(squaresOf).map((square) => square.join()));
    const isTaken = (column: number, row: number) => column < 0 || column >= columns || row < 0 || taken.has(`${column},${row}`);
    const rows = Math.max(0, ...others.map(({ row, depth }) => row + depth));
    let best: RoomPlace = { ...size, column: 0, row: rows };
    let bestScore = Infinity;
    for(let column = 0; column + size.width <= columns; column++) {
        for(let row = 0; row <= rows; row++) {
            const place = { ...size, column, row };
            if(others.some((other) => isOver(place, other))) {
                continue;
            }
            let gaps = 0;
            let touches = 0;
            for(let x = column; x < column + size.width; x++) {
                for(let z = row - 1; z >= 0; z--) {
                    gaps += isTaken(x, z) ? 0 : 1;
                }
                touches += Number(isTaken(x, row - 1)) + Number(isTaken(x, row + size.depth));
            }
            for(let z = row; z < row + size.depth; z++) {
                touches += Number(isTaken(column - 1, z)) + Number(isTaken(column + size.width, z));
            }
            const score = (row + size.depth) * 3 + gaps * 1.6 - touches * 0.7 + dice.random() * 1.5;
            if(score < bestScore) {
                best = place;
                bestScore = score;
            }
        }
    }
    return best;
}

/** What a room covers, on a grid that begins `behind` metres from the back wall. */
export function areaOf({ column, row, width, depth }: RoomPlace, behind: number): Area {
    return [
        // no aisle at the left wall of the building
        column === 0 ? 0 : column * SQUARE + INSET,
        behind + row * SQUARE + INSET,
        (column + width) * SQUARE - INSET,
        behind + (row + depth) * SQUARE - INSET,
    ];
}

/** The part of a room that one of its squares has; together they cover all of it. */
export function partOf([column, row]: Square, place: RoomPlace, behind: number): Area {
    const [x0, z0, x1, z1] = areaOf(place, behind);
    const width = (x1 - x0) / place.width;
    const depth = (z1 - z0) / place.depth;
    const x = x0 + (column - place.column) * width;
    const z = z0 + (row - place.row) * depth;
    return [x, z, x + width, z + depth];
}

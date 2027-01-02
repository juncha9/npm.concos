import { bar, bookshelf, coffeeTable, cushion, floorLamp, kitchen, pendant, plant, rug, sofa, stool } from "./furniture.js";
import {
    airHockey, arcadeMachine, bamboo, bench, cafeChair, cafeTable, cakeCounter, CAT_COLORS, catBed, catTower, clawMachine, drums, fireplace,
    foldingScreen, gardenTree, globe, guitarWall, ladder, lawn, LOW_TABLES, lowTable, MOVIES, movieScreen, paperLantern, piano, pingPongTable,
    pond, poolTable, popcornCart, singingStage, sittingCat, sleepingCat, stoneLantern, strawMat, TREATS, TREES, wallLights, wallPicture, yarn,
} from "./nook-furniture.js";
import { CUSHION_LIFT, seat, sofaSeats, STOOL_LIFT, type Dice, type Piece, type Seat } from "./pieces.js";
import type { Point } from "./model.js";

/** What stands in one nook, in metres of the office floor. */
export interface NookPlan {
    pieces: Piece[];
    /** Where agents without a task rest. */
    seats: Seat[];
}

/**
 * A part of the common room. It reaches from the back wall at z 0 to z 7.1; people pass before it.
 * Nooks stand side by side along the wall, as many as are needed.
 */
export interface Nook {
    /** Along x. */
    width: number;
    /** From where to where the wall behind it has a window, from its left side. */
    window: Point | null;
    /** `left`: where it begins along x. */
    plan(left: number, dice: Dice): NookPlan;
}

const QUARTER_TURN = Math.PI / 2;
const HALF_TURN = Math.PI;

const sofaCorner: Nook = {
    width: 6.2,
    window: [1, 5.4],
    plan: (left) => ({
        pieces: [
            { x: left + 3.1, z: 4.2, width: 0, depth: 0, draw: (model, look) => rug(model, left + 3.1, 4.2, 4.4, 3.6, look.loungeRug) },
            { x: left + 3.1, z: 2.5, width: 2.7, depth: 0.9, draw: (model, look) => sofa(model, look, left + 3.1, 2.5, 0, 2.7, look.sofa) },
            { x: left + 1, z: 4.5, width: 0.9, depth: 1.9, draw: (model, look) => sofa(model, look, left + 1, 4.5, QUARTER_TURN, 1.9, look.secondSofa) },
            { x: left + 3.2, z: 4.4, width: 1.3, depth: 0.8, draw: (model, look) => coffeeTable(model, look, left + 3.2, 4.4) },
            { x: left + 0.9, z: 2.3, width: 0.4, depth: 0.4, draw: (model, look) => floorLamp(model, look, left + 0.9, 2.3) },
            { x: left + 0.6, z: 0.7, width: 0.5, depth: 0.5, draw: (model, look) => plant(model, look, left + 0.6, 0.7, 1.3, "tree") },
            { x: left + 5.4, z: 3.6, width: 0, depth: 0, draw: (model, look, accent) => cushion(model, look, left + 5.4, 3.6, accent(2)) },
            { x: left + 5.2, z: 5, width: 0, depth: 0, draw: (model, look, accent) => cushion(model, look, left + 5.2, 5, accent(1)) },
        ],
        seats: [
            ...sofaSeats(left + 3.1, 2.5, 0, 3), ...sofaSeats(left + 1, 4.5, QUARTER_TURN, 2),
            ...[[5.4, 3.6], [5.2, 5]].map(([x, z]) => seat([left + x, z], -QUARTER_TURN, "sit", undefined, CUSHION_LIFT)),
        ],
    }),
};

const coffeeBar: Nook = {
    width: 4.6,
    window: [0.6, 4],
    plan: (left) => {
        const middle = left + 2.2;
        return {
            pieces: [
                { x: middle, z: 0.45, width: 3.9, depth: 0.8, draw: (model, look) => kitchen(model, look, middle, 0.45) },
                { x: middle, z: 3.4, width: 3, depth: 0.8, draw: (model, look) => bar(model, look, middle, 3.4) },
                ...[-0.9, 0, 0.9].map((beside, i): Piece => ({
                    x: middle + beside, z: 4.35, width: 0, depth: 0,
                    draw: (model, look, accent) => {
                        stool(model, look, middle + beside, 4.35, accent([2, 0, 3][i]));
                        pendant(model, look, middle + beside, 3.4, 2, accent([0, 2, 3][i]));
                    },
                })),
                ...[-1.1, 0, 1.1].map((beside, i): Piece => ({
                    x: middle + beside, z: 6.8, width: 0, depth: 0,
                    draw: (model, look, accent) => cushion(model, look, middle + beside, 6.8, accent(i + 3)),
                })),
            ],
            seats: [
                ...[-1.1, 0, 1.1].map((beside) => seat([middle + beside, 6.8], 0, "sit", undefined, CUSHION_LIFT)),
                ...[-0.9, 0, 0.9].map((beside) => seat([middle + beside, 4.35], HALF_TURN, "sit", [middle + beside, 5], STOOL_LIFT)),
            ],
        };
    },
};

/** Lies flat or hangs on the wall: nobody walks around it. */
function flat(x: number, z: number, draw: Piece["draw"]): Piece {
    return { x, z, width: 0, depth: 0, draw };
}

/** One of the colors of rooms and projects. */
function anyColor(dice: Dice): number {
    return Math.floor(dice.between(0, 6));
}

/** Cushions on the floor with someone on each: x, z and where they look. */
function cushions(places: [number, number, number][], firstColor: number): NookPlan {
    return {
        pieces: places.map(([x, z], i) => flat(x, z, (model, look, accent) => cushion(model, look, x, z, accent(firstColor + i)))),
        seats: places.map(([x, z, yaw]) => seat([x, z], yaw, "sit", undefined, CUSHION_LIFT)),
    };
}

/** A big screen on the wall and two rows before it. */
const cinema: Nook = {
    width: 6,
    window: null,
    plan: (left, dice) => {
        const middle = left + 3;
        const movie = dice.pick(MOVIES);
        const color = anyColor(dice);
        const isSoftFront = dice.chance(0.5);
        const front = isSoftFront === true
            ? cushions([-1, 0, 1].map((beside) => [middle + beside, 3, HALF_TURN]), color + 1)
            : {
                pieces: [{ x: middle, z: 3, width: 2.7, depth: 0.9, draw: (model, look) => sofa(model, look, middle, 3, HALF_TURN, 2.7, look.secondSofa) } satisfies Piece],
                seats: sofaSeats(middle, 3, HALF_TURN, 3),
            };
        return {
            pieces: [
                flat(middle, 3.9, (model, look) => rug(model, middle, 3.9, 4.6, 4.4, look.loungeRug)),
                flat(middle, 0.1, (model, look) => movieScreen(model, look, middle, movie)),
                { x: left + 5.4, z: 1.3, width: 0.7, depth: 0.6, draw: (model, look, accent) => popcornCart(model, look, left + 5.4, 1.3, accent(color)) },
                { x: left + 0.5, z: 0.7, width: 0.5, depth: 0.5, draw: (model, look) => plant(model, look, left + 0.5, 0.7, 1, "tall") },
                ...front.pieces,
                { x: middle, z: 5.3, width: 2.7, depth: 0.9, draw: (model, look) => sofa(model, look, middle, 5.3, HALF_TURN, 2.7, look.sofa) },
            ],
            seats: [...front.seats, ...sofaSeats(middle, 5.3, HALF_TURN, 3)],
        };
    },
};

/** Table tennis or pool, and a bench to watch from. */
const tableGame: Nook = {
    width: 6.4,
    window: [1.2, 5.2],
    plan: (left, dice) => {
        const middle = left + 3.2;
        const isPool = dice.chance(0.5);
        const color = anyColor(dice);
        const cloth = dice.pick(["#2f8f6b", "#3b76b8", "#a8454e"]);
        const from = cushions([[left + 1.7, 6.2, 2.6], [left + 4.7, 6.2, -2.6]], color + 1);
        return {
            pieces: [
                { x: middle, z: 0.9, width: 2.4, depth: 0.5, draw: (model, look, accent) => bench(model, look, middle, 0.9, 0, 2.4, accent(color)) },
                {
                    x: middle, z: 3.7, width: 2.5, depth: 1.4,
                    draw: (model, look) => isPool === true ? poolTable(model, look, middle, 3.7, cloth) : pingPongTable(model, look, middle, 3.7, cloth),
                },
                { x: left + 0.6, z: 0.7, width: 0.5, depth: 0.5, draw: (model, look) => plant(model, look, left + 0.6, 0.7, 1.2, "leafy") },
                ...from.pieces,
            ],
            seats: [
                seat([middle - 1.8, 3.7], QUARTER_TURN, "stand"), seat([middle + 1.8, 3.7], -QUARTER_TURN, "stand"),
                ...[-0.75, 0, 0.75].map((beside) => seat([middle + beside, 0.9], 0, "sit", [middle + beside, 1.8])),
                ...from.seats,
            ],
        };
    },
};

/** A piano, guitars, and drums or a place to sing. */
const music: Nook = {
    width: 6,
    window: null,
    plan: (left, dice) => {
        const hasDrums = dice.chance(0.5);
        const color = anyColor(dice);
        const wood = dice.pick(["#2b2d36", "#7a4a33", "#f1ebdf"]);
        const guitars = dice.shuffled(["#d98a3d", "#c8453c", "#3d8fb0", "#e8c06a"]).slice(0, 2);
        const pianoX = left + 1.3;
        const bandX = left + 4.3;
        const listeners = cushions([[left + 1.5, 5.6, 2.8], [left + 3, 5.9, HALF_TURN], [left + 4.5, 5.6, -2.8]], color + 2);
        return {
            pieces: [
                flat(left + 3, 5, (model, look) => rug(model, left + 3, 5, 5, 3, look.loungeRug)),
                { x: pianoX, z: 0.45, width: 1.8, depth: 0.9, draw: (model, look) => piano(model, look, pianoX, 0.45, wood) },
                flat(pianoX, 1.35, (model, look, accent) => bench(model, look, pianoX, 1.35, 0, 0.8, accent(color))),
                flat(bandX, 0.1, (model) => guitarWall(model, bandX, guitars)),
                hasDrums === true
                    ? { x: bandX, z: 2.9, width: 1.9, depth: 1, draw: (model, look, accent) => drums(model, look, bandX, 2.9, accent(color + 1)) }
                    : flat(bandX, 2.3, (model, look, accent) => singingStage(model, look, bandX, 2.3, accent(color + 1))),
                ...(hasDrums === true ? [flat(bandX, 2.05, (model, look, accent) => bench(model, look, bandX, 2.05, 0, 0.5, accent(color)))] : []),
                ...listeners.pieces,
            ],
            seats: [
                seat([pianoX, 1.35], HALF_TURN, "sit", [pianoX, 2.1]),
                hasDrums === true ? seat([bandX, 2.05], 0, "sit", [bandX, 1.3]) : seat([bandX, 2.3], 0, "stand"),
                ...listeners.seats,
            ],
        };
    },
};

/** Shelves up the wall, armchairs, and a fire or a ladder and a globe. */
const library: Nook = {
    width: 5.6,
    window: null,
    plan: (left, dice) => {
        const middle = left + 2.8;
        const hasFire = dice.chance(0.5);
        const color = anyColor(dice);
        const readers = cushions([[left + 1.7, 5.9, 2.5], [left + 3.3, 6, -2.8]], color);
        const shelves: Piece[] = hasFire === true
            ? [
                ...[left + 1.05, left + 4.55].map((x): Piece => ({ x, z: 0.25, width: 1.8, depth: 0.4, draw: (model, look) => bookshelf(model, look, x, 0.25, 0, 1.8, 2.1) })),
                { x: middle, z: 0.3, width: 1.6, depth: 0.6, draw: (model, look) => fireplace(model, look, middle) },
            ]
            : [
                { x: middle, z: 0.25, width: 5, depth: 0.4, draw: (model, look) => bookshelf(model, look, middle, 0.25, 0, 5, 2.1) },
                flat(left + 3.9, 0.62, (model, look) => ladder(model, look, left + 3.9, 0.62, 1.95)),
                { x: left + 0.6, z: 1.2, width: 0.5, depth: 0.5, draw: (model, look) => globe(model, look, left + 0.6, 1.2) },
            ];
        return {
            pieces: [
                flat(middle, 4, (model, look) => rug(model, middle, 4, 4.2, 3.4, look.deskRug)),
                ...shelves,
                { x: left + 1, z: 2.9, width: 0.9, depth: 1.1, draw: (model, look) => sofa(model, look, left + 1, 2.9, QUARTER_TURN, 1.1, look.secondSofa) },
                { x: left + 1, z: 4.4, width: 0.9, depth: 1.1, draw: (model, look) => sofa(model, look, left + 1, 4.4, QUARTER_TURN, 1.1, look.sofa) },
                { x: left + 4.6, z: 3.6, width: 0.9, depth: 1.1, draw: (model, look) => sofa(model, look, left + 4.6, 3.6, -QUARTER_TURN, 1.1, look.secondSofa) },
                { x: middle, z: 3.7, width: 1.3, depth: 0.8, draw: (model, look) => coffeeTable(model, look, middle, 3.7) },
                { x: left + 4.9, z: 2.3, width: 0.4, depth: 0.4, draw: (model, look) => floorLamp(model, look, left + 4.9, 2.3) },
                ...readers.pieces,
            ],
            seats: [
                ...sofaSeats(left + 1, 2.9, QUARTER_TURN, 1), ...sofaSeats(left + 1, 4.4, QUARTER_TURN, 1), ...sofaSeats(left + 4.6, 3.6, -QUARTER_TURN, 1),
                ...readers.seats,
            ],
        };
    },
};

/** Three round tables for two before a counter with cakes. */
const cafe: Nook = {
    width: 5.4,
    window: null,
    plan: (left, dice) => {
        const color = anyColor(dice);
        const treats = dice.shuffled(TREATS);
        const counter = left + dice.pick([1.7, 3.7]);
        const beside = counter < left + 2.7 ? left + 4.2 : left + 1.2;
        const tables: [number, number][] = [[left + 1.5, 2.9], [left + 3.9, 3.5], [left + 1.6, 5.3]];
        return {
            pieces: [
                { x: counter, z: 0.4, width: 2.2, depth: 0.7, draw: (model, look, accent) => cakeCounter(model, look, counter, 0.4, accent(color)) },
                flat(beside, 0.1, (model, look, accent) => wallPicture(model, look, beside, accent(color + 2))),
                { x: beside, z: 0.5, width: 0.5, depth: 0.5, draw: (model, look) => plant(model, look, beside, 0.5, 1, "leafy") },
                ...tables.flatMap(([x, z], i): Piece[] => [
                    { x, z, width: 0.9, depth: 0.9, draw: (model, look, accent) => cafeTable(model, look, x, z, treats[i], accent(color + i)) },
                    ...[-1, 1].map((side) => flat(x + side * 0.8, z, (model, look, accent) => cafeChair(model, look, x + side * 0.8, z, -side * QUARTER_TURN, accent(color + i)))),
                ]),
                { x: left + 4.4, z: 5.9, width: 0.5, depth: 0.5, draw: (model, look) => plant(model, look, left + 4.4, 5.9, 0.95, "tree") },
            ],
            seats: tables.flatMap(([x, z]) => [-1, 1].map((side) => seat([x + side * 0.8, z], -side * QUARTER_TURN, "sit", [x + side * 0.8, z + 0.75]))),
        };
    },
};

/** A pond on grass under a tree, with benches around it. */
const garden: Nook = {
    width: 6.2,
    window: [0.8, 5.4],
    plan: (left, dice) => {
        const tree = dice.pick(TREES);
        const hasBamboo = dice.chance(0.5);
        const color = anyColor(dice);
        const middle = left + 3.3;
        const friends = cushions([[left + 5.5, 4.3, -2]], color);
        return {
            pieces: [
                flat(left + 3.1, 3.3, (model, look) => lawn(model, look, left + 3.1, 3.3, 5.9, 5.6)),
                { x: middle, z: 3, width: 2.6, depth: 1.8, draw: (model, look) => pond(model, look, middle, 3) },
                { x: left + 1.1, z: 0.9, width: 0.5, depth: 0.5, draw: (model, look) => gardenTree(model, look, left + 1.1, 0.9, tree) },
                hasBamboo === true
                    ? { x: left + 4.9, z: 0.5, width: 1, depth: 0.5, draw: (model, look) => bamboo(model, look, left + 4.9, 0.5) }
                    : { x: left + 4.9, z: 0.7, width: 0.5, depth: 0.5, draw: (model, look) => stoneLantern(model, look, left + 4.9, 0.7) },
                { x: left + 0.7, z: 3.4, width: 0.5, depth: 1.7, draw: (model, look) => bench(model, look, left + 0.7, 3.4, QUARTER_TURN, 1.7) },
                { x: middle, z: 5.3, width: 2.4, depth: 0.5, draw: (model, look) => bench(model, look, middle, 5.3, 0, 2.4) },
                ...friends.pieces,
            ],
            seats: [
                ...[-0.4, 0.4].map((beside) => seat([left + 0.7, 3.4 + beside], QUARTER_TURN, "sit", [left + 1.5, 3.4 + beside])),
                ...[-0.75, 0, 0.75].map((beside) => seat([middle + beside, 5.3], 0, "sit", [middle + beside, 6.2])),
                ...friends.seats,
            ],
        };
    },
};

/** A low table on straw mats before a painted screen. */
const floorTable: Nook = {
    width: 5,
    window: null,
    plan: (left, dice) => {
        const middle = left + 2.5;
        const on = dice.pick(LOW_TABLES);
        const color = anyColor(dice);
        const around = cushions([
            [middle - 0.45, 2.75, 0], [middle + 0.45, 2.75, 0], [middle - 1.35, 3.7, QUARTER_TURN], [middle + 1.35, 3.7, -QUARTER_TURN],
            [middle - 0.45, 4.65, HALF_TURN], [middle + 0.45, 4.65, HALF_TURN],
        ], color);
        return {
            pieces: [
                flat(middle, 3.7, (model, look) => strawMat(model, look, middle, 3.7, 4, 3.4)),
                { x: middle, z: 0.3, width: 3.4, depth: 0.4, draw: (model, look) => foldingScreen(model, look, middle) },
                { x: middle, z: 3.7, width: 1.6, depth: 0.9, draw: (model, look) => lowTable(model, look, middle, 3.7, on) },
                { x: left + 4.6, z: 0.7, width: 0.5, depth: 0.5, draw: (model, look) => paperLantern(model, look, left + 4.6, 0.7) },
                { x: left + 0.4, z: 0.7, width: 0.5, depth: 0.5, draw: (model, look) => plant(model, look, left + 0.4, 0.7, 1.1, "tree") },
                ...around.pieces,
            ],
            seats: around.seats,
        };
    },
};

/** Machines along the wall, and a table of air hockey. */
const arcade: Nook = {
    width: 5.2,
    window: null,
    plan: (left, dice) => {
        const color = anyColor(dice);
        const games = dice.shuffled([0, 1, 2]);
        const claw = left + dice.pick([0.9, 4.2]);
        const first = claw < left + 2 ? left + 2.2 : left + 0.8;
        const machines = [first, first + 1.1, first + 2.2].slice(0, 3).filter((x) => Math.abs(x - claw) > 0.95);
        const middle = left + 2.6;
        const waiting = cushions([[left + 1, 6.3, 0.3], [left + 4.2, 6.3, -0.3]], color + 3);
        return {
            pieces: [
                flat(middle, 0.1, (model, look, accent) => wallLights(model, middle, [accent(color), accent(color + 2), accent(color + 1)])),
                { x: claw, z: 0.5, width: 0.9, depth: 0.8, draw: (model, look, accent) => clawMachine(model, look, claw, 0.5, accent(color + 4)) },
                ...machines.flatMap((x, i): Piece[] => [
                    { x, z: 0.5, width: 0.9, depth: 0.8, draw: (model, look, accent) => arcadeMachine(model, look, x, 0.5, accent(color + i), games[i]) },
                    flat(x, 1.45, (model, look, accent) => stool(model, look, x, 1.45, accent(color + i + 1))),
                ]),
                { x: middle, z: 4.2, width: 1.7, depth: 1, draw: (model, look, accent) => airHockey(model, look, middle, 4.2, accent(color + 3)) },
                ...waiting.pieces,
            ],
            seats: [
                seat([claw, 1.45], HALF_TURN, "stand"),
                ...machines.map((x) => seat([x, 1.45], HALF_TURN, "sit", [x, 2.15], STOOL_LIFT)),
                seat([middle - 1.4, 4.2], QUARTER_TURN, "stand"), seat([middle + 1.4, 4.2], -QUARTER_TURN, "stand"),
                ...waiting.seats,
            ],
        };
    },
};

/** A tower with cats, and more of them asleep between the people. */
const cats: Nook = {
    width: 5.2,
    window: [2, 4.8],
    plan: (left, dice) => {
        const color = anyColor(dice);
        const furs = dice.shuffled(CAT_COLORS);
        const hasBed = dice.chance(0.6);
        const petting = cushions([[left + 2.3, 5.3, 2.4], [left + 4.2, 4.6, -2.2], [left + 0.9, 4.9, 1.9]], color + 1);
        return {
            pieces: [
                flat(left + 2.6, 4, (model, look) => rug(model, left + 2.6, 4, 4.4, 3.6, look.loungeRug)),
                { x: left + 1, z: 0.6, width: 1.3, depth: 0.8, draw: (model, look, accent) => catTower(model, look, left + 1, 0.6, accent(color), furs) },
                { x: left + 3.4, z: 1.9, width: 1.9, depth: 0.9, draw: (model, look) => sofa(model, look, left + 3.4, 1.9, 0, 1.9, look.sofa) },
                flat(left + 2.6, 3.9, (model, look, accent) => {
                    if(hasBed === true) {
                        catBed(model, left + 2.6, 3.9, accent(color + 2), furs[2]);
                        return;
                    }
                    sleepingCat(model.spot(left + 2.6, 3.9), 0, 0.075, 0, 0.4, furs[2]);
                }),
                flat(left + 3.4, 5.6, (model) => sittingCat(model.spot(left + 3.4, 5.6), 0, 0.075, 0, 0.6, furs[3])),
                flat(left + 1.5, 3.1, (model, look, accent) => yarn(model, left + 1.5, 3.1, accent(color + 3))),
                ...petting.pieces,
            ],
            seats: [...sofaSeats(left + 3.4, 1.9, 0, 2), ...petting.seats],
        };
    },
};

export const NOOKS: Nook[] = [sofaCorner, coffeeBar, cinema, tableGame, music, library, cafe, garden, floorTable, arcade, cats];

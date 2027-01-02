import { bookshelf, cushion, serverRack } from "./furniture.js";
import type { OfficeLook } from "./looks.js";
import type { Model, Paint } from "./model.js";
import type { Dice, Piece } from "./pieces.js";
import { wallPlant } from "./room-basics.js";
import {
    airHockey, anchor, aquarium, arcadeMachine, beanBag, bubbleTube, campfire, chessTable, clam, clawMachine, cones, controls, corals, danceFloor, easel, flasks,
    flowerBed, fountain, gallery, globe, gumballs, hologram, lantern, lightStool, moonLamp, mushroom, paintBucket, paintTable, palm, picnicTable, pine,
    planets, planetSeat, planks, plantStand, plasterHead, potteryWheel, pulled, readingChair, robot, rocket, rover, saucer, soapbox, starfish, stump,
    telescope, tent, toolChest, toolWall, treasure, trellis, tyre, wallPalm, wheelbarrow, woodPile, workbench,
    type DrawThing,
} from "./room-furniture.js";

/** Where things can stand in a room for a task. */
export interface RoomSpace {
    /** A free piece of the back wall, never shorter than 2.2: from where to where along x, and its z. */
    wall: { from: number; to: number; z: number };
    /** Number of the color of the room. */
    color: number;
}

/** What makes one room different from the next. Desks, seats and the board with notes are in every room. */
export interface RoomTheme {
    /** Along the back wall. */
    plan(space: RoomSpace, dice: Dice): Piece[];
    /** What else stands in such a room, each 1 by 0.8. */
    things: DrawThing[];
    /** What those who wait sit on, 0.29 high. */
    drawCushion(model: Model, look: OfficeLook, x: number, z: number, color: Paint): void;
}

/** Something that stands at the back wall. */
interface WallThing {
    width: number;
    draw: DrawThing;
}

const WALL_DEPTH = 0.5;
const GAP = 0.15;
const KINDS = [0, 1, 2] as const;

/** Along the free wall: always `first`, then as many others as fit, in any order. */
function alongWall({ wall: { from, to, z }, color }: RoomSpace, dice: Dice, first: WallThing, others: WallThing[]): Piece[] {
    const things = [first];
    let free = to - from - first.width;
    for(const thing of dice.shuffled(others)) {
        if(thing.width + GAP <= free) {
            things.push(thing);
            free -= thing.width + GAP;
        }
    }
    const between = free / things.length;
    const kinds = dice.shuffled(KINDS);
    let left = from + between / 2;
    return dice.shuffled(things).map((thing, i) => {
        const at = left + thing.width / 2;
        // the same thing twice in a room differs
        const kind = kinds[i % kinds.length];
        left += thing.width + GAP + between;
        return { x: at, z: z + 0.32, width: thing.width, depth: WALL_DEPTH, draw: (model, look, accent) => thing.draw(model.spot(at, z + 0.32), look, accent(color), kind) };
    });
}

const shelfOf = (width: number, height: number): WallThing => ({ width, draw: (spot, look) => bookshelf(spot.model, look, spot.x, spot.z, 0, width, height) });

const study: RoomTheme = {
    plan: (space, dice) => alongWall(space, dice, shelfOf(1.4, 1.7), [shelfOf(1.3, 1.25), { width: 0.8, draw: pulled(0.08, globe) }, { width: 0.7, draw: wallPlant(1.05) }]),
    things: [readingChair, globe, chessTable],
    drawCushion: cushion,
};

const greenhouse: RoomTheme = {
    plan: (space, dice) => alongWall(space, dice, { width: 1.95, draw: plantStand }, [{ width: 0.9, draw: pulled(0.18, wallPalm) }, { width: 1, draw: trellis }]),
    things: [flowerBed, palm, wheelbarrow, fountain],
    drawCushion: mushroom,
};

const laboratory: RoomTheme = {
    plan: (space, dice) => alongWall(space, dice, { width: 2.05, draw: controls }, [
            { width: 0.6, draw: bubbleTube }, { width: 0.6, draw: bubbleTube }, { width: 0.75, draw: (spot, look) => serverRack(spot.model, look, spot.x, spot.z, 0) },
        ]),
    things: [hologram, robot, flasks],
    drawCushion: lightStool,
};

const arcade: RoomTheme = {
    plan: (space, dice) => alongWall(space, dice, { width: 0.85, draw: arcadeMachine }, [{ width: 0.85, draw: arcadeMachine }, { width: 0.85, draw: arcadeMachine }, { width: 1, draw: clawMachine }]),
    things: [airHockey, gumballs, danceFloor],
    drawCushion: beanBag,
};

const camp: RoomTheme = {
    plan: (space, dice) => alongWall(space, dice, { width: 2, draw: pulled(0.04, tent) }, [{ width: 0.85, draw: pulled(0.04, pine) }, { width: 0.85, draw: pulled(0.04, pine) }, { width: 1.1, draw: woodPile }]),
    things: [campfire, lantern, picnicTable],
    drawCushion: stump,
};

const painter: RoomTheme = {
    plan: (space, dice) => alongWall(space, dice, { width: 1.9, draw: gallery }, [{ width: 0.95, draw: easel }, { width: 0.95, draw: easel }]),
    things: [paintTable, plasterHead, potteryWheel],
    drawCushion: paintBucket,
};

const sea: RoomTheme = {
    plan: (space, dice) => alongWall(space, dice, { width: 2.15, draw: aquarium }, [{ width: 0.85, draw: corals }, { width: 0.95, draw: pulled(0.07, treasure) }]),
    things: [clam, anchor, corals],
    drawCushion: starfish,
};

const space: RoomTheme = {
    plan: (room, dice) => alongWall(room, dice, { width: 0.95, draw: pulled(0.07, rocket) }, [{ width: 1.65, draw: pulled(0.07, planets) }, { width: 0.95, draw: pulled(0.07, telescope) }]),
    things: [saucer, moonLamp, rover],
    drawCushion: planetSeat,
};

const workshop: RoomTheme = {
    plan: (space, dice) => alongWall(space, dice, { width: 2.15, draw: toolWall }, [{ width: 0.9, draw: toolChest }, { width: 0.95, draw: planks }]),
    things: [workbench, cones, soapbox],
    drawCushion: tyre,
};

export const ROOM_THEMES: RoomTheme[] = [study, greenhouse, laboratory, arcade, camp, painter, sea, space, workshop];

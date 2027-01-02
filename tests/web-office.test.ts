import { describe, expect, it } from "vitest";
import type { AgentSummary, FinishedTask, TaskSummary } from "../src/web/_defs/types";
import { FLOOR_COLORS, FLOOR_PATTERNS, isNightOffice, LIGHTS, NO_INTERIOR, RUGS, SETS, SOFAS, WALLS, withInterior, WOOD_WALLS, WOODS, type Interior } from "../src/web/components/AgentsGame/interior";
import { LOUNGE, STUDIO, variedLook } from "../src/web/components/AgentsGame/looks";
import { MATERIAL, SHAPE_SIZE, type Point, type Vec3 } from "../src/web/components/AgentsGame/model";
import { Office, onScreen, type Seat } from "../src/web/components/AgentsGame/office";
import { Dice } from "../src/web/components/AgentsGame/pieces";
import { areaOf, isBeside, partOf, pickSize, placeRoom, squaresOf, type RoomPlace } from "../src/web/components/AgentsGame/room-plan";
import { planWalls } from "../src/web/components/AgentsGame/room-walls";
import { ROOM_THEMES } from "../src/web/components/AgentsGame/room-themes";
import { markRead, placeAgents, reportsSince, shelfDays, shortNames, UNNUMBERED_ROOM, type OfficeRoom } from "../src/web/components/AgentsGame/office-data";

const WORKSPACE = "C:\\work\\shop";
const SEEDS = Array.from({ length: 16 }, (_, i) => i * 7919);

function agent(name: string, fields: Partial<AgentSummary> = {}): AgentSummary {
    return { agent_id: `agt_${name}`, name, client: "claude", status: "working", workspace_path: WORKSPACE, ...fields };
}

function task(id: number, fields: Partial<TaskSummary> = {}): TaskSummary {
    return { id, title: `task ${id}`, status: "open", workspace_path: WORKSPACE, on: [], ...fields };
}

function room(id: number, crew: number): OfficeRoom {
    return { id, title: `task ${id}`, project: "shop", notes: 0, crew };
}

describe("who sits where in the office", () => {
    it("opens a room for every task someone is on and puts the others on the board", () => {
        const { agents, rooms, board } = placeAgents(
            [
                agent("a"),
                agent("b", { status: "waiting" }),
                agent("c", { blocker: "which color?" }),
                agent("d"),
                agent("e", { status: "waiting" }),
                agent("gone", { ended: true }),
                agent("person", { human: true }),
            ],
            [task(1, { on: ["a", "b", "c"], work_count: 4 }), task(2, { waiting_on: "a decision" }), task(3, { status: "done", on: ["d"] })],
        );
        expect(agents.map(({ name, state, room: at }) => [name, state, at])).toEqual([
            ["a", "working", 1],
            ["b", "waiting", 1],
            ["c", "blocked", 1],
            ["d", "working", UNNUMBERED_ROOM],
            ["e", "waiting", null],
        ]);
        expect(rooms.map(({ id, crew, notes }) => [id, crew, notes])).toEqual([[1, 3, 4], [UNNUMBERED_ROOM, 1, 0]]);
        expect(board).toEqual([{ id: 2, title: "task 2", project: "shop", waitingOn: "a decision" }]);
    });

    it("does not seat an agent at the task of its namesake in another project", () => {
        const { agents } = placeAgents([agent("a", { workspace_path: "C:\\work\\other" })], [task(1, { on: ["a"] })]);
        expect(agents[0].room).toBe(UNNUMBERED_ROOM);
    });
});

describe("names on the signs", () => {
    it("leaves the project out as long as no two become the same", () => {
        const names = shortNames(["shop:D 개발01", "shop:D 개발02", "blog:D 개발02", "케이믹", "shop: 검토", "shop:D"]);
        expect([...names.values()]).toEqual(["개발01", "shop:D 개발02", "blog:D 개발02", "케이믹", "검토", "shop:D"]);
    });
});

describe("reports of finished tasks", () => {
    const now = new Date(2026, 9, 14, 15);
    const closed = (id: number, daysAgo: number): FinishedTask => ({
        id, title: `task ${id}`, workspace_path: WORKSPACE, closed_at: new Date(2026, 9, 14 - daysAgo, 12).toISOString(),
    });
    const finished = [closed(3, 0), closed(2, 1), closed(1, 6)];
    const read = { since: new Date(2026, 9, 13, 0).toISOString(), keys: [] };

    it("sorts a week by day and leaves what was closed before the first visit read", () => {
        const { days, unread } = shelfDays(finished, read, now);
        expect(days.map((day) => [day.label, day.reports.map((report) => report.id)])).toEqual([
            ["목", [1]], ["금", []], ["토", []], ["일", []], ["월", []], ["화", [2]], ["오늘", [3]],
        ]);
        expect(unread.map((report) => report.id)).toEqual([3, 2]);
        expect(reportsSince(read, now)).toBe(new Date(2026, 9, 8).toISOString());
    });

    it("keeps what was read, and brings a task closed again as a new report", () => {
        const first = shelfDays(finished, read, now).unread;
        const one = markRead(read, [first[0]], first, now);
        expect(shelfDays(finished, one, now).unread.map((report) => report.id)).toEqual([2]);
        const all = markRead(one, [first[1]], [first[1]], now);
        expect(all.keys).toEqual([]);
        expect(shelfDays(finished, all, now).unread).toEqual([]);
        const again = { ...finished[0], closed_at: new Date(2026, 9, 14, 16).toISOString() };
        expect(shelfDays([again], all, now).unread).toHaveLength(1);
    });
});

describe("the plan of a room", () => {
    it.each([4, 5, 7, 12, 30, 75])("is a rectangle with %i squares or a few more", (squares) => {
        const sizes = SEEDS.map((seed) => pickSize(squares, new Dice(seed)));
        for(const { width, depth } of sizes) {
            expect(width * depth).toBeGreaterThanOrEqual(squares);
            expect(width * depth).toBeLessThanOrEqual(Math.ceil(squares * 1.5) + 2);
            expect(Math.min(width, depth)).toBeGreaterThanOrEqual(2);
        }
        if(squares < 20) {
            expect(new Set(sizes.map(({ width, depth }) => `${width}x${depth}`)).size).toBeGreaterThan(1);
        }
    });

    it("goes as far back as it can", () => {
        const first = placeRoom({ width: 4, depth: 2 }, [], 6, new Dice(1));
        expect(first.row).toBe(0);
        const second = placeRoom({ width: 2, depth: 3 }, [first], 6, new Dice(1));
        expect(second.row).toBe(0);
        expect(placeRoom({ width: 3, depth: 2 }, [first, second], 6, new Dice(1)).row).toBe(2);
    });

    it("leaves an aisle to the rooms beside it", () => {
        const place = (column: number, row: number): RoomPlace => ({ column, row, width: 2, depth: 2 });
        expect(isBeside(place(0, 0), place(2, 1))).toBe(true);
        expect(isBeside(place(0, 0), place(1, 2))).toBe(true);
        expect(isBeside(place(0, 0), place(2, 2))).toBe(false);
        expect(isBeside(place(0, 0), place(3, 0))).toBe(false);
        expect(areaOf(place(2, 0), 9)[0] - areaOf(place(0, 0), 9)[2]).toBe(2);
    });

    it("gives each of its squares an equal part, which together cover it", () => {
        const place: RoomPlace = { column: 0, row: 1, width: 2, depth: 3 };
        const parts = squaresOf(place).map((square) => partOf(square, place, 9));
        const size = ([x0, z0, x1, z1]: number[]) => (x1 - x0) * (z1 - z0);
        expect(parts).toHaveLength(6);
        expect(parts.reduce((sum, part) => sum + size(part), 0)).toBeCloseTo(size(areaOf(place, 9)));
        // enough for a desk and a way past it
        expect(parts.every(([x0, z0, x1, z1]) => x1 - x0 >= 2.5 && z1 - z0 >= 2.5)).toBe(true);
    });

    it("has walls of stretches that differ by chance, solid behind furniture, and always a view in", () => {
        const wallsOf = (seed: number) => planWalls({ back: 9, left: 6 }, [[3, 6]], new Dice(seed));
        for(const seed of SEEDS) {
            const { back, left } = wallsOf(seed);
            for(const [parts, length] of [[back, 9], [left, 6]] as const) {
                expect(parts[0].from).toBe(0);
                expect(parts[parts.length - 1].to).toBeCloseTo(length);
                parts.slice(1).forEach((part, i) => expect(part.from).toBeCloseTo(parts[i].to));
            }
            expect(back.find((part) => part.from === 3)).toEqual({ from: 3, to: 6, kind: "solid" });
            expect([...back, ...left].some(({ kind }) => kind !== "solid")).toBe(true);
        }
        expect(new Set(SEEDS.map((seed) => JSON.stringify(wallsOf(seed)))).size).toBe(new Set(SEEDS).size);
    });
});

describe("the office floor", () => {
    const desksOf = (office: Office, rooms: OfficeRoom[]) => rooms.flatMap(({ id }) => office.seats("working", id).map(({ at }) => at.join()));
    const pressed = (office: Office, [x, height, z]: Vec3) => office.hit(...onScreen([x, z], height));
    const pressedFloor = (office: Office, [x, z]: Point) => pressed(office, [x, 0.05, z]);

    it.each(SEEDS)("gives everyone a seat they can walk to and back to my desk, also with many rooms, in office %i", (seed) => {
        const rooms = Array.from({ length: 24 }, (_, i) => room(i + 1, 1 + i % 5));
        const office = new Office(seed);
        office.build(rooms, 72, 30);
        // a way there is a way back
        expect(office.steps(office.entrance, office.handover)).not.toBeNull();
        const unreachable: string[] = [];
        const check = (name: string, seats: Seat[], needed: number) => {
            expect(seats.length, name).toBeGreaterThanOrEqual(needed);
            for(const { out } of seats) {
                if(office.steps(out, office.handover) == null) {
                    unreachable.push(`${name} ${out.join()}`);
                }
            }
        };
        for(const { id, crew } of rooms) {
            check(`desk in room ${id}`, office.seats("working", id), crew);
            check(`cushion in room ${id}`, office.seats("waiting", id), crew);
        }
        check("line", office.seats("blocked", 1), 72);
        check("lounge", office.seats("waiting", null), 72);
        expect(unreachable).toEqual([]);
    });

    it("walks by the corners of the way and ends at the exact place", () => {
        const office = new Office();
        office.build([room(1, 2)], 2);
        const { out } = office.seats("working", 1)[0];
        const way = office.route(office.entrance, out);
        expect(way.length).toBeGreaterThan(1);
        expect(way.length).toBeLessThan(office.steps(office.entrance, out)?.length ?? 0);
        expect(way[way.length - 1]).toEqual(out);
    });

    it("leaves open rooms where they are when another closes or opens", () => {
        const office = new Office();
        office.build([room(1, 2), room(2, 2), room(3, 2)], 6);
        const before = desksOf(office, [room(1, 2), room(3, 2)]);
        expect(office.fits([room(1, 2), room(2, 2), room(3, 1)], 0)).toBe(true);
        expect(office.fits([room(1, 2), room(3, 2)], 0)).toBe(false);
        expect(office.fits([room(1, 3), room(2, 2), room(3, 2)], 0)).toBe(false);
        office.build([room(1, 2), room(3, 2), room(4, 2)], 6);
        expect(desksOf(office, [room(1, 2), room(3, 2)])).toEqual(before);
    });

    it.each(SEEDS)("keeps places and never puts two rooms on one while many come and go, in office %i", (seed) => {
        const office = new Office(seed);
        let open: OfficeRoom[] = [];
        for(let id = 1; id <= 40; id++) {
            const staying = open.filter((one) => (one.id * 7 + id) % 5 !== 0);
            const before = desksOf(office, staying);
            open = [...staying, room(id, 1 + id % 6)];
            office.build(open, 20);
            expect(desksOf(office, staying), `after room ${id} opened`).toEqual(before);
            const all = desksOf(office, open);
            expect(new Set(all).size, `after room ${id} opened`).toBe(all.length);
        }
    });

    it.each(SEEDS)("knows what was pressed in office %i", (seed) => {
        const rooms = [room(1, 2), room(2, 4), room(3, 2)];
        const office = new Office(seed);
        office.build(rooms, 8);
        office.unread = Array.from({ length: 30 }, () => ({ project: "shop" }));
        expect(pressed(office, office.deskPile())).toEqual({ corner: "reports" });
        expect(pressed(office, office.boardSpot())).toEqual({ corner: "board" });
        for(let day = 0; day < 7; day++) {
            expect(pressed(office, office.dayPile(day)), `day ${day}`).toEqual({ corner: "week" });
        }
        for(const { id } of rooms) {
            for(const { at } of [...office.seats("working", id), ...office.seats("waiting", id)]) {
                expect(pressedFloor(office, at)).toEqual({ room: id });
            }
        }
        // the floor of the common room, and outside
        expect(pressedFloor(office, office.seats("blocked", null)[4].at)).toBeNull();
        expect(pressedFloor(office, [office.width + 2, 4])).toBeNull();
    });

    it("is the same office again for the same number, and another one for another", () => {
        const picture = (seed: number) => {
            const office = new Office(seed);
            office.build([room(1, 2), room(2, 4)], 6, 2);
            return office.furnish(STUDIO).solid.join();
        };
        const pictures = SEEDS.map(picture);
        expect(SEEDS.map(picture)).toEqual(pictures);
        expect(new Set(pictures).size).toBe(SEEDS.length);
    });

    it.each(SEEDS)("has a larger common room the more agents rest, and leaves what stands there, in office %i", (seed) => {
        const office = new Office(seed);
        // others stand in the way before the nooks
        const inNooks = () => office.seats("waiting", null).filter(({ at: [, z] }) => z < 7.3).map(({ at }) => at.join());
        office.build([], 4, 4);
        const before = { width: office.width, seats: inNooks() };
        expect(office.fits([], 22)).toBe(false);
        office.build([], 22, 22);
        expect(office.fits([], 22)).toBe(true);
        expect(office.width).toBeGreaterThan(before.width);
        expect(inNooks().length).toBeGreaterThanOrEqual(22);
        expect(inNooks()).toEqual(expect.arrayContaining(before.seats));
        // more than the largest floor has seats for
        office.build([], 200, 200);
        expect(office.fits([], 200)).toBe(true);
    });

    it("furnishes the rooms that are open differently as long as there are themes", () => {
        const office = new Office(3);
        const open = ROOM_THEMES.map((_, i) => room(i + 1, 2));
        office.build(open, 4);
        expect(new Set(open.map(({ id }) => office.themeOf(id))).size).toBe(ROOM_THEMES.length);
    });

    it.each(SEEDS)("fits the rooms together without putting one on another, in office %i", (seed) => {
        const open = Array.from({ length: 24 }, (_, i) => room(i + 1, 1 + i % 5));
        const office = new Office(seed);
        office.build(open, 72);
        const places = open.map(({ id }) => office.placeOf(id) as RoomPlace);
        const squares = places.flatMap(squaresOf);
        expect(new Set(squares.map((square) => square.join())).size).toBe(squares.length);
        expect(new Set(places.map(({ width, depth }) => `${width}x${depth}`)).size).toBeGreaterThan(3);
        // few squares behind a room are left over
        const ends = squares.reduce((rows, [column, row]) => rows.set(column, Math.max(rows.get(column) ?? 0, row + 1)), new Map<number, number>());
        const floor = [...ends.values()].reduce((sum, rows) => sum + rows, 0);
        expect(squares.length / floor).toBeGreaterThan(0.75);
    });

    it("gives a room that needs more desks more squares", () => {
        const office = new Office(4);
        const squares = (crew: number) => {
            office.build([room(1, crew)], crew);
            const { width, depth } = office.placeOf(1) as RoomPlace;
            return width * depth;
        };
        const small = squares(2);
        expect(small).toBeLessThanOrEqual(6);
        expect(squares(9)).toBeGreaterThan(small);
    });

    it("has a place for a room with very many agents", () => {
        const office = new Office(5);
        office.build([room(1, 2), room(2, 60)], 62);
        expect(office.seats("working", 2)).toHaveLength(60);
        expect(office.seats("waiting", 2)).toHaveLength(60);
        const unreachable = [...office.seats("working", 2), ...office.seats("waiting", 2)].filter(({ out }) => office.steps(out, office.handover) == null);
        expect(unreachable).toEqual([]);
    });

    it("has a desk and a cushion for each of the crew, and its color once one of them works", () => {
        const picture = (crew: number, take?: "waiting" | "working") => {
            const office = new Office();
            office.build([room(1, crew)], 2);
            const before = office.takenSeats();
            if(take != null) {
                office.seats(take, 1)[0].by = "a";
                expect(office.takenSeats()).not.toBe(before);
            }
            return office.furnish(STUDIO).solid;
        };
        const alone = picture(1);
        expect(picture(2).length).toBeGreaterThan(alone.length);
        // both are there whether someone sits at them or not
        expect(picture(1, "waiting").length).toBe(alone.length);
        const atWork = picture(1, "working");
        expect(atWork.length).toBe(alone.length);
        expect(atWork).not.toEqual(alone);
    });

    it("draws every report, card and note it is given, in both themes", () => {
        const office = new Office();
        office.build([room(1, 2)], 2);
        for(const look of [STUDIO, LOUNGE]) {
            office.unread = [];
            const shapes = () => {
                const { solid } = office.furnish(look);
                expect(solid.length % SHAPE_SIZE).toBe(0);
                expect(solid.every((value) => Number.isFinite(value))).toBe(true);
                return solid.length / SHAPE_SIZE;
            };
            const before = shapes();
            office.unread = [{ project: "shop" }, { project: "other" }];
            expect(shapes()).toBe(before + 4);
        }
    });
});

describe("the interior someone picks", () => {
    const LISTS: Record<keyof Interior, { id: string; label: string }[]> = {
        floorPattern: FLOOR_PATTERNS, floorColor: FLOOR_COLORS, wall: WALLS, wood: WOODS, sofa: SOFAS, rug: RUGS, light: LIGHTS, panel: WOOD_WALLS,
    };
    const PARTS = Object.keys(LISTS) as (keyof Interior)[];

    it("has each id and each label once in a list, and sets made of what the lists have", () => {
        for(const list of [...Object.values(LISTS), SETS]) {
            expect(new Set(list.map(({ id }) => id)).size).toBe(list.length);
            expect(new Set(list.map(({ label }) => label)).size).toBe(list.length);
        }
        expect(SETS).toHaveLength(10);
        for(const { id, interior } of SETS) {
            expect(Object.keys(interior).sort()).toEqual([...PARTS].sort());
            for(const part of PARTS) {
                expect(LISTS[part].map((one) => one.id), `${part} of ${id}`).toContain(interior[part]);
            }
        }
    });

    it("draws what is picked in the color of the theme", () => {
        for(const [look, theme] of [[STUDIO, "light"], [LOUNGE, "dark"]] as const) {
            const withPart = (part: keyof Interior, id: string) => withInterior(look, { ...NO_INTERIOR, [part]: id }, theme === "dark");
            for(const [part, list, key] of [
                ["floorColor", FLOOR_COLORS, "floor"], ["wall", WALLS, "wall"], ["wood", WOODS, "wood"], ["sofa", SOFAS, "sofa"], ["rug", RUGS, "loungeRug"],
            ] as const) {
                for(const option of list) {
                    expect(withPart(part, option.id)[key], `${part} ${option.id}`).toBe(option[theme]);
                }
            }
            for(const { id, material } of FLOOR_PATTERNS) {
                expect(withPart("floorPattern", id).floorMaterial).toBe(material);
            }
        }
    });

    it("leaves what is not picked, or not in the lists any more, as the office has it", () => {
        const unknown = Object.fromEntries(PARTS.map((part) => [part, "gone"])) as unknown as Interior;
        for(const isNight of [false, true]) {
            for(const seed of SEEDS) {
                const look = variedLook(isNight ? LOUNGE : STUDIO, seed);
                const { floor, floorMaterial, wall, wood, darkWood, sofa, secondSofa, loungeRug, deskRug } = look;
                for(const interior of [NO_INTERIOR, unknown]) {
                    const drawn = withInterior(look, interior, isNight);
                    expect(drawn).toMatchObject({ floor, floorMaterial, wall, wood, darkWood, sofa, secondSofa, loungeRug, deskRug });
                    expect(drawn.panel).toBeUndefined();
                }
            }
        }
    });

    it("changes no shape and no place, only colors", () => {
        const office = new Office(SEEDS[1]);
        office.build([room(1, 2), room(2, 1)], 2);
        // middle, half size, rounding and turn of each shape; the rest is color, material and glow
        const places = (look: typeof STUDIO) => office.furnish(look).solid.filter((_, i) => i % SHAPE_SIZE < 10);
        const before = places(STUDIO);
        for(const { interior } of SETS) {
            expect(places(withInterior(STUDIO, { ...interior, panel: "none" }, false))).toEqual(before);
        }
    });

    it("has light of its own for each one in the list, the same in both themes of the page", () => {
        const drawn = LIGHTS.map(({ id }) => {
            const interior = { ...NO_INTERIOR, light: id };
            const [onLight, onDark] = [false, true].map((isDarkTheme) => {
                const isNight = isNightOffice(interior, isDarkTheme);
                return JSON.stringify(withInterior(isNight ? LOUNGE : STUDIO, interior, isNight));
            });
            expect(onLight, id).toBe(onDark);
            return onLight;
        });
        expect(new Set(drawn).size).toBe(LIGHTS.length);
        expect(new Set(LIGHTS.map(({ isNight }) => isNight)).size).toBe(2);
        // without a light the office goes with the page
        expect(isNightOffice(NO_INTERIOR, false)).toBe(false);
        expect(isNightOffice(NO_INTERIOR, true)).toBe(true);
    });

    it("adds strips along the walls between rooms for the neon light only", () => {
        const office = new Office(SEEDS[1]);
        office.build([room(1, 2), room(2, 1)], 2);
        const shapes = (light: string) => office.furnish(withInterior(LOUNGE, { ...NO_INTERIOR, light }, true)).solid.length;
        expect(shapes("neon")).toBeGreaterThan(shapes("evening"));
        expect(shapes("night")).toBe(shapes("evening"));
    });

    it("keeps wood on the walls within them", () => {
        const office = new Office(SEEDS[1]);
        office.build([room(1, 2), room(2, 1)], 2);
        for(const look of [STUDIO, LOUNGE]) {
            const tops = (panel: string) => {
                const { solid } = office.furnish(withInterior(look, { ...NO_INTERIOR, panel }, look === LOUNGE));
                const found: number[] = [];
                for(let i = 0; i < solid.length; i += SHAPE_SIZE) {
                    if(solid[i + 13] === MATERIAL.BOARDS) {
                        expect(solid[i + 1] - solid[i + 4]).toBeGreaterThanOrEqual(0);
                        found.push(solid[i + 1] + solid[i + 4]);
                    }
                }
                return found;
            };
            expect(tops("none")).toEqual([]);
            expect(tops("low").length).toBeGreaterThan(0);
            expect(Math.max(...tops("low"))).toBeLessThanOrEqual(0.62);
            // 2.7 m is the height of the outer walls, 1.5 m of those between rooms
            const full = tops("full");
            expect(Math.max(...full)).toBeGreaterThan(2);
            expect(Math.max(...full)).toBeLessThan(2.7);
            expect(Math.max(...full.filter((top) => top < 2))).toBeLessThan(1.5);
        }
    });
});

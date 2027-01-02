import { describe, expect, it } from "vitest";
import type { AgentSummary, FinishedTask, TaskSummary } from "../src/web/_defs/types";
import { LOUNGE, STUDIO } from "../src/web/components/AgentsGame/looks";
import { SHAPE_SIZE, type Point, type Vec3 } from "../src/web/components/AgentsGame/model";
import { Office, onScreen, type Seat } from "../src/web/components/AgentsGame/office";
import { markRead, placeAgents, reportsSince, shelfDays, UNNUMBERED_ROOM, type OfficeRoom } from "../src/web/components/AgentsGame/office-data";

const WORKSPACE = "C:\\work\\shop";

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

describe("the office floor", () => {
    const desksOf = (office: Office, rooms: OfficeRoom[]) => rooms.flatMap(({ id }) => office.seats("working", id).map(({ at }) => at.join()));
    const pressed = (office: Office, [x, height, z]: Vec3) => office.hit(...onScreen([x, z], height));
    const pressedFloor = (office: Office, [x, z]: Point) => pressed(office, [x, 0.05, z]);

    it("gives everyone a seat they can walk to and back to my desk, also with many rooms", () => {
        const rooms = Array.from({ length: 24 }, (_, i) => room(i + 1, 1 + i % 5));
        const office = new Office();
        office.build(rooms, 72);
        const unreachable: string[] = [];
        const check = (name: string, seats: Seat[], needed: number) => {
            expect(seats.length, name).toBeGreaterThanOrEqual(needed);
            for(const { out } of seats) {
                if(office.steps(office.entrance, out) == null || office.steps(out, office.handover) == null) {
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
        expect(office.fits([room(1, 2), room(2, 2), room(3, 1)])).toBe(true);
        expect(office.fits([room(1, 2), room(3, 2)])).toBe(false);
        expect(office.fits([room(1, 3), room(2, 2), room(3, 2)])).toBe(false);
        office.build([room(1, 2), room(3, 2), room(4, 2)], 6);
        expect(desksOf(office, [room(1, 2), room(3, 2)])).toEqual(before);
    });

    it("keeps places and never puts two rooms on one while many come and go", () => {
        const office = new Office();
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

    it("knows what was pressed", () => {
        const rooms = [room(1, 2), room(2, 4), room(3, 2)];
        const office = new Office();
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

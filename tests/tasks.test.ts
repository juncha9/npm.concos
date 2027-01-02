import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOARD_DONE_TASK_LIMIT } from "../src/_defs";
import { processHook } from "../src/modules/hooks/handler";
import { describeTasks } from "../src/modules/hooks/notices";
import { BoardService } from "../src/modules/server/board-service";
import type { ServerInfo } from "../src/modules/server/contracts";
import { EventBus } from "../src/modules/server/event-bus";
import { openDatabase } from "../src/modules/store/database";
import { SCHEMA_STEPS } from "../src/modules/store/schema";
import { RoomStore } from "../src/modules/store/room-store";
import type { CardUpdate } from "../src/modules/store/room-store";
import { removeDirectory } from "./remove-directory";

let directory: string;
let other: string;
let database: DatabaseSync;
let store: RoomStore;
let master: string;
let worker: string;
const NOW = Date.parse("2026-11-27T00:00:00.000Z");
const join = (name: string, folder = directory) => store.join({ displayName: name, client: "Codex", workingDirectory: folder, workspaceRoot: null, resumeHandle: null }).agent_id;
const checkIn = (agentId: string, update: CardUpdate, checkpoint: string | null = null, workDone?: string[]) =>
    store.checkIn(agentId, { update, receivedMessageIds: [], checkpoint, workDone, cursor: null, expectedRevision: null });
const card = (agentId: string) => database.prepare("SELECT task, task_id FROM agent WHERE id = ?").get(agentId) as { task: string; task_id: number | null };
const open = (title = "Download manager", by = master) => store.openTask(by, { title, instruction: `Build the ${title}` }).id;

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-tasks-"));
    other = path.join(directory, "other-project");
    fs.mkdirSync(other);
    database = await openDatabase(path.join(directory, "data"));
    store = new RoomStore(database);
    master = join("Master");
    worker = join("Worker");
});
afterEach(async () => {
    database.close();
    vi.useRealTimers();
    await removeDirectory(directory);
});

describe("tasks", () => {
    it("opens a task with what was asked, and lists it in one line for its project only", () => {
        const opened = store.openTask(master, { title: " Download manager ", instruction: "Launcher downloads content", references: ["docs/launcher.md#6"] });
        expect(opened).toEqual({ id: 1, status: "open", title: "Download manager", updated_at: new Date(NOW).toISOString(), updated_by: "Master" });
        expect(store.listTasks(worker).tasks).toEqual([opened]);
        const outsider = join("Outsider", other);
        expect(store.listTasks(outsider).tasks).toEqual([]);
        expect(store.listTasks(outsider, { everyProject: true }).tasks).toEqual([{ ...opened, project: path.basename(directory) }]);
        expect(store.readTask(outsider, { taskId: 1 })).toMatchObject({
            references: ["docs/launcher.md#6"], progress: [],
            instructions: [{ id: 1, by: "Master", text: "Launcher downloads content", at: new Date(NOW).toISOString() }],
        });
        expect(() => store.openTask(master, { title: " ", instruction: "x" })).toThrow(/needs a title and an instruction/);
    });

    it("puts a card on a task by its number, shows the title there, and takes it off with words", () => {
        const id = open();
        expect(checkIn(worker, { task: id }).task).toBe(id);
        expect(card(worker)).toEqual({ task: "#1 Download manager", task_id: id });
        expect(store.listTasks(master).tasks[0].on).toEqual(["Worker"]);
        // in a turn now: the card says working, and not since longer than a stuck card
        expect(store.listTasks(master).tasks[0].working).toEqual(["Worker"]);
        checkIn(worker, { status: "waiting" });
        expect(store.listTasks(master).tasks[0].working).toBeUndefined();
        checkIn(worker, { status: "working" });
        // a turn that never ended: the card still says working two hours after its last call
        const longAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
        database.prepare("UPDATE agent SET last_call_at = ?, updated_at = ? WHERE id = ?").run(longAgo, longAgo, worker);
        const stuck = store.listTasks(master).tasks[0];
        expect(stuck.on).toEqual(["Worker"]);
        expect(stuck.working).toBeUndefined();
        checkIn(worker, { status: "working", summary: "Back at it" });
        expect(store.listTasks(master).tasks[0].working).toEqual(["Worker"]);
        checkIn(worker, { status: "waiting" });
        expect(store.listTasks(master).tasks[0].working).toBeUndefined();
        // other agents get the card with the title
        expect(checkIn(master, {}).agents?.find((agent) => agent.agent_id == worker)).toMatchObject({ task: "#1 Download manager" });
        const worded = checkIn(worker, { task: "waiting for a new assignment" });
        expect(card(worker)).toEqual({ task: "waiting for a new assignment", task_id: null });
        expect(worded.task).toBeUndefined();
        expect(worded.task_hint).toContain("1 task not done in this project");
        checkIn(worker, { task: id });
        expect(checkIn(worker, { task: "" }).task_hint).toBeUndefined();
        expect(card(worker)).toEqual({ task: "", task_id: null });
        expect(() => checkIn(worker, { task: 99 })).toThrow(/no task #99/);
    });

    it("lets a card of another project go on a task it has the number of", () => {
        const id = open();
        const outsider = join("Outsider", other);
        checkIn(outsider, { task: id });
        expect(store.listTasks(outsider).tasks.map((task) => task.id)).toEqual([id]);
        expect(store.listTasks(master).tasks[0].on).toEqual(["Outsider"]);
    });

    it("adds a checkpoint to the record of the task the card is on, and nowhere without one", () => {
        const id = open();
        checkIn(worker, {}, "Not on a task yet");
        checkIn(worker, { task: id }, "Built 0.20.29 on the test server");
        vi.setSystemTime(NOW + 1000);
        checkIn(worker, {}, "Uploaded it");
        const read = store.readTask(master, { taskId: id });
        expect(read.progress.map((entry) => [entry.by, entry.text])).toEqual([["Worker", "Built 0.20.29 on the test server"], ["Worker", "Uploaded it"]]);
        expect(read).toMatchObject({ updated_by: "Worker", updated_at: new Date(NOW + 1000).toISOString() });
        // the card keeps its own copy
        expect(store.inspectAgent(master, { agentId: worker, checkpointLimit: 5, beforeCheckpointId: null }).checkpoints).toHaveLength(3);
    });

    it("makes a task wait on something, records each change of state, and reopens a done one", () => {
        const id = open();
        expect(() => store.updateTask({ agentId: master }, { taskId: id, status: "waiting" })).toThrow(/says what it waits on/);
        expect(() => store.updateTask({ agentId: master }, { taskId: id })).toThrow(/nothing to change/);
        expect(store.updateTask({ agentId: master }, { taskId: id, waitingOn: "the user pins 0.20.29" })).toMatchObject({ status: "waiting", waiting_on: "the user pins 0.20.29" });
        store.updateTask({ agentId: worker }, { taskId: id, instruction: "Ship it to production once out", progress: "Pinned" });
        const reopened = store.updateTask({ agentId: worker }, { taskId: id, status: "open" });
        expect(reopened.status).toBe("open");
        expect(reopened.waiting_on).toBeUndefined();
        checkIn(worker, { task: id });
        store.updateTask({ name: "Meru" }, { taskId: id, status: "done" });
        expect(card(worker)).toEqual({ task: "", task_id: null });
        expect(store.listTasks(master).tasks).toEqual([]);
        expect(store.listTasks(master, { includeDone: true }).tasks[0]).toMatchObject({ status: "done", updated_by: "Meru" });
        expect(() => checkIn(worker, { task: id })).toThrow(/is done/);
        const read = store.readTask(master, { taskId: id, progressLimit: 10 });
        expect(read.instructions.map((entry) => entry.text)).toEqual(["Build the Download manager", "Ship it to production once out"]);
        expect(read.progress.map((entry) => `${entry.by}: ${entry.text}`)).toEqual([
            "Master: open → waiting, waiting on: the user pins 0.20.29", "Worker: Pinned", "Worker: waiting → open", "Meru: open → done",
        ]);
        expect(database.prepare("SELECT closed_at FROM task").get()).toEqual({ closed_at: new Date(NOW).toISOString() });
        store.updateTask({ agentId: master }, { taskId: id, status: "open" });
        expect(database.prepare("SELECT status, closed_at FROM task").get()).toEqual({ status: "open", closed_at: null });
    });

    it("shows a new title on the cards on the task", () => {
        const id = open();
        checkIn(worker, { task: id });
        // the master has the card as it was
        checkIn(master, {});
        store.updateTask({ agentId: master }, { taskId: id, title: "Content downloads" });
        expect(card(worker)).toEqual({ task: "#1 Content downloads", task_id: id });
        expect(checkIn(master, {}).agents?.[0]).toMatchObject({ agent_id: worker, task: "#1 Content downloads" });
    });

    it("returns the newest progress and pages to the rest", () => {
        const id = open();
        for(let index = 1; index <= 8; index++) {
            store.updateTask({ agentId: worker }, { taskId: id, progress: `step ${index}` });
        }
        const read = store.readTask(master, { taskId: id });
        expect(read.progress.map((entry) => entry.text)).toEqual(["step 4", "step 5", "step 6", "step 7", "step 8"]);
        expect(read.earlier_progress).toBe(3);
        const earlier = store.readTask(master, { taskId: id, beforeEntryId: read.progress[0].id });
        expect(earlier.progress.map((entry) => entry.text)).toEqual(["step 1", "step 2", "step 3"]);
        expect(earlier.earlier_progress).toBeUndefined();
    });

    it("counts the project's tasks when a turn starts, naming the ones that are new once", () => {
        const session = { host: "claude", sessionId: "counting", cwd: directory, files: [], client: "Claude Code" };
        const prompt = () => processHook(store, { ...session, kind: "prompt" })?.context ?? "";
        expect(prompt()).not.toContain("not done in this project");
        const first = open("First");
        const second = open("Second");
        store.updateTask({ agentId: master }, { taskId: second, waitingOn: "the user" });
        expect(prompt()).toContain("concos: 2 tasks not done in this project; you are on none; 1 with nobody on it; new: #1, #2. List them with the task tool.");
        checkIn(worker, { task: first });
        const hooked = store.requireAgentIdByHandle(/handle=([\w-]+)/.exec(processHook(store, { ...session, kind: "session-start" })!.context!)![1]);
        checkIn(hooked, { task: first });
        expect(prompt()).toContain("concos: 2 tasks not done in this project; you are on #1. List them with the task tool.");
        // a worker that ended no longer counts as on it
        store.updateTask({ agentId: master }, { taskId: first, status: "done" });
        expect(prompt()).toContain("concos: 1 task not done in this project; you are on none. List them");
        store.updateTask({ agentId: master }, { taskId: second, status: "done" });
        expect(prompt()).not.toContain("not done in this project");
        expect(describeTasks({ open: 7, on: null, unattended: 2, fresh: [3, 4, 5, 6, 7] })).toBe(
            "concos: 7 tasks not done in this project; you are on none; 2 with nobody on them; new: #3, #4, #5, 2 more. List them with the task tool.",
        );
    });

    it("does not call a task new to the agent that opened it", () => {
        const session = { host: "claude", sessionId: "opener", cwd: directory, files: [], client: "Claude Code" };
        const context = processHook(store, { ...session, kind: "prompt" })!.context!;
        const opener = store.requireAgentIdByHandle(/handle=([\w-]+)/.exec(context)![1]);
        open("Mine", opener);
        expect(processHook(store, { ...session, kind: "prompt" })!.context).toContain("1 task not done in this project; you are on none; 1 with nobody on it. List");
    });

    it("keeps a done task and its whole record however old, and a project that only a task names", () => {
        const id = open("Kept");
        for(let index = 0; index < 120; index++) {
            store.updateTask({ agentId: worker }, { taskId: id, progress: `step ${index}`, workDone: [`change ${index}`] });
        }
        store.updateTask({ agentId: master }, { taskId: id, status: "done" });
        const later = NOW + 400 * 24 * 60 * 60 * 1000;
        // every card of the project is long gone by then
        expect(store.cleanUp(later)).toMatchObject({ agents: 2, workspaces: 0 });
        expect(database.prepare("SELECT kind, COUNT(*) AS count FROM task_entry GROUP BY kind ORDER BY kind").all()).toEqual([
            { kind: "instruction", count: 1 }, { kind: "progress", count: 121 },
        ]);
        expect(database.prepare("SELECT COUNT(*) AS count FROM task_work").get()).toEqual({ count: 120 });
        // a session that comes back to the folder finds the task
        vi.setSystemTime(later);
        const back = join("Back");
        expect(store.listTasks(back).tasks).toEqual([]);
        expect(store.listTasks(back, { includeDone: true }).tasks.map((task) => task.id)).toEqual([id]);
    });

    it("records each change made on a task, from the card and by number, and pages through them", () => {
        const id = open();
        expect(() => checkIn(worker, {}, null, ["Moved the box"])).toThrow(/your card is on none/);
        const before = database.prepare("SELECT changed_seq FROM agent WHERE id = ?").get(master);
        checkIn(worker, { task: id });
        checkIn(master, {});
        checkIn(worker, {}, null, [" Moved the search box to the gray row. ", " ", "Shared one input between four screens."]);
        // the record alone: other agents' cards do not move
        expect(checkIn(master, {}).changed).toBe(false);
        expect(database.prepare("SELECT changed_seq FROM agent WHERE id = ?").get(master)).toEqual(before);
        vi.setSystemTime(NOW + 1000);
        const updated = store.updateTask({ agentId: master }, { taskId: id, workDone: ["Widened the handle to 8 px."] });
        expect(updated).toMatchObject({ updated_by: "Master", updated_at: new Date(NOW + 1000).toISOString() });
        const read = store.readTask(null, { taskId: id });
        expect(read.work_done.map((entry) => `${entry.by}: ${entry.text}`)).toEqual([
            "Worker: Moved the search box to the gray row.", "Worker: Shared one input between four screens.", "Master: Widened the handle to 8 px.",
        ]);
        expect(read).toMatchObject({ progress: [], updated_by: "Master", worked: ["Master", "Worker"] });
        expect(read.earlier_work_done).toBeUndefined();
        const newest = store.readTask(null, { taskId: id, workLimit: 1 });
        expect(newest).toMatchObject({ work_done: [{ text: "Widened the handle to 8 px." }], earlier_work_done: 2 });
        expect(store.readTask(null, { taskId: id, workLimit: 1, beforeWorkId: newest.work_done[0].id })).toMatchObject({
            work_done: [{ text: "Shared one input between four screens." }], earlier_work_done: 1,
        });
        store.deleteTask(master, id);
        expect(database.prepare("SELECT COUNT(*) AS count FROM task_work").get()).toEqual({ count: 0 });
    });

    it("gives the board an agent's summary and the newest work of the task it is on", () => {
        const board = new BoardService(store, new EventBus(), () => ({}) as ServerInfo);
        expect(board.getAgentDetail(worker)).toMatchObject({ summary: "", current_task: null });
        const id = open();
        checkIn(worker, { task: id, summary: "Moving the search box." }, null, ["One", "Two", "Three", "Four", "Five"]);
        const detail = board.getAgentDetail(worker);
        expect(detail).toMatchObject({ summary: "Moving the search box.", current_task: { id: id, title: "Download manager", earlier_work_done: 1 } });
        expect(detail?.current_task?.work_done.map((entry) => entry.text)).toEqual(["Two", "Three", "Four", "Five"]);
        store.deleteTask(master, id);
        expect(board.getAgentDetail(worker)?.current_task).toBeNull();
    });

    it("reminds an agent that edited files on its task and recorded no work, until it does", () => {
        const session = { host: "claude", sessionId: "editor", cwd: directory, files: [] as string[], client: "Claude Code" };
        const prompt = () => processHook(store, { ...session, kind: "prompt" })?.context ?? "";
        const edits = () => processHook(store, { ...session, kind: "file-edited", files: ["src/a.ts"] });
        const endsTurn = () => processHook(store, { ...session, kind: "turn-end" });
        const editor = store.requireAgentIdByHandle(/handle=([\w-]+)/.exec(prompt())![1]);
        const id = open();
        // edits off any task leave nothing to record
        edits();
        expect(prompt()).not.toContain("work_done");
        checkIn(editor, { task: id });
        expect(prompt()).not.toContain("work_done");
        edits();
        endsTurn();
        expect(prompt()).toContain(`concos: you edited files on #${id} since its last work_done. Record what you changed and how`);
        // a checkpoint says where the work stands, not what was changed
        checkIn(editor, {}, "Committed");
        expect(prompt()).toContain("since its last work_done");
        checkIn(editor, {}, null, ["Renamed a.ts"]);
        expect(prompt()).not.toContain("work_done");
        // closing with edits not recorded says so once; with the record in the same call it does not
        edits();
        expect(store.updateTask({ agentId: editor }, { taskId: id, status: "done" }).work_hint).toContain("add what you changed and how");
        expect(prompt()).not.toContain("work_done");
        store.updateTask({ agentId: editor }, { taskId: id, status: "open" });
        checkIn(editor, { task: id });
        edits();
        expect(store.updateTask({ agentId: editor }, { taskId: id, status: "done", workDone: ["Split a.ts"] }).work_hint).toBeUndefined();
    });

    it("finds tasks by words in their title or record, and pages the board through done ones", () => {
        const ids: number[] = [];
        for(let index = 0; index < BOARD_DONE_TASK_LIMIT + 5; index++) {
            const id = open(`Task ${index}`);
            ids.push(id);
            vi.setSystemTime(NOW + (index + 1) * 1000);
            store.updateTask({ agentId: worker }, { taskId: id, status: "done", workDone: index == 2 ? ["Widened the Handle"] : [] });
        }
        const waiting = open("Not done");
        expect(store.listTasks(master, { query: "HANDLE widened" }).tasks.map((task) => task.id)).toEqual([ids[2]]);
        expect(store.listTasks(master, { query: `#${ids[4]}` }).tasks.map((task) => task.id)).toEqual([ids[4]]);
        expect(store.listTasks(master, { query: "handle nothing" }).tasks).toEqual([]);
        const board = store.boardTasks();
        expect(board).toHaveLength(BOARD_DONE_TASK_LIMIT + 1);
        expect(board[0].id).toBe(waiting);
        expect(store.doneTaskCounts()).toEqual([{ workspace_path: board[0].workspace_path, count: BOARD_DONE_TASK_LIMIT + 5 }]);
        expect(board.at(-1)).toMatchObject({ id: ids[5], work_count: 0 });
        const closedAfter = new Date(NOW + (BOARD_DONE_TASK_LIMIT + 4) * 1000).toISOString();
        expect(store.finishedTasks(closedAfter).map((task) => [task.id, task.closed_at])).toEqual([
            [ids.at(-1), new Date(NOW + (BOARD_DONE_TASK_LIMIT + 5) * 1000).toISOString()],
            [ids.at(-2), closedAfter],
        ]);
        const rest = store.doneTasks({ beforeTaskId: board.at(-1)!.id, limit: 3 });
        expect(rest).toMatchObject({ has_more: true });
        expect(rest.tasks.map((task) => [task.id, task.work_count])).toEqual([[ids[4], 0], [ids[3], 0], [ids[2], 1]]);
        expect(store.doneTasks({ beforeTaskId: ids[2], limit: 3 })).toMatchObject({ has_more: false, tasks: [{ id: ids[1] }, { id: ids[0] }] });
        expect(store.doneTasks({ workspacePaths: [""], limit: 3 }).tasks).toEqual([]);
        expect(store.doneTasks({ workspacePaths: [board[0].workspace_path!], query: "handle", limit: 3 }).tasks.map((task) => task.id)).toEqual([ids[2]]);
    });

    it("adds the work record to a database from before it, keeping every task and entry", async () => {
        const oldDirectory = path.join(directory, "version21");
        fs.mkdirSync(oldDirectory);
        const old = new DatabaseSync(path.join(oldDirectory, "concos.db"));
        for(const step of SCHEMA_STEPS.slice(0, 21)) old.exec(step);
        old.exec("PRAGMA user_version = 21");
        const at = new Date(NOW).toISOString();
        old.prepare("INSERT INTO task (id, room, title, status, created_at, updated_at, closed_at) VALUES (7, 'main', 'Old', 'done', ?, ?, ?)").run(at, at, at);
        old.prepare("INSERT INTO task_entry (task_id, kind, body, agent_name, created_at) VALUES (7, 'instruction', 'Asked', 'Master', ?), (7, 'progress', 'Built', 'Worker', ?)").run(at, at);
        old.close();
        const upgraded = await openDatabase(oldDirectory);
        try {
            const current = new RoomStore(upgraded);
            expect(current.readTask(null, { taskId: 7 })).toMatchObject({
                title: "Old", instructions: [{ text: "Asked" }], progress: [{ text: "Built" }], work_done: [], updated_by: "Worker",
            });
            current.updateTask({ name: "Meru" }, { taskId: 7, workDone: ["Added after"] });
            expect(current.readTask(null, { taskId: 7 }).work_done).toMatchObject([{ by: "Meru", text: "Added after" }]);
            expect(upgraded.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
        }
        finally { upgraded.close(); }
    });

    it("deletes a task with its record: the opener through the tool, the person at the board any", () => {
        const id = open();
        const theirs = open("USB installer", worker);
        checkIn(worker, { task: id }, "Queue sketched");
        // only the session that opened it, in any state
        expect(() => store.deleteTask(worker, id)).toThrow(/task #1 was not opened by you: close it with status done/);
        expect(store.deleteTask(master, id)).toEqual({ deleted: id, title: "Download manager" });
        expect(card(worker)).toEqual({ task: "", task_id: null });
        expect(database.prepare("SELECT COUNT(*) AS count FROM task_entry WHERE task_id = ?").get(id)).toEqual({ count: 0 });
        expect(() => store.readTask(master, { taskId: id })).toThrow(/no task #1/);
        // the board deletes any, and a number is never given twice
        expect(store.deleteTask(null, theirs)).toEqual({ deleted: theirs, title: "USB installer" });
        expect(store.listTasks(master, { includeDone: true }).tasks).toEqual([]);
        expect(open("Next")).toBe(3);
    });
});

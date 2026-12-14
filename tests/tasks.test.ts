import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TASK_DONE_RETENTION_MS, TASK_PROGRESS_KEEP } from "../src/_defs";
import { processHook } from "../src/modules/hooks/handler";
import { describeTasks } from "../src/modules/hooks/notices";
import { openDatabase } from "../src/modules/store/database";
import { RoomStore } from "../src/modules/store/room-store";
import type { CardUpdate } from "../src/modules/store/room-store";

let directory: string;
let other: string;
let database: DatabaseSync;
let store: RoomStore;
let master: string;
let worker: string;
const NOW = Date.parse("2026-11-27T00:00:00.000Z");
const join = (name: string, folder = directory) => store.join({ displayName: name, client: "Codex", workingDirectory: folder, workspaceRoot: null, resumeHandle: null }).agent_id;
const checkIn = (agentId: string, update: CardUpdate, checkpoint: string | null = null) =>
    store.checkIn(agentId, { update, receivedMessageIds: [], checkpoint, cursor: null, expectedRevision: null });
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
afterEach(() => {
    database.close();
    vi.useRealTimers();
    fs.rmSync(directory, { recursive: true, force: true });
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

    it("removes a task a week after it was done, trims old progress, and keeps a project that only a task names", () => {
        const kept = open("Kept");
        const gone = open("Gone");
        for(let index = 0; index < TASK_PROGRESS_KEEP + 5; index++) {
            store.updateTask({ agentId: worker }, { taskId: kept, progress: `step ${index}` });
        }
        store.updateTask({ agentId: master }, { taskId: gone, status: "done" });
        expect(store.cleanUp(NOW + TASK_DONE_RETENTION_MS - 1000).tasks).toBe(0);
        // every card of the project is long gone by then
        const removed = store.cleanUp(NOW + TASK_DONE_RETENTION_MS + 1000);
        expect(removed).toMatchObject({ tasks: 1, agents: 2, workspaces: 0 });
        expect(database.prepare("SELECT id FROM task").all()).toEqual([{ id: kept }]);
        expect(database.prepare("SELECT kind, COUNT(*) AS count FROM task_entry GROUP BY kind ORDER BY kind").all()).toEqual([
            { kind: "instruction", count: 1 }, { kind: "progress", count: TASK_PROGRESS_KEEP },
        ]);
        // a session that comes back to the folder finds the task
        vi.setSystemTime(NOW + TASK_DONE_RETENTION_MS + 2000);
        expect(store.listTasks(join("Back")).tasks.map((task) => task.id)).toEqual([kept]);
        // a number is never given twice
        expect(open("Next", join("Back 2"))).toBe(3);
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

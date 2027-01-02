import { describe, expect, it } from "vitest";
import type { AgentSummary, TaskStatus, TaskSummary, WorkspaceView } from "../src/web/_defs/types";
import { collectUsage, findProjects, keepOrder, orderProjects, parentFolder, pathKey, reasonOf, sharedNames } from "../src/web/components/SettingsDialog/project-order";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.now();

function workspace(workspacePath: string): WorkspaceView {
    return { workspacePath, projectName: workspacePath.split("\\").at(-1) ?? "" };
}

function agent(workspacePath: string, ago: number, more: Partial<AgentSummary> = {}): AgentSummary {
    return { agent_id: "a", name: "a", client: "codex", status: "waiting", workspace_path: workspacePath, updated_at: new Date(NOW - ago).toISOString(), ...more };
}

function task(workspacePath: string, status: TaskStatus): TaskSummary {
    return { id: 1, title: "t", status, workspace_path: workspacePath };
}

describe("the projects in the settings menu", () => {
    const workspaces = ["zoo", "busy", "pair", "tasks", "today", "earlier", "old", "apple"].map((name) => workspace(`D:\\work\\${name}`));
    const usages = collectUsage([
        agent("D:\\work\\pair", DAY),
        agent("D:\\work\\busy", 2 * DAY),
        agent("D:\\work\\busy", 3 * DAY),
        agent("D:\\work\\earlier", 3 * DAY, { ended: true }),
        agent("D:\\work\\today", 2 * HOUR, { ended: true }),
        agent("D:\\work\\old", 8 * DAY, { ended: true }),
        agent("D:\\work\\zoo", HOUR, { human: true }),
    ], [
        task("D:\\work\\tasks", "open"),
        task("D:\\work\\tasks", "waiting"),
        task("D:\\work\\apple", "done"),
    ], NOW);

    it("puts live agents first, then the last ones there, then open tasks, and the rest by name", () => {
        const { recent, rest } = keepOrder(orderProjects(workspaces, usages, "recent"), workspaces);
        expect(recent.map((item) => item.projectName)).toEqual(["busy", "pair", "today", "earlier", "tasks"]);
        expect(rest.map((item) => item.projectName)).toEqual(["apple", "old", "zoo"]);
    });

    it("is one list by name", () => {
        const { recent, rest } = keepOrder(orderProjects(workspaces, usages, "name"), workspaces);
        expect(recent).toEqual([]);
        expect(rest.map((item) => item.projectName)).toEqual(["apple", "busy", "earlier", "old", "pair", "tasks", "today", "zoo"]);
    });

    it("says why a project is a recent one", () => {
        const reason = (name: string) => reasonOf(usages.get(pathKey(`D:\\work\\${name}`)));
        expect(reason("busy")).toEqual({ text: "2명", sentence: "지금 에이전트 2명이 있습니다" });
        expect(reason("today")).toEqual({ text: "2시간 전", sentence: "마지막 에이전트가 2시간 전에 있었습니다" });
        expect(reason("tasks")).toEqual({ text: "작업 2", sentence: "끝나지 않은 작업이 2개 있습니다" });
        expect(reason("old")).toBeNull();
        expect(reason("apple")).toBeNull();
    });

    it("tells projects apart by their path, in any spelling of it", () => {
        const pair = [workspace("D:\\b\\app"), workspace("D:\\a\\app")];
        const usage = collectUsage([agent("d:/b/app/", 0)], [], NOW);
        expect(orderProjects(pair, usage, "recent")).toEqual({ recent: ["D:\\b\\app"], rest: ["D:\\a\\app"] });
        expect(orderProjects(pair, usage, "name").rest).toEqual(["D:\\a\\app", "D:\\b\\app"]);
        expect(pathKey("/home/App")).not.toBe(pathKey("/home/app"));
        expect([...sharedNames([...pair, workspace("D:\\a\\other")])]).toEqual(["app"]);
        expect(parentFolder("D:\\b\\app")).toBe("b");
    });

    it("keeps the order while the window is open, with a new project at the end", () => {
        const order = orderProjects(workspaces, usages, "recent");
        const later = [workspace("D:\\work\\aaa"), ...workspaces.filter((item) => item.projectName !== "pair")];
        const { recent, rest } = keepOrder(order, later);
        expect(recent.map((item) => item.projectName)).toEqual(["busy", "today", "earlier", "tasks"]);
        expect(rest.map((item) => item.projectName)).toEqual(["apple", "old", "zoo", "aaa"]);
    });

    it("finds by name and by path", () => {
        expect(findProjects(workspaces, " ZO ").map((item) => item.projectName)).toEqual(["zoo"]);
        expect(findProjects(workspaces, "d:\\work")).toHaveLength(workspaces.length);
        expect(findProjects(workspaces, "nothing")).toEqual([]);
    });
});

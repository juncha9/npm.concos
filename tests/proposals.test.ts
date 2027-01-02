import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { collectPage } from "../src/modules/proposals/collect";
import { ProposalStore } from "../src/modules/proposals/proposal-store";
import type { DecisionInput } from "../src/modules/proposals/proposal-store";
import { startServerDaemon } from "../src/modules/server/daemon";
import type { ServerDaemon } from "../src/modules/server/daemon";
import { requestOnce } from "../src/modules/server/lifecycle";
import { saveSettings } from "../src/modules/server/settings";
import { openDatabase } from "../src/modules/store/database";
import { RoomStore } from "../src/modules/store/room-store";
import { withDocumentStyles } from "../src/modules/web/document-styles";
import { removeDirectory } from "./remove-directory";

let directory: string;
let project: string;
let page: string;
let dataDirectory: string;
let database: DatabaseSync;
let rooms: RoomStore;
let proposals: ProposalStore;
let designer: string;
let person: string;

const MENU: DecisionInput = { title: "Menu place", choices: ["Left", "Right"], recommended: "Left", anchor: "#menu" };
const COLOR: DecisionInput = { title: "Color", reason: "Shown everywhere.", choices: ["Blue", "Green"] };

const join = (name: string, folder = project) => rooms.join({ displayName: name, client: "Codex", workingDirectory: folder, workspaceRoot: null, resumeHandle: null }).agent_id;
const write = (name: string, content: string | Buffer) => {
    const target = path.join(project, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    return target;
};
const copies = () => {
    const root = path.join(dataDirectory, "proposals", "files");
    return fs.existsSync(root) ? fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length : 0;
};
const decisionId = (id: number, title: string) => proposals.read(id).versions[0].decisions.find((decision) => decision.title == title)!.id;
const choose = (id: number, title: string, choice: number | null, comment = "") =>
    proposals.answer(person, id, [{ decisionId: decisionId(id, title), choice, comment }]);
const inboxOf = (agentId: string) => rooms.readMessages(agentId, { messageIds: null, limit: null });

beforeEach(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "concos-proposals-"));
    project = path.join(directory, "project");
    dataDirectory = path.join(directory, "data");
    page = write("mock/index.html", `<link rel="stylesheet" href="look.css"><h2 id="menu">Menu</h2><img src="../shots/a%20b.png?v=1"><script>show("late.png")</script>`);
    write("mock/look.css", `@font-face{src:url("font.woff2")} body{background:url(bg.svg)}`);
    write("mock/font.woff2", "font");
    write("mock/bg.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>");
    write("mock/late.png", "late");
    write("mock/part.html", "<p>Part</p>");
    write("shots/a b.png", "image");
    database = await openDatabase(dataDirectory);
    rooms = new RoomStore(database);
    proposals = new ProposalStore(database, rooms, dataDirectory);
    designer = join("Designer");
    person = join("Person", path.join(project, "mock"));
});
afterEach(async () => {
    database.close();
    await removeDirectory(directory);
});

describe("collecting a page", () => {
    it("takes the files the page, its styles and its scripts name", () => {
        const collected = collectPage(page);
        expect(collected.page).toBe("mock/index.html");
        expect(collected.files.map((file) => file.path).sort()).toEqual(["mock/bg.svg", "mock/font.woff2", "mock/index.html", "mock/late.png", "mock/look.css", "shots/a b.png"]);
        expect(collected.missing).toEqual([]);
    });

    it("leaves out what lies further away, other kinds of file and other hosts, and says so", () => {
        fs.writeFileSync(path.join(directory, "outside.png"), "x");
        write("mock/.env", "KEY=1");
        write("mock/index.html", `<img src="../../outside.png"><img src=".env"><img src="gone.png"><img src="data:image/png;base64,AA"><script src="https://cdn.example.com/x.js"></script>`);
        const collected = collectPage(page);
        expect(collected.files.map((file) => file.path)).toEqual(["mock/index.html"]);
        expect(collected.missing.sort()).toEqual(["../../outside.png", ".env", "gone.png"]);
        expect(collected.external).toEqual(["https://cdn.example.com/x.js"]);
    });

    it("takes the images whose names a script puts together", () => {
        for(const name of ["shots/k01.webp", "shots/k02.webp", "shots/ko/one.png", "shots/k.txt", "shots/other.webp", "thumbs/a.png", "faces/b.png", "alone.gif"]) {
            write(`mock/${name}`, name);
        }
        write("mock/index.html", `<button data-full="faces/b.png">Open</button><script>
            const FOLDER = "thumbs";
            show('shots/k' + two(number) + '.webp');
            show(\`\${FOLDER}/\${name}.png\`);
            show(name + ".gif");
        </script>`);
        const collected = collectPage(page);
        expect(collected.files.map((file) => file.path).sort()).toEqual([
            "mock/alone.gif", "mock/faces/b.png", "mock/index.html", "mock/late.png",
            "mock/shots/k01.webp", "mock/shots/k02.webp", "mock/shots/ko/one.png", "mock/thumbs/a.png",
        ]);
        expect(collected.missing).toEqual([]);
    });

    it("tells of names put together that lead to no image, and takes none from further away", () => {
        fs.mkdirSync(path.join(directory, "far"));
        fs.writeFileSync(path.join(directory, "far", "k1.webp"), "x");
        write("mock/index.html", `<script>show('gone/k' + number + '.webp'); show('../../far/k' + number + '.webp'); load('text/html');</script>`);
        const collected = collectPage(page);
        expect(collected.files.map((file) => file.path)).toEqual(["mock/index.html"]);
        expect(collected.missing.sort()).toEqual(["*.webp", "../../far/k*.webp", "gone/k*.webp"]);
    });

    it("leaves guessed images out rather than refuse a page over the limit", () => {
        write("mock/index.html", `<script>show('shots/' + name + '.png')</script>`);
        write("mock/shots/huge.png", "x");
        fs.truncateSync(path.join(project, "mock", "shots", "huge.png"), 65 * 1024 * 1024);
        const collected = collectPage(page);
        expect(collected.files.map((file) => file.path)).toEqual(["mock/index.html", "mock/late.png"]);
        expect(collected.missing[0]).toContain("shots/*.png (too many");
        expect(() => collectPage(page, ["shots"])).toThrow(/more than 64 MB/);
    });

    it("refuses a page that is not an HTML file named by its full path", () => {
        expect(() => collectPage("mock/index.html")).toThrow(/absolute path/);
        expect(() => collectPage(path.join(project, "none.html"))).toThrow(/no file at/);
        expect(() => collectPage(path.join(project, "mock", "look.css"))).toThrow(/must be an HTML file/);
    });
});

describe("proposals", () => {
    it("shows the page as it was posted, whatever happens to the file afterwards", () => {
        const posted = proposals.post(designer, { title: "Settings", page, decisions: [MENU] });
        expect(posted).toMatchObject({ proposal: 1, version: 1, waiting_for: 1, files: 6 });
        fs.rmSync(path.dirname(page), { recursive: true });
        const version = proposals.read(1).versions[0];
        expect(version.decisions[0]).toMatchObject({ anchor: "menu", recommended: 0, answer: null });
        expect(proposals.pageFile(version.id, "mock/index.html")!.read()!.toString()).toContain("Menu");
        expect(proposals.pageFile(version.id, "mock/../mock/index.html")).toBeNull();
    });

    it("sends each answer on its own, as it is given", () => {
        proposals.post(designer, { title: "Settings", page, decisions: [MENU, COLOR] });
        expect(choose(1, "Menu place", 1, "Closer to the thumb").to).toBe("Designer");
        expect(proposals.read(1)).toMatchObject({ state: "pending", pending: 1, decided: 1 });
        const first = inboxOf(designer).messages.map((message) => message.text);
        expect(first).toHaveLength(1);
        expect(first[0]).toContain("1. Menu place: Right");
        expect(first[0]).toContain("의견: Closer to the thumb");
        expect(first[0]).toContain("아직 답하지 않은 것이 1개 있습니다");
        expect(first[0]).toContain("실서버 배포");
        expect(first[0]).not.toContain("Color");

        choose(1, "Color", 0);
        expect(proposals.read(1)).toMatchObject({ state: "decided", chosen: ["Right", "Blue"] });
        expect(proposals.list(designer, false).proposals).toEqual([]);
        expect(proposals.list(designer, true).proposals).toHaveLength(1);
    });

    it("sends several answers as one message and names a changed one", () => {
        proposals.post(designer, { title: "Settings", page, decisions: [MENU, COLOR] });
        proposals.answer(person, 1, [
            { decisionId: decisionId(1, "Menu place"), choice: 0, comment: "" },
            { decisionId: decisionId(1, "Color"), choice: null, comment: "Softer" },
        ]);
        const { messages } = inboxOf(designer);
        expect(messages).toHaveLength(1);
        rooms.markDelivered(designer, [messages[0].id]);
        expect(proposals.read(1)).toMatchObject({ state: "revising", pending: 0, opinions: 1 });
        choose(1, "Menu place", 1);
        expect(inboxOf(designer).messages.some((message) => message.text.includes("앞서 고른 'Left'에서 바꿈"))).toBe(true);
    });

    it("joins an answer to the message before while the poster has not been given that one", () => {
        proposals.post(designer, { title: "Settings", page, decisions: [MENU, COLOR] });
        choose(1, "Menu place", 0);
        choose(1, "Color", 1);
        choose(1, "Menu place", 1);
        const [only, ...more] = inboxOf(designer).messages;
        expect(more).toEqual([]);
        expect(only.text).toContain("1. Menu place: Right\n2. Color: Green\n정할 것에 모두 답했습니다.");
        // it never saw Left
        expect(only.text).not.toContain("앞서");

        rooms.markDelivered(designer, [only.id]);
        choose(1, "Menu place", null, "Neither fits");
        const next = inboxOf(designer).messages.find((message) => message.id != only.id)!;
        expect(next.text).toContain("고르지 않고 의견만 남겼습니다. 의견을 반영한 새 버전을 올려 주세요. (앞서 고른 'Right' 선택은 해제함)\n   의견: Neither fits");
        expect(next.text).not.toContain("Color");
    });

    it("refuses an answer that says nothing or points at nothing, and stores none of its call", () => {
        proposals.post(designer, { title: "Settings", page, decisions: [MENU] });
        expect(() => proposals.answer(person, 1, [])).toThrow(/no answer given/);
        expect(() => choose(1, "Menu place", null, "  ")).toThrow(/needs a choice or an opinion/);
        expect(() => choose(1, "Menu place", 5)).toThrow(/no such choice/);
        const known = decisionId(1, "Menu place");
        expect(() => proposals.answer(person, 1, [{ decisionId: known, choice: 0, comment: "" }, { decisionId: 999, choice: 0, comment: "" }])).toThrow(/not in the newest version/);
        expect(proposals.read(1).pending).toBe(1);
        expect(inboxOf(designer).messages).toEqual([]);
    });

    it("keeps a choice whose question stayed the same and shows the earlier opinion on one that changed", () => {
        proposals.post(designer, { title: "Settings", page, decisions: [MENU, COLOR] });
        const old = decisionId(1, "Color");
        choose(1, "Menu place", 1);
        choose(1, "Color", null, "Softer");
        const later = join("Second designer");
        const updated = proposals.update(later, { id: 1, decisions: [MENU, { ...COLOR, choices: ["Pale blue", "Pale green"] }] });
        expect(updated).toMatchObject({ version: 2, waiting_for: 1, carried: ["Menu place"] });
        const [menu, color] = proposals.read(1).versions[0].decisions;
        expect(menu.answer).toMatchObject({ choice: 1 });
        expect(color).toMatchObject({ answer: null, earlier: { version: 1, choice: null, comment: "Softer" } });
        expect(() => proposals.answer(person, 1, [{ decisionId: old, choice: 0, comment: "" }])).toThrow(/not in the newest version/);
        // who posts the version gets its answers
        expect(choose(1, "Color", 0).to).toBe("Second designer");
        expect(inboxOf(later).messages).toHaveLength(1);
    });

    it("keeps one copy of a file for its versions and removes it with the last of them", () => {
        proposals.post(designer, { title: "Settings", page, decisions: [MENU] });
        expect(copies()).toBe(6);
        proposals.update(designer, { id: 1 });
        proposals.post(designer, { title: "Same page", page, decisions: [MENU] });
        expect(copies()).toBe(6);
        expect(() => proposals.delete(join("Other"), 1)).toThrow(/not posted by you/);
        expect(proposals.delete(designer, 1)).toEqual({ deleted: 1, title: "Settings" });
        expect(copies()).toBe(6);
        proposals.delete(null, 2);
        expect(copies()).toBe(0);
        expect(() => proposals.read(1)).toThrow(/no proposal #1/);
    });

    it("wakes an agent that only questions wake", () => {
        proposals.post(designer, { title: "Settings", page, decisions: [MENU] });
        rooms.sendMessage(person, { to: designer, kind: "note", text: "plain note", replyTo: null, requestId: null });
        expect(rooms.hookNotices(designer)).toEqual([]);
        choose(1, "Menu place", 0);
        expect(rooms.hookNotices(designer)).toHaveLength(1);
    });

    it("stores the answer when the poster has left", () => {
        proposals.post(designer, { title: "Settings", page, decisions: [MENU] });
        rooms.leave(designer, { summary: null, nextStep: null, checkpoint: null });
        expect(choose(1, "Menu place", 0).delivery).toBe("session_closed");
        expect(proposals.read(1).state).toBe("decided");
    });

    it("refuses decisions the user could not tell apart", () => {
        const post = (decisions: DecisionInput[]) => () => proposals.post(designer, { title: "Settings", page, decisions });
        expect(post([MENU, MENU])).toThrow(/same title/);
        expect(post([{ ...MENU, choices: ["Left", "Left"] }])).toThrow(/same choice twice/);
        expect(post([{ ...MENU, recommended: "Top" }])).toThrow(/one of its choices/);
        expect(copies()).toBe(0);
    });
});

describe("explanations", () => {
    const explain = () => proposals.post(designer, { title: "Why it is slow", page });
    const newestId = () => proposals.read(1).versions[0].id;

    it("stays unread until its newest version is confirmed", () => {
        expect(explain()).toMatchObject({ proposal: 1, waiting_for: 0, answers: expect.stringContaining("explanation") });
        expect(proposals.read(1)).toMatchObject({ kind: "explanation", state: "unread", questions: [] });
        const first = newestId();
        proposals.confirmRead(1, first);
        expect(proposals.read(1).state).toBe("read");
        expect(proposals.list(designer, false).proposals).toEqual([]);
        expect(proposals.listForBoard()).toMatchObject({ proposals: [{ id: 1, state: "read" }], decided_count: 1 });

        proposals.update(designer, { id: 1 });
        expect(proposals.read(1).state).toBe("unread");
        expect(() => proposals.confirmRead(1, first)).toThrow(/not the newest/);
    });

    it("brings a question to the poster and its answer back under it", () => {
        explain();
        expect(proposals.ask(person, 1, " Which part? ").to).toBe("Designer");
        const [message] = inboxOf(designer).messages;
        expect(message.text).toContain("질문 1: Which part?");
        expect(message.text).toContain("id 1, question 1");
        expect(rooms.hookNotices(designer)).toHaveLength(1);
        expect(proposals.listForBoard().proposals[0]).toMatchObject({ state: "asked", questions: 1, unanswered: 1 });

        // confirmed before the answer came: the answer makes it something to read again
        proposals.confirmRead(1, newestId());
        const readAt = Date.now();
        while(Date.now() <= readAt) { /* the next millisecond */ }
        expect(proposals.reply(designer, 1, 1, "The second one.")).toEqual({ proposal: 1, question: 1, answered: true });
        expect(proposals.read(1)).toMatchObject({
            state: "unread", unanswered: 0, new_answers: 1,
            questions: [{ number: 1, version: 1, body: "Which part?", answer: { text: "The second one.", by: "Designer" } }],
        });
        // a new version leaves nothing unseen but itself
        while(Date.now() <= Date.parse(proposals.read(1).updated_at)) { /* the next millisecond */ }
        proposals.update(designer, { id: 1 });
        expect(proposals.read(1)).toMatchObject({ state: "unread", new_answers: 0 });
        expect(() => proposals.reply(designer, 1, 2, "x")).toThrow(/no question 2/);
        expect(() => proposals.ask(person, 1, " ")).toThrow(/needs text/);
    });

    it("waits for an answer only about the version on top", () => {
        explain();
        proposals.ask(person, 1, "Which part?");
        expect(proposals.read(1).state).toBe("asked");
        expect(proposals.list(designer, false).proposals).toMatchObject([{ state: "asked" }]);
        // changed without a reply: the new version is there to read
        proposals.update(designer, { id: 1 });
        expect(proposals.read(1)).toMatchObject({ state: "unread", unanswered: 1 });
    });

    it("takes a question beside a mockup without counting it as an answer", () => {
        const later = (than: string) => {
            while(Date.now() <= Date.parse(than)) { /* the next millisecond */ }
        };
        proposals.post(designer, { title: "Settings", page, decisions: [MENU] });
        expect(proposals.ask(person, 1, "Can the menu fold?").to).toBe("Designer");
        const [message] = inboxOf(designer).messages;
        expect(message.text).toContain("시안 #1 「Settings」 버전 1");
        expect(message.text).toContain("질문 1: Can the menu fold?");
        expect(message.text).toContain("정할 것에 대한 답은 아니며");
        expect(message.text).toContain("따로 승인받아야 합니다");
        expect(proposals.read(1)).toMatchObject({ state: "pending", pending: 1, unanswered: 1, new_answers: 0 });

        // decided, it is past for the user and still holds a question for the agent
        choose(1, "Menu place", 0);
        expect(proposals.listForBoard()).toMatchObject({ proposals: [{ state: "decided" }], decided_count: 1 });
        expect(proposals.list(designer, false).proposals).toMatchObject([{ id: 1, unanswered: 1 }]);

        // the answer brings it back until the user has had it on screen, also over a new version
        proposals.reply(designer, 1, 1, "Yes, at the edge.");
        later(proposals.read(1).updated_at);
        proposals.update(designer, { id: 1 });
        expect(proposals.read(1)).toMatchObject({ state: "decided", version: 2, new_answers: 1 });
        expect(proposals.listForBoard()).toMatchObject({ proposals: [{ id: 1 }], decided_count: 0 });
        const changed = proposals.read(1).updated_at;
        later(changed);
        proposals.confirmRead(1, newestId());
        expect(proposals.read(1)).toMatchObject({ new_answers: 0, updated_at: changed });
        expect(proposals.listForBoard().decided_count).toBe(1);
        expect(proposals.list(designer, false).proposals).toEqual([]);
    });

    it("gives the document look only to a page without styles of its own", () => {
        const styled = withDocumentStyles("<!DOCTYPE html><h1>Why</h1><p>Because.</p>")!;
        expect(styled).toContain("/proposals/document.css");
        expect(styled.match(/<!doctype/gi)).toHaveLength(1);
        expect(styled).toContain("<h1>Why</h1><p>Because.</p>");
        // a picture's own styles are not the page's
        expect(withDocumentStyles(`<p>x</p><img alt="a > b" src="a.png" style="width:100%">`)).toContain("document.css");
        expect(withDocumentStyles(`<p>x</p><svg style="width:100%"><style>.a{fill:red}</style><g style="opacity:1"/></svg>`)).toContain("document.css");
        expect(withDocumentStyles(`<svg></svg><p style="color:red">x</p><svg></svg>`)).toBeNull();
        expect(withDocumentStyles(styled)).toBeNull();
        expect(withDocumentStyles("<style>p{color:red}</style><p>x</p>")).toBeNull();
        expect(withDocumentStyles("<p style='color:red'>x</p>")).toBeNull();
        expect(withDocumentStyles(fs.readFileSync(page, "utf8"))).toBeNull();
    });
});

describe("proposal pages in the console", () => {
    let daemon: ServerDaemon | null = null;
    afterEach(async () => {
        await daemon?.close();
        daemon = null;
    });

    it("opens a page only by its key, without the console's origin, and takes answers from the console", async () => {
        saveSettings(dataDirectory, { webUi: { enabled: true, port: 0 } });
        daemon = await startServerDaemon({ dataDirectory });
        proposals.post(designer, { title: "Settings", page, decisions: [MENU] });
        const issued = await requestOnce<{ url: string }>("web.issue_ticket", undefined, { dataDirectory });
        const base = new URL(issued.url).origin;
        const signedIn = await fetch(issued.url, { redirect: "manual" });
        const headers = { Cookie: signedIn.headers.get("set-cookie")!.split(";")[0], Origin: base, "X-Concos-UI": "1", "Content-Type": "application/json" };

        expect((await fetch(`${base}/api/proposals/1`)).status).toBe(401);
        expect(await (await fetch(`${base}/api/proposals`, { headers })).json()).toMatchObject({ proposals: [{ id: 1, state: "pending" }], decided_count: 0 });
        const detail = await (await fetch(`${base}/api/proposals/1`, { headers })).json() as { versions: { id: number; url: string; decisions: { id: number }[] }[] };
        const address = `${base}${detail.versions[0].url}`;

        // the sandboxed page sends no cookie
        const shown = await fetch(address);
        expect(shown.status).toBe(200);
        expect(shown.headers.get("content-security-policy")).toContain("sandbox allow-scripts;");
        expect(shown.headers.get("content-security-policy")).not.toContain("allow-same-origin");
        expect(shown.headers.get("x-frame-options")).toBe("SAMEORIGIN");
        // served with the script that marks a place the console asks for; the copy stays as posted
        const posted = fs.readFileSync(page, "utf8");
        const sent = await shown.text();
        expect(sent.startsWith(posted)).toBe(true);
        expect(sent.slice(posted.length)).toMatch(/^<script>[^]*concosShow[^]*<\/script>$/);
        expect((await fetch(address, { headers: { "If-None-Match": shown.headers.get("etag")! } })).status).toBe(304);
        expect(proposals.pageFile(detail.versions[0].id, "mock/index.html")!.read()!.toString()).toBe(posted);
        expect((await fetch(new URL("../shots/a%20b.png", address))).headers.get("content-type")).toBe("image/png");
        expect((await fetch(new URL("other.png", address))).status).toBe(404);
        const [, , version, key] = new URL(address).pathname.split("/");
        const wrongKey = `${key[0] == "A" ? "B" : "A"}${key.slice(1)}`;
        expect((await fetch(address.replace(key, wrongKey))).status).toBe(404);
        expect((await fetch(address.replace(`/${version}/`, `/${Number(version) + 1}/`))).status).toBe(404);

        // the console asks with HEAD, and tells an address that is wrong from a copy that is gone
        expect((await fetch(address, { method: "HEAD" })).status).toBe(200);
        expect((await fetch(address.replace(key, wrongKey), { method: "HEAD" })).status).toBe(404);
        const copies = path.join(dataDirectory, "proposals", "files");
        fs.renameSync(copies, `${copies}-away`);
        expect((await fetch(address, { method: "HEAD" })).status).toBe(410);
        fs.renameSync(`${copies}-away`, copies);

        const answer = (answers: unknown, extra: Record<string, string> = {}) =>
            fetch(`${base}/api/proposals/1/answers`, { method: "POST", headers: { ...headers, ...extra }, body: JSON.stringify({ answers }) });
        const good = [{ decisionId: detail.versions[0].decisions[0].id, choice: 1, comment: "" }];
        expect((await answer(good, { Origin: "null" })).status).toBe(403);
        expect((await answer([{ decisionId: "x" }])).status).toBe(400);
        const answered = await answer(good);
        expect(answered.status).toBe(200);
        expect(await answered.json()).toMatchObject({ to: "Designer", proposal: { state: "decided", chosen: ["Right"] } });

        // the document look and its typeface open without a key, and nothing else does
        const look = await fetch(`${base}/proposals/document.css`);
        expect(look.headers.get("content-type")).toContain("text/css");
        const font = /url\((\/proposals\/fonts\/[^)]+)\)/.exec(await look.text())![1];
        expect((await fetch(`${base}${font}`)).headers.get("content-type")).toBe("font/woff2");
        expect((await fetch(`${base}/proposals/fonts/app.js`)).status).toBe(404);

        proposals.post(designer, { title: "Why", page });
        const send = (route: string, body: unknown) => fetch(`${base}/api/proposals/2/${route}`, { method: "POST", headers, body: JSON.stringify(body) });
        expect((await send("questions", {})).status).toBe(400);
        const asked = await (await send("questions", { question: "Which part?" })).json() as { proposal: { versions: { id: number; url: string }[] } };
        expect(asked).toMatchObject({ to: "Designer", proposal: { questions: [{ number: 1, answer: null }] } });
        expect(asked.proposal.versions[0].url).toMatch(/^\/proposals\//);
        expect(await (await send("read", { versionId: asked.proposal.versions[0].id })).json()).toMatchObject({ state: "read" });

        // the page has no origin to name as an ancestor, so what it frames must not ask for one
        fs.appendFileSync(page, `<iframe src="part.html"></iframe>`);
        proposals.update(designer, { id: 1 });
        const next = await (await fetch(`${base}/api/proposals/1`, { headers })).json() as typeof detail;
        const framed = await fetch(new URL("part.html", `${base}${next.versions[0].url}`));
        expect(shown.headers.get("content-security-policy")).toContain(`frame-ancestors ${base}`);
        expect(framed.status).toBe(200);
        expect(await framed.text()).toBe("<p>Part</p>");
        expect(framed.headers.get("content-security-policy")).toContain("sandbox allow-scripts;");
        expect(framed.headers.get("content-security-policy")).not.toContain("frame-ancestors");
        expect(framed.headers.get("x-frame-options")).toBeNull();

        // a text to decide on gets the document look as it is served; the copy stays as posted
        const plain = write("mock/plain.html", "<h1>Why</h1><p>Because.</p>");
        proposals.post(designer, { title: "A text to decide on", page: plain, decisions: [MENU] });
        const text = await (await fetch(`${base}/api/proposals/3`, { headers })).json() as typeof detail & { versions: { id: number }[] };
        const served = await fetch(`${base}${text.versions[0].url}`);
        expect(await served.text()).toContain("/proposals/document.css");
        expect((await fetch(served.url, { headers: { "If-None-Match": served.headers.get("etag")! } })).status).toBe(304);
        expect(proposals.pageFile(text.versions[0].id, "mock/plain.html")!.read()!.toString()).toBe("<h1>Why</h1><p>Because.</p>");

        expect((await fetch(`${base}/api/proposals/1`, { method: "DELETE", headers })).status).toBe(200);
        expect((await fetch(address)).status).toBe(404);
    });
});

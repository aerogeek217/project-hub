import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { discoverySession } from "../apps/desktop/discovery";
import { projectsDesk } from "../apps/desktop/projects";
import type { ChosenFolder, ProjectsResult } from "../packages/contracts/projects";
import { projectsResult } from "../packages/contracts/projects";
import { list } from "../packages/core";
import type { AgentRow } from "../packages/core/agentsPage";
import { classify } from "../packages/core/discovery";
import {
  folderIs,
  hadFolder,
  heldWords,
  signalsIn,
  swapLabels,
} from "../packages/core/projectFolder";
import { backWords, hadWords, leavesBehind, removalWords } from "../packages/core/projectRemoval";
import { stillUsed } from "../packages/core/removedUses";
import { workspace } from "../packages/core/work";
import { scan } from "../packages/platform/discovery";
import { openCatalog } from "../packages/sqlite";

/*
 * A project that starts from a folder the owner chose, and the ones they removed, as the window
 * asks for them (B145, ADR 0072). Every folder is a made-up one in the system's temporary folder.
 */

const uuid = () => crypto.randomUUID();
const git = (path: string) => {
  for (const name of ["objects", "refs"]) mkdirSync(join(path, ".git", name), { recursive: true });
  writeFileSync(join(path, ".git", "HEAD"), "ref: refs/heads/main");
};
/** The worker's part, in this process. */
const inspect = async (task: {
  kind: string;
  root?: string;
  linked?: Set<string>;
  ignored?: Set<string>;
  depth?: number;
}) => scan(task.root ?? "", [], task.linked, task.ignored, task.depth);
async function bench() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "hub-projects-")));
  const store = await openCatalog(":memory:");
  const changed: [string, boolean][] = [];
  let next: string | undefined;
  const desk = projectsDesk({
    store,
    inspect: inspect as never,
    changed: (id, away) => changed.push([id, away]),
  });
  const ask = async (input: unknown): Promise<ProjectsResult> => {
    const reply = await desk.answer(input, { authorize() {}, choose: async () => next });
    // The page checks it like this, so nothing else can be in it.
    expect(projectsResult.parse(reply)).toEqual(reply);
    return reply;
  };
  const folder = (name: string, ...files: string[]) => {
    const path = join(dir, name);
    mkdirSync(path, { recursive: true });
    for (const file of files) {
      mkdirSync(join(path, file, ".."), { recursive: true });
      writeFileSync(join(path, file), "made up");
    }
    return path;
  };
  const choose = async (path: string | undefined) => {
    next = path;
    return ask({ type: "folder" });
  };
  const chosen = async (path: string): Promise<ChosenFolder> => {
    const reply = await choose(path);
    if (reply.type !== "folder") throw Error(JSON.stringify(reply));
    return reply.folder;
  };
  const start = (folder: string, title: string, requestId = uuid()) =>
    ask({
      ...{ type: "start", folder },
      change: { version: 2, requestId, expectedRevision: 0, fields: { title, key: undefined } },
    });
  const made = async (folder: string, title: string) => {
    const reply = await start(folder, title);
    if (reply.type !== "started" || !reply.result.ok) throw Error(JSON.stringify(reply));
    return reply.result.project;
  };
  const end = () => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  };
  return { dir, store, desk, changed, ask, folder, choose, chosen, start, made, end };
}
/** Everything in a folder, with when each was written, to see that nothing touched it. */
const listing = (path: string) =>
  readdirSync(path, { recursive: true, encoding: "utf8" })
    .sort()
    .map((name) => [name, statSync(join(path, name)).mtimeMs, statSync(join(path, name)).size]);

test("a project starts from a folder with what Hub recognises in it, and the files stay (B145)", async () => {
  const b = await bench();
  try {
    const path = b.folder("Garden light", "light.ino", "README.md", "case/lid.stl");
    git(path);
    const before = listing(path);
    const found = await b.chosen(path);
    expect(found).toMatchObject({ path, title: "Garden light", holders: [] });
    expect([...found.signals].sort()).toEqual(["Arduino", "Git", "Readme"]);
    expect(classify(found.signals)).toBe("Electronics");
    // Nothing is saved before the owner says so.
    expect(b.store.all()).toEqual([]);
    const p = await b.made(found.id, "Light for the garden");
    expect(p).toMatchObject({
      title: "Light for the garden",
      locations: [{ path, kind: "git", id: found.id }],
      revision: 2,
    });
    expect(listing(path)).toEqual(before);
    // It is found by its folder from then on, and the search counts it as one that is in Hub.
    expect((await b.chosen(path)).holders).toEqual([{ id: p.id, title: p.title }]);
    expect(b.changed).toEqual([]);
  } finally {
    b.end();
  }
});

test("the folder is the project whatever is in it: nothing, or several projects (B145)", async () => {
  const b = await bench();
  try {
    const empty = await b.chosen(b.folder("Someday"));
    expect(empty).toMatchObject({ title: "Someday", signals: [] });
    expect((await b.made(empty.id, "Someday")).locations).toHaveLength(1);
    const many = b.folder(
      "Synth",
      "firmware/main.ino",
      "board/synth.kicad_pro",
      "site/package.json",
    );
    const found = await b.chosen(many);
    // Its own files say nothing, so what is in its folders does.
    expect([...found.signals].sort()).toEqual(["Arduino", "JavaScript", "KiCad", "PCB"]);
    expect((await b.made(found.id, "Synth")).locations.map(({ path }) => path)).toEqual([many]);
    expect(b.store.all()).toHaveLength(2);
    // One that belongs to a project already can have others in it and around it, as in the search.
    const inside = await b.chosen(join(many, "firmware"));
    expect(inside.holders).toEqual([]);
    expect((await b.chosen(b.dir)).holders).toEqual([]);
    // Its own files count for more than those further in, and photos or a readme for less.
    const [arduino, photos, js] = [["Arduino"], ["Photos"], ["JavaScript"]].map((signals) => ({
      signals: signals as ChosenFolder["signals"],
    })) as [ChosenFolder, ChosenFolder, ChosenFolder];
    expect(signalsIn([arduino, js])).toEqual(["Arduino"]);
    expect(signalsIn([photos, js])).toEqual(["Photos", "JavaScript"]);
    expect(signalsIn([])).toEqual([]);
  } finally {
    b.end();
  }
});

test("a folder that can't be used is said to be so, and nothing is saved (B145)", async () => {
  const b = await bench();
  try {
    expect(await b.choose(undefined)).toEqual({ type: "cancelled" });
    const real = b.folder("Real", "a.py");
    // Hub follows no symbolic link, here as anywhere.
    symlinkSync(real, join(b.dir, "Link"), "junction");
    expect(await b.choose(join(b.dir, "Link"))).toEqual({ type: "problem", problem: "unsafe" });
    expect(await b.choose(join(b.dir, "Nowhere"))).toMatchObject({
      type: "problem",
      problem: "missing",
    });
    writeFileSync(join(b.dir, "file.txt"), "x");
    expect(await b.choose(join(b.dir, "file.txt"))).toMatchObject({ type: "problem" });
    // Gone between the choice and Create project, and another one in its place.
    const found = await b.chosen(real);
    renameSync(real, join(b.dir, "Moved"));
    expect(await b.start(found.id, "Real")).toEqual({ type: "problem", problem: "missing" });
    b.folder("Real", "b.py");
    expect(await b.start(found.id, "Real")).toEqual({ type: "problem", problem: "changed" });
    // The page can't name a folder that Hub didn't just read, or give a path.
    expect(await b.start(uuid(), "Real")).toEqual({ type: "problem", problem: "changed" });
    await expect(b.ask({ type: "folder", path: b.dir })).rejects.toThrow();
    await expect(b.start(b.dir, "Real")).rejects.toThrow();
    const edit = { version: 2, requestId: uuid(), id: uuid(), expectedRevision: 1, fields: {} };
    await expect(b.ask({ type: "start", folder: found.id, change: edit })).rejects.toThrow();
    expect(b.store.all()).toEqual([]);
    // One that Hub can't look into in time is still the owner's folder.
    const slow = projectsDesk({ store: b.store, inspect: () => Promise.reject(Error("Timeout")) });
    const reply = await slow.answer(
      { type: "folder" },
      { authorize() {}, choose: async () => join(b.dir, "Moved") },
    );
    expect(reply).toMatchObject({ type: "folder", folder: { title: "Moved", signals: [] } });
  } finally {
    b.end();
  }
});

test("Hub says who has the folder, also when that changes before it is saved (B145)", async () => {
  const b = await bench();
  try {
    const path = b.folder("Radio", "main.py");
    const first = await b.chosen(path);
    const requestId = uuid();
    const sent = await b.start(first.id, "Radio", requestId);
    // The same request again gives the same project, and no second one.
    expect(await b.start(first.id, "Radio", requestId)).toEqual(sent);
    // Another Hub on the same catalog makes a project from the folder that is chosen here too.
    b.store.remove(list(b.store).projects[0]?.id ?? "");
    const mine = await b.chosen(path);
    const other = projectsDesk({ store: b.store, inspect: inspect as never });
    const theirs = await other.answer(
      { type: "folder" },
      { authorize() {}, choose: async () => path },
    );
    if (theirs.type !== "folder") throw Error(JSON.stringify(theirs));
    const fields = { title: "Radio two" };
    const change = { version: 2 as const, requestId: uuid(), expectedRevision: 0, fields };
    await other.answer(
      { type: "start", folder: theirs.folder.id, change },
      { authorize() {}, choose: async () => undefined },
    );
    const again = await b.start(mine.id, "Radio three");
    const [p] = list(b.store).projects;
    expect(again).toMatchObject({ type: "folder", folder: { holders: [{ id: p?.id }] } });
    expect(b.store.all()).toHaveLength(1);
    // Letters that are taken are told as in the form without a folder, and nothing is left behind.
    const { id: folder } = await b.chosen(b.folder("Other"));
    const key = (p as { key?: string }).key;
    expect(
      await b.ask({
        ...{ type: "start", folder },
        change: { ...change, requestId: uuid(), fields: { title: "Other", key } },
      }),
    ).toEqual({ type: "started", result: { ok: false, reason: "taken" } });
    expect(b.store.all()).toHaveLength(1);
  } finally {
    b.end();
  }
});

test("the owner removes a project and puts it back, or starts fresh with its folder (B145)", async () => {
  const b = await bench();
  try {
    const path = b.folder("Synth", "main.ino");
    const p = await b.made((await b.chosen(path)).id, "Synth");
    const before = listing(path);
    expect(await b.ask({ type: "removed" })).toEqual({ type: "removed", projects: [] });
    expect(await b.ask({ type: "remove", projectId: p.id })).toEqual({ type: "gone" });
    const { projects } = (await b.ask({ type: "removed" })) as { projects: object[] };
    expect(projects).toEqual([
      { id: p.id, title: "Synth", key: p.key, at: expect.any(String), folders: [path], issues: 0 },
    ]);
    const found = await b.chosen(path);
    expect(found.holders).toEqual([{ id: p.id, title: "Synth", removed: expect.any(String) }]);
    expect(await b.ask({ type: "putBack", projectId: p.id })).toEqual({
      type: "back",
      project: p,
      also: [],
    });
    // In Hub again, it is the one that has the folder. Starting fresh leaves it as it was.
    await b.ask({ type: "remove", projectId: p.id });
    const fresh = await b.made(found.id, "Synth again");
    expect(fresh.id).not.toBe(p.id);
    expect((await b.chosen(path)).holders.map(({ id }) => id)).toEqual([fresh.id]);
    expect(await b.ask({ type: "putBack", projectId: p.id })).toEqual({
      ...{ type: "back", project: p, also: ["Synth again"] },
    });
    expect(b.changed).toEqual([
      [p.id, true],
      [p.id, false],
      [p.id, true],
      [p.id, false],
    ]);
    expect(listing(path)).toEqual(before);
    for (const type of ["remove", "putBack"])
      expect(await b.ask({ type, projectId: uuid() })).toEqual({
        type: "error",
        reason: "unknown",
      });
  } finally {
    b.end();
  }
});

test("the search finds a removed project's folder, and asks before it makes a second one (B145)", async () => {
  const b = await bench();
  try {
    const path = b.folder("Projects/Synth", "main.ino");
    b.folder("Projects/Radio", "package.json");
    const p = await b.made((await b.chosen(path)).id, "Synth");
    await b.ask({ type: "remove", projectId: p.id });
    const search = discoverySession(b.store, inspect as never);
    const asked: string[] = [];
    const prompts = {
      authorize() {},
      choose: async () => join(b.dir, "Projects"),
      confirm: async (_message: string, detail: string) => {
        asked.push(detail);
        return true;
      },
    };
    const found = await search({ action: "scan" }, prompts);
    if (found.kind !== "scan") throw Error(JSON.stringify(found));
    expect(found.report.items.map(({ title }) => title).sort()).toEqual(["Radio", "Synth"]);
    // Whoever searches hears nothing of it. An agent can, and only the owner reads the question.
    expect(JSON.stringify(found)).not.toMatch(/removed/i);
    const id = (title: string) =>
      found.report.items.find((item) => item.title === title)?.location.id;
    const rows = [{ id: id("Radio") }, { id: id("Synth") }];
    const added = await search({ action: "batch", rows }, prompts);
    expect(
      asked[0]?.match(/You removed “Synth” from Hub, but it's still linked to this folder\./g),
    ).toHaveLength(1);
    expect(added).toMatchObject({
      kind: "batch",
      projects: [{ title: "Radio" }, { title: "Synth" }],
    });
    expect(JSON.stringify(added)).not.toMatch(/removed/i);
    expect(b.store.isRemoved(p.id)).toBe(true);
    expect(b.store.putBack(p.id)).toEqual(p);
    const had = { id: "a", removed: "2026-12-24T00:00:00.000Z" };
    expect(hadFolder([{ id: "b", title: "In Hub" }])).toBeUndefined();
    expect(
      hadFolder([
        { ...had, title: "A" },
        { ...had, title: "B" },
      ]),
    ).toBe(
      "You removed “A” and “B” from Hub, but they're still linked to this folder. This adds a new project. To get one of them back instead, open Projects, press the three dots and choose Removed projects.",
    );
  } finally {
    b.end();
  }
});

test("a watched folder leaves out the folder of a project the owner removed (B145)", async () => {
  const b = await bench();
  const profile = join(b.dir, "profile");
  mkdirSync(profile);
  try {
    const root = join(b.dir, "Projects");
    const path = b.folder("Projects/Synth", "main.ino", "board/package.json");
    const p = await b.made((await b.chosen(path)).id, "Synth");
    const search = discoverySession(b.store, inspect as never, fetch, { profile } as never);
    const prompts = { authorize() {}, choose: async () => root, confirm: async () => true };
    const count = async () => {
      const polled = await search({ action: "poll" }, prompts);
      const { roots } = (await search({ action: "watches" }, prompts)) as {
        roots: { last?: { count: number } }[];
      };
      const seen = await search({ action: "watched" }, prompts);
      if (polled.kind !== "watch" || seen.kind !== "scan") throw Error(JSON.stringify(seen));
      // What Hub counts is what it then shows, so nobody learns anything from a difference.
      expect(roots[0]?.last?.count).toBe(polled.count);
      expect(seen.report.items).toHaveLength(polled.count);
      return { count: polled.count, rows: seen.report.directories ?? [] };
    };
    await search({ action: "watch" }, prompts);
    expect((await count()).count).toBe(0);
    await b.ask({ type: "remove", projectId: p.id });
    const { count: after, rows } = await count();
    expect(after).toBe(0);
    // It stands among what is left out, as if the owner had said so, and nothing in it is new either.
    const row = rows.find(({ title }) => title === "Synth");
    expect(row).toMatchObject({ state: "Ignored", linked: false, remembered: true, pruned: true });
    expect(JSON.stringify(rows)).not.toMatch(/removed/i);
    // They can still make a project of it there, as with any that is left out.
    const ids = [row?.location.id ?? ""];
    await search({ action: "arrange", operation: "Restore", ids }, prompts);
    const back = await search({ action: "arrange", operation: "Project", ids }, prompts);
    if (back.kind !== "scan") throw Error(JSON.stringify(back));
    expect(back.report.items.map(({ title }) => title)).toEqual(["Synth"]);
    b.folder("Projects/Radio", "package.json");
    expect((await count()).count).toBe(1);
    // The search of any other folder goes on showing it.
    const all = await search({ action: "scan" }, prompts);
    if (all.kind !== "scan") throw Error(JSON.stringify(all));
    expect(all.report.items.map(({ title }) => title).sort()).toEqual(["Radio", "Synth"]);
    await b.ask({ type: "putBack", projectId: p.id });
    expect((await count()).count).toBe(1);
  } finally {
    b.end();
  }
});

test("a search that added a project can add its folder again once that is removed (B145)", async () => {
  const b = await bench();
  try {
    b.folder("Projects/Synth", "main.ino");
    const search = discoverySession(b.store, inspect as never);
    const prompts = {
      authorize() {},
      choose: async () => join(b.dir, "Projects"),
      confirm: async () => true,
    };
    const found = await search({ action: "scan" }, prompts);
    if (found.kind !== "scan") throw Error(JSON.stringify(found));
    const id = found.report.items[0]?.location.id ?? "";
    const added = await search({ action: "batch", rows: [{ id }] }, prompts);
    if (added.kind !== "batch") throw Error(JSON.stringify(added));
    const first = added.projects[0]?.id ?? "";
    b.store.remove(first);
    await search({ action: "arrange", operation: "Project", ids: [id] }, prompts);
    const again = await search({ action: "batch", rows: [{ id }] }, prompts);
    expect(again).toMatchObject({ kind: "batch", projects: [{ title: "Synth" }] });
    // Each has a link of its own, so putting the first one back changes neither.
    const links = [first, again.kind === "batch" ? again.projects[0]?.id : ""].map(
      (one) => (one === first ? b.store.putBack(first) : b.store.get(one ?? ""))?.locations[0],
    );
    expect(links.map((one) => one?.path)).toEqual([links[0]?.path, links[0]?.path]);
    expect(new Set(links.map((one) => one?.id)).size).toBe(2);
  } finally {
    b.end();
  }
});

test("Hub forgets the folder once the project is made or the form is left (B145, B146)", async () => {
  const b = await bench();
  try {
    const path = b.folder("Synth", "main.ino", "README.md");
    const { id } = await b.chosen(path);
    expect(b.desk.folder(id)?.path).toBe(path);
    // It is for the window alone: an agent's search gets nothing for the same ID.
    expect(b.desk.folder(id, "g-Builder")).toBeUndefined();
    // Another folder's ID leads nowhere, and forgetting that one leaves this alone.
    expect(b.desk.folder(uuid())).toBeUndefined();
    expect(await b.ask({ type: "drop", folder: uuid() })).toEqual({ type: "dropped" });
    expect(b.desk.folder(id)?.path).toBe(path);
    expect(await b.ask({ type: "drop", folder: id })).toEqual({ type: "dropped" });
    expect(b.desk.folder(id)).toBeUndefined();
    expect(await b.start(id, "Synth")).toEqual({ type: "problem", problem: "changed" });

    const next = await b.chosen(path);
    const requestId = uuid();
    const made = await b.start(next.id, "Synth", requestId);
    if (made.type !== "started" || !made.result.ok) throw Error(JSON.stringify(made));
    // An agent reads this ID of a project that is in Hub, and it stands for nothing now.
    const known = made.result.project.locations[0]?.id ?? "";
    expect([known, next.id].map((one) => b.desk.folder(one))).toEqual([undefined, undefined]);
    b.store.remove(made.result.project.id);
    expect([known, next.id].map((one) => b.desk.folder(one))).toEqual([undefined, undefined]);
    b.store.putBack(made.result.project.id);
    // The page didn't hear that it was saved and sends the same again, which makes no second one.
    expect(await b.start(next.id, "Synth", requestId)).toEqual(made);
    expect(await b.start(next.id, "Another")).toEqual({ type: "problem", problem: "changed" });
    expect(b.store.all()).toHaveLength(1);
  } finally {
    b.end();
  }
});

test("a project that comes back says who has its folder by now (B145)", async () => {
  const b = await bench();
  try {
    const path = b.folder("Lamp", "main.ino");
    const old = await b.made((await b.chosen(path)).id, "Lamp");
    await b.ask({ type: "remove", projectId: old.id });
    const two = await b.made((await b.chosen(path)).id, "Lamp two");
    expect(await b.ask({ type: "putBack", projectId: old.id })).toEqual({
      ...{ type: "back", project: old, also: ["Lamp two"] },
    });
    expect(backWords(old, ["Lamp two"])).toBe(
      "“Lamp” is back in Hub. “Lamp two” has this folder too.",
    );
    expect(backWords(old, ["A", "B"])).toBe(
      "“Lamp” is back in Hub. “A” and “B” have this folder too.",
    );
    // One that is out of Hub itself is none of its business.
    await b.ask({ type: "remove", projectId: old.id });
    await b.ask({ type: "remove", projectId: two.id });
    expect(await b.ask({ type: "putBack", projectId: old.id })).toMatchObject({ also: [] });
    expect(backWords(old)).toBe("“Lamp” is back in Hub.");
  } finally {
    b.end();
  }
});

test("Settings hears what a removed project still uses, and why that can't go (B145)", async () => {
  const b = await bench();
  const before = b.store.preferences();
  const label = { id: "Lighting", name: "Lighting", color: "#397e82" };
  b.store.configure({ ...before, categories: [...before.categories, label] }, undefined);
  const save = (title: string, fields: object = {}) =>
    b.store.save({
      ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
      fields: { title, ...fields },
    });
  const work = (id: string, action: object, who = "desktop-owner", name?: string) =>
    b.store.work(
      {
        ...{ projectId: id, requestId: uuid(), action },
        expectedRevision: b.store.get(id)?.revision,
      } as never,
      who,
      name,
      undefined,
      undefined,
      !!name,
    );
  try {
    const lamp = save("Lamp", { categories: ["Lighting"] });
    const fields = { kind: "Issue", title: "Solder", priority: "High" };
    const made = work(lamp.id, { type: "create", fields });
    const item = [...workspace(made).items.keys()][0] ?? "";
    expect(await b.ask({ type: "uses" })).toEqual({ type: "uses", projects: [] });
    await b.ask({ type: "remove", projectId: lamp.id });
    const uses = async () => {
      const reply = await b.ask({ type: "uses" });
      if (reply.type !== "uses") throw Error(JSON.stringify(reply));
      return reply.projects;
    };
    const was = b.store.preferences();
    const without = { ...was, categories: was.categories.filter(({ id }) => id !== "Lighting") };
    expect(() => b.store.configure(without, undefined)).toThrow("Protected definition");
    expect(stillUsed(was, without, await uses())).toBe(
      "You removed “Lamp” from Hub, but it still uses “Lighting”. Restore it first, or keep “Lighting”.",
    );
    // What nothing uses can go, and nothing is said of it.
    const spare = { ...was, categories: was.categories.filter(({ id }) => id !== "Electronics") };
    expect(stillUsed(was, spare, await uses())).toBeUndefined();

    // A priority is replaced everywhere, also there, but not under an agent that is at work.
    const urgent = (prefs = b.store.preferences()) => ({
      ...prefs,
      priorities: prefs.priorities.filter(({ id }) => id !== "High"),
      retired: [
        ...prefs.retired,
        { group: "priorities" as const, id: "High", name: "High", replacement: "Normal" },
      ],
    });
    expect(stillUsed(was, urgent(), await uses())).toBeUndefined();
    b.store.putBack(lamp.id);
    const worker = { kind: "Agent", name: "Builder" };
    work(lamp.id, { type: "claim", id: item, worker }, "g-Builder", "Builder");
    await b.ask({ type: "remove", projectId: lamp.id });
    expect(() => b.store.configure(urgent(), undefined)).toThrow();
    expect(stillUsed(was, urgent(), await uses())).toBe(
      "An agent was working on an issue with the priority “High” when you removed “Lamp”. Hub gives that agent up to half an hour, so wait until then to replace the priority.",
    );
    // Both at once: one after the other is said.
    expect(stillUsed(was, { ...urgent(), categories: without.categories }, await uses())).toContain(
      "“Lighting”",
    );
    b.store.putBack(lamp.id);
    work(lamp.id, { type: "release", id: item, note: "Later" }, "g-Builder", "Builder");
    await b.ask({ type: "remove", projectId: lamp.id });
    expect(stillUsed(was, urgent(), await uses())).toBeUndefined();
    b.store.configure(urgent(), undefined);
    expect(workspace(b.store.putBack(lamp.id)).items.get(item)?.priority).toBe("Normal");
  } finally {
    b.end();
  }
});

test("the question before a removal says what goes, what stays and whom it stops (B145, W27)", () => {
  const p = { id: "p", title: "Synth" };
  const at = (id: string, key: string) => ({ project: { id }, item: {}, key });
  const rows = [
    { name: "Builder", works: [at("p", "SYN-1"), at("other", "RAD-1")] },
    { name: "Tester", works: [at("p", "SYN-2")] },
    { name: "Tuner", works: [at("other", "RAD-2")] },
  ] as unknown as AgentRow[];
  const access = [
    { name: "Builder", scope: { projectId: "p" } },
    { name: "Tuner", scope: { projectId: "other" } },
    { name: "Planner" },
  ];
  const left = leavesBehind(p, rows, access);
  expect(left).toEqual({
    ...{ agents: ["Builder", "Tester"], works: ["SYN-1", "SYN-2"], alone: ["Builder"] },
  });
  const folder = {} as never;
  const words = removalWords({ ...p, locations: [folder] }, left);
  expect(words.ask).toBe("Remove “Synth” from Hub?");
  expect(words.what).toContain("Its folder and files stay where they are.");
  expect(words.agents.map(({ text }) => text)).toEqual([
    "Builder and Tester are working on SYN-1 and SYN-2, and won't be able to report back to Hub.",
    "Builder has access to this project only, and that access ends.",
  ]);
  const none = removalWords({ ...p, locations: [] }, leavesBehind(p, [], undefined));
  expect(none.what).toContain("Nothing on your disk changes.");
  expect(none.agents).toEqual([]);
  expect(removalWords({ ...p, locations: [folder, folder] }, left).what).toContain("Its folders");
  expect(hadWords({ key: "SYN", issues: 12 })).toBe("SYN, 12 issues");
  expect(hadWords({ issues: 1 })).toBe("1 issue");
  expect(hadWords({ issues: 0 })).toBe("no issues");
  // The labels in a form, where Hub's own one changes places with the next and the others stay.
  expect(swapLabels("Electronics, Lighting", ["Electronics"], ["Software"])).toBe(
    "Software, Lighting",
  );
  expect(swapLabels("Own, Electronics", ["Electronics"])).toBe("Own");
  expect(swapLabels("Own", [], ["own", "Night"])).toBe("Own, Night");
  const [here, away] = [
    { id: "a", title: "A" },
    { id: "b", title: "B", removed: "2026" },
  ];
  expect(["free", "held", "removed"]).toEqual(
    [[], [here], [away]].map((holders) => folderIs({ holders })),
  );
  expect(heldWords({ holders: [here, { ...here, title: "C" }] })).toBe(
    "“A” and “C” already have this folder, so you can't start a new project from it.",
  );
  expect(heldWords({ holders: [away] })).toBe(
    "You removed “B” from Hub, but it's still linked to this folder.",
  );
});

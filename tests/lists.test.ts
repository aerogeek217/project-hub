import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import {
  type Definition,
  defaults,
  definitions,
  type Group,
  leftAlone,
  type Preferences,
  preferences,
} from "../packages/contracts/preferences";
import { workFields } from "../packages/contracts/work";
import { details } from "../packages/core";
import { backlogOf, laterWords, orderChanged } from "../packages/core/backlog";
import { dispatch } from "../packages/core/clients";
import { contextPages } from "../packages/core/context";
import { readyToDispatch, refusalText, restingWork } from "../packages/core/control";
import { partNames } from "../packages/core/epicPage";
import { levelWords } from "../packages/core/levels";
import { clash, newClash, roleOf, worksLike } from "../packages/core/listNames";
import { hubNames, namesOf, toolNames } from "../packages/core/names";
import { inactiveStatuses, rankBy } from "../packages/core/next";
import { stageText } from "../packages/core/project";
import { alikeWords } from "../packages/core/triagePage";
import { entryNext } from "../packages/core/whatNext";
import { workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { bench, type Reply, uuid } from "./timed";

/* The lists in Settings that Hub relies on (B154, H06, ADR 0078). Made-up projects only. */

const own = (name: string, more: Partial<Definition> = {}): Definition => ({
  id: uuid(),
  name,
  color: "#218467",
  ...more,
});
const named = (p: Preferences, group: Group, id: string, name: string): Preferences => ({
  ...p,
  [group]: p[group].map((row) => (row.id === id ? { ...row, name } : row)),
});
type Store = Awaited<ReturnType<typeof bench>>["store"];
/** What became of a write to the lists: nothing said, or why not. */
function write(store: Store, change: (p: Preferences) => object, agent?: string) {
  try {
    store.configure(change(store.preferences()), agent);
  } catch (error) {
    return (error as { why?: string }).why ?? String(error);
  }
  return "saved";
}
/** What the `next` tool gives a session of Builder's: each title, and what is in the way. */
const next = (store: Store, projectId: string) => {
  const reply = dispatch(
    store,
    { projectId, client: "g-Builder/one", name: "Builder", write: true, full: true },
    { schemaVersion: 1, requestId: uuid(), operation: "next", payload: {} },
  ) as Reply;
  expect(reply.ok).toBe(true);
  return reply.items.map((row: Reply) => [row.title, row.ready, ...(row.bars ?? [])]);
};
const backlogSays = (store: Store, projectId: string) => {
  const { statuses, priorities } = store.preferences();
  const project = store.get(projectId);
  if (!project) throw Error("No project");
  return backlogOf({
    projects: [project],
    choice: new Set(),
    priorities,
    statuses,
    doing: new Map(),
    most: () => 25,
    now: Date.now(),
  }).groups[0]?.still;
};
const unready = (status: string) => [["Solder it", false, { reason: "inactive", by: [status] }]];

test("agents get no work from a project whose status says so, under any name (B154)", async () => {
  const { store, p, get, issue } = await bench();
  issue("Solder it", { lane: "Next" });
  const put = (status: string) => {
    const now = get(p);
    const fields = { ...details(now), status };
    const command = { version: 2, id: p, requestId: uuid(), expectedRevision: now.revision };
    store.save({ ...command, fields });
  };
  expect(next(store, p)).toEqual([["Solder it", true]]);
  put("Paused");
  expect(next(store, p)).toEqual(unready("Paused"));

  // Paused makes way for the owner's own, which the tick decides on and not its name.
  const hold = own("On hold", { resting: true });
  const swap = (now: Preferences) => ({
    ...now,
    statuses: [...now.statuses.filter(({ id }) => id !== "Paused"), hold],
    retired: [{ group: "statuses", id: "Paused", name: "Paused", replacement: hold.id }],
  });
  expect(write(store, swap)).toBe("saved");
  expect(get(p).status).toBe(hold.id);
  // By the name the owner sees, since an ID says nothing to an agent.
  expect(next(store, p)).toEqual(unready("On hold"));
  expect(backlogSays(store, p)).toBe(
    "Agents won't start anything here while the project is on hold.",
  );
  const tick = (resting: boolean) => (now: Preferences) => ({
    ...now,
    statuses: now.statuses.map((row) => (row.id === hold.id ? { ...row, resting } : row)),
  });
  expect(write(store, tick(false))).toBe("saved");
  expect(next(store, p)).toEqual([["Solder it", true]]);
  expect(backlogSays(store, p)).toBeUndefined();
});

test("nothing else offers work from a project that rests, unless the owner gave it by name (B154, W21)", async () => {
  const { store, p, get, ask, write: put, issue, item } = await bench();
  put(p, { type: "level", level: "delegated" });
  const first = issue("Cut the case");
  const second = issue("Solder it", { dependencies: [first] });
  const idea = put(p, {
    ...{ type: "create", suggest: "park", origin: "idea" },
    fields: { kind: "Issue", title: "Try felt" },
  });
  const free = issue("Print the lid");
  const status = (to: string) => {
    const now = get(p);
    const command = { version: 2, id: p, requestId: uuid(), expectedRevision: now.revision };
    store.save({ ...command, fields: { ...details(now), status: to } });
  };
  const change = (id: string, more: object, who?: string) => {
    const now = workFields.strip().parse(item(id));
    put(p, { type: "edit", id, fields: { ...now, ...more } }, who);
  };
  const { priorities } = defaults();
  const rank = rankBy(priorities);
  const inactive = () => inactiveStatuses(store.preferences().statuses);
  const offered = () => {
    const now = get(p);
    const waits = ask(p, "Lead/one", "feed").alerts.filter((a: Reply) => a.kind === "ready");
    const page = contextPages([now], { now: new Date(), lists: store.preferences() });
    const told = [...page].find(([name]) => name.endsWith("context.md"))?.[1] ?? "";
    const idle = item(idea);
    if (!idle) throw Error("No idea");
    const yes = { outcome: "accept" } as const;
    return {
      alerts: waits.map((a: Reply) => a.id),
      give: readyToDispatch([now], rank, Date.now(), inactive()).map((r) => r.item.id),
      left: restingWork([now], rank, Date.now(), inactive()),
      idea: entryNext(now, idle, yes, undefined, rank, new Date(), { inactive: inactive() }).text,
      notes: told.split("## Next up\n\n")[1]?.split("\n\n## ")[0],
    };
  };
  change(first, { stage: "Done" });
  expect(offered()).toEqual({
    alerts: [second],
    give: [second, free],
    left: undefined,
    idea: "It'll be 2nd in the backlog. Agents can start on it then.",
    notes: "- **DE-2** Solder it\n- **DE-4** Print the lid",
  });
  expect(write(store, (now) => named(now, "statuses", "Paused", "On the shelf"))).toBe("saved");
  status("Paused");
  expect(offered()).toEqual({
    alerts: [],
    give: [],
    left: "Agents leave Demo alone while it's On the shelf, so its issues aren't listed here.",
    idea: "It'll be 2nd in the backlog. Agents leave this project alone while it's On the shelf.",
    notes:
      "_The owner has this project under On the shelf. Leave it alone, unless they ask you for something in it._",
  });
  expect(next(store, p)).toEqual([
    ["Solder it", false, { reason: "inactive", by: ["On the shelf"] }],
    ["Print the lid", false, { reason: "inactive", by: ["On the shelf"] }],
  ]);

  // What the owner gave an agent by name is ready for that one, and for nobody else.
  change(second, { assignee: { kind: "Agent", name: "Builder" } });
  expect(next(store, p)[0]).toEqual(["Solder it", true]);
  const others = ask(p, "Lead/one", "next").items[0];
  expect(others).toMatchObject({ ready: false, bars: [{ reason: "inactive" }, {}] });
  expect(offered()).toMatchObject({
    alerts: [second],
    notes: expect.stringMatching(/ask you for something in it\._\n\n- \*\*DE-2\*\* Solder it$/),
  });
  // An agent can't send another there that way.
  change(free, { assignee: { kind: "Agent", name: "Builder" } }, "Lead/one");
  expect(next(store, p)[1]).toEqual([
    "Print the lid",
    false,
    { reason: "inactive", by: ["On the shelf"] },
  ]);
});

test("Give out work names every project it leaves out, each with its own status (B154)", async () => {
  const { store, p, get, issue } = await bench();
  issue("Solder it");
  const rank = rankBy(defaults().priorities);
  const now = get(p);
  const of = (n: number, status: string) => ({
    ...{ ...now, id: `${n}${now.id.slice(1)}`, title: `Lamp ${n}`, status },
  });
  const left = (...all: string[]) =>
    restingWork(
      all.map((status, n) => of(n + 1, status)),
      ...[rank, Date.now(), inactiveStatuses(store.preferences().statuses)],
    );
  expect(left("Active", "Paused")).toBe(
    "Agents leave Lamp 2 alone while it's Paused, so its issues aren't listed here.",
  );
  expect(left("Paused", "Completed")).toBe(
    "Agents leave these projects alone, so their issues aren't listed here: Lamp 1 (Paused) and Lamp 2 (Completed).",
  );
  expect(left("Paused", "Paused", "Paused", "Completed", "Paused")).toBe(
    "Agents leave these projects alone, so their issues aren't listed here: Lamp 1 (Paused), Lamp 2 (Paused), Lamp 3 (Paused) and 2 more.",
  );
  // A project with nothing to give is no loss.
  const empty = { ...of(1, "Paused"), history: [] };
  expect(restingWork([empty], rank, Date.now(), inactiveStatuses(defaults().statuses))).toBe(
    undefined,
  );
});

test("agents read the owner's names, with the ones that the tools take beside them (B154)", async () => {
  const { store, p, get, ask, write: put, issue, item } = await bench();
  put(p, { type: "level", level: "hands-on" });
  const filter = issue("Cut the case");
  const lid = issue("Print the lid", { dependencies: [filter] });
  const agent = (op: string, payload: object) => ask(p, "Builder/one", op, payload).why ?? "";
  const plan = (id: string) => agent("decide", { id, question: "Do it", why: "So.", plan: true });
  const page = () => {
    const pages = contextPages([get(p)], { now: new Date(), lists: store.preferences() });
    return [...pages].find(([name]) => name.endsWith("context.md"))?.[1] ?? "";
  };
  const heads = () => [...page().matchAll(/^## (.*)$/gm)].map(([, head]) => head).slice(4, 7);
  // Until the owner renames any they are the same but for one (B183), and nothing is said twice.
  expect(agent("claim", { id: filter })).toMatch(/ask them to move it to In progress \(Doing\)\./);
  expect(heads()).toEqual(["In progress (Doing)", "Review", "To do"]);

  for (const [group, id, name] of [
    ["stages", "To do", "Open"],
    ["stages", "Doing", "Under way"],
    ["stages", "Review", "To check"],
    ["stages", "Done", "Shipped"],
    ["priorities", "Normal", "Whenever"],
  ] as const)
    expect(write(store, (now) => named(now, group, id, name))).toBe("saved");
  expect(agent("claim", { id: filter })).toMatch(/ask them to move it to Under way \(Doing\)\./);
  expect(heads()).toEqual(["Under way (Doing)", "To check (Review)", "Open (To do)"]);
  expect(page()).toContain("Priority Whenever");
  expect(page()).toContain("_Nothing here._");
  const edit = (id: string, stage: string, who?: string) =>
    put(p, { type: "edit", id, fields: { ...workFields.strip().parse(item(id)), stage } }, who);
  edit(filter, "Done");
  expect(plan(filter)).toBe(
    "DE-1 is done. Move it back to Open (To do) before you send a plan for it.",
  );
  expect(() => edit(filter, "Doing", "Builder/one")).toThrow(
    expect.objectContaining({
      why: expect.stringMatching(/^DE-1 is done, .* Move it back to Open \(To do\), /),
    }),
  );
  edit(filter, "Doing");
  const sent = ask(p, "Builder/one", "decide", { id: lid, question: "Do", why: "So.", plan: true });
  put(p, { type: "answer", id: lid, request: sent.request.id, outcome: "answered", choice: 0 });
  expect(ask(p, "Builder/one", "inspect", { id: lid }).levelSays).toMatch(/once DE-1 is done\./);
});

test("texts that show only now and then have the owner's names too (B154, H06)", async () => {
  const { p, get, write: put, issue, item } = await bench();
  const names = namesOf({
    stages: [own("Open", { id: "To do" }), own("Shipped", { id: "Done" })],
    lanes: [
      own("This month", { id: "Now" }),
      own("Soon", { id: "Next" }),
      own("Someday", { id: "Later" }),
    ],
  });
  const change = (id: string, more: object) =>
    put(p, {
      ...{ type: "edit", id },
      fields: { ...workFields.strip().parse(item(id)), ...more },
    });
  const epic = issue("Print the case", { kind: "Epic", lane: "Later" });
  const cut = issue("Cut the case", { parent: epic, resources: ["case.stl"] });
  const lid = issue("Print the lid", { resources: ["case.stl"] });
  const idea = put(p, {
    ...{ type: "create", suggest: "park", origin: "idea" },
    fields: { kind: "Issue", title: "Try felt", parent: epic },
  });
  const found = item(idea);
  if (!found) throw Error("No idea");
  const { priorities } = defaults();
  const yes = { outcome: "accept", under: epic } as const;
  const told = entryNext(get(p), found, yes, undefined, rankBy(priorities), new Date(), { names });
  expect(told.text).toBe(
    "DE-1 is under Someday, so agents leave this alone until you move it to This month or Soon.",
  );
  expect([orderChanged(1, names), laterWords(2, names)]).toEqual([
    expect.stringMatching(/the issue you had under Someday is in it too/),
    "2 issues in epics under Someday",
  ]);
  const stands = (id: string) => {
    const at = item(id);
    return at && stageText(at, workspace(get(p)).items, undefined, false, names);
  };
  expect(stands(lid)).toBe("Open");
  change(cut, { stage: "Doing" });
  expect(refusalText(get(p), lid, "reserved", names)).toMatch(/ first, move it back to Open, or /);
  change(cut, { stage: "Done" });
  expect(stands(cut)).toBe("Shipped");
  expect([partNames(names).done, alikeWords(names).done]).toEqual(["Shipped", "Shipped"]);
});

test("Hub's own Paused rests until the owner unticks it, and what is completed always does", () => {
  const says = (row: Partial<Definition> & { id: string }) => leftAlone(row);
  expect(
    defaults()
      .statuses.filter(leftAlone)
      .map(({ id }) => id),
  ).toEqual(["Paused", "Completed"]);
  expect(says({ id: "Paused", resting: false })).toBe(false);
  expect(says({ id: "Active", resting: true })).toBe(true);
  expect(says({ id: "Active", completed: true, resting: false })).toBe(true);
  // Only a project's status can say it.
  const all = defaults();
  const [first, ...rest] = all.priorities;
  const wrong = { ...all, priorities: [{ ...first, resting: true }, ...rest] };
  expect(preferences.safeParse(wrong).success).toBe(false);
  const [active, ...others] = all.statuses;
  const right = { ...all, statuses: [{ ...active, resting: true }, ...others] };
  expect(preferences.safeParse(right).success).toBe(true);
});

test("a name that Hub uses for something else is refused, and any other is fine (B154)", async () => {
  const { store } = await bench();
  const add = (group: Group, row: Definition) =>
    write(store, (p) => ({ ...p, [group]: [...p[group], row] }));
  const like = (semantic: string) => ({ semantic });
  expect(add("kinds", own("Bug", like("Issue")))).toBe(
    "Hub uses the name “Bug” for problems that someone reported. Choose another name.",
  );
  for (const [group, row] of [
    ["kinds", own("ideas", like("Issue"))],
    ["kinds", own("Epics", like("Issue"))],
    ["stages", own("Todo", like("Doing"))],
    ["lanes", own("Done")],
    ["lanes", own("IDEAS")],
  ] as const)
    expect(add(group, row)).toBe(clash(group, row));
  // Swapped, both would say the opposite of what they do.
  const swapped = (p: Preferences) =>
    named(named(p, "stages", "Done", "Doing"), "stages", "Doing", "Done");
  expect(write(store, swapped)).toContain("Hub uses the name “Done” for issues that are closed");
  expect(write(store, (p) => named(p, "lanes", "Later", "Next"))).not.toBe("saved");
  expect(store.preferences().revision).toBe(0);

  // Any other name goes, and so does one that says what the entry does.
  expect(write(store, (p) => named(p, "lanes", "Later", "Someday"))).toBe("saved");
  expect(write(store, (p) => named(p, "kinds", "Issue", "Task"))).toBe("saved");
  expect(add("stages", own("Inspection", like("Review")))).toBe("saved");
  expect(add("tags", { ...own("Bug"), id: "Bug" })).toBe("saved");
});

test("a name from before the rule stays, and only a new one is refused (B154)", () => {
  const old = own("Bug", { semantic: "Issue" });
  const had = { ...defaults(), kinds: [...defaults().kinds, old] };
  expect(newClash(had, named(had, "lanes", "Later", "Someday"))).toBeUndefined();
  expect(newClash(had, named(had, "kinds", old.id, "Idea"))).toContain("“Idea”");
  expect(newClash(had, named(had, "kinds", old.id, "Repair"))).toBeUndefined();
});

test("an agent adds categories and tags, and the rest of the lists is the owner's (B154)", async () => {
  const { store } = await bench();
  const label = (name: string) => ({ ...own(name), id: name });
  const as = (change: (p: Preferences) => object) => write(store, change, "Builder");
  expect(as((p) => ({ ...p, tags: [...p.tags, label("Lab")] }))).toBe("saved");
  expect(as((p) => ({ ...p, categories: [...p.categories, label("Optics")] }))).toBe("saved");
  const before = store.preferences();
  const refusals: ((p: Preferences) => object)[] = [
    (p) => named(p, "kinds", "Epic", "Theme"),
    (p) => named(p, "tags", "Lab", "Bench"),
    (p) => ({ ...p, tags: [] }),
    (p) => ({ ...p, categories: [...p.categories].reverse() }),
    (p) => ({ ...p, priorities: [...p.priorities].reverse() }),
    (p) => ({ ...p, lanes: [...p.lanes, own("Someday")] }),
    (p) => ({ ...p, defaultPriority: "High" }),
    (p) => ({ ...p, statuses: p.statuses.map((row) => ({ ...row, completed: true })) }),
    (p) => ({ ...p, statuses: p.statuses.map((row) => ({ ...row, resting: false })) }),
    (p) => ({
      ...p,
      priorities: p.priorities.filter(({ id }) => id !== "Low"),
      retired: [{ group: "priorities", id: "Low", name: "Low", replacement: "Normal" }],
    }),
  ];
  for (const change of refusals) expect(as(change)).toBe(levelWords.lists);
  expect(store.preferences()).toEqual(before);
  // The order of the fields is no change, and the owner may do all of it.
  expect(as((p) => Object.fromEntries(Object.entries(p).reverse()))).toBe("saved");
  for (const change of refusals.slice(0, 4)) expect(write(store, change)).toBe("saved");
});

test("Settings says what each entry does, by the names the owner gave (B154)", () => {
  const p = named(defaults(), "stages", "Review", "To check");
  for (const group of ["kinds", "stages", "lanes"] as const)
    for (const { id } of p[group]) expect(roleOf(group, id)).toMatch(/\.$/);
  expect(roleOf("statuses", "Active")).toBeUndefined();
  expect(worksLike("stages", own("Inspection", { semantic: "Review" }), p)).toBe(
    "Works like To check.",
  );
  expect(worksLike("kinds", own("Repair", { semantic: "Issue" }), p)).toBe("Works like Task.");
  expect(worksLike("lanes", own("Someday"), p)).toBe(
    "Agents can work on issues in these epics, just like under Next.",
  );
  expect(worksLike("tags", own("Lab"), p)).toBeUndefined();
});

test("a catalog of schema 38 is backed up for rollback, and its lists stay as they are (B154)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-lists-"));
  const path = join(dir, "catalog.sqlite");
  const version = (file: string) => {
    const db = new DatabaseSync(file, { readOnly: true });
    const { user_version } = db.prepare("PRAGMA user_version").get() ?? {};
    db.close();
    return user_version;
  };
  try {
    const { store } = await bench(path);
    const before = store.preferences();
    store.close();
    const db = new DatabaseSync(path);
    db.exec("PRAGMA user_version=38");
    db.close();
    const upgraded = await openCatalog(path);
    expect(upgraded.preferences()).toEqual(before);
    expect(version(path)).toBe(49);
    const [name = ""] = readdirSync(`${path}.backups`);
    const manifest = readFileSync(join(`${path}.backups`, name, "manifest.json"), "utf8");
    expect(JSON.parse(manifest)).toMatchObject({ schema: 38 });

    const resting = (p: Preferences) => ({
      ...p,
      statuses: p.statuses.map((row) => (row.id === "Planned" ? { ...row, resting: true } : row)),
    });
    expect(write(upgraded, resting)).toBe("saved");
    const saved = upgraded.preferences();
    upgraded.close();
    expect(saved.statuses.find(({ id }) => id === "Planned")?.resting).toBe(true);
    // A backup of this version comes back whole.
    const restored = join(dir, "restored");
    restoreBackup(await saveBackup(path), restored);
    const file = readdirSync(restored).find((one) => one.endsWith(".sqlite")) ?? "";
    const again = await openCatalog(join(restored, file));
    expect(again.preferences()).toEqual(saved);
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** What a catalog has in each table, but for the lists in Settings and the number of its format. */
function rest(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  const tables = db.prepare(
    "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'project_search%' ORDER BY name",
  );
  const all = tables
    .all()
    .map(({ name }) => [String(name), db.prepare(`SELECT * FROM ${name}`).all()] as const);
  db.close();
  // Those of projects that sync came with format 49, and there is nothing in them (B106).
  const syncs = ([name, rows]: (typeof all)[number]) =>
    /^(sync|synced|cloud)_/.test(name) && !rows.length;
  return Object.fromEntries(all.filter((one) => one[0] !== "definitions" && !syncs(one)));
}
/** The lists as they are stored, letter for letter, and with `text` others in their place. */
function stored(file: string, text?: string) {
  const db = new DatabaseSync(file);
  if (text) db.prepare("UPDATE definitions SET record=?").run(text);
  const row = db.prepare("SELECT record FROM definitions").get();
  const version = db.prepare("PRAGMA user_version").get()?.user_version;
  db.close();
  return { text: String(row?.record), version };
}
const old = (format: number, path: string) =>
  copyFileSync(join(__dirname, `fixtures/format-${format}.sqlite`), path);
const doing = (p: Preferences) => p.stages.find(({ id }) => id === "Doing")?.name;

for (const format of [40, 42, 43, 44, 45])
  test(`format ${format}: Doing is called In progress once, after a checked backup, and goes back (B183)`, async () => {
    const dir = mkdtempSync(join(tmpdir(), "hub-doing-"));
    const path = join(dir, "catalog.sqlite");
    try {
      old(format, path);
      const [had, before] = [stored(path), rest(path)];
      const lists = JSON.parse(had.text);
      expect([had.version, doing(lists)]).toEqual([format, "Doing"]);
      const store = await openCatalog(path);
      // Its ID, its place, its color and all the others stay, and so does what the work is in.
      const next = { ...named(lists, "stages", "Doing", "In progress"), revision: 1 };
      expect(store.preferences()).toEqual(next);
      const [{ id } = { id: "" }] = before.project as { id: string }[];
      const items = [...workspace(store.get(id) as Project).items.values()];
      expect(items.some((item) => item.stage === "Doing")).toBe(true);
      store.close();
      expect(stored(path).version).toBe(49);
      // From 45 on that is the only thing that changes in the whole file.
      if (format > 44) expect(rest(path)).toEqual(before);

      // From now on the name is the owner's, also when it is Doing, and in a backup of it.
      const again = await openCatalog(path);
      expect(again.preferences()).toEqual(next);
      expect(write(again, (p) => named(p, "stages", "Doing", "Doing"))).toBe("saved");
      again.close();
      const third = await openCatalog(path);
      expect(doing(third.preferences())).toBe("Doing");
      third.close();
      const [own, back] = [join(dir, "own"), join(dir, "back")];
      restoreBackup(await saveBackup(path), own);
      const restored = await openCatalog(join(own, "catalog.sqlite"));
      expect(doing(restored.preferences())).toBe("Doing");
      restored.close();

      // The backup from before the upgrade is what it was, for the build from then.
      const backups = readdirSync(`${path}.backups`).filter((name) => name.includes("-migration-"));
      expect(backups).toHaveLength(1);
      restoreBackup(join(`${path}.backups`, String(backups[0])), back);
      const file = join(back, "catalog.sqlite");
      expect([stored(file), rest(file)]).toEqual([had, before]);
      // This build upgrades it as it did the first time.
      const newer = await openCatalog(file);
      expect(newer.preferences()).toEqual(next);
      newer.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

test("a name that the owner gave Doing stays, and so does another status called In progress (B183)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hub-doing-"));
  try {
    for (const format of [40, 42, 45]) {
      const path = join(dir, `${format}.sqlite`);
      old(format, path);
      const { text } = stored(path);
      const lists: Preferences = JSON.parse(text);
      const like = own("in Progress", { semantic: "Review" });
      const all: Preferences[] = [
        named(lists, "stages", "Doing", "Building"),
        // A capital more or less is a name of theirs as well.
        named(lists, "stages", "Doing", "doing"),
        { ...lists, stages: [...lists.stages, like] },
        named(lists, "stages", "Review", "IN PROGRESS"),
      ];
      for (const [n, one] of all.entries()) {
        const file = join(dir, `${format}-${n}.sqlite`);
        copyFileSync(path, file);
        const was = stored(file, JSON.stringify(one));
        const store = await openCatalog(file);
        expect(store.preferences()).toEqual(one);
        store.close();
        expect(stored(file)).toEqual({ ...was, version: 49 });
      }
      // The same word in another list is something else.
      const file = join(dir, `${format}-tag.sqlite`);
      copyFileSync(path, file);
      const tag = { ...own("In progress"), id: "In progress" };
      stored(file, JSON.stringify({ ...lists, tags: [tag] }));
      const store = await openCatalog(file);
      expect(doing(store.preferences())).toBe("In progress");
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a new Hub starts with In progress, and only that status can have either name (B183)", async () => {
  const { store } = await bench();
  expect(doing(store.preferences())).toBe("In progress");
  expect(defaults().stages.map(({ id }) => id)).toEqual(["To do", "Doing", "Review", "Done"]);
  // A tag or a category is called what someone called it.
  expect(definitions(["Doing"])[0]?.name).toBe("Doing");
  expect([namesOf().Doing, hubNames.Doing, toolNames().Doing]).toEqual([
    ...["In progress", "In progress"],
    "In progress (Doing)",
  ]);
  const add = (name: string) => (p: Preferences) => ({
    ...p,
    stages: [...p.stages, own(name, { semantic: "Review" })],
  });
  const taken = (name: string) =>
    `Hub uses the name “${name}” for issues someone is working on. Choose another name.`;
  expect(write(store, add("Doing"))).toBe(taken("Doing"));
  // Another one that works like it can have the new name once it's free, and no other can.
  expect(write(store, (p) => named(p, "stages", "Doing", "Doing"))).toBe("saved");
  for (const name of ["In progress", "in Progress"])
    expect(write(store, add(name))).toBe(taken(name));
  const like = own("In progress", { semantic: "Doing" });
  expect(write(store, (p) => ({ ...p, stages: [...p.stages, like] }))).toBe("saved");
});

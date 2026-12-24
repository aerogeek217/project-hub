import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import {
  type Definition,
  defaults,
  type Group,
  leftAlone,
  type Preferences,
  preferences,
} from "../packages/contracts/preferences";
import { workFields } from "../packages/contracts/work";
import { details } from "../packages/core";
import { backlogOf } from "../packages/core/backlog";
import { dispatch } from "../packages/core/clients";
import { contextPages } from "../packages/core/context";
import { readyToDispatch, restingWork } from "../packages/core/control";
import { levelWords } from "../packages/core/levels";
import { clash, newClash, roleOf, worksLike } from "../packages/core/listNames";
import { inactiveStatuses, rankBy } from "../packages/core/next";
import { entryNext } from "../packages/core/whatNext";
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
    "Agents don't take anything from here while the project is on hold.",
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
    const page = contextPages([now], { now: new Date(), statuses: store.preferences().statuses });
    const told = [...page].find(([name]) => name.endsWith("context.md"))?.[1] ?? "";
    const idle = item(idea);
    if (!idle) throw Error("No idea");
    const yes = { outcome: "accept" } as const;
    return {
      alerts: waits.map((a: Reply) => a.id),
      give: readyToDispatch([now], rank, Date.now(), inactive()).map((r) => r.item.id),
      left: restingWork([now], rank, Date.now(), inactive()),
      idea: entryNext(now, idle, yes, undefined, rank, new Date(), inactive()).text,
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
    left: "Agents leave Demo alone while it's On the shelf, so nothing from it is here.",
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
    "Agents leave Lamp 2 alone while it's Paused, so nothing from it is here.",
  );
  expect(left("Paused", "Completed")).toBe(
    "Agents leave these projects alone, so nothing from them is here: Lamp 1 (Paused) and Lamp 2 (Completed).",
  );
  expect(left("Paused", "Paused", "Paused", "Completed", "Paused")).toBe(
    "Agents leave these projects alone, so nothing from them is here: Lamp 1 (Paused), Lamp 2 (Paused), Lamp 3 (Paused) and 2 more.",
  );
  // A project with nothing to give is no loss.
  const empty = { ...of(1, "Paused"), history: [] };
  expect(restingWork([empty], rank, Date.now(), inactiveStatuses(defaults().statuses))).toBe(
    undefined,
  );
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
    "Hub uses the name “Bug” for problems that somebody reported. Choose another name.",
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
    "Agents can work on the issues in these epics, as under Next.",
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
    expect(version(path)).toBe(40);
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

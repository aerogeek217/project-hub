import { copyFileSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { planReply } from "../apps/desktop/agents";
import type { Project } from "../packages/contracts";
import type { Voice } from "../packages/contracts/discussions";
import { defaults, type Preferences } from "../packages/contracts/preferences";
import type { Item, WorkInput } from "../packages/contracts/work";
import { author, details } from "../packages/core";
import { dispatch, historySince } from "../packages/core/clients";
import { fieldsOf } from "../packages/core/control";
import { feedEvents } from "../packages/core/feed";
import { ideaList, plainLater } from "../packages/core/ideas";
import { itemKeys } from "../packages/core/keys";
import { needsYou } from "../packages/core/now";
import { conversation, copied, definitions, preview } from "../packages/core/planning";
import { lastTouched } from "../packages/core/tiers";
import { answeredWords } from "../packages/core/triage";
import { decidedWords } from "../packages/core/triagePage";
import { applyWork, workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import {
  asBuilder,
  asCoordinator,
  bench,
  catalog,
  issue,
  now,
  refusal,
  temp,
} from "./fixtures/requirements";
import { said as entrySays } from "./fixtures/said";
import { allThere } from "./fixtures/saved";

/*
 * What the catalog keeps of ideas (H38, B65, ADR 0064, schema 36): an idea that is put in a
 * project, dropped or put back, who wrote what, and the one time that Later is sorted. Synthetic
 * projects in memory or in temporary catalogs only.
 */

const uuid = () => crypto.randomUUID();
const opening = {
  type: "idea",
  title: "Sampler",
  category: "Software",
  prompt: "What would you play first?",
  text: "Slice what was played",
} as const;
const turn = (ideaId: string, text: string, source = "", kind = "Note") => ({
  type: "turn",
  ...{ ideaId, kind, text, source },
});
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const folder = () => {
  const dir = temp();
  dirs.push(dir);
  return dir;
};
type Store = Awaited<ReturnType<typeof openCatalog>>;
const all = (store: Store) => store.all() as Project[];
/** Writes in the journal, and gives the request's ID, which is an idea's own. */
const writer =
  (store: Store) =>
  async (action: object, agent?: string, session?: string): Promise<string> => {
    const requestId = uuid();
    const cmd = { requestId, expected: store.planning().length, action };
    await store.plan(cmd, agent, undefined, session);
    return requestId;
  };
/** Every row of every table, by the table's name. */
function dump(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name");
    const rows = tables.all().map(({ name }) => {
      return [String(name), db.prepare(`SELECT * FROM "${name}"`).all()] as const;
    });
    return Object.fromEntries(rows);
  } finally {
    db.close();
  }
}
function version(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare("PRAGMA user_version").get()?.user_version;
  } finally {
    db.close();
  }
}
const raw = (path: string, sql: string) => {
  const db = new DatabaseSync(path);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
};

/* The journal */

test("every new entry says who wrote it, by the connection and not by what was sent", async () => {
  const c = await catalog();
  try {
    const plan = writer(c.store);
    const id = await plan(opening);
    await plan(turn(id, "Start with drums"), "Builder");
    await plan(turn(id, "Then pads"), "Builder", "build-1");
    await plan({ type: "drop", ideaId: id });
    await plan({ type: "back", ideaId: id });
    await plan({ type: "promote", ideaId: id, draft: preview(c.store.planning(), id) });
    const step = { instruction: "Read", gate: true, evidence: "Notes" };
    const content = { title: "Review", purpose: "Check it", steps: [step] };
    await plan({ type: "publish", kind: "Skill", content }, "Builder", "build-1");
    const mine = { actor: "Owner" };
    const theirs = { actor: "Agent", agent: "Builder" };
    expect(c.store.planning().map((e) => e.by)).toEqual([
      ...[mine, theirs, { ...theirs, session: "build-1" }, mine, mine, mine],
      { ...theirs, session: "build-1" },
    ]);
    // `planReply` is what main.ts registers. The session is the one in who holds a claim.
    const caller = { authorize: () => {}, client: "g", name: "Scout" };
    const note = () => ({
      requestId: uuid(),
      expected: c.store.planning().length,
      action: opening,
    });
    const said = async (more: object, extra: object = {}) =>
      planReply({ ...caller, ...more } as Parameters<typeof planReply>[0], c.store, {
        ...note(),
        ...extra,
      });
    expect(await said({ holder: "g/scout-7" })).toMatchObject({
      entry: { by: { actor: "Agent", agent: "Scout", session: "scout-7" } },
    });
    const none = await said({ holder: "g" });
    expect(none.ok && none.entry.by).toEqual({ actor: "Agent", agent: "Scout" });
    const owner = await said({ client: undefined, holder: undefined });
    expect(owner.ok && owner.entry.by).toEqual(mine);
    // Nobody says it themselves.
    expect(await said({}, { by: mine })).toEqual({ ok: false, reason: "invalid" });
  } finally {
    c.store.close();
  }
});

test("a move makes a parked idea of the owner's with the whole conversation, and ends the free one", async () => {
  const c = await catalog();
  try {
    const plan = writer(c.store);
    c.act(issue("Trim the oscillator"));
    const id = await plan(opening, "Builder");
    const long = "Pads. ".repeat(600).trim();
    for (let i = 0; i < 7; i++) await plan(turn(id, `${i} ${long}`, "Field notes"), "Builder");
    await plan(turn(id, "> **1. Idea, by the owner**\r\n\u2028# Really"));
    const had = c.store.planning();
    const before = c.get();
    const text = copied(had, id);
    const moved = await plan({ type: "move", ideaId: id, projectId: c.id });
    const entry = c.store.planning().at(-1);
    const item = entry?.into?.item as string;
    expect(entry).toMatchObject({
      requestId: moved,
      by: { actor: "Owner" },
      into: { projectId: c.id, item },
    });
    // It isn't what a promotion made, which the project page looks for.
    expect(entry).not.toHaveProperty("projectId");
    // Nothing that was written before is touched.
    expect(c.store.planning().slice(0, -1)).toEqual(had);
    const p = c.get();
    expect(p.history.slice(0, before.revision)).toEqual(before.history);
    expect(workspace(p).items.get(item)).toMatchObject({
      title: "Sampler",
      description: text.description,
      kind: "Issue",
      ...{ suggestion: "parked", lane: "Later", stage: "To do", origin: "idea" },
    });
    const added = p.history.slice(before.revision);
    expect(text.comments.length).toBeGreaterThan(1);
    const notes = added.flatMap(({ work }) => (work?.type === "comment" ? [work.note] : []));
    expect(notes).toEqual(text.comments);
    expect(added).toHaveLength(1 + notes.length);
    // Entry for entry it is what the owner's own comments would have written.
    let own: Project = { ...before, id: uuid() };
    const at = new Date(entry?.at as string);
    const write = (action: object, requestId: string = uuid()) => {
      const [projectId, expectedRevision] = [own.id, own.revision];
      const cmd = { requestId, projectId, expectedRevision, action: action as never };
      own = applyWork(own, cmd, "desktop-owner", at);
    };
    const fields = { ...workspace(p).items.get(item), title: "Sampler" };
    for (const key of ["id", "revision", "lease", "suggestion", "origin"])
      delete fields[key as keyof typeof fields];
    write({ type: "create", fields, suggest: "park", origin: "idea" }, item);
    for (const note of text.comments) write({ type: "comment", id: item, note });
    // Only which answer an entry is part of tells one write from several (B166).
    const entries = ({ history }: Project) => history.map(({ part: _part, ...e }) => e);
    expect(entries(own)).toEqual(entries(p));
    // It is one idea in the list, and the free one is with those that ended.
    const list = ideaList([p], c.store.planning());
    expect(list.ideas.map((r) => r.id)).toEqual([item]);
    expect(list.ended.map((r) => [r.id, r.ended.how])).toEqual([[id, "moved"]]);
    // No agent decides on it, whatever its access.
    c.act({ type: "level", level: "delegated" });
    for (const outcome of ["accept", "drop"] as const)
      expect(
        refusal(() => c.send({ type: "triage", id: item, outcome, note: "Fits" }, asCoordinator)),
      ).toHaveProperty("reason");
  } finally {
    c.store.close();
  }
});

test("a move happens once: sent again, late, from two windows, on an ended idea or nowhere", async () => {
  const path = join(folder(), "catalog.sqlite");
  const c = await catalog(path);
  const second = await openCatalog(path);
  try {
    const plan = writer(c.store);
    const [one, two, three] = [await plan(opening), await plan(opening), await plan(opening)];
    const state = () => [all(c.store), c.store.planning()];
    const move = (ideaId: string, projectId = c.id) => ({
      requestId: uuid(),
      expected: c.store.planning().length,
      action: { type: "move", ideaId, projectId },
    });
    const cmd = move(one);
    const late = move(two);
    // The project moved on since the window read it, which is no reason to refuse.
    c.act(issue("Trim the oscillator"));
    const first = await c.store.plan(cmd, undefined);
    const after = state();
    const { revision } = c.get();
    expect(await second.plan(cmd, undefined)).toEqual(first);
    // The same request with another project is another write.
    const other = { ...cmd, action: { ...cmd.action, projectId: "elsewhere" } };
    const wrong = [
      late,
      other,
      move(one),
      { ...move(one), action: { type: "drop", ideaId: one } },
      { ...move(one), action: { type: "back", ideaId: one } },
      { ...move(one), action: turn(one, "Late") },
      {
        ...move(one),
        action: { type: "promote", ideaId: one, draft: preview(c.store.planning(), two) },
      },
      move(two, "no such project"),
    ];
    for (const input of wrong)
      await expect(c.store.plan(input, undefined), JSON.stringify(input)).rejects.toThrow(
        "Conflict",
      );
    await expect(c.store.plan(move(uuid()), undefined)).rejects.toThrow();
    expect(state()).toEqual(after);
    // Two windows at once, to the same project and with the same journal.
    const pair = [move(two), move(two)];
    const results = await Promise.allSettled([
      c.store.plan(pair[0], undefined),
      second.plan(pair[1], undefined),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(c.get().revision).toBe(revision + 1);
    // Another program can write between the first look and the lock, here as the write is checked.
    const four = await plan(opening);
    const [mine, theirs] = [move(four), move(four)];
    let late2: Promise<unknown> | undefined;
    const between = (input: object) => () => {
      late2 = second.plan(input, undefined);
    };
    await expect(c.store.plan(mine, undefined, between(theirs))).rejects.toThrow("Conflict");
    await late2;
    expect(c.get().revision).toBe(revision + 2);
    // And when that was this very write, sent twice, the answer is the same.
    const five = move(await plan(opening));
    const answer = await c.store.plan(five, undefined, between(five));
    expect(await late2).toEqual(answer);
    expect(c.get().revision).toBe(revision + 3);
    // Promoted, it doesn't move either.
    await plan({ type: "promote", ideaId: three, draft: preview(c.store.planning(), three) });
    await expect(c.store.plan(move(three), undefined)).rejects.toThrow("Conflict");
    // The database itself refuses it, whatever a later build would try.
    expect(() =>
      raw(
        path,
        `INSERT INTO planning(position,requestId,record,promotedIdea) VALUES(99,'x','{}','${one}')`,
      ),
    ).toThrow("UNIQUE");
  } finally {
    second.close();
    c.store.close();
  }
});

test("a move that fails half-way leaves neither the idea in the project nor its end", async () => {
  const path = join(folder(), "catalog.sqlite");
  const c = await catalog(path);
  try {
    const plan = writer(c.store);
    const id = await plan(opening);
    for (let i = 0; i < 9; i++) await plan(turn(id, "Pads. ".repeat(600).trim()));
    const before = dump(path);
    const stop = "BEGIN SELECT RAISE(ABORT,'stop'); END";
    const where = [
      "BEFORE INSERT ON planning",
      // The second comment, so that the item and one comment are there already.
      `BEFORE INSERT ON history WHEN new.revision=${c.get().revision + 3}`,
      "AFTER UPDATE ON project",
    ];
    const cmd = { type: "move", ideaId: id, projectId: c.id };
    for (const when of where) {
      raw(path, `CREATE TRIGGER interrupt ${when} ${stop}`);
      await expect(plan(cmd), when).rejects.toThrow("stop");
      raw(path, "DROP TRIGGER interrupt");
      expect(dump(path), when).toEqual(before);
    }
    await plan(cmd);
    expect(c.store.planning().at(-1)?.into?.projectId).toBe(c.id);
  } finally {
    c.store.close();
  }
});

test("a dropped idea takes nothing until it is put back, and then goes on", async () => {
  const c = await catalog();
  try {
    const plan = writer(c.store);
    const id = await plan(opening);
    const how = () => conversation(c.store.planning(), id).ended?.how;
    const draft = preview(c.store.planning(), id);
    await expect(plan({ type: "back", ideaId: id })).rejects.toThrow("Conflict");
    await plan({ type: "drop", ideaId: id });
    expect(how()).toBe("dropped");
    const others = [
      turn(id, "Late"),
      { type: "promote", ideaId: id, draft },
      { type: "move", ideaId: id, projectId: c.id },
      { type: "drop", ideaId: id },
    ];
    const before = [all(c.store), c.store.planning()];
    for (const action of others) await expect(plan(action)).rejects.toThrow("Conflict");
    expect([all(c.store), c.store.planning()]).toEqual(before);
    await plan({ type: "back", ideaId: id });
    expect(how()).toBeUndefined();
    await plan(turn(id, "On second thought"));
    await plan({ type: "drop", ideaId: id });
    await plan({ type: "back", ideaId: id });
    await plan({ type: "move", ideaId: id, projectId: c.id });
    expect(how()).toBe("moved");
    const { comments, description } = copied(c.store.planning(), id);
    expect(description + comments.join()).toContain("> On second thought");
  } finally {
    c.store.close();
  }
});

test("a backup, a restore and an export keep it all, and published work stays as it was", async () => {
  const dir = folder();
  const path = join(dir, "catalog.sqlite");
  const c = await catalog(path);
  const plan = writer(c.store);
  const step = { instruction: "Read", gate: true, evidence: "Notes" };
  const content = { title: "Review", purpose: "Check it", steps: [step] };
  const skill = await plan({ type: "publish", kind: "Skill", content });
  const steps = [{ ...step, skillId: skill }];
  await plan({ type: "publish", kind: "Workflow", content: { ...content, steps } });
  const published = definitions(c.store.planning());
  const [one, two] = [await plan(opening), await plan(opening, "Builder")];
  await plan({ type: "move", ideaId: one, projectId: c.id });
  await plan({ type: "drop", ideaId: two });
  const kept = [c.store.planning(), all(c.store)];
  c.store.close();
  const saved = await saveBackup(path);
  restoreBackup(saved, join(dir, "restored"));
  const restored = await openCatalog(join(dir, "restored", "catalog.sqlite"));
  try {
    expect([restored.planning(), all(restored)]).toEqual(kept);
    expect(definitions(restored.planning())).toEqual(published);
  } finally {
    restored.close();
  }
  await exportCatalog(dir, join(dir, "export"));
  const { entries } = JSON.parse(readFileSync(join(dir, "export", "planning.json"), "utf8"));
  expect(entries).toEqual(kept[0]);
});

/* The one time that Later is sorted */

/** The catalog as an older build left it: with its number, and without the tables it didn't have. */
function older(path: string, schema: number) {
  const later = [
    ...[["discussion_watch", 32] as const, ["discussion_receipt", 32] as const],
    ...[["alert_acknowledgement", 30] as const, ["acknowledgement", 28] as const],
    ["discussion", 27] as const,
  ];
  for (const [name, since] of later) if (schema < since) raw(path, `DROP TABLE ${name}`);
  raw(path, `PRAGMA user_version=${schema}`);
}
const epic = (title: string) => ({ type: "create", fields: { kind: "Epic", title } }) as WorkInput;
const later = (title: string, more: object = {}, extra: object = {}) =>
  issue(title, { lane: "Later", ...more }, extra);
/** What an owner may have in Later: ideas, plans, and what else is in a catalog. */
async function filled(path: string) {
  const c = await catalog(path);
  const plan = writer(c.store);
  const area = c.act(epic("Sound"));
  const first = c.act(later("A second voice"));
  const second = c.act(later("A wooden case", { parent: area, description: "Walnut" }));
  c.move(second, { title: "A walnut case" });
  // The owner finished that area, and says nothing of the idea in it with that.
  c.move(area, { stage: "Done" });
  const plans = [
    c.act(later("Print the manual", { due: "2027-01-01" })),
    c.act(later("Order knobs")),
    c.act(later("Trim it again")),
    c.act(issue("Trim the oscillator")),
  ];
  c.act({ type: "comment", id: plans[1] as string, note: "Before the show" });
  c.act(issue("Test it", { dependencies: [plans[2]] }));
  c.act(issue("Hum at 50 Hz", {}, { suggest: true }), asBuilder);
  // A project with nothing to sort, and one more with an idea.
  const make = (title: string, key: string) =>
    c.store.save({
      ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
      fields: { title, key, brief: "Synthetic", tags: ["Sound"] },
    }).id;
  const [quiet, lamp] = [make("Radio", "RA"), make("Desk lamp", "DL")];
  const add = (projectId: string, action: WorkInput) => {
    const requestId = uuid();
    const expectedRevision = c.store.get(projectId)?.revision;
    c.store.work({ projectId, requestId, expectedRevision, action }, "desktop-owner");
    return requestId;
  };
  add(quiet, issue("Solder the coil"));
  const dimmer = add(lamp, later("A dimmer"));
  const idea = await plan(opening);
  await plan(turn(idea, "Pads"), "Builder");
  const step = { instruction: "Read", gate: true, evidence: "Notes" };
  await plan({
    ...{ type: "publish", kind: "Skill" },
    content: { title: "Review", purpose: "Check it", steps: [step] },
  });
  const projects = all(c.store);
  c.store.close();
  return { id: c.id, quiet, lamp, ideas: { [c.id]: [first, second], [lamp]: [dimmer] }, projects };
}
/** What the sorting should make of a project, worked out here: one entry of Hub's for each idea. */
function expected(p: Project, ideas: readonly string[], at: string) {
  const { id: _id, revision, history, locations: _locations, ...facts } = p;
  const entries = ideas.map((idea, i) => {
    const item = workspace(p).items.get(idea);
    const parked = { ...item, suggestion: "parked", revision: revision + 1 + i };
    const work = { type: "triage", item: parked, triage: { outcome: "park" } };
    return {
      actor: "Migration",
      at,
      before: facts,
      after: facts,
      work,
      revision: revision + 1 + i,
    };
  });
  return { ...p, revision: revision + ideas.length, history: [...history, ...entries] };
}

for (const schema of [22, 34, 35])
  test(`a catalog of schema ${schema} is backed up and sorted once, and nothing else changes`, async () => {
    const dir = folder();
    const path = join(dir, "catalog.sqlite");
    const { ideas, projects } = await filled(path);
    older(path, schema);
    const before = dump(path);
    const upgraded = await openCatalog(path);
    const after = all(upgraded);
    upgraded.close();
    expect(version(path)).toBe(46);
    const at = after.flatMap((p) => p.history).find((e) => e.actor === "Migration")?.at as string;
    expect(after).toEqual(projects.map((p) => expected(p, ideas[p.id] ?? [], at)));
    // Row for row: only those entries are new, and only the projects' own revision has moved.
    const now = dump(path);
    for (const [name, rows] of Object.entries(before)) {
      if (name === "project" || name === "history" || name.startsWith("project_search")) continue;
      // Worked out again from the history, with what is new in it (B160).
      if (name === "state" || name === "state_block") continue;
      expect(now[name], name).toEqual(rows);
    }
    const had = new Set((before.history ?? []).map((row) => JSON.stringify(row)));
    const added = (now.history ?? []).filter((row) => !had.has(JSON.stringify(row)));
    expect(added).toHaveLength(3);
    expect(now.history).toHaveLength(had.size + 3);
    for (const row of added) expect(row).toMatchObject({ requestId: null, command: null });
    const still = (rows: Record<string, unknown>[] = []) =>
      rows.map(({ revision: _revision, ...row }) => row);
    expect(still(now.project)).toEqual(still(before.project));
    // Opened again there is nothing left to do, and what is put in Later from now on is a plan.
    const c = await openCatalog(path);
    const [p] = all(c);
    if (!p) throw Error("No project");
    const planned = uuid();
    const write = { projectId: p.id, requestId: planned, expectedRevision: p.revision };
    c.work({ ...write, action: later("A clock") }, "desktop-owner");
    c.close();
    const written = dump(path);
    const again = await openCatalog(path);
    expect(workspace(again.get(p.id) as Project).items.get(planned)).not.toHaveProperty(
      "suggestion",
    );
    again.close();
    expect(dump(path)).toEqual(written);
    // One backup, which an older build opens, as it was. A restore of it is sorted when it is opened.
    const backups = readdirSync(`${path}.backups`);
    expect(backups).toHaveLength(1);
    const back = join(dir, "back");
    restoreBackup(join(`${path}.backups`, backups[0] as string), back);
    const file = join(back, "catalog.sqlite");
    expect([version(file), dump(file)]).toEqual([schema, before]);
    const restored = await openCatalog(file);
    const sorted = all(restored);
    restored.close();
    const then = sorted.flatMap((q) => q.history).find((e) => e.actor === "Migration")?.at;
    expect(sorted).toEqual(projects.map((q) => expected(q, ideas[q.id] ?? [], then as string)));
  });

test("a backup from after the update isn't sorted again", async () => {
  const dir = folder();
  const path = join(dir, "catalog.sqlite");
  const { projects } = await filled(path);
  // This build wrote it, so what is in Later is planned though nothing but its words is there.
  const saved = await saveBackup(path);
  restoreBackup(saved, join(dir, "back"));
  const restored = await openCatalog(join(dir, "back", "catalog.sqlite"));
  try {
    expect(all(restored)).toEqual(projects);
    expect(projects.flatMap((p) => plainLater(p, new Set()))).toHaveLength(3);
  } finally {
    restored.close();
  }
});

test("an update that fails half-way leaves the catalog as it was, with its number", async () => {
  for (const schema of [22, 34, 35]) {
    const path = join(folder(), "catalog.sqlite");
    const { projects } = await filled(path);
    older(path, schema);
    // The last thing it writes, when the first project is already sorted.
    const entries = projects.find((p) => p.title === "Desk lamp") as Project;
    const { revision } = entries;
    raw(
      path,
      `CREATE TRIGGER interrupt BEFORE INSERT ON history WHEN new.projectId='${entries.id}' AND new.revision=${revision + 1} BEGIN SELECT RAISE(ABORT,'stop'); END`,
    );
    const before = dump(path);
    await expect(openCatalog(path)).rejects.toThrow("stop");
    expect([version(path), dump(path)]).toEqual([schema, before]);
    raw(path, "DROP TRIGGER interrupt");
    const upgraded = await openCatalog(path);
    expect(
      all(upgraded)
        .flatMap((p) => p.history)
        .filter((e) => e.actor === "Migration"),
    ).toHaveLength(3);
    upgraded.close();
  }
});

test("two programs that open an old catalog at once sort it once", async () => {
  const path = join(folder(), "catalog.sqlite");
  await filled(path);
  older(path, 35);
  const opened = await Promise.all([openCatalog(path), openCatalog(path)]);
  try {
    for (const store of opened)
      expect(
        all(store)
          .flatMap((p) => p.history)
          .filter((e) => e.actor === "Migration"),
      ).toHaveLength(3);
  } finally {
    for (const store of opened) store.close();
  }
});

test("what a discussion names stays planned, also from another project", async () => {
  const path = join(folder(), "catalog.sqlite");
  const { id, lamp, ideas } = await filled(path);
  const c = await openCatalog(path);
  const owner: Voice = { kind: "Owner" };
  const discuss = (projectId: string, discussion: string | null, action: object, more = {}) => {
    const requestId = uuid();
    const cmd = { requestId, projectId, discussion, action, ...more };
    c.discuss(cmd, "desktop-owner", owner);
    return requestId;
  };
  const start = {
    ...{ type: "start", kind: "question", subject: "Which wood?" },
    ...{ body: "Walnut or oak?", to: null, audience: "project" },
  };
  const talk = discuss(id, null, start);
  const [first, second] = ideas[id] as [string, string];
  discuss(id, talk, { type: "link", item: second });
  // The lamp's own idea is named in a discussion that belongs to the synth.
  const guest = { project: lamp, name: null };
  discuss(id, talk, { type: "share", guest, from: talk, seen: 2 });
  discuss(lamp, talk, { type: "link", item: (ideas[lamp] as string[])[0] });
  const fields = { kind: "Issue", title: "Buy oak", lane: "Later" };
  const expectedRevision = c.get(id)?.revision;
  const follow = discuss(id, talk, { type: "followUp" }, { item: { expectedRevision, fields } });
  c.close();
  older(path, 35);
  const upgraded = await openCatalog(path);
  try {
    const parked = all(upgraded).flatMap((p) =>
      [...workspace(p).items.values()].filter((i) => i.suggestion === "parked").map((i) => i.id),
    );
    expect(parked).toEqual([first]);
    expect(workspace(upgraded.get(id) as Project).items.get(follow)?.lane).toBe("Later");
  } finally {
    upgraded.close();
  }
});

describe("what is named by its key stays planned, wherever in the catalog that is written", () => {
  // Alone each, from outside the project of the idea it names, or in what isn't history.
  const says: Record<string, (c: Named, key: string) => unknown> = {
    "another project": ({ write, lamp }, key) =>
      write(lamp, issue("Print the case", { description: `Do ${key} first` })),
    "another project's comment": ({ write, lamp }, key) => {
      const id = write(lamp, issue("Print the case"));
      write(lamp, { type: "comment", id, note: `As in ${key.toLowerCase()}` });
    },
    "a discussion": ({ store, lamp }, key) => {
      const start = { type: "start", kind: "question", subject: "What is next?", to: null };
      const action = { ...start, body: `Is ${key} next?`, audience: "project" };
      const cmd = { requestId: uuid(), projectId: lamp, discussion: null, action };
      store.discuss(cmd, "desktop-owner", { kind: "Owner" });
    },
    "a free idea": ({ plan }, key) => plan({ ...opening, text: `More of ${key}` }),
    "what somebody adds to one": async ({ plan }, key) =>
      plan(turn(await plan(opening), `First ${key}`), "Builder"),
    "nothing at all": () => {},
  };
  // One catalog for all, copied for each: writing it takes far longer than the update does.
  let base: Awaited<ReturnType<typeof filled>>;
  let home: string;
  beforeAll(async () => {
    home = temp();
    base = await filled(join(home, "catalog.sqlite"));
  });
  afterAll(() => rmSync(home, { recursive: true, force: true }));
  for (const [where, say] of Object.entries(says))
    for (const renamed of [false, true])
      test(`${where}${renamed ? ", by a key the project had before" : ""}`, async () => {
        const path = join(folder(), "catalog.sqlite");
        copyFileSync(join(home, "catalog.sqlite"), path);
        const { id, lamp, ideas } = base;
        const store = await openCatalog(path);
        const write = (projectId: string, action: WorkInput) => {
          const requestId = uuid();
          const expectedRevision = store.get(projectId)?.revision;
          store.work({ projectId, requestId, expectedRevision, action }, "desktop-owner");
          return requestId;
        };
        const [first, second] = ideas[id] as [string, string];
        const key = itemKeys(store.get(id) as Project).get(first) as string;
        await say({ store, plan: writer(store), write, lamp }, key);
        // The owner gave the project another key since. The old one still means it.
        if (renamed) {
          const p = store.get(id) as Project;
          const fields = { ...details(p), key: "QS" };
          const change = {
            version: 2,
            requestId: uuid(),
            id,
            expectedRevision: p.revision,
            fields,
          };
          store.save(change);
        }
        store.close();
        older(path, 35);
        const upgraded = await openCatalog(path);
        const parked = all(upgraded).flatMap((p) =>
          [...workspace(p).items.values()]
            .filter((i) => i.suggestion === "parked")
            .map((i) => i.id),
        );
        upgraded.close();
        const others = [second, ...(ideas[lamp] as string[])];
        const left = where === "nothing at all" ? [first, ...others] : others;
        expect(parked.sort()).toEqual(left.sort());
      });
});
type Named = {
  store: Store;
  plan: ReturnType<typeof writer>;
  write: (projectId: string, action: WorkInput) => string;
  lamp: string;
};

test("what is written of an area elsewhere says nothing of the ideas in it", async () => {
  const path = join(folder(), "catalog.sqlite");
  const { id, lamp, ideas } = await filled(path);
  const store = await openCatalog(path);
  const write = (projectId: string, action: WorkInput) => {
    const requestId = uuid();
    const expectedRevision = store.get(projectId)?.revision;
    store.work({ projectId, requestId, expectedRevision, action }, "desktop-owner");
    return requestId;
  };
  const area = write(id, {
    type: "create",
    fields: { kind: "Epic", title: "Voices" },
  } as WorkInput);
  const voice = write(id, later("A fifth voice", { parent: area }));
  const key = itemKeys(store.get(id) as Project).get(area);
  write(lamp, issue("Print the case", { description: `The rest of ${key} (${area}) can wait` }));
  // A text with its key can be as long as an ID, and still only mentions it.
  const work = write(id, issue("Order the keys"));
  const note = `See ${key} for the rest of it`.padEnd(area.length, ".");
  write(id, { type: "comment", id: work, note });
  store.close();
  older(path, 35);
  const upgraded = await openCatalog(path);
  const parked = all(upgraded).flatMap((p) =>
    [...workspace(p).items.values()].filter((i) => i.suggestion === "parked").map((i) => i.id),
  );
  upgraded.close();
  expect(parked.sort()).toEqual([voice, ...Object.values(ideas).flat()].sort());
});

test("up to schema 16 the grant beside an entry says that an agent wrote it", async () => {
  const path = join(folder(), "catalog.sqlite");
  const { id, ideas, projects } = await filled(path);
  const store = await openCatalog(path);
  // As those builds did: what an agent writes has the owner as its author, and the grant beside it.
  const write = (action: WorkInput, client = "desktop-owner") => {
    const requestId = uuid();
    const expectedRevision = store.get(id)?.revision;
    store.work({ projectId: id, requestId, expectedRevision, action }, client);
    return requestId;
  };
  const edit = (one: string, fields: object) => {
    const item = workspace(store.get(id) as Project).items.get(one);
    if (!item) throw Error("No item");
    return { type: "edit", id: one, fields: { ...fieldsOf(item), ...fields } } as WorkInput;
  };
  write(later("Order the panels"), "grant-1");
  const reworded = write(later("A battery"));
  write(edit(reworded, { description: "Two cells, by May" }), "grant-1");
  const started = write(epic("Case"));
  write(later("A lid", { parent: started }));
  write(edit(started, { stage: "Doing" }), "grant-1");
  const own = write(later("A strap"));
  write(edit(own, { description: "Leather" }));
  const p = store.get(id) as Project;
  expect(new Set(p.history.slice(-8).map((e) => e.actor))).toEqual(new Set(["Owner"]));
  store.close();
  older(path, 16);
  const upgraded = await openCatalog(path);
  const parked = all(upgraded).flatMap((q) =>
    [...workspace(q).items.values()].filter((i) => i.suggestion === "parked").map((i) => i.id),
  );
  upgraded.close();
  expect(projects).toHaveLength(3);
  expect(parked.sort()).toEqual([...Object.values(ideas).flat(), own].sort());
});

/** A catalog that this build has updated, and one of the ideas Hub sorted in it. */
async function updated() {
  const path = join(folder(), "catalog.sqlite");
  const { id, ideas, projects } = await filled(path);
  older(path, 35);
  const store = await openCatalog(path);
  const get = () => store.get(id) as Project;
  const act = (action: WorkInput, agent?: string) => {
    const requestId = uuid();
    const cmd = { projectId: id, requestId, expectedRevision: get().revision, action };
    const client = agent ? "c/lead" : "desktop-owner";
    store.work(cmd, client, agent, undefined, undefined, !!agent);
    return requestId;
  };
  const was = projects.find((p) => p.id === id) as Project;
  const item = (one: string) => workspace(get()).items.get(one);
  return { store, id, was, get, act, item, ideas: ideas[id] as [string, string] };
}

test("what Hub sorted reads as Hub's doing, and is no news to anybody", async () => {
  const u = await updated();
  try {
    const p = u.get();
    const [first] = u.ideas;
    const entry = p.history.find((e) => e.actor === "Migration");
    if (!entry) throw Error("Nothing sorted");
    expect(author(entry)).toBe("Hub");
    expect(entrySays(entry)).toBe("Hub kept this as an idea during an update");
    const said = decidedWords(p, first);
    expect(said).toEqual({
      words: "Hub kept this as an idea when it was updated.",
      said: "Hub kept this as an idea when it was updated",
      ...{ at: entry.at, outcome: "park" },
    });
    const item = u.item(first);
    if (!item) throw Error("No item");
    const words = "Hub kept this as an idea when it was updated";
    expect(answeredWords(p, item)).toBe(`${words}, so there's nothing left to decide.`);
    // Whoever reads the item sees the same, and that nobody works on it.
    const grant = { client: "c/lead", name: "Coordinator", projectId: u.id, write: true };
    const request = { schemaVersion: 1, requestId: uuid(), operation: "inspect" };
    expect(dispatch(u.store, grant, { ...request, payload: { id: first } })).toMatchObject({
      triage: { state: "parked", answer: { outcome: "parked", by: "Hub" } },
      levelSays: expect.stringContaining("This is parked as an idea, so nobody works on it."),
    });
    // An agent that tries is told the same, and the owner that it can't go back to the new ones.
    u.act({ type: "level", level: "delegated" });
    const drop = { type: "triage", id: first, outcome: "drop", note: "Nobody needs it" } as const;
    expect(refusal(() => u.act(drop, "Coordinator"))).toEqual({
      ...{ reason: "invalid", why: `${words}, so there's nothing left to decide.` },
    });
    expect(refusal(() => u.act({ type: "triage", id: first, outcome: "back" }))).toEqual({
      ...{ reason: "invalid", why: `${words}, so it can't go back to the new bugs and ideas.` },
    });
    // No line in the feed or in what changed, and the project is as quiet as it was.
    expect(feedEvents(p)).toEqual(feedEvents({ ...u.was, id: uuid() }));
    expect(historySince(p, 0, allThere, 100)).toEqual(
      historySince({ ...u.was, id: uuid() }, 0, allThere, 100),
    );
    expect(historySince(p, u.was.revision, allThere)).toEqual({ history: [], next: null });
    const wide = { projects: [p], now: now.getTime() } as Parameters<typeof needsYou>[0];
    const narrow = { ...wide, projects: [u.was] };
    expect(needsYou(wide).map((r) => r.title)).toEqual(needsYou(narrow).map((r) => r.title));
    expect(lastTouched(p)).toBe(u.was.history.at(-1)?.at);
    for (const one of u.ideas) {
      const had = workspace(u.was).items.get(one);
      const at = u.was.history[(had?.revision ?? 0) - 1]?.at;
      expect(lastTouched(p, workspace(p).items.get(one))).toBe(at);
    }
  } finally {
    u.store.close();
  }
});

test("the update itself doesn't count as somebody touching a project", () => {
  const b = bench();
  b.act(later("A second voice"));
  const { p } = b.state;
  const month = new Date(now.getTime() + 40 * 86_400_000);
  const entry = { ...p.history.at(-1), actor: "Migration", at: month.toISOString() };
  const item = { ...b.item([...workspace(p).items.keys()][0] as string), suggestion: "parked" };
  const work = { type: "triage", item, triage: { outcome: "park" } };
  const history = [...p.history, { ...entry, revision: p.revision + 1, work }];
  const after = { ...p, revision: p.revision + 1, history } as Project;
  expect(lastTouched(after)).toBe(lastTouched(p));
});

test("Accept puts what Hub sorted back in Later, and anything else in Next", async () => {
  const u = await updated();
  try {
    const [first, second] = u.ideas;
    const lane = (id: string) => [u.item(id)?.suggestion, u.item(id)?.lane, u.item(id)?.stage];
    // Both of the owner's ways to accept, and under other work.
    // The second is in an area that is done, which is no reason to refuse it.
    u.act({ type: "accept", id: second });
    expect(lane(second)).toEqual(["accepted", "Later", "To do"]);
    const under = u.act({ type: "create", fields: { kind: "Epic", title: "Case" } } as WorkInput);
    u.act({ type: "triage", id: first, outcome: "accept", under });
    expect(lane(first)).toEqual(["accepted", "Later", "To do"]);
    expect(u.item(first)?.parent).toBe(under);
    // Once the owner parks it themselves it is their answer, and Accept means what it always did.
    u.act({ type: "triage", id: first, outcome: "park" });
    expect(decidedWords(u.get(), first)?.words).toBe("You kept this for later.");
    u.act({ type: "accept", id: first });
    expect(lane(first)).toEqual(["accepted", "Next", "To do"]);
  } finally {
    u.store.close();
  }
});

test("only the owner says in which lane what Hub sorted is planned", async () => {
  const u = await updated();
  try {
    const [first, second] = u.ideas;
    u.act({ type: "level", level: "delegated" });
    const edit = (id: string, fields: object) =>
      ({ type: "edit", id, fields: { ...fieldsOf(u.item(id) as Item), ...fields } }) as WorkInput;
    // An agent can move an idea to another lane. That doesn't put it in Up next.
    u.act(edit(first, { lane: "Now" }), "Coordinator");
    expect(u.item(first)?.lane).toBe("Now");
    expect(refusal(() => u.act({ type: "accept", id: first }, "Coordinator"))).toEqual({
      reason: "forbidden",
      why: "Hub kept this as an idea when it was updated, so only the owner accepts it.",
    });
    u.act({ type: "accept", id: first });
    expect(u.item(first)).toMatchObject({ suggestion: "accepted", lane: "Later" });
    // What the owner chose since then stands, also after an agent's.
    u.act(edit(second, { lane: "Next" }));
    u.act(edit(second, { lane: "Now" }), "Coordinator");
    u.act({ type: "accept", id: second });
    expect(u.item(second)).toMatchObject({ suggestion: "accepted", lane: "Next" });
  } finally {
    u.store.close();
  }
});

test("what Hub sorted and the owner dropped is that idea again once it is put back", async () => {
  const u = await updated();
  try {
    const [first] = u.ideas;
    const was = [u.item(first), decidedWords(u.get(), first)];
    u.act({ type: "triage", id: first, outcome: "drop" });
    const back = { type: "triage", id: first, outcome: "back" } as const;
    u.act(back);
    const { revision: _r, ...now } = u.item(first) as Item;
    expect(was).toEqual([expect.objectContaining(now), decidedWords(u.get(), first)]);
    u.act({ type: "accept", id: first });
    expect(u.item(first)).toMatchObject({ suggestion: "accepted", lane: "Later" });
  } finally {
    u.store.close();
  }
});

/* The browser demo, which keeps its own copy */

/** The demo as a browser opens it, with what it had stored. */
async function browser(stored?: object) {
  const kept = new Map<string, string>();
  const key = "hub.demo.v2";
  if (stored) kept.set(key, JSON.stringify(stored));
  const full = { now: false };
  vi.resetModules();
  vi.stubGlobal("window", {});
  vi.stubGlobal("location", { protocol: "https:" });
  vi.stubGlobal("localStorage", {
    getItem: (name: string) => kept.get(name) ?? null,
    setItem: (name: string, value: string) => {
      if (full.now) throw Error("Full");
      kept.set(name, value);
    },
  });
  const demo = await import("../apps/web/catalog");
  return { demo, full, read: () => JSON.parse(kept.get(key) ?? "null") };
}

test("the demo sorts what an older one stored once, and leaves a new one alone", async () => {
  try {
    const b = bench();
    const first = b.act(later("A second voice"));
    const second = b.act(later("A wooden case"));
    const talk = [
      {
        ...{ revision: 1, id: uuid(), at: now.toISOString(), by: { kind: "Owner" } },
        ...{ type: "start", kind: "question", subject: "Which wood?", body: "Oak?" },
        ...{ to: null, audience: "project" },
      },
    ];
    const old = { version: 2, projects: [b.state.p], discussions: [] as object[] };
    const linked = { revision: 2, id: uuid(), at: now.toISOString(), by: { kind: "Owner" } };
    old.discussions.push({
      projectId: b.state.p.id,
      entries: [...talk, { ...linked, type: "link", item: second }],
    });
    const { demo, full, read } = await browser(old);
    const stands = async (id: string) => {
      const [p] = await demo.load();
      return p && workspace(p).items.get(id)?.suggestion;
    };
    // A browser with no room left shows it sorted all the same, and doesn't break.
    full.now = true;
    expect([await stands(first), read().sorted]).toEqual(["parked", undefined]);
    full.now = false;
    expect([await stands(first), await stands(second)]).toEqual(["parked", undefined]);
    const stored = read();
    expect(stored.sorted).toBe(true);
    const [p] = await demo.load();
    if (!p) throw Error("No project");
    // From now on Later is planned, and stays so when the page is opened again.
    const { submitWork } = demo;
    const result = await submitWork(p, later("A clock"));
    if (!result.ok) throw Error(JSON.stringify(result));
    const again = await browser(read());
    const [q] = await again.demo.load();
    const items = [...workspace(q as Project).items.values()];
    expect(items.map((i) => [i.title, i.suggestion])).toEqual([
      ["A second voice", "parked"],
      ["A wooden case", undefined],
      ["A clock", undefined],
    ]);
    const fresh = await browser();
    const [sample] = await fresh.demo.load();
    expect(fresh.read()).toBeNull();
    // What is the first thing anybody writes there is planned as well.
    await fresh.demo.submitWork(sample as Project, later("A clock"));
    const reopened = await browser(fresh.read());
    const written = (await reopened.demo.load()).find((one) => one.id === sample?.id) as Project;
    expect([...workspace(written).items.values()].at(-1)).toMatchObject({ title: "A clock" });
    expect(written.history.some((e) => e.actor === "Migration")).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("the demo calls Doing In progress once, and what the owner calls it after that stays (B183)", async () => {
  try {
    const called = (lists: Preferences, name: string): Preferences => ({
      ...lists,
      stages: lists.stages.map((one) => (one.id === "Doing" ? { ...one, name } : one)),
    });
    const doing = (lists: Preferences) => lists.stages.find(({ id }) => id === "Doing")?.name;
    const old = (name: string) => ({
      ...{ version: 2, projects: [bench().state.p], discussions: [], sorted: true },
      definitions: called(defaults(), name),
    });
    const first = await browser(old("Doing"));
    expect(doing(first.demo.demoSettings())).toBe("In progress");
    expect(first.read().definitions).toEqual(first.demo.demoSettings());
    // The owner can call it Doing again, which stays when the page is opened again.
    first.demo.demoSettings(called(first.demo.demoSettings(), "Doing"));
    expect(doing((await browser(first.read())).demo.demoSettings())).toBe("Doing");
    expect(doing((await browser(old("Building"))).demo.demoSettings())).toBe("Building");
  } finally {
    vi.unstubAllGlobals();
  }
});

test("the demo moves an idea into a project once, and drops one and puts it back", async () => {
  try {
    const { demo, read } = await browser();
    const plan = async (action: Parameters<typeof demo.storePlan>[1]) =>
      demo.storePlan(await demo.loadPlanning(), action);
    const start = await plan(opening);
    if (!start.ok) throw Error(start.reason);
    const id = start.entry.requestId;
    await plan({ type: "drop", ideaId: id });
    const no = { ok: false, reason: "conflict" };
    expect(await plan({ type: "move", ideaId: id, projectId: "synth" })).toEqual(no);
    await plan({ type: "back", ideaId: id });
    expect(await plan({ type: "move", ideaId: id, projectId: "nowhere" })).toEqual(no);
    const before = read();
    const moved = await plan({ type: "move", ideaId: id, projectId: "synth" });
    if (!moved.ok) throw Error(moved.reason);
    expect(moved.entry).toMatchObject({ by: { actor: "Owner" }, into: { projectId: "synth" } });
    expect(await plan({ type: "move", ideaId: id, projectId: "synth" })).toEqual(no);
    const after = read();
    expect(after.projects).toHaveLength(before.projects.length);
    const synth = (await demo.load()).find((p) => p.id === "synth") as Project;
    expect(workspace(synth).items.get(moved.entry.into?.item as string)).toMatchObject({
      ...{ title: "Sampler", suggestion: "parked", lane: "Later" },
    });
    expect(after.planning).toHaveLength(4);
  } finally {
    vi.unstubAllGlobals();
  }
});

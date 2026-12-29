import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import { Conflict, list } from "../packages/core";
import { joined, listSince, revisionsOf } from "../packages/core/since";
import { workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { place, removedHub, synthFolder, uuid, word } from "./fixtures/removed";

/* Taking a project out of Hub and putting it back (B145, W27, ADR 0072). Made-up projects only. */

const temp = () => mkdtempSync(join(tmpdir(), "hub-removed-"));
const why = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof Conflict ? (error.why ?? "conflict") : String(error);
  }
  return "went through";
};
/** Every row of the file but the ones that say what is removed, to compare it whole. */
function rows(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const tables = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'project_search%' AND name<>'removed_project' ORDER BY name",
      )
      .all()
      .map((row) => String(row.name));
    return Object.fromEntries(
      tables.map((name) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]),
    );
  } finally {
    db.close();
  }
}

test("removing changes nothing of a project, and putting it back brings back all of it (B145)", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  try {
    const h = await removedHub(path);
    const before = h.get(h.synth);
    const [topics, shared] = [h.store.discussions(h.synth), h.store.shared(h.synth)];
    const stored = rows(path);
    h.store.remove(h.synth);
    // Not a row of it is another one: no revision, no entry in its history, no label.
    expect(rows(path)).toEqual(stored);
    expect(h.store.isRemoved(h.synth)).toBe(true);
    expect(h.store.removed()).toEqual([
      {
        id: h.synth,
        title: `${word} synth`,
        key: "SYN",
        at: expect.stringMatching(/^\d{4}-.*Z$/),
        issues: workspace(before).items.size,
        locations: before.locations,
      },
    ]);
    // Removing it again, as from another window, leaves when it was.
    const [{ at } = { at: "" }] = h.store.removed();
    h.store.remove(h.synth);
    expect(h.store.removed()[0]?.at).toBe(at);
    expect(h.store.putBack(h.synth)).toEqual(before);
    expect(h.get(h.synth)).toEqual(before);
    expect(rows(path)).toEqual(stored);
    expect(h.store.discussions(h.synth)).toEqual(topics);
    expect(h.store.shared(h.synth)).toEqual(shared);
    expect(h.store.removed()).toEqual([]);
    // Again as well, for a second window. One that never was can be neither.
    expect(h.store.putBack(h.synth)).toEqual(before);
    expect(why(() => h.store.putBack(uuid()))).toBe("unknown");
    expect(why(() => h.store.remove(uuid()))).toBe("unknown");
    // It lasts beyond this run of Hub.
    h.store.remove(h.synth);
    h.store.close();
    const next = await openCatalog(path);
    expect(next.get(h.synth)).toBeUndefined();
    expect(next.putBack(h.synth)).toEqual(before);
    next.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("nothing of a removed project is in anything Hub reads of the others (B145)", async () => {
  const { store, ...h } = await removedHub();
  store.receive(h.synth, "Builder", [{ discussion: h.ofSynth, entry: h.ofSynth, revision: 1 }]);
  store.watch(h.synth, "Builder", h.ofSynth, "follow");
  store.acknowledge({ requestId: uuid(), projectId: h.synth, event: 1 }, "g", "Builder");
  const alert = { projectId: h.synth, id: h.ofRadio, event: "question@x" };
  store.acknowledgeAlert({ requestId: uuid(), ...alert }, "g", "Builder");
  const reads = () => ({
    get: store.get(h.synth),
    all: (store.all() as Project[]).filter(({ id }) => id === h.synth),
    since: store.since({}).order.filter((id) => id === h.synth),
    sinceOld: store
      .since({ [h.synth]: 1 })
      .projects.flatMap(({ id, read }) => (id === h.synth ? [read()] : [])),
    key: store.keyOwner("SYN"),
    linkedKeys: [...store.linkedKeys()],
    linked: store.linkedLocations()(place(synthFolder, "77")),
    places: store.locationList(),
    discussed: store.discussedProjects().filter((id) => id === h.synth),
    discussions: store.discussions(h.synth),
    one: store.discussions(h.synth, h.ofSynth),
    itsGuests: store.shared(h.synth),
    toRadio: store.shared(h.radio),
    last: store.lastDiscussed(h.synth),
    with: store.discussionWith(h.ofSynth, h.radio),
    after: store.discussedSince(h.synth, null, 100),
    afterInRadio: store
      .discussedSince(h.radio, null, 100)
      ?.filter(({ discussion }) => discussion === h.ofSynth),
    receipts: store.receipts(h.synth),
    watches: store.watches(h.synth, "Builder"),
    dealt: store.acknowledgements(h.synth),
    alerts: store.alertAcknowledgements(h.synth),
    dealtIn: store.dealtIn(h.ofRadio, h.radio),
  });
  const before = reads();
  for (const [name, value] of Object.entries(before))
    expect([name, Array.isArray(value) ? value.length > 0 : !!value]).toEqual([name, true]);
  store.remove(h.synth);
  const none = { get: undefined, key: undefined, linked: false, last: null, with: null };
  const empty = Object.fromEntries(Object.keys(before).map((name) => [name, [] as unknown]));
  expect(reads()).toEqual({ ...empty, ...none });
  // A place in what was said that is out of Hub is one that Radio's agents don't know.
  expect(store.discussedSince(h.radio, h.ofSynth, 100)).toBeUndefined();
  expect(JSON.stringify([store.all(), store.locationList(), store.shared(h.radio)])).not.toContain(
    word,
  );
  store.putBack(h.synth);
  expect(reads()).toEqual(before);
  store.close();
});

test("nothing is written in a removed project, whoever asks and however it is sent (B145)", async () => {
  const { store, ...h } = await removedHub();
  const p = h.get(h.synth);
  const digest = "a".repeat(64);
  const work = {
    ...{ projectId: h.synth, requestId: uuid(), expectedRevision: p.revision },
    action: { type: "comment", id: h.filter, note: "Late" },
  };
  const sent = { ...work, requestId: uuid() };
  store.work(sent, "g-Builder", "Builder");
  const topic = {
    ...{ projectId: h.synth, requestId: uuid(), discussion: null },
    action: {
      ...{ type: "start", kind: "question", subject: "Late", body: "Late" },
      ...{ to: null, audience: "project" },
    },
  };
  store.discuss(topic, "desktop-owner", { kind: "Owner" });
  const change = {
    ...{ version: 2, requestId: uuid(), id: h.synth, expectedRevision: h.get(h.synth).revision },
    fields: { title: "Late", key: "SYN" },
  };
  store.save(change);
  const last = h.get(h.synth);
  store.remove(h.synth);
  const owner = { kind: "Owner" } as const;
  const writes = {
    work: () => store.work(work, "g-Builder", "Builder"),
    // Sent again after it went through: it hears no more than any other.
    workAgain: () => store.work(sent, "g-Builder", "Builder"),
    saveAgain: () => store.save(change),
    topicAgain: () => store.discuss(topic, "desktop-owner", owner),
    topic: () => store.discuss({ ...topic, requestId: uuid() }, "desktop-owner", owner),
    reply: () =>
      store.discuss(
        {
          ...{ projectId: h.radio, requestId: uuid(), discussion: h.ofSynth },
          action: { type: "reply", to: null, body: "From Radio" },
        },
        "desktop-owner",
        owner,
      ),
    watch: () => store.watch(h.synth, "Builder", h.ofSynth, "mute"),
    dealt: () =>
      store.acknowledge({ requestId: uuid(), projectId: h.synth, event: 1 }, "g", "Builder"),
    alert: () =>
      store.acknowledgeAlert(
        { requestId: uuid(), projectId: h.synth, id: h.filter, event: "late@x" },
        "g",
        "Builder",
      ),
    keep: () =>
      store.keep(
        {
          ...{ projectId: h.synth, requestId: uuid(), expectedRevision: last.revision },
          action: {
            ...{ type: "keep", id: h.oscillator },
            kept: { request: h.asked, folder: "a", name: "a.png", artifact: digest, type: "png" },
          },
        },
        new Uint8Array(),
      ),
  };
  for (const [name, run] of Object.entries(writes))
    expect([name, why(run)]).toEqual([
      name,
      name === "keep" ? expect.not.stringMatching("went") : "unknown",
    ]);
  expect(why(() => store.save({ ...change, requestId: uuid() }))).toBe("conflict");
  expect(why(() => store.recordRemote(h.synth, last.revision, null))).toBe("conflict");
  expect(
    why(() =>
      store.setLocation(
        { action: "attach", kind: "folder", projectId: h.synth, expectedRevision: last.revision },
        place("/projects/late", "78"),
      ),
    ),
  ).toBe("conflict");
  store.receive(h.synth, "Late", [{ discussion: h.ofSynth, entry: h.ofSynth, revision: 1 }]);
  // Nobody shares anything with it either.
  const shares = () => h.share(h.radio, h.start(h.radio, "Another"), h.synth);
  expect(shares).toThrow(/ok.*false/);
  expect(store.putBack(h.synth)).toEqual(last);
  expect(store.receipts(h.synth).filter(({ reader }) => reader === "Late")).toEqual([]);
  store.close();
});

test("its letters stay its own, and labels go on for it while it is away (B145)", async () => {
  const { store, ...h } = await removedHub();
  const titled = (id: string) => h.get(id).tags;
  const tag = store.preferences().tags.find(({ name }) => name === `${word} tag`);
  store.remove(h.synth);
  const add = (title: string, key?: string) =>
    store.save({
      ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
      fields: { title, ...(key ? { key } : {}) },
    });
  expect(() => add("Synthesizer", "SYN")).toThrow("Prefix");
  // Nor are they suggested to another project of that name.
  expect(add(`${word} synth`).key).not.toBe("SYN");
  // The owner gives a label another name, which is written in removed projects too.
  const prefs = store.preferences();
  if (tag) {
    store.configure(
      {
        ...prefs,
        tags: prefs.tags.map((row) => (row.id === tag.id ? { ...row, name: "Renamed" } : row)),
      },
      undefined,
    );
  }
  // One that only a removed project uses can't be taken away under it.
  const used = store.preferences();
  expect(() =>
    store.configure(
      { ...used, categories: used.categories.filter(({ id }) => id !== "Electronics") },
      undefined,
    ),
  ).toThrow();
  store.putBack(h.synth);
  expect(titled(h.synth)).toHaveLength(1);
  expect(h.get(h.synth)).toMatchObject({ key: "SYN", categories: ["Electronics"] });
  store.close();
});

test("a window drops a removed project, and reads it whole when it is back (B141, B145)", async () => {
  const { store, ...h } = await removedHub();
  const first = joined(listSince(store, {}), []) ?? [];
  expect(first.map(({ id }) => id)).toContain(h.synth);
  const [saves, talks] = [store.saved(), JSON.stringify(store.talks())];
  store.remove(h.synth);
  // Whoever has a window open hears of it as of any other change.
  expect(store.saved()).toBeGreaterThan(saves);
  expect(JSON.stringify(store.talks())).not.toBe(talks);
  const news = listSince(store, revisionsOf(first));
  expect(JSON.stringify(news)).not.toContain(word);
  const without = joined(news, first) ?? [];
  expect(without.map(({ id }) => id)).toEqual([h.radio]);
  store.putBack(h.synth);
  const back = joined(listSince(store, revisionsOf(without)), without) ?? [];
  expect(back).toEqual(list(store).projects);
  expect(back).toEqual(first);
  store.close();
});

test("another Hub on the same file sees a removal at once, and can put it back (B145)", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  try {
    const h = await removedHub(path);
    const other = await openCatalog(path);
    // Both have read it, so what each keeps of it must not stand in for the file.
    const p = other.get(h.synth);
    const saves = other.saved();
    h.store.remove(h.synth);
    expect(other.saved()).toBeGreaterThan(saves);
    expect(other.get(h.synth)).toBeUndefined();
    expect(other.putBack(h.synth)).toEqual(p);
    expect(h.get(h.synth)).toEqual(p);
    other.close();
    h.store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an export and a backup hold removed projects, and say so (B145)", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  try {
    const h = await removedHub(path);
    const before = h.get(h.synth);
    h.store.remove(h.synth);
    const [{ at } = { at: "" }] = h.store.removed();
    h.store.close();
    await exportCatalog(dir, join(dir, "export"));
    const read = (name: string) => readFileSync(join(dir, "export", name), "utf8");
    const data = JSON.parse(read("projects.json"));
    expect(JSON.parse(read("removed.json")).removed).toEqual([{ projectId: h.synth, at }]);
    expect(data.projects.find((p: Project) => p.id === h.synth)).toEqual(
      JSON.parse(JSON.stringify(before)),
    );
    expect(read("projects.md").match(/removed from Hub · /g)).toHaveLength(1);
    expect(read("projects.md")).toContain(`removed from Hub · ${at}`);
    expect(JSON.parse(read("discussions.json")).discussions).toHaveLength(2);
    // Reading it all changed nothing: it is out of Hub still.
    const again = await openCatalog(path);
    expect(again.get(h.synth)).toBeUndefined();
    again.close();
    const kept = await saveBackup(path);
    restoreBackup(kept, join(dir, "restored"));
    const old = await openCatalog(join(dir, "restored", "catalog.sqlite"));
    expect(old.get(h.synth)).toBeUndefined();
    expect(old.putBack(h.synth)).toEqual(before);
    old.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("schema 38 backs up schema 37 for rollback, and converts nothing (B145)", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  try {
    const h = await removedHub(path);
    const before = h.get(h.synth);
    h.store.close();
    const db = new DatabaseSync(path);
    db.exec("DROP TABLE removed_project; PRAGMA user_version=37");
    db.close();
    const stored = rows(path);
    const upgraded = await openCatalog(path);
    expect(upgraded.get(h.synth)).toEqual(before);
    expect(upgraded.removed()).toEqual([]);
    upgraded.close();
    expect(rows(path)).toEqual(stored);
    const version = (file: string) => {
      const db = new DatabaseSync(file, { readOnly: true });
      const n = db.prepare("PRAGMA user_version").get()?.user_version;
      db.close();
      return n;
    };
    expect(version(path)).toBe(49);
    const [name = "", ...more] = readdirSync(`${path}.backups`);
    expect([name.includes("-migration-"), more]).toEqual([true, []]);
    const backup = join(`${path}.backups`, name);
    expect(JSON.parse(readFileSync(join(backup, "manifest.json"), "utf8"))).toMatchObject({
      schema: 37,
    });
    restoreBackup(backup, join(dir, "restored"));
    const old = join(dir, "restored", "catalog.sqlite");
    expect([existsSync(old), version(old), rows(old)]).toEqual([true, 37, stored]);
    // A backup that says it is of this schema and hasn't the table is refused.
    const db2 = new DatabaseSync(path);
    db2.exec("DROP TABLE removed_project");
    db2.close();
    await expect(saveBackup(path)).rejects.toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a project starts with its folder in one write, and a retry gives the same one (B145)", async () => {
  const { store } = await removedHub();
  const folder = place("/projects/Garden light", "90");
  const change = {
    ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
    fields: { title: "Garden light", brief: "For the shed", categories: ["Design"] },
  };
  const p = store.save(change, undefined, undefined, folder);
  expect(p).toMatchObject({ title: "Garden light", brief: "For the shed", revision: 2 });
  expect(p.locations).toEqual([folder]);
  expect(p.history.map(({ actor, location }) => [actor, location?.after?.path])).toEqual([
    ["Owner", undefined],
    ["Owner", folder.path],
  ]);
  expect(store.save(change, undefined, undefined, folder)).toEqual(p);
  expect(store.holders(folder)).toEqual([{ id: p.id, title: "Garden light" }]);
  // Another one can't start with it while this one has it, and nothing of it is left behind.
  const count = store.all().length;
  const second = { ...change, requestId: uuid() };
  const other = { ...folder, id: uuid() };
  expect(why(() => store.save(second, undefined, undefined, other))).toBe("conflict");
  expect(store.all()).toHaveLength(count);
  // One of a removed project is free, and that one still has it when it is back.
  store.remove(p.id);
  expect(store.holders(other)).toEqual([
    { id: p.id, title: "Garden light", removed: expect.any(String) },
  ]);
  const fresh = store.save(second, undefined, undefined, other);
  expect(fresh.id).not.toBe(p.id);
  expect(store.putBack(p.id).locations).toEqual([folder]);
  expect(
    store
      .holders(folder)
      .map(({ id }) => id)
      .sort(),
  ).toEqual([p.id, fresh.id].sort());
  store.close();
});

import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";
import type { Project } from "../packages/contracts";
import type { Item, WorkEvent } from "../packages/contracts/work";
import { workEvent } from "../packages/contracts/work";
import { workspace } from "../packages/core/work";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import {
  asBuilder,
  asCoordinator,
  bench,
  builder,
  catalog,
  issue,
  now,
  temp,
} from "./fixtures/requirements";
import { resaved } from "./fixtures/saved";

/*
 * What triage keeps in the history (B64, schema 35). No action writes any of it yet, so these
 * tests put it there themselves. Synthetic projects, in memory or in temporary catalogs only.
 */

/** Every row of every table. */
function dump(db: DatabaseSync) {
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name");
  const names = tables.all().map(({ name }) => String(name));
  return Object.fromEntries(
    names.map((name) => [name, db.prepare(`SELECT * FROM "${name}"`).all()]),
  );
}
const version = (db: DatabaseSync) => db.prepare("PRAGMA user_version").get()?.user_version;
/** The owner's picture of a bug, as its `create` entry names it. */
const picture = (n: number) => ({
  folder: "PS",
  name: `PS-report-1a2b3c4d-${n}.png`,
  digest: `${n}`.repeat(64),
});

test("an update backs up schema 34 for rollback, and converts nothing it had of triage", async () => {
  const dir = temp();
  const path = join(dir, "catalog.sqlite");
  const c = await catalog(path);
  // One in each state there was, and one in Later. As they were then, none says what it came as.
  const planned = c.act(issue("Trim the oscillator"));
  const [open, taken, put] = ["Hum at 50 Hz", "Loose knob", "Purple case"].map((title) =>
    c.act(issue(title, {}, { suggest: true, creator: builder })),
  ) as [string, string, string];
  c.act({ type: "accept", id: taken });
  c.act({ type: "dismiss", id: put });
  // Planned for later, which the sorting for schema 36 leaves alone (B65).
  const later = c.act(issue("A second voice", { lane: "Later", priority: "Low" }));
  const original = c.get();
  c.store.close();
  try {
    const old = new DatabaseSync(path);
    old.exec("PRAGMA user_version=34");
    const before = dump(old);
    old.close();
    const upgraded = await openCatalog(path);
    try {
      expect(upgraded.get(c.id)).toEqual(original);
      const { items } = workspace(upgraded.get(c.id) as Project);
      expect([planned, open, taken, put, later].map((id) => items.get(id)?.suggestion)).toEqual([
        undefined,
        "open",
        "accepted",
        "dismissed",
        undefined,
      ]);
      expect(items.get(later)?.lane).toBe("Later");
      // Nothing is worked out for them either: an old report doesn't become one by the upgrade.
      for (const item of items.values()) {
        expect(item).not.toHaveProperty("origin");
        expect(item).not.toHaveProperty("into");
      }
    } finally {
      upgraded.close();
    }
    // Only the number moved.
    const after = new DatabaseSync(path, { readOnly: true });
    try {
      expect(version(after)).toBe(45);
      expect(dump(after)).toEqual(before);
    } finally {
      after.close();
    }
    const backups = readdirSync(`${path}.backups`).filter((n) => n.includes("-migration-"));
    expect(backups).toHaveLength(1);
    const backup = join(`${path}.backups`, backups[0] as string);
    const manifest = JSON.parse(readFileSync(join(backup, "manifest.json"), "utf8"));
    expect(manifest).toMatchObject({ schema: 34 });
    const restored = join(dir, "restored");
    restoreBackup(backup, restored);
    const previous = new DatabaseSync(join(restored, "catalog.sqlite"), { readOnly: true });
    try {
      expect(version(previous)).toBe(34);
      expect(dump(previous)).toEqual(before);
    } finally {
      previous.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the history takes the new shapes, and the older ones as before", () => {
  const b = bench();
  b.state.coordinator = true;
  const target = b.act(issue("Quiet the power supply"));
  const report = b.act(issue("Hum at 50 Hz", {}, { suggest: true }), asBuilder);
  const need = b.need("Fit in a pocket");
  // An agent's close names its helper, which only a project left to agents allows.
  b.act({ type: "level", level: "delegated" });
  b.act({ type: "claim", id: target, worker: builder }, asBuilder);
  const request = b.act({ type: "review", id: target, note: "Ready", release: true }, asBuilder);
  const close = { type: "close", id: target, request, note: "Played it", doneBy: "Scout" } as const;
  b.act(close, asBuilder);
  const written = b.state.p.history.flatMap((e) => (e.work ? [e.work] : []));
  const types = ["create", "create", "requirement", "level", "claim", "review", "close"];
  expect(written.map((w) => w.type)).toEqual(types);
  for (const work of written) expect(workEvent.parse(work)).toEqual(work);

  const item = b.item(report);
  const takes = (entry: object) => workEvent.safeParse({ item, note: "Why", ...entry }).success;
  /** A `triage` entry, and whatever else is on it. */
  const triage = (said: object, more: object = {}) =>
    takes({ type: "triage", triage: said, ...more });
  const merged = { type: "item", id: target };
  for (const outcome of ["accept", "merge", "park", "drop", "back"]) {
    expect([outcome, triage({ outcome })]).toEqual([outcome, true]);
    expect([outcome, triage({ outcome, advice: true })]).toEqual([outcome, true]);
  }
  expect(triage({ outcome: "merge", into: merged })).toBe(true);
  expect(triage({ outcome: "accept", into: { type: "requirement", id: need } })).toBe(true);
  expect(triage({ outcome: "accept", under: target, advice: true })).toBe(true);
  expect(triage({ outcome: "ignore" })).toBe(false);
  expect(triage({ outcome: "merge", into: target })).toBe(false);
  expect(triage({ outcome: "merge", into: { type: "project", id: target } })).toBe(false);
  expect(triage({ outcome: "accept", under: merged })).toBe(false);
  expect(triage({ outcome: "park", advice: false })).toBe(false);
  expect(triage({ outcome: "park", why: "Not now" })).toBe(false);

  // What was decided is there exactly when the entry is about that.
  expect(takes({ type: "triage" })).toBe(false);
  expect(takes({ type: "comment" })).toBe(true);
  expect(takes({ type: "comment", triage: { outcome: "park" } })).toBe(false);
  // Leaving it to the owner is advice, and the only kind that needs no outcome.
  expect(triage({ advice: true, left: true })).toBe(true);
  expect(triage({ outcome: "drop", advice: true, left: true })).toBe(true);
  expect(triage({ outcome: "drop", left: true })).toBe(false);
  expect(triage({ left: true })).toBe(false);
  expect(triage({ advice: true })).toBe(false);
  expect(triage({})).toBe(false);
  // A helper's name goes with an agent's decision or with its close, and nowhere else.
  const doneBy = "Scout";
  expect(triage({ outcome: "drop" }, { doneBy })).toBe(true);
  expect(triage({ outcome: "drop", advice: true }, { doneBy })).toBe(false);
  expect(takes({ type: "close", unchecked: true, doneBy })).toBe(true);
  expect(takes({ type: "close", doneBy })).toBe(false);
  expect(takes({ type: "accept", doneBy })).toBe(false);
  // One to four pictures, with what was reported and with nothing after that.
  const images = [1, 2, 3, 4].map(picture);
  expect(takes({ type: "create", images })).toBe(true);
  expect(takes({ type: "create", images: images.slice(3) })).toBe(true);
  expect(takes({ type: "create", images: [...images, picture(5)] })).toBe(false);
  expect(takes({ type: "create", images: [] })).toBe(false);
  expect(takes({ type: "create", images: [{ ...picture(1), folder: "../PS" }] })).toBe(false);
  expect(takes({ type: "edit", images })).toBe(false);
  expect(triage({ outcome: "park" }, { images })).toBe(false);

  // On the item itself.
  const holds = (more: object) => takes({ type: "comment", item: { ...item, ...more } });
  expect(holds({ suggestion: "parked", origin: "idea" })).toBe(true);
  expect(holds({ suggestion: "dismissed", origin: "report", into: merged })).toBe(true);
  expect(holds({ suggestion: "merged" })).toBe(false);
  expect(holds({ origin: "bug" })).toBe(false);
  expect(holds({ into: target })).toBe(false);
  expect(holds({ images })).toBe(false);
});

test("a backup and a restore keep a parked item, a merged one, advice and the owner's pictures", async () => {
  const dir = temp();
  const home = join(dir, "home");
  mkdirSync(home);
  const path = join(home, "catalog.sqlite");
  const c = await catalog(path);
  const need = c.need("Fit in a pocket");
  const target = c.act(issue("Quiet the power supply"));
  const [idea, report, asked, unsure, wish] = [
    "A second voice",
    "Hum at 50 Hz",
    "Loose knob",
    "Purple case",
    "Run for a day",
  ].map((title) => c.act(issue(title, {}, { suggest: true }), asBuilder)) as [
    string,
    string,
    string,
    string,
    string,
  ];
  const start = c.get();
  c.store.close();

  // Written as the later steps will write it, since no action does yet.
  const db = new DatabaseSync(path);
  const add = db.prepare("INSERT INTO history(projectId,revision,record) VALUES(?,?,?)");
  const { title } = start;
  let { revision } = start;
  const put = (work: object, item: Item, agent?: string) => {
    revision += 1;
    const entry = {
      revision,
      at: now.toISOString(),
      before: start.history.at(-1)?.after,
      after: start.history.at(-1)?.after,
      ...(agent ? { actor: "Agent", agent, session: "lead" } : { actor: "Owner" }),
      work: { ...work, item: { ...item, revision } },
    };
    add.run(c.id, revision, JSON.stringify(entry));
  };
  const items = workspace(start).items;
  const of = (id: string) => items.get(id) as Item;
  const { agent } = asCoordinator;
  put(
    { type: "triage", note: "Not now", triage: { outcome: "park" } },
    { ...of(idea), suggestion: "parked", origin: "idea" },
  );
  const into = { type: "item", id: target } as const;
  put(
    { type: "triage", note: "The same hum", doneBy: "Scout", triage: { outcome: "merge", into } },
    { ...of(report), suggestion: "dismissed", origin: "report", into },
    agent,
  );
  const advised = { outcome: "accept", under: target, advice: true };
  put({ type: "triage", note: "I felt it too", triage: advised }, of(asked), agent);
  put({ type: "triage", note: "Hard to say", triage: { advice: true, left: true } }, of(unsure));
  const became = { type: "requirement", id: need } as const;
  put(
    { type: "triage", triage: { outcome: "accept", into: became } },
    { ...of(wish), suggestion: "dismissed", origin: "idea", into: became },
  );
  const bug = crypto.randomUUID();
  const images = [1, 2].map(picture);
  put(
    { type: "create", images },
    { ...of(asked), id: bug, title: "It crackles", origin: "report" },
  );
  db.prepare("UPDATE project SET revision=? WHERE id=?").run(revision, c.id);
  db.close();
  resaved(path);

  try {
    const store = await openCatalog(path);
    const original = store.get(c.id) as Project;
    store.close();
    const saved = await saveBackup(path);
    const manifest = JSON.parse(readFileSync(join(saved, "manifest.json"), "utf8"));
    // The files are in `_hub`, so the backup has the names of the pictures and not the pictures.
    expect(manifest).toMatchObject({ schema: 45, artifacts: [] });
    const restored = join(dir, "restored");
    restoreBackup(saved, restored);
    const again = await openCatalog(join(restored, "catalog.sqlite"));
    try {
      const p = again.get(c.id) as Project;
      expect(p).toEqual(original);
      expect(p.title).toBe(title);
      const now = workspace(p).items;
      expect(now.get(idea)).toMatchObject({ suggestion: "parked", origin: "idea" });
      expect(now.get(report)).toMatchObject({ suggestion: "dismissed", into });
      expect(now.get(wish)).toMatchObject({ suggestion: "dismissed", into: became });
      // Advice changes nothing on the item but its revision.
      for (const id of [asked, unsure]) {
        expect(now.get(id)).toEqual({ ...of(id), revision: now.get(id)?.revision });
      }
      const said = p.history.flatMap(({ work }): Partial<WorkEvent>[] => {
        if (work?.type === "triage") return [{ triage: work.triage, doneBy: work.doneBy }];
        return work?.type === "create" && work.images ? [{ images: work.images }] : [];
      });
      expect(said).toEqual([
        { triage: { outcome: "park" } },
        { triage: { outcome: "merge", into }, doneBy: "Scout" },
        { triage: advised },
        { triage: { advice: true, left: true } },
        { triage: { outcome: "accept", into: became } },
        { images },
      ]);
      // Whatever is written next leaves it in place.
      const action = { type: "comment", id: idea, note: "Still a good one" } as const;
      const requestId = crypto.randomUUID();
      const cmd = { projectId: c.id, requestId, expectedRevision: p.revision, action };
      const next = again.work(cmd, "desktop-owner");
      expect(workspace(next).items.get(idea)?.suggestion).toBe("parked");
    } finally {
      again.close();
    }
    await exportCatalog(home, join(dir, "export"));
    const exported = readFileSync(join(dir, "export", "projects.json"), "utf8");
    expect(JSON.parse(exported).projects).toEqual([original]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

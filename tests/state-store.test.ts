import { hash } from "node:crypto";
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { constants, DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { event, type Project } from "../packages/contracts";
import { withNotes } from "../packages/core/notes";
import { listSince } from "../packages/core/since";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup } from "../packages/sqlite/recovery";
import { longCatalog } from "./fixtures/longCatalog";
import { fromLines } from "./fixtures/saved";

/* The saved state of each project: its tables, the upgrade and the way back (B160, PH-66). */
let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "state-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

type Row = Record<string, unknown>;
/** Reads or changes a catalog as it lies there. */
function raw<T>(path: string, run: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path);
  try {
    return run(db);
  } finally {
    db.close();
  }
}
const version = (path: string) =>
  raw(path, (db) => db.prepare("PRAGMA user_version").get()?.user_version);
const rows = (path: string, sql: string): Row[] => raw(path, (db) => db.prepare(sql).all());
const history = (path: string) =>
  rows(path, "SELECT * FROM history ORDER BY projectId,revision").concat(
    rows(path, "SELECT * FROM project ORDER BY id"),
  );
/** An old history as the upgrade leaves it: a marker in place of a folder or a launch (B104). */
const marked = (all: Row[]) =>
  all.map((row) => {
    const { location, launch } = JSON.parse(String(row.record ?? "{}"));
    const [kind, detail] = location ? ["location", location] : ["launch", launch];
    if (!detail) return row;
    const was = `"${kind}":${JSON.stringify(detail)}`;
    expect(row.record).toContain(was);
    return { ...row, record: String(row.record).replace(was, () => `"computer":"${kind}"`) };
  });
/** The lines of the project that every one of these catalogs has. */
const lines = (path: string) =>
  rows(
    path,
    "SELECT lines FROM state_block WHERE projectId=(SELECT id FROM project WHERE title='Garden shed') ORDER BY block",
  ).flatMap((row): string[] =>
    JSON.parse(String(row.lines)).map((line: object) => JSON.stringify(line)),
  );

/** A catalog of an older format, which the build that wrote it left. */
function old(format: number) {
  const path = join(dir, "catalog.sqlite");
  copyFileSync(join(__dirname, `fixtures/format-${format}.sqlite`), path);
  return path;
}

for (const format of [40, 42, 43, 44])
  test(`format ${format} gets the saved states after a checked backup, and goes back to it`, async () => {
    const path = old(format);
    const before = history(path);
    const [project] = rows(path, "SELECT id,revision FROM project");
    const entries = rows(path, "SELECT record FROM history ORDER BY revision").map((row) =>
      event.parse(JSON.parse(String(row.record))),
    );
    // What work waits for came with 43, and an old catalog has it in both ways (B182).
    const waits = entries.flatMap(({ work }) => (work && "item" in work ? [work.item.wait] : []));
    const kinds = new Set(waits.flatMap((wait) => (wait ? [wait.kind] : [])));
    expect([...kinds]).toEqual(format > 42 ? ["claim", "wake"] : []);
    const store = await openCatalog(path);
    const read = store.get(String(project?.id)) as Project;
    expect(withNotes(read, store.notes).history).toEqual(entries);
    store.close();
    expect(version(path)).toBe(49);
    // What was there stays, letter for letter, but for the folders and launches, and the lines give it.
    expect(history(path)).toEqual(marked(before));
    expect(rows(path, "SELECT * FROM state")).toEqual([
      { projectId: project?.id, revision: project?.revision, wrong: null },
    ]);
    expect(lines(path)).toHaveLength(Number(project?.revision));
    expect(fromLines(read)).toEqual(read);
    // A second start has nothing left to do.
    (await openCatalog(path)).close();
    const backups = readdirSync(`${path}.backups`).filter((name) => name.includes("-migration-"));
    expect(backups).toHaveLength(1);
    const back = join(dir, "back");
    restoreBackup(join(`${path}.backups`, String(backups[0])), back);
    const restored = join(back, "catalog.sqlite");
    expect(version(restored)).toBe(format);
    expect(history(restored)).toEqual(before);
    const newer = "SELECT name FROM sqlite_master WHERE name IN ('state','computer_entry')";
    expect(rows(restored, newer)).toEqual(format === 44 ? [{ name: "state" }] : []);
    // From there the upgrade gives the same once more.
    (await openCatalog(restored)).close();
    expect(lines(restored)).toEqual(lines(path));
  });

/*
 * The lines come from what the contract makes of an old entry, with what it adds by itself. When a
 * change to the contract makes something else of it, the saved states of everyone's catalog are no
 * longer what their histories give. Such a change needs a format of its own that builds them anew,
 * and only then new digests here.
 */
test("what an old entry becomes hasn't changed since the states were saved", async () => {
  const saved = [40, 42, 43, 44, 45, 46, 47, 48].map(async (format) => {
    const path = join(dir, `${format}.sqlite`);
    copyFileSync(join(__dirname, `fixtures/format-${format}.sqlite`), path);
    (await openCatalog(path)).close();
    return hash("sha256", lines(path).join("\n"), "hex");
  });
  expect(await Promise.all(saved)).toEqual([
    "77f5f645f2dce5f4e33a297546559926add4c512e834dd13913569715cf31784",
    "2aed7031f4257a9ba639f00439b2e71727f7ad83951467be4e0c519745f3133c",
    "1f27005f33d19f718dba7bc213d77dde74175cfd0524388477c3fec6a02622a7",
    "9125ff82f26528f8cff58143bb906790bdbbba158b8606a16a41e5ea76c0699f",
    "403c10c59809ca0b918fa8aaf306297c709df6d76e19e9798292e241d49cd41b",
    "8243d3d60fba92d983da3c328c2d80b0b6a1eda5008e798291140f0d7cf8416b",
    "889ce167e979cb86ef88485f5d14fe41abc96850e4268af8f22ac563f86f7e6e",
    "cb81a2ee91cbfa11a9fe73ce83183f61c1b2c419f61fe4c1bef67d2599b57c5a",
  ]);
});

/** Opens a catalog and gives the connection as well, which nothing but a test needs. */
async function withConnection(path: string) {
  let db: DatabaseSync | undefined;
  const { exec } = DatabaseSync.prototype;
  const spy = vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (
    this: DatabaseSync,
    sql: string,
  ) {
    db = this;
    exec.call(this, sql);
  });
  const store = await openCatalog(path);
  spy.mockRestore();
  if (!db) throw Error("No connection");
  return { store, db };
}

/*
 * This is why a long project opens fast and takes a claim fast. The times themselves are measured
 * by `pnpm benchmark`, and this holds without a clock: SQLite refuses to read an entry.
 */
test("nothing that opens a project or writes in it reads an entry of its history", async () => {
  const path = join(dir, "catalog.sqlite");
  const id = await longCatalog(path, 1_000);
  const { store, db } = await withConnection(path);
  const { SQLITE_READ, SQLITE_DENY, SQLITE_OK } = constants;
  db.setAuthorizer((action, table, column) =>
    action === SQLITE_READ && table === "history" && column === "record" ? SQLITE_DENY : SQLITE_OK,
  );
  expect(() => db.prepare("SELECT record FROM history")).toThrow();
  const first = listSince(store, {});
  expect(first.projects[0]?.history).toHaveLength(1_000);
  expect((store.all() as Project[])[0]?.history).toHaveLength(1_000);
  const p = store.get(id) as Project;
  const issue = p.history.flatMap(({ work }) => (work && "item" in work ? [work.item] : []))[0];
  const send = (action: object, requestId: string, expectedRevision: number) =>
    store.work({ projectId: id, requestId, expectedRevision, action }, "g/s1", "Builder");
  const claim = { type: "claim", id: issue?.id, worker: { kind: "Agent", name: "Builder" } };
  const requestId = crypto.randomUUID();
  const before = db.prepare("SELECT digest FROM state_block ORDER BY block").all();
  expect(send(claim, requestId, 1_000).revision).toBe(1_001);
  // Sent again, it gives the same.
  expect(send(claim, requestId, 1_000).revision).toBe(1_001);
  send({ type: "progress", id: issue?.id, note: "Halfway" }, crypto.randomUUID(), 1_001);
  // Only the last block was written anew.
  const after = db.prepare("SELECT digest FROM state_block ORDER BY block").all();
  expect(after.slice(0, -1)).toEqual(before.slice(0, -1));
  store.endWaits(() => true);
  expect(listSince(store, { [id]: 1_000 }).projects[0]?.history).toHaveLength(2);
  db.setAuthorizer(null);
  store.close();
});

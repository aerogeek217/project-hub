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
/** The lines of a catalog with one project. */
const lines = (path: string) =>
  rows(path, "SELECT lines FROM state_block ORDER BY block").flatMap((row): string[] =>
    JSON.parse(String(row.lines)).map((line: object) => JSON.stringify(line)),
  );

/** A catalog of an older format, which the build that wrote it left. */
function old(format: number) {
  const path = join(dir, "catalog.sqlite");
  copyFileSync(join(__dirname, `fixtures/format-${format}.sqlite`), path);
  return path;
}

for (const format of [40, 42, 43])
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
    expect([...kinds]).toEqual(format === 43 ? ["claim", "wake"] : []);
    const store = await openCatalog(path);
    const read = store.get(String(project?.id)) as Project;
    expect(withNotes(read, store.notes).history).toEqual(entries);
    store.close();
    expect(version(path)).toBe(44);
    // What was there stays, letter for letter, and the lines give it.
    expect(history(path)).toEqual(before);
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
    expect(rows(restored, "SELECT name FROM sqlite_master WHERE name LIKE 'state%'")).toEqual([]);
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
  const saved = [40, 42, 43].map(async (format) => {
    const path = join(dir, `${format}.sqlite`);
    copyFileSync(join(__dirname, `fixtures/format-${format}.sqlite`), path);
    (await openCatalog(path)).close();
    return hash("sha256", lines(path).join("\n"), "hex");
  });
  expect(await Promise.all(saved)).toEqual([
    "c5f2440c8be56f005688fd49e08b7fe8b9c20a810bedcff1d74cfa2b1850c26b",
    "c925fcb6bf7b074950be5f374495ccd33682320329247750103b904f9a64390f",
    "d415d90441ca4822d59df845d34d6f7e6b5ae45a5609d26d3dee2874a0de79b9",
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

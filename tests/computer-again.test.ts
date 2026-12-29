import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, StatementSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test } from "vitest";
import { savedStates } from "../apps/desktop/states";
import type { Project } from "../packages/contracts";
import { event } from "../packages/contracts";
import { listSince } from "../packages/core/since";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { wouldSend } from "../packages/sqlite/send";
import { keepsHere } from "./fixtures/keeps";

let dir = "";
let path = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "computer-again-"));
  path = join(dir, "catalog.sqlite");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
function raw<T>(run: (db: DatabaseSync) => T, file = path): T {
  const db = new DatabaseSync(file);
  try {
    return run(db);
  } finally {
    db.close();
  }
}
const uuid = () => crypto.randomUUID();
const place = (at: string, fileId: string) => ({
  ...{ id: uuid(), kind: "folder" as const, path: at, platform: "win32", fileId },
  ...{ rootDevice: "7700413", device: "7700414" },
});
const old = (format: number) => {
  copyFileSync(join(__dirname, `fixtures/format-${format}.sqlite`), path);
  return String(raw((db) => db.prepare("SELECT id FROM project").get()?.id));
};
/** Zeroes the pages of a table and gives a way to put them back as they were. */
function pagesGone(table: string) {
  const pages = raw((db) => {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    return db.prepare("SELECT pgoffset,pgsize FROM dbstat WHERE name=?").all(table);
  });
  const whole = readFileSync(path);
  const bytes = Buffer.from(whole);
  for (const { pgoffset, pgsize } of pages)
    bytes.fill(0, Number(pgoffset), Number(pgoffset) + Number(pgsize));
  writeFileSync(path, bytes);
  return () => {
    const now = readFileSync(path);
    for (const { pgoffset, pgsize } of pages)
      whole.copy(now, Number(pgoffset), Number(pgoffset), Number(pgoffset) + Number(pgsize));
    writeFileSync(path, now);
  };
}

test("once the disk gives the details again, Hub no longer says that they are missing", async () => {
  const id = old(43);
  (await openCatalog(path)).close();
  // For one start the disk doesn't give this part of the file.
  const back = pagesGone("computer_entry");
  let store = await openCatalog(path);
  store.get(id);
  expect(store.differs()).toEqual([{ id, title: "Garden shed", lost: true }]);
  store.close();
  back();
  store = await openCatalog(path);
  // All of it is there, and nothing is missing.
  const p = store.get(id) as Project;
  expect(p.history.filter((e) => e.computer)).toEqual([]);
  expect(p.history.filter((e) => e.location || e.launch)).toHaveLength(11);
  // The look after a start, and the button in Settings.
  const states = savedStates(store);
  await states.look();
  const { differs } = await states.answer({ type: "check" });
  expect(differs).toEqual([]);
  expect(() => raw((db) => wouldSend(db, id, keepsHere()))).not.toThrow();
  store.close();
});

test("what is written while the details are missing doesn't stand in the way once they are back", async () => {
  const id = old(43);
  (await openCatalog(path)).close();
  const back = pagesGone("computer_entry");
  let store = await openCatalog(path);
  const p = store.get(id) as Project;
  const edited = { ...p.history.at(-1)?.after, nextAction: "Water the ferns" };
  store.save({ version: 2, requestId: uuid(), id, expectedRevision: p.revision, fields: edited });
  // They are still missing, so it goes on saying so.
  await store.compareStates(0);
  expect(store.differs()).toEqual([{ id, title: "Garden shed", lost: true }]);
  store.close();
  back();
  store = await openCatalog(path);
  // What was read before they were back has the marker alone.
  expect(store.get(id)?.history.some((e) => e.computer)).toBe(false);
  let heard = 0;
  store.onSaved(() => heard++);
  await store.compareStates(0);
  expect(store.differs()).toEqual([]);
  expect(heard).toBe(1);
  expect(store.get(id)?.history.some((e) => e.computer)).toBe(false);
  expect(store.get(id)?.nextAction).toBe("Water the ferns");
  store.close();
  // And after the next start.
  store = await openCatalog(path);
  expect(store.differs()).toEqual([]);
  store.close();
});

test("a state that differs too can be rebuilt once the details are back", async () => {
  const id = old(43);
  (await openCatalog(path)).close();
  const back = pagesGone("computer_entry");
  let store = await openCatalog(path);
  store.get(id);
  store.close();
  back();
  raw((db) => db.exec("UPDATE state_block SET digest='no' WHERE block=0"));
  store = await openCatalog(path);
  await store.compareStates(0);
  expect(store.differs()).toEqual([{ id, title: "Garden shed" }]);
  expect(store.rebuildState(id)).toBe(true);
  expect(store.differs()).toEqual([]);
  store.close();
});

test("a folder that another program links while this one reads is nothing that is missing", async () => {
  const id = old(43);
  const [one, two] = [await openCatalog(path), await openCatalog(path)];
  // The other one saves after this one read which revision the project has, and before the rest.
  const { get } = StatementSync.prototype;
  let revision = 0;
  StatementSync.prototype.get = function (this: StatementSync, ...of: Parameters<typeof get>) {
    if (!revision && this.sourceSQL === "SELECT revision FROM project WHERE id=?") {
      revision = -1;
      revision = Number(two.get(id)?.revision);
      const link = { projectId: id, expectedRevision: revision, action: "attach", kind: "folder" };
      two.setLocation(link, place("D:\\Quince", "1"));
    }
    return get.apply(this, of);
  } as typeof get;
  try {
    expect(() => one.get(id)).toThrow("Missing history");
  } finally {
    StatementSync.prototype.get = get;
  }
  one.close();
  two.close();
  const later = await openCatalog(path);
  const p = later.get(id) as Project;
  expect(p.history.filter((e) => e.computer)).toEqual([]);
  expect(later.differs()).toEqual([]);
  later.close();
});

test("the same for the saved state, which the owner can have rebuilt", async () => {
  const id = old(43);
  (await openCatalog(path)).close();
  const back = pagesGone("state_block");
  let store = await openCatalog(path);
  store.get(id);
  expect(store.differs()).toEqual([{ id, title: "Garden shed" }]);
  store.close();
  back();
  store = await openCatalog(path);
  await savedStates(store).answer({ type: "rebuild", ids: [id] });
  expect(store.differs()).toEqual([]);
  store.close();
});

test("a folder can be linked where the computer has something for the next entry", async () => {
  const id = old(43);
  (await openCatalog(path)).close();
  raw((db) =>
    db.exec(
      "INSERT INTO computer_entry SELECT projectId,(SELECT revision+1 FROM project),kind,record,digest FROM computer_entry WHERE revision=3",
    ),
  );
  const store = await openCatalog(path);
  const p = store.get(id) as Project;
  expect(store.differs()).toEqual([{ id, title: "Garden shed", lost: true }]);
  const link = { projectId: id, expectedRevision: p.revision, action: "attach", kind: "folder" };
  expect(() => store.setLocation(link, place("D:\\Quince", "1"))).not.toThrow();
  store.close();
});

test("an entry with a folder and a launch can be read after the upgrade as before", async () => {
  old(43);
  raw((db) =>
    db.exec(
      'UPDATE history SET record=json_set(record,\'$.launch\',json(\'{"action":"remove","name":"Bobbin"}\')) WHERE revision=3',
    ),
  );
  const was = raw((db) => db.prepare("SELECT record FROM history WHERE revision=3").get()?.record);
  expect(event.safeParse(JSON.parse(String(was))).success).toBe(true);
  const store = await openCatalog(path);
  const { unread } = listSince(store, {});
  store.close();
  expect(unread).toBeUndefined();
});

test("an export says that the details of a launch are missing", async () => {
  old(43);
  (await openCatalog(path)).close();
  const revision = raw((db) => {
    const row = db.prepare("SELECT revision FROM computer_entry WHERE kind='launch'").get();
    db.prepare("DELETE FROM computer_entry WHERE revision=?").run(Number(row?.revision));
    return Number(row?.revision);
  });
  await exportCatalog(dir, join(dir, "out"));
  const text = readFileSync(join(dir, "out", "projects.md"), "utf8");
  // The launch after it has its line, as each had in the build before.
  expect(text).toContain(`    v${revision + 1} · launch · `);
  expect(text).toMatch(new RegExp(`v${revision} ·|missing`));
});

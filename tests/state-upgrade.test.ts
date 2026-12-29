import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { event, type Project } from "../packages/contracts";
import { withNotes } from "../packages/core/notes";
import { listSince } from "../packages/core/since";
import { openCatalog } from "../packages/sqlite";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "state-up-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});
const uuid = () => crypto.randomUUID();
function raw<T>(path: string, run: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path);
  try {
    return run(db);
  } finally {
    db.close();
  }
}
/** Hub opens a catalog on a disk that has room for so many pages of it. */
async function withRoom(path: string, pages: number) {
  const { exec } = DatabaseSync.prototype;
  const spy = vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (
    this: DatabaseSync,
    sql: string,
  ) {
    exec.call(this, sql);
    if (sql.includes("busy_timeout") && sql.includes("foreign_keys"))
      this.prepare(`PRAGMA max_page_count=${pages}`).get();
  });
  try {
    const store = await openCatalog(path);
    try {
      store.close();
    } catch {}
    return "";
  } catch (error) {
    return String(error);
  } finally {
    spy.mockRestore();
  }
}
/** Format 43 with so many projects. `broken` says which have a history that can't be read. */
async function old(path: string, projects: number, broken: (n: number) => boolean) {
  const store = await openCatalog(path);
  const ids: string[] = [];
  for (let n = 0; n < projects; n++) {
    const fields = { title: `Shed ${n}`, key: `S${n}A` };
    ids.push(store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields }).id);
  }
  store.close();
  raw(path, (db) => {
    db.exec("DROP TABLE state_block; DROP TABLE state; DROP TABLE computer_entry");
    db.exec("PRAGMA user_version=43");
    const hurt = db.prepare("UPDATE history SET record='{\"broken\":1}' WHERE projectId=?");
    for (const [n, id] of ids.entries()) if (broken(n)) hurt.run(id);
    db.exec("VACUUM");
  });
  return ids;
}
const version = (path: string) =>
  raw(path, (db) => Number(db.prepare("PRAGMA user_version").get()?.user_version));

test("an upgrade that runs out of room leaves a catalog that opens once there is room", async () => {
  const first = join(dir, "first.sqlite");
  const bad: string[] = [];
  let failed = 0;
  for (const projects of [45, 46, 47, 90, 91, 92]) {
    rmSync(first, { force: true });
    await old(first, projects, () => true);
    const pages = raw(first, (db) => Number(db.prepare("PRAGMA page_count").get()?.page_count));
    for (let more = 4; more < 9; more++) {
      const path = join(dir, `${projects}-${more}.sqlite`);
      copyFileSync(first, path);
      const error = await withRoom(path, pages + more);
      if (!error) break;
      failed++;
      const said = `${projects} projects, ${more} pages more: ${error}, then format ${version(path)}`;
      if (version(path) !== 43) {
        const again = await openCatalog(path).then(
          (store) => store.close(),
          (e) => String(e),
        );
        bad.push(`${said}, and with room: ${again}`);
      }
    }
  }
  expect(failed).toBeGreaterThan(5);
  expect(bad).toEqual([]);
}, 60_000);

test("an upgrade with damaged histories keeps the others, and Rebuild it works once they are right", async () => {
  const path = join(dir, "c.sqlite");
  const ids = await old(path, 6, () => false);
  const was = raw(path, (db) => {
    const all = db.prepare("SELECT projectId,revision,record FROM history").all();
    db.prepare(`UPDATE history SET record='{"broken":1}' WHERE projectId=?`).run(String(ids[0]));
    db.prepare("DELETE FROM history WHERE projectId=?").run(String(ids[1]));
    db.prepare(
      "INSERT INTO history SELECT projectId,2,record,NULL,NULL FROM history WHERE projectId=?",
    ).run(String(ids[3]));
    db.prepare("UPDATE project SET revision=3 WHERE id=?").run(String(ids[4]));
    return all;
  });
  const store = await openCatalog(path);
  const news = listSince(store, {});
  expect(news.unread?.map(({ id }) => id).sort()).toEqual(
    ids.filter((_, n) => n < 5 && n !== 2).sort(),
  );
  expect(news.projects.map(({ id }) => id)).toEqual([ids[2], ids[5]]);
  store.close();
  raw(path, (db) => {
    db.exec("DELETE FROM history");
    const add = db.prepare("INSERT INTO history VALUES(?,?,?,NULL,NULL)");
    for (const row of was) add.run(String(row.projectId), Number(row.revision), String(row.record));
    db.exec("UPDATE project SET revision=1");
  });
  const again = await openCatalog(path);
  expect(again.differs()).toHaveLength(4);
  for (const id of ids) {
    expect(again.rebuildState(id)).toBe(true);
    expect(withNotes(again.get(id) as Project, again.notes).history).toEqual(
      was
        .filter((row) => row.projectId === id)
        .map((row) => event.parse(JSON.parse(String(row.record)))),
    );
  }
  expect(again.differs()).toEqual([]);
  again.close();
});

test("a history with a record that isn't JSON stops the upgrade, and nothing has changed", async () => {
  const path = join(dir, "d.sqlite");
  const ids = await old(path, 2, () => false);
  raw(path, (db) =>
    db
      .prepare("UPDATE history SET record=substr(record,1,40) WHERE projectId=?")
      .run(String(ids[0])),
  );
  const all = () => raw(path, (db) => db.prepare("SELECT * FROM history").all());
  const before = all();
  // Hub makes no backup of such a catalog, and doesn't touch it without one.
  await expect(openCatalog(path)).rejects.toThrow("malformed JSON");
  expect([version(path), all()]).toEqual([43, before]);
});

test("a write that finds damage as the disk fills up is saved whole or not at all", async () => {
  const bad: string[] = [];
  let failed = 0;
  const { exec } = DatabaseSync.prototype;
  for (let projects = 30; projects < 60; projects++) {
    const path = join(dir, `w${projects}.sqlite`);
    const made = await openCatalog(path);
    const ids: string[] = [];
    for (let n = 0; n < projects; n++) {
      const fields = { title: `Shed ${n}`, key: `S${n}A` };
      ids.push(made.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields }).id);
    }
    made.close();
    const id = String(ids[0]);
    raw(path, (db) => {
      db.exec("VACUUM");
      db.prepare("UPDATE state_block SET digest='x' WHERE projectId=?").run(id);
    });
    const pages = raw(path, (db) => Number(db.prepare("PRAGMA page_count").get()?.page_count));
    let full: DatabaseSync | undefined;
    const spy = vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (
      this: DatabaseSync,
      sql: string,
    ) {
      full ??= this;
      exec.call(this, sql);
    });
    const store = await openCatalog(path);
    spy.mockRestore();
    full?.prepare(`PRAGMA max_page_count=${pages}`).get();
    let error = "";
    try {
      const action = { type: "create", fields: { kind: "Issue", title: "Hinge" } };
      store.work(
        { projectId: id, requestId: uuid(), expectedRevision: 1, action },
        "desktop-owner",
      );
    } catch (e) {
      error = String(e);
    }
    try {
      store.close();
    } catch {}
    if (!error) continue;
    failed++;
    const left = raw(path, (db) => [
      db.prepare("SELECT revision FROM project WHERE id=?").get(id)?.revision,
      db.prepare("SELECT count(*) n FROM history WHERE projectId=?").get(id)?.n,
    ]);
    if (left.join() !== "1,1") bad.push(`${projects}: ${error} and then ${left}`);
  }
  expect(bad).toEqual([]);
  expect(failed).toBeGreaterThan(0);
  // A slow disk at GitHub took just over a minute for its 30 catalogs.
}, 180_000);

/** The histories. From 45 on each entry has what the computer keeps of it in its place again (B104). */
const historyOf = (db: DatabaseSync, format: number) =>
  db
    .prepare(
      format < 45
        ? "SELECT * FROM history ORDER BY projectId,revision"
        : `SELECT h.projectId,h.revision,h.requestId,h.command,
            CASE WHEN c.kind IS NULL THEN h.record ELSE replace(h.record,
              '"computer":"'||c.kind||'"','"'||c.kind||'":'||c.record) END record
            FROM history h LEFT JOIN computer_entry c
              ON c.projectId=h.projectId AND c.revision=h.revision
            ORDER BY h.projectId,h.revision`,
    )
    .all();
for (const format of [40, 42, 43, 44])
  test(`format ${format}: no room at any point, two starts at once, and the history letter for letter`, async () => {
    const first = join(dir, "first.sqlite");
    copyFileSync(join(__dirname, `fixtures/format-${format}.sqlite`), first);
    const all = (path: string) => {
      const now = version(path);
      return raw(path, (db) => [historyOf(db, now), db.prepare("SELECT * FROM project").all()]);
    };
    const before = all(first);
    const pages = raw(first, (db) => Number(db.prepare("PRAGMA page_count").get()?.page_count));
    let failed = 0;
    for (let more = 0; more < 60; more++) {
      const path = join(dir, `${more}.sqlite`);
      copyFileSync(first, path);
      const error = await withRoom(path, pages + more);
      expect(all(path)).toEqual(before);
      if (!error) break;
      failed++;
      expect([error, version(path)]).toEqual([expect.stringContaining("disk is full"), format]);
      const again = await openCatalog(path);
      expect(again.differs()).toEqual([]);
      again.close();
      expect(all(path)).toEqual(before);
    }
    expect(failed).toBeGreaterThan(5);
    const two = await Promise.all([openCatalog(first), openCatalog(first)]);
    for (const store of two) {
      const id = String(before[1]?.[0]?.id);
      expect(withNotes(store.get(id) as Project, store.notes).history).toEqual(
        before[0]?.map((row) => event.parse(JSON.parse(String(row.record)))),
      );
      store.close();
    }
    expect(all(first)).toEqual(before);
  }, 30_000);

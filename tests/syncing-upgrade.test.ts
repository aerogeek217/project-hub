import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test } from "vitest";
import { openCatalog } from "../packages/sqlite";
import { restoreBackup } from "../packages/sqlite/recovery";
import { allRows, versionOf } from "./fixtures/builds";

/* The messages of an older catalog get a key that begins with their project (B106, schema 49). */
let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hub-49-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function raw<T>(path: string, run: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path);
  try {
    return run(db);
  } finally {
    db.close();
  }
}
const talked = ["discussion", "discussion_receipt", "discussion_watch"];
const talk = (path: string) =>
  Object.fromEntries(allRows(path).filter(([name]) => talked.includes(name)));

/**
 * A catalog of an older format with topics of two projects, one of them shared with the other. Only
 * the one of 48 has them already. The tables were the same since 33, so its rows fit the others.
 */
function old(format: number) {
  const fixture = (n: number) => join(__dirname, `fixtures/format-${n}.sqlite`);
  const path = join(dir, "catalog.sqlite");
  copyFileSync(fixture(format), path);
  if (format < 48)
    raw(path, (db) => {
      db.prepare("ATTACH ? AS later").run(fixture(48));
      const first = (from: string) =>
        String(db.prepare(`SELECT id FROM ${from}.project WHERE title='Garden shed'`).get()?.id);
      const [here, there] = [first("main"), first("later")];
      const has = db.prepare("SELECT 1 FROM main.sqlite_master WHERE name=?");
      // The second project comes along whole, and what is said in the first one.
      for (const name of ["project", "project_key", "history", "state", "state_block", ...talked])
        if (has.get(name))
          for (const row of db.prepare(`SELECT * FROM later.${name}`).all()) {
            const owner = name === "project" ? row.id : row.projectId;
            if (owner === there && !talked.includes(name)) continue;
            const mine = JSON.parse(JSON.stringify(row).replaceAll(there, here));
            if (name === "project") mine.key = null;
            const marks = Object.keys(mine).map(() => "?");
            db.prepare(`INSERT INTO main.${name} VALUES(${marks})`).run(
              ...(Object.values(mine) as string[]),
            );
          }
    });
  return path;
}
for (const format of [40, 42, 47, 48])
  test(`the messages of format ${format} stay as they are, and it goes back to its backup`, async () => {
    const path = old(format);
    const before = talk(path);
    expect(talked.map((name) => before[name]?.length)).not.toContain(0);
    const store = await openCatalog(path);
    expect(versionOf(path)).toBe(49);
    const all = store.all().flatMap(({ id }) => store.discussions(id).flat());
    expect(new Set(all.map(({ id }) => id)).size).toBe(before.discussion?.length);
    store.close();
    expect(talk(path)).toEqual(before);
    const key = (name: string) =>
      raw(path, (db) =>
        db
          .prepare("SELECT name FROM pragma_table_info(?) WHERE pk ORDER BY pk")
          .all(name)
          .map((row) => row.name),
      );
    expect(key("discussion")).toEqual(["projectId", "requestId"]);
    expect([key("sync_pending"), key("sync_unsaved")]).toEqual([["projectId"], ["id"]]);
    expect(raw(path, (db) => db.prepare("PRAGMA foreign_key_check").all())).toEqual([]);
    expect(raw(path, (db) => db.prepare("PRAGMA integrity_check").get())).toEqual({
      integrity_check: "ok",
    });
    // Opened again there is nothing left to do, and no second backup.
    (await openCatalog(path)).close();
    const backups = readdirSync(`${path}.backups`).filter((name) => name.includes("-migration-"));
    expect(backups).toHaveLength(1);
    const back = join(dir, "back");
    restoreBackup(join(`${path}.backups`, String(backups[0])), back);
    const restored = join(back, "catalog.sqlite");
    expect(versionOf(restored)).toBe(format);
    expect(talk(restored)).toEqual(before);
    (await openCatalog(restored)).close();
    expect(talk(restored)).toEqual(before);
  });

import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test } from "vitest";
import { savedStates } from "../apps/desktop/states";
import { event, type Project } from "../packages/contracts";
import { listSince, revisionsOf } from "../packages/core/since";
import { untouched } from "../packages/core/untouched";
import { openCatalog } from "../packages/sqlite";
import { exportCatalog } from "../packages/sqlite/export";
import { restoreBackup, saveBackup } from "../packages/sqlite/recovery";
import { wouldSend } from "../packages/sqlite/send";
import { keepsHere } from "./fixtures/keeps";
import { resaved } from "./fixtures/saved";

/*
 * Where folders were and what launches left is in a table of the computer, and the history has a
 * marker there (B104, PH-21, ADR 0092). This is the upgrade, which writes those entries anew, and
 * what Hub does when one is there without the other.
 */
let dir = "";
let path = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "computer-"));
  path = join(dir, "catalog.sqlite");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

type Row = Record<string, unknown>;
function raw<T>(run: (db: DatabaseSync) => T, file = path): T {
  const db = new DatabaseSync(file);
  try {
    return run(db);
  } finally {
    db.close();
  }
}
const all = (sql: string, file = path): Row[] => raw((db) => db.prepare(sql).all(), file);
const change = (sql: string, ...values: (string | number)[]) =>
  raw((db) => Number(db.prepare(sql).run(...values).changes));
const version = (file = path) => all("PRAGMA user_version", file)[0]?.user_version;
const parsed = (row: Row | undefined) => JSON.parse(String(row?.record));
const history = "SELECT rowid,* FROM history ORDER BY rowid";
const kept = "SELECT * FROM computer_entry ORDER BY projectId,revision";
/** A catalog that the last build of an older format wrote. */
function old(format: number) {
  copyFileSync(join(__dirname, `fixtures/format-${format}.sqlite`), path);
  return String(all("SELECT id FROM project")[0]?.id);
}
const opened = async () => {
  const store = await openCatalog(path);
  const projects = listSince(store, {}).projects;
  store.close();
  return projects;
};
/** The entries as they are read, by whether they have a folder or a launch, or lost it. */
const has = (p: Project | undefined) =>
  p?.history.flatMap((e) => {
    const what = e.location ? "location" : e.launch ? "launch" : e.computer && `no ${e.computer}`;
    return what ? [`${e.revision} ${what}`] : [];
  });

for (const format of [40, 42, 43, 44])
  test(`the upgrade from ${format} moves folders and launches, and nothing else changes`, async () => {
    old(format);
    const before = all(history);
    const folders = all("SELECT * FROM project_location");
    const [project] = await opened();
    const after = all(history);
    const rows = all(kept);
    expect(after).toHaveLength(before.length);
    const moved = before.filter((row, i) => {
      const { record: was, ...rest } = row;
      const { record: now, ...same } = after[i] as Row;
      // Its place, its revision, the request and the command it came with.
      expect(same).toEqual(rest);
      const { location, launch, ...entry } = parsed(row);
      if (!location && !launch) {
        expect(now).toBe(was);
        return false;
      }
      const kind = location ? "location" : "launch";
      // When, by whom, before and after.
      expect(parsed(after[i])).toEqual({ ...entry, computer: kind });
      const row2 = rows.find((one) => one.revision === row.revision);
      expect(row2).toMatchObject({ projectId: row.projectId, kind });
      expect(parsed(row2)).toEqual(location ?? launch);
      return true;
    });
    expect([moved.length, rows.length]).toEqual([11, 11]);
    expect(all("SELECT * FROM project_location")).toEqual(folders);
    // And read again, each entry is what that older build read.
    const read = before.map((row) => event.parse(parsed(row)));
    const whole = project?.history.map((e) =>
      typeof (e.work as { note?: unknown } | undefined)?.note === "object" ? "cut" : e,
    );
    expect(whole).toEqual(read.map((e, i) => (whole?.[i] === "cut" ? "cut" : e)));
    // A second start changes nothing more.
    await opened();
    expect([all(history), all(kept)]).toEqual([after, rows]);
  });

test("the export has every folder and launch as the old catalog had them", async () => {
  old(43);
  const before = all(history).map((row) => event.parse(parsed(row)));
  const folders = all("SELECT path FROM project_location ORDER BY rowid").map((row) => row.path);
  const out = join(dir, "export");
  await exportCatalog(dir, out);
  const [exported] = JSON.parse(readFileSync(join(out, "projects.json"), "utf8")).projects;
  expect(exported.history).toEqual(before);
  expect(exported.locations.map((one: Row) => one.path)).toEqual(folders);
  const text = readFileSync(join(out, "projects.md"), "utf8");
  const launches = before.filter((e) => e.launch);
  expect(launches.length).toBeGreaterThan(2);
  for (const { revision, launch } of launches)
    expect(text).toContain(`    v${revision} · launch · ${JSON.stringify(launch)}\n`);
  for (const folder of folders) expect(text).toContain(` · ${folder}\n`);
});

test("the saved states of 44 lose the folders in their place, as if they were worked out now", async () => {
  old(44);
  const stored = "SELECT block,lines,digest FROM state_block ORDER BY projectId,block";
  const before = all(stored);
  expect(JSON.stringify(before)).toContain("Moved here");
  await opened();
  const after = all(stored);
  expect(JSON.stringify(after)).not.toContain("Moved here");
  resaved(path);
  expect(all(stored)).toEqual(after);
});

test("a state of 44 that differs isn't made to look right by the upgrade (B160)", async () => {
  const id = old(44);
  const lines = "UPDATE state_block SET lines=replace(lines,'Garden shed','Garden shop')";
  expect(change(lines)).toBe(1);
  const store = await openCatalog(path);
  expect(store.differs()).toEqual([{ id, title: "Garden shed" }]);
  // Read from the history, with the folders.
  expect(has(store.get(id))).toHaveLength(11);
  expect(store.rebuildState(id)).toBe(true);
  expect(store.differs()).toEqual([]);
  store.close();
});

test("one that was found to differ before the upgrade still does after it (B160)", async () => {
  const id = old(44);
  change("UPDATE state SET wrong=?", JSON.stringify({ revision: 5, at: "2026-12-26T00:00:00Z" }));
  const store = await openCatalog(path);
  expect(store.differs()).toEqual([{ id, title: "Garden shed" }]);
  store.close();
});

/** What an upgrade that fails must leave: the file as it was, which the build before can open. */
async function failsAt(sql: string, why: string) {
  old(43);
  raw((db) => db.exec(sql));
  const before = [
    all(history),
    all("SELECT * FROM project"),
    all("SELECT name FROM sqlite_master"),
  ];
  await expect(openCatalog(path)).rejects.toThrow(why);
  expect(version()).toBe(43);
  expect([
    all(history),
    all("SELECT * FROM project"),
    all("SELECT name FROM sqlite_master"),
  ]).toEqual(before);
  raw((db) => db.exec("DROP TRIGGER stop"));
  expect(has((await opened())[0])).toHaveLength(11);
  expect(version()).toBe(49);
}
test("an upgrade that stops in the middle leaves the catalog as it was", () =>
  failsAt(
    `CREATE TRIGGER stop BEFORE UPDATE ON history WHEN new.revision=5
      BEGIN SELECT RAISE(ABORT,'the disk is gone'); END`,
    "the disk is gone",
  ));
test("an upgrade that ends with a row and no marker leaves the catalog as it was", () =>
  failsAt(
    `CREATE TRIGGER stop AFTER UPDATE ON history WHEN new.revision=5
      BEGIN UPDATE history SET record=old.record WHERE rowid=new.rowid; END`,
    "Migration failed",
  ));

test("an entry that can't be read stays as it is, and the rest of the catalog goes on", async () => {
  const id = old(43);
  const other = "shelf";
  raw((db) => {
    // A second project, with a folder that can be read.
    db.exec(`INSERT INTO project(id,revision,title,status,brief,priority,nextAction,resumeConditions)
      SELECT '${other}',3,'Shelf',status,brief,priority,nextAction,resumeConditions FROM project`);
    db.exec(`INSERT INTO history SELECT '${other}',revision,record,NULL,NULL FROM history
      WHERE revision<=3`);
    const no = "UPDATE history SET record=json_set(record,'$.at','some day')";
    db.prepare(`${no} WHERE projectId=? AND revision IN (2,6)`).run(id);
  });
  const before = all(history);
  const store = await openCatalog(path);
  const news = listSince(store, {});
  expect(news.unread).toEqual([{ id, title: "Garden shed" }]);
  expect(has(news.projects.find((p) => p.id === other))).toEqual(["2 location", "3 location"]);
  store.close();
  const after = all(history);
  const [first, sixth] = [before[1] as Row, before[5] as Row];
  // Both stay letter for letter, the one with a folder in it as well.
  expect(after[1]).toEqual(first);
  expect(after[5]).toEqual(sixth);
  expect(parsed(first).location).toBeTruthy();
  // And what can be read of that project has left its history.
  expect(all(kept).filter((row) => row.projectId === id)).toHaveLength(10);
  raw((db) => {
    expect(() => wouldSend(db, id, keepsHere())).toThrow("doesn't fit its history");
    expect(wouldSend(db, other, keepsHere())?.entries).toHaveLength(3);
  });
});

const lost = (id: string) => [{ id, title: "Garden shed", lost: true }];
const damages: [string, string, string[]][] = [
  [
    "an entry has a marker and nothing on the computer",
    "DELETE FROM computer_entry WHERE revision=3",
    ["2 location", "3 no location", "4 location"],
  ],
  [
    "the computer has something for an entry without a marker",
    "INSERT INTO computer_entry SELECT projectId,6,kind,record,digest FROM computer_entry WHERE revision=3",
    ["2 location", "3 location", "4 location"],
  ],
  [
    "the computer has something past the end",
    "INSERT INTO computer_entry SELECT projectId,900,kind,record,digest FROM computer_entry WHERE revision=3",
    ["2 location", "3 location", "4 location"],
  ],
  [
    "it is of another kind",
    "UPDATE computer_entry SET kind='launch' WHERE revision=3",
    ["2 location", "3 no location", "4 location"],
  ],
  [
    "it stands with another entry",
    "UPDATE computer_entry SET record=(SELECT record FROM computer_entry WHERE revision=4) WHERE revision=3",
    ["2 location", "3 no location", "4 location"],
  ],
  [
    "a letter of a path is another one",
    "UPDATE computer_entry SET record=replace(record,'Moved here','Moved hare') WHERE revision=3",
    ["2 location", "3 no location", "4 location"],
  ],
  [
    "it can't be read",
    "UPDATE computer_entry SET record=json_set(record,'$.after.path',7) WHERE revision=3",
    ["2 location", "3 no location", "4 location"],
  ],
];
for (const [what, damage, shows] of damages)
  test(`it is said, and nothing is made up, when ${what}`, async () => {
    const id = old(43);
    await opened();
    const folders = all("SELECT * FROM project_location");
    expect(change(damage)).toBe(1);
    // As the project is read by itself, and with all the others.
    const store = await openCatalog(path);
    expect(has(store.get(id))?.slice(0, 3)).toEqual(shows);
    expect(store.differs()).toEqual(lost(id));
    store.close();
    const again = await openCatalog(path);
    const news = listSince(again, {});
    expect(news.differs).toEqual(lost(id));
    expect(news.projects[0]?.locations).toHaveLength(folders.length);
    // The owner can go on with it, and link another folder.
    const [project] = news.projects;
    const locationId = String(project?.locations[0]?.id);
    const revision = Number(project?.revision);
    again.setLocation(
      { projectId: id, expectedRevision: revision, action: "detach", locationId },
      null,
    );
    expect(has(again.get(id))?.at(-1)).toBe(`${revision + 1} location`);
    // Nothing brings it back, and nothing pretends to.
    await expect(savedStates(again).answer({ type: "rebuild", ids: [id] })).resolves.toEqual({
      differs: lost(id),
    });
    expect(again.differs()).toEqual(lost(id));
    again.close();
    raw((db) => expect(() => wouldSend(db, id, keepsHere())).toThrow("doesn't fit its history"));
  });

test("a catalog without the table opens, and says of which project that is", async () => {
  const id = old(43);
  await opened();
  let store = await openCatalog(path);
  const other = store.save({
    ...{ version: 2, requestId: crypto.randomUUID(), expectedRevision: 0 },
    fields: { title: "Radio" },
  }).id;
  store.close();
  raw((db) => db.exec("DROP TABLE computer_entry"));
  store = await openCatalog(path);
  const news = listSince(store, {});
  expect(news.unread).toBeUndefined();
  expect(news.projects.map((p) => p.id)).toEqual([id, other]);
  expect(news.differs).toEqual(lost(id));
  expect(has(news.projects[0])).toHaveLength(11);
  expect(has(news.projects[0])?.every((one) => one.includes(" no "))).toBe(true);
  store.close();
});

test("a damaged page of the table keeps nobody else's project from being read", async () => {
  // Two projects with so many folders behind them that each has pages of its own.
  let store = await openCatalog(path);
  const names = ["Radio", "Shed"];
  const projects = names.map((title) => {
    const place = (n: number) => ({
      ...{ id: crypto.randomUUID(), kind: "folder" as const, platform: "win32" },
      ...{ path: `D:\\${title}\\${"box ".repeat(40)}${n}`, rootDevice: "1", device: "1" },
      fileId: String(n),
    });
    let p = store.save(
      { version: 2, requestId: crypto.randomUUID(), expectedRevision: 0, fields: { title } },
      ...[undefined, undefined, place(0)],
    );
    for (let n = 1; n < 25; n++) {
      const at = { projectId: p.id, expectedRevision: p.revision };
      p = store.setLocation(
        { ...at, action: "relink", locationId: String(p.locations[0]?.id) },
        place(n),
      );
    }
    return p;
  });
  store.close();
  const pages = raw((db) => {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    return db.prepare("SELECT * FROM dbstat WHERE name LIKE '%computer_entry%'").all();
  });
  expect(pages.length).toBeGreaterThan(6);
  const whole = readFileSync(path);
  const often = new Map<string, number>();
  for (const { pgoffset, pgsize } of pages) {
    const bytes = Buffer.from(whole);
    bytes.fill(0, Number(pgoffset), Number(pgoffset) + Number(pgsize));
    for (const end of ["-wal", "-shm"]) rmSync(`${path}${end}`, { force: true });
    writeFileSync(path, bytes);
    store = await openCatalog(path);
    const news = listSince(store, {});
    expect(news.unread).toBeUndefined();
    const reported = (news.differs ?? []).map((one) => one.title);
    expect(reported.length).toBeGreaterThan(0);
    for (const p of projects) {
      const now = news.projects.find((one) => one.id === p.id);
      expect(now?.locations).toEqual(p.locations);
      expect(now?.history).toHaveLength(p.history.length);
      // Whoever isn't named has all of it. Whoever is, has nothing that wasn't so.
      if (!reported.includes(p.title)) expect(now?.history).toEqual(p.history);
      for (const [i, entry] of (now?.history ?? []).entries())
        if (!entry.computer) expect(entry).toEqual(p.history[i]);
      expect(store.get(p.id)?.history).toEqual(now?.history);
    }
    expect((news.differs ?? []).every((one) => one.lost)).toBe(true);
    often.set(reported.join(), (often.get(reported.join()) ?? 0) + 1);
    // The comparison finds no more than that, and nobody else.
    await store.compareStates(0);
    expect(store.differs().map((one) => one.title)).toEqual(reported);
    store.close();
  }
  // Some pages are of one of them alone.
  for (const name of names) expect(often.get(name)).toBeGreaterThan(0);
});

test("the comparison after a start finds what was lost, and a backup is made and says so", async () => {
  const id = old(43);
  const store = await openCatalog(path);
  store.get(id);
  change("DELETE FROM computer_entry WHERE revision=3");
  // What is in memory was read before that.
  expect(store.differs()).toEqual([]);
  const heard: unknown[] = [];
  const saved = await saveBackup(path, "manual", (one) => {
    heard.push(one);
    return store.doubt(one);
  });
  expect(heard).toEqual([id]);
  expect(store.differs()).toEqual(lost(id));
  expect(has(store.get(id))?.slice(0, 2)).toEqual(["2 location", "3 no location"]);
  store.close();
  restoreBackup(saved, join(dir, "back"));
  const back = await openCatalog(join(dir, "back", "catalog.sqlite"));
  expect(back.differs()).toEqual(lost(id));
  back.close();
});

test("a state that differs and can't be rebuilt for want of a folder says that then", async () => {
  const id = old(43);
  await opened();
  change("UPDATE state_block SET lines=lines||' ' WHERE block=0");
  const store = await openCatalog(path);
  store.get(id);
  expect(store.differs()).toEqual([{ id, title: "Garden shed" }]);
  change("DELETE FROM computer_entry WHERE revision=3");
  expect(store.rebuildState(id)).toBe("lost");
  expect(store.differs()).toEqual(lost(id));
  store.close();
  // Also after a start.
  const again = await openCatalog(path);
  expect(again.differs()).toEqual(lost(id));
  again.close();
});

test("that a folder is missing is found and kept where the state differs already", async () => {
  const id = old(43);
  let store = await openCatalog(path);
  store.differ(id, 9);
  store.close();
  change("DELETE FROM computer_entry WHERE revision=3");
  store = await openCatalog(path);
  expect(store.differs()).toEqual([{ id, title: "Garden shed" }]);
  // It is found by a write that is refused, and what that wrote is taken back.
  const cmd = { projectId: id, requestId: crypto.randomUUID(), expectedRevision: 1 };
  const fields = { kind: "Issue", title: "Hinge" };
  expect(() =>
    store.work({ ...cmd, action: { type: "create", fields } }, "desktop-owner"),
  ).toThrow();
  expect(store.differs()).toEqual(lost(id));
  store.close();
  // Nobody has read the project since the start here.
  store = await openCatalog(path);
  expect(store.differs()).toEqual(lost(id));
  store.close();
});

test("a folder that is written into the history all the same is found", async () => {
  const id = old(43);
  await opened();
  change(
    "UPDATE history SET record=json_set(json_remove(record,'$.computer'),'$.location',json((SELECT record FROM computer_entry WHERE revision=3))) WHERE revision=3",
  );
  const store = await openCatalog(path);
  await store.compareStates(0);
  expect(store.differs()).toEqual([{ id, title: "Garden shed", changed: true }]);
  store.close();
});

test("a backup without the table is refused", async () => {
  old(43);
  await opened();
  raw((db) => db.exec("DROP TABLE computer_entry"));
  await expect(saveBackup(path)).rejects.toThrow("computer_entry");
  expect(readdirSync(`${path}.backups`).filter((name) => name.includes("manual"))).toEqual([]);
});

test("a question about a folder is asked again when it changed, also where its details are gone", async () => {
  const id = old(43);
  await opened();
  change("DELETE FROM computer_entry WHERE revision=4");
  const store = await openCatalog(path);
  const p = store.get(id) as Project;
  const upTo = (revision: number) => ({ ...p, revision, history: p.history.slice(0, revision) });
  expect(untouched(upTo(4), 3, "location")).toBeUndefined();
  expect(untouched(upTo(4), 3, "github")).toBeDefined();
  expect(revisionsOf([p])).toEqual({ [id]: p.revision });
  store.close();
});

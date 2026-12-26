import {
  closeSync,
  copyFileSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync, StatementSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { savedStates } from "../apps/desktop/states";
import type { Project } from "../packages/contracts";
import { listSince } from "../packages/core/since";
import { openCatalog } from "../packages/sqlite";
import { saveBackup } from "../packages/sqlite/recovery";
import { digestOf } from "../packages/sqlite/state";
import { longCatalog } from "./fixtures/longCatalog";

/*
 * The disk doesn't give a part of the file, or not this once (B160, B104). What can still be read
 * goes on, and a write is saved whole or not at all.
 */
let dir = "";
let path = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "state-disk-"));
  path = join(dir, "catalog.sqlite");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const uuid = () => crypto.randomUUID();
type Store = Awaited<ReturnType<typeof openCatalog>>;
function raw<T>(run: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path);
  try {
    return run(db);
  } finally {
    db.close();
  }
}
const add = (store: Store, title: string) =>
  store.save({ version: 2, requestId: uuid(), expectedRevision: 0, fields: { title } }).id;
const create = (title: string) => ({ type: "create", fields: { kind: "Issue", title } });
function act(store: Store, projectId: string, expectedRevision: number, action: object) {
  const input = { projectId, requestId: uuid(), expectedRevision, action };
  return store.work(input, "desktop-owner") as Project;
}
/** What came of it: "saved", or what was said instead. */
function answer(run: () => unknown) {
  try {
    run();
    return "saved";
  } catch (error) {
    return String(error);
  }
}
const folder = () => ({
  ...{ id: uuid(), kind: "folder" as const, path: "D:\\Quince", platform: "win32", fileId: "1" },
  ...{ rootDevice: "7700413", device: "7700414" },
});
const link = (store: Store, projectId: string) =>
  store.setLocation({ projectId, expectedRevision: 1, action: "attach", kind: "folder" }, folder());
/** Zeroes these pages of a table or index, by their place among its leaves, or all of its pages. */
function zero(name: string, pick?: (leaves: number) => number) {
  const pages = raw((db) => {
    const leaves = pick ? "AND pagetype='leaf'" : "";
    return db
      .prepare(`SELECT pgoffset,pgsize FROM dbstat WHERE name=? ${leaves} ORDER BY path`)
      .all(name)
      .map((row) => [Number(row.pgoffset), Number(row.pgsize)] as const);
  });
  const bytes = readFileSync(path);
  for (const [i, [from, size]] of pages.entries())
    if (!pick || i === pick(pages.length)) bytes.fill(0, from, from + size);
  writeFileSync(path, bytes);
}
const middle = (leaves: number) => Math.floor(leaves / 2);

test("a project whose history has a damaged page goes on from its saved state, and Hub says so", async () => {
  let store = await openCatalog(path);
  const [id, other] = [add(store, "Shed"), add(store, "Radio")];
  for (let n = 1; n < 40; n++) act(store, id, n, create(`Issue ${n} ${"It shuts. ".repeat(10)}`));
  const { history } = store.get(id) as Project;
  store.close();
  zero("history", middle);
  store = await openCatalog(path);
  expect((store.get(id) as Project).history).toEqual(history);
  expect(store.differs()).toEqual([]);
  let heard = 0;
  store.onSaved(() => heard++);
  // The look ten seconds after each start.
  await store.compareStates(0);
  const said = [{ id, title: "Shed", damaged: true }];
  expect(store.differs()).toEqual(said);
  expect(heard).toBe(1);
  await store.compareStates(0);
  expect(heard).toBe(1);
  expect((store.get(id) as Project).history).toEqual(history);
  const news = listSince(store, {});
  expect(news).toMatchObject({ differs: said });
  expect(news.unread).toBeUndefined();
  expect(answer(() => act(store, id, history.length, create("Still here")))).toBe("saved");
  store.close();
  // Nothing of it is kept, since the next look finds it again.
  store = await openCatalog(path);
  expect(store.differs()).toEqual([]);
  expect(listSince(store, {}).projects.map((p) => p.id)).toEqual([other, id]);
  store.close();
});

for (const table of ["computer_entry", "state_block"])
  for (const read of [true, false])
    test(`the owner can go on where ${table} is damaged, ${read ? "and the window saw it" : "from the second write on"}`, async () => {
      copyFileSync(join(__dirname, "fixtures/format-43.sqlite"), path);
      const id = String(raw((db) => db.prepare("SELECT id FROM project").get()?.id));
      (await openCatalog(path)).close();
      zero(table);
      const store = await openCatalog(path);
      let revision = Number(
        raw((db) => db.prepare("SELECT revision FROM project").get()?.revision),
      );
      const answers = [1, 2, 3].map((n) => {
        if (read) listSince(store, {});
        const said = answer(() => act(store, id, revision, create(`Issue ${n}`)));
        if (said === "saved") revision++;
        return said;
      });
      store.close();
      // Damage that a write meets first has that one write refused, whole.
      expect(answers.slice(read ? 0 : 1)).toEqual(Array(read ? 3 : 2).fill("saved"));
      expect(raw((db) => db.prepare("SELECT count(*) n FROM history").get()?.n)).toBe(revision);
    });

for (const name of ["computer_entry", "sqlite_autoindex_computer_entry_1"])
  test(`nothing is said of a project that has no folder where ${name} is damaged, and Settings can be saved`, async () => {
    copyFileSync(join(__dirname, "fixtures/format-43.sqlite"), path);
    let store = await openCatalog(path);
    const [id, away] = [add(store, "Radio"), add(store, "Kite")];
    store.remove(away);
    store.close();
    zero(name);
    store = await openCatalog(path);
    listSince(store, {});
    expect(answer(() => act(store, id, 1, create("Dial")))).toBe("saved");
    // Settings goes through a removed project too, which the look reads as well.
    await store.compareStates(0);
    expect(store.differs()).toMatchObject([{ title: "Garden shed", lost: true }]);
    const review = { level: "hands-on" };
    expect(answer(() => store.configure({ ...store.preferences(), review }, undefined))).toBe(
      "saved",
    );
    store.close();
  });

/** Runs this while SQLite can't read its file: a real error of the system, and SQLite's own answer. */
function unread<T>(run: () => T): T {
  const fd = readdirSync("/proc/self/fd").find((one) => {
    try {
      return readlinkSync(`/proc/self/fd/${one}`) === path;
    } catch {
      return false;
    }
  });
  if (!fd) throw Error("No file");
  closeSync(Number(fd));
  try {
    return run();
  } finally {
    // The lowest number that is free, which is the one that SQLite has.
    expect(openSync(path, "r+")).toBe(Number(fd));
  }
}
/**
 * The next question for these rows meets the disk's error (266), once. SQLite takes back the write
 * that this is in. Only Linux lets a test take the file away, so elsewhere the test does what
 * SQLite does.
 */
function failsOnce(sql: RegExp, how: "iterate" | "get" | "all") {
  const madeBy = new WeakMap<StatementSync, DatabaseSync>();
  const { prepare } = DatabaseSync.prototype;
  DatabaseSync.prototype.prepare = function (this: DatabaseSync, ...of) {
    const statement = prepare.apply(this, of);
    madeBy.set(statement, this);
    return statement;
  };
  const methods = StatementSync.prototype as unknown as Record<
    string,
    (...of: unknown[]) => unknown
  >;
  const was = methods[how] as (...of: unknown[]) => unknown;
  const met: unknown[] = [];
  const back = () => {
    methods[how] = was;
    DatabaseSync.prototype.prepare = prepare;
  };
  methods[how] = function (this: StatementSync, ...of) {
    if (!sql.test(this.sourceSQL)) return was.apply(this, of);
    back();
    const db = madeBy.get(this);
    const meet = <T>(run: () => T) => {
      try {
        if (process.platform === "linux") return unread(run);
        if (db?.isTransaction) db.exec("ROLLBACK");
        throw Object.assign(Error("disk I/O error"), { code: "ERR_SQLITE_ERROR", errcode: 266 });
      } catch (error) {
        met.push((error as { errcode?: number }).errcode);
        throw error;
      }
    };
    if (how !== "iterate") return meet(() => was.apply(this, of));
    const rows = was.apply(this, of) as Iterator<unknown>;
    return { [Symbol.iterator]: () => ({ next: () => meet(() => rows.next()) }) };
  };
  return { met, back };
}
/** What a write leaves behind, in each of the tables that it writes. */
const stored = () =>
  raw((db) => ({
    project: { ...db.prepare("SELECT title,revision,cover FROM project").get() },
    entries: db.prepare("SELECT count(*) n FROM history").get()?.n,
    folders: db.prepare("SELECT count(*) n FROM project_location").get()?.n,
    details: db.prepare("SELECT count(*) n FROM computer_entry").get()?.n,
  }));
const linesOf = /FROM state_block WHERE projectId=\? AND block>=\?/;
const detailsOf = /FROM computer_entry WHERE projectId=\? AND revision>\?/;
/** Makes a project, and then this write to it while the disk doesn't give those rows. */
async function met(
  rows: RegExp,
  how: "iterate" | "get",
  write: (store: Store, id: string) => unknown,
  linked = false,
) {
  let store = await openCatalog(path);
  const id = add(store, "Shed");
  if (linked) link(store, id);
  store.close();
  const before = stored();
  const failing = failsOnce(rows, how);
  let said = "";
  try {
    store = await openCatalog(path);
    // Hub has the project already where it's what a write adds to that can't be read.
    if (how === "get") {
      store.get(id);
      // Another program wrote in the file, so SQLite reads it again and not from its memory.
      raw((db) => db.exec("CREATE TABLE other(a)"));
    }
    said = answer(() => write(store, id));
  } finally {
    failing.back();
  }
  expect(failing.met).toEqual([266]);
  expect(said).toContain("the write was taken back");
  expect(stored()).toEqual(before);
  // The next one is saved, since the disk gives everything again.
  const { revision } = before.project;
  expect(answer(() => act(store, id, Number(revision), create("Hinge")))).toBe("saved");
  store.close();
  expect(stored()).toMatchObject({ entries: Number(before.entries) + 1 });
}

test("a write isn't saved in pieces when the disk doesn't give the saved state in it", async () => {
  await met(linesOf, "iterate", (store, id) => act(store, id, 1, create("Paint")));
});
test("nor when it doesn't give the details of a folder", async () => {
  await met(detailsOf, "iterate", (store, id) => act(store, id, 2, create("Paint")), true);
});
test("nor is a folder linked without its entry in the history", async () => {
  await met(/^SELECT lines,digest FROM state_block/, "get", link);
});
test("nor is a save kept that was refused for its picture, and backups are still made", async () => {
  await met(linesOf, "iterate", (store, id) => {
    const { after } = raw((db) =>
      JSON.parse(String(db.prepare("SELECT record FROM history").get()?.record)),
    );
    store.save({
      ...{ version: 2, requestId: uuid(), id, expectedRevision: 1 },
      fields: { ...after, title: "Never", key: "SH", cover: "a".repeat(64) },
    });
  });
  await expect(saveBackup(path)).resolves.toBeTruthy();
});

test("an upgrade from 44 that meets the disk's error leaves the catalog as it was", async () => {
  copyFileSync(join(__dirname, "fixtures/format-44.sqlite"), path);
  const now = () =>
    raw((db) => [
      db.prepare("PRAGMA user_version").get()?.user_version,
      db.prepare("SELECT count(*) n FROM history WHERE instr(record,'\"location\":')>0").get()?.n,
    ]);
  const [version, folders] = now();
  expect(version).toBe(44);
  expect(folders).toBeGreaterThan(0);
  const failing = failsOnce(/^SELECT projectId,wrong FROM state WHERE wrong IS NOT NULL/, "all");
  try {
    await expect(openCatalog(path)).rejects.toThrow("the write was taken back");
  } finally {
    failing.back();
  }
  expect(failing.met).toEqual([266]);
  expect(now()).toEqual([44, folders]);
  (await openCatalog(path)).close();
  expect(now()).toEqual([45, 0]);
});

test("a mark that can't be taken away just now doesn't end the look at the other projects", async () => {
  let store = await openCatalog(path);
  const [lost, wrong] = [add(store, "Shed"), add(store, "Radio")];
  link(store, lost);
  store.close();
  // The disk doesn't give the row for one start, and then it does.
  raw((db) =>
    db.exec("CREATE TABLE away AS SELECT * FROM computer_entry; DELETE FROM computer_entry"),
  );
  store = await openCatalog(path);
  store.get(lost);
  expect(store.differs()).toEqual([{ id: lost, title: "Shed", lost: true }]);
  store.close();
  raw((db) => {
    db.exec("INSERT INTO computer_entry SELECT * FROM away; DROP TABLE away");
    db.prepare("UPDATE state_block SET lines=replace(lines,'Radio','Raven') WHERE projectId=?").run(
      wrong,
    );
  });
  // The connection of the store, so that the test needn't wait three seconds for each lock.
  let its: DatabaseSync | undefined;
  const { exec } = DatabaseSync.prototype;
  const spy = vi.spyOn(DatabaseSync.prototype, "exec").mockImplementation(function (
    this: DatabaseSync,
    sql: string,
  ) {
    its ??= this;
    exec.call(this, sql);
  });
  store = await openCatalog(path);
  spy.mockRestore();
  its?.exec("PRAGMA busy_timeout=20");
  // Another program is writing something for longer than Hub waits. Reading goes on as ever.
  const other = new DatabaseSync(path);
  other.exec("BEGIN IMMEDIATE");
  const said = await savedStates(store).answer({ type: "check" });
  other.exec("ROLLBACK");
  other.close();
  expect(said).toEqual({ differs: [{ id: wrong, title: "Radio" }] });
  store.close();
  // The mark went only from Hub's memory, and goes from the file with the look after the next start.
  store = await openCatalog(path);
  await store.compareStates(0);
  store.close();
  store = await openCatalog(path);
  expect(store.differs()).toEqual([{ id: wrong, title: "Radio" }]);
  store.close();
});

test("after the look found a block too many, another program can still write", async () => {
  let store = await openCatalog(path);
  const id = add(store, "Shed");
  store.close();
  raw((db) =>
    db.prepare("INSERT INTO state_block VALUES(?,1,'[]',?)").run(id, digestOf(id, 1, "[]")),
  );
  store = await openCatalog(path);
  await store.compareStates(0);
  expect(store.differs()).toEqual([{ id, title: "Shed" }]);
  raw((db) => db.exec("PRAGMA busy_timeout=0; CREATE TABLE probe(a)"));
  store.close();
});

test("the look goes a block at a time, also where the end of a long project differs", async () => {
  const id = await longCatalog(path, 3000);
  raw((db) => {
    const row = db.prepare("SELECT block,lines FROM state_block ORDER BY block DESC LIMIT 1").get();
    const [block, lines] = [Number(row?.block), String(row?.lines)];
    const changed = lines.replace(/"at":"20/, '"at":"19');
    expect(changed).not.toBe(lines);
    db.prepare("UPDATE state_block SET lines=?,digest=? WHERE block=?").run(
      changed,
      digestOf(id, block, changed),
      block,
    );
  });
  const store = await openCatalog(path);
  const { all } = StatementSync.prototype;
  /** How many blocks of the history were read before anything else had its turn. */
  let [now, most] = [0, 0];
  StatementSync.prototype.all = function (this: StatementSync, ...of: Parameters<typeof all>) {
    if (this.sourceSQL.includes("revision>? AND revision<=?")) most = Math.max(most, ++now);
    return all.apply(this, of);
  } as typeof all;
  const turn = setInterval(() => {
    now = 0;
  }, 0);
  try {
    await store.compareStates(2);
  } finally {
    clearInterval(turn);
    StatementSync.prototype.all = all;
  }
  expect(store.differs()).toHaveLength(1);
  store.close();
  expect(most).toBeLessThan(4);
});

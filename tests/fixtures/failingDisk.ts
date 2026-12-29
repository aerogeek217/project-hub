import {
  closeSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, StatementSync } from "node:sqlite";
import { expect } from "vitest";

/*
 * A disk that doesn't give a part of a catalog, or not this once (B160, B104). A test says which
 * file it is about at the time, since each has its own.
 */
type Method = (...of: unknown[]) => unknown;
export function diskOf(path: () => string) {
  /** What another program does in the file. */
  function raw<T>(run: (db: DatabaseSync) => T): T {
    const db = new DatabaseSync(path());
    try {
      return run(db);
    } finally {
      db.close();
    }
  }
  /** Zeroes these pages of a table or index, by their place among its leaves, or all of its pages. */
  function zero(name: string, pick?: (leaves: number) => number) {
    const pages = raw((db) => {
      const leaves = pick ? "AND pagetype='leaf'" : "";
      return db
        .prepare(`SELECT pgoffset,pgsize FROM dbstat WHERE name=? ${leaves} ORDER BY path`)
        .all(name)
        .map((row) => [Number(row.pgoffset), Number(row.pgsize)] as const);
    });
    const bytes = readFileSync(path());
    for (const [i, [from, size]] of pages.entries())
      if (!pick || i === pick(pages.length)) bytes.fill(0, from, from + size);
    writeFileSync(path(), bytes);
  }
  /**
   * Takes the file from SQLite for this long. A folder in its place can be locked and never be
   * read, so SQLite says 266 of any page that it doesn't have in its memory.
   */
  function unread<T>(run: () => T): T {
    const fd = readdirSync("/proc/self/fd").find((one) => {
      try {
        return readlinkSync(`/proc/self/fd/${one}`) === path();
      } catch {
        return false;
      }
    });
    if (!fd) throw Error("No file");
    closeSync(Number(fd));
    // The lowest number that is free, which is the one that SQLite has.
    expect(openSync(dirname(path()), "r")).toBe(Number(fd));
    try {
      return run();
    } finally {
      closeSync(Number(fd));
      expect(openSync(path(), "r+")).toBe(Number(fd));
    }
  }
  /** Which database a statement is of, and which databases are in a write, for `failsOnce`. */
  const madeBy = new WeakMap<StatementSync, DatabaseSync>();
  const writing = new WeakSet<DatabaseSync>();
  const { prepare, exec } = DatabaseSync.prototype;
  DatabaseSync.prototype.prepare = function (this: DatabaseSync, ...of) {
    const statement = prepare.apply(this, of);
    madeBy.set(statement, this);
    return statement;
  };
  DatabaseSync.prototype.exec = function (this: DatabaseSync, text) {
    if (/^BEGIN/.test(text)) writing.delete(this);
    if (/^BEGIN IMMEDIATE/.test(text)) writing.add(this);
    exec.call(this, text);
  };
  /**
   * The next question for these rows meets the disk's error (266), once. SQLite takes back the write
   * that this is in. Only Linux lets a test take the file away, so elsewhere the test does what
   * SQLite does.
   */
  function failsOnce(sql: RegExp, how: "iterate" | "get" | "all") {
    const methods = StatementSync.prototype as unknown as Record<string, Method>;
    const was = methods[how] as Method;
    const met: unknown[] = [];
    const back = () => {
      methods[how] = was;
    };
    methods[how] = function (this: StatementSync, ...of) {
      if (!sql.test(this.sourceSQL)) return was.apply(this, of);
      back();
      const db = madeBy.get(this);
      const meet = <T>(run: () => T) => {
        try {
          if (process.platform === "linux") return unread(run);
          if (db?.isTransaction && writing.has(db)) db.exec("ROLLBACK");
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
  return { raw, zero, failsOnce };
}
export const middle = (leaves: number) => Math.floor(leaves / 2);
export const linesOf = /FROM state_block WHERE projectId=\? AND block>=\?/;
export const detailsOf = /FROM computer_entry WHERE projectId=\? AND revision>\?/;

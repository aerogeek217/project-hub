import type { DatabaseSync } from "node:sqlite";

/* What SQLite says of a file that is damaged, and how to go on reading the rest of it (B160). */
/** SQLite says what went wrong, and not Hub. */
export const ofSqlite = (error: unknown) =>
  (error as { code?: unknown } | undefined)?.code === "ERR_SQLITE_ERROR";
/**
 * SQLite can't read this part of the file: it is damaged (11), or the disk doesn't give it or gives
 * less than there should be (266 and 522). The rest of the file can be whole.
 */
export function unreadable(error: unknown) {
  const code = Number((error as { errcode?: unknown } | undefined)?.errcode);
  return ofSqlite(error) && ((code & 255) === 11 || code === 266 || code === 522);
}
/** The databases in which `atOnce` began a transaction, in which nothing is written. */
const onlyReads = new WeakSet<DatabaseSync>();
export const inWrite = (db: DatabaseSync) => db.isTransaction && !onlyReads.has(db);
/**
 * Runs what reads more than once with nothing written in between, also by another program that has
 * the file open. Whoever does writes with it, such as a mark, does that after it.
 */
export function atOnce<T>(db: DatabaseSync, run: () => T): T {
  if (db.isTransaction) return run();
  db.exec("BEGIN");
  onlyReads.add(db);
  try {
    return run();
  } finally {
    onlyReads.delete(db);
    // It wrote nothing, and after a damaged page SQLite refuses to say that all went well.
    if (db.isTransaction) db.exec("ROLLBACK");
  }
}
/**
 * The disk failed in the middle of a write, and SQLite took all of that back by itself, as it does
 * where the disk is full or doesn't give a page. What comes next would be saved by itself, so the
 * write ends with this. It says what SQLite said.
 */
export class WriteGone extends Error {
  readonly code: unknown;
  readonly errcode: unknown;
  constructor(cause: unknown) {
    super("The disk failed, and the write was taken back", { cause });
    ({ code: this.code, errcode: this.errcode } = (cause ?? {}) as Partial<WriteGone>);
  }
}
/**
 * For whoever goes on after an error, which only goes for one that left the write whole that it is
 * in. It is made before what can fail, and called with the error.
 */
export function goOn(db: DatabaseSync) {
  const was = inWrite(db);
  return (error: unknown) => {
    if (error instanceof WriteGone) throw error;
    if (was && !db.isTransaction) throw new WriteGone(error);
  };
}
/**
 * Reads once more where the disk didn't give something, since it can have failed only this once. A
 * write can't do that, since it is lost already.
 */
export function twice<T>(db: DatabaseSync, read: () => T): T {
  const only = inWrite(db);
  try {
    return read();
  } catch (error) {
    if (only || !unreadable(error)) throw error;
    return read();
  }
}
/**
 * A statement that gives its rows one at a time. After an error SQLite says the same once more to
 * whoever uses the statement next, for whatever project that is, so then it is made anew.
 */
export function oneByOne(db: DatabaseSync, sql: string) {
  let statement = db.prepare(sql);
  return function* (...of: [projectId: string, ...numbers: number[]]) {
    try {
      yield* statement.iterate(...of);
    } catch (error) {
      statement = db.prepare(sql);
      throw error;
    }
  };
}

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

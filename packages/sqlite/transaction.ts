import type { DatabaseSync, Session } from "node:sqlite";
import { DiskFull } from "../core";

/* How Hub writes to a catalog: all of a write or none of it, in one transaction. */

/** Who hears of each write that was saved in a catalog (B141). */
export const listeners = new WeakMap<DatabaseSync, () => void>();
/** Who hears that a write begins, and that it was taken back again (B160). */
export const around = new WeakMap<DatabaseSync, { ready(): void; takenBack(): void }>();
export const written = (db: DatabaseSync) =>
  db.prepare("SELECT total_changes() n").get()?.n as number;

/** What somebody tries, whose writes are saved together or not at all (B106). */
type Trial = {
  /** What the writes say of themselves, in their order. One that failed says nothing. */
  readonly said: unknown[];
  /** Undefined until something writes. Until then everybody reads as they always do. */
  begun?: { changes: Session; before: number };
  failed?: unknown;
};
const trials = new WeakMap<DatabaseSync, Trial>();
/** Whether there is nothing in the catalog now that may still be taken back. */
export function settled(db: DatabaseSync): boolean {
  if (!db.isTransaction) return true;
  const begun = trials.get(db)?.begun;
  return !!begun && written(db) === begun.before;
}
/** Whether a write is part of a trial. If so, that hears of it. */
export function tells(db: DatabaseSync, what: unknown): boolean {
  return trials.get(db)?.said.push(what) !== undefined;
}

/** SQLite has taken some of it back already, as on a full disk, and refuses to do that twice. */
function takeBack(db: DatabaseSync) {
  if (db.isTransaction) db.exec("ROLLBACK");
  around.get(db)?.takenBack();
}
/** 13 is its own number for a disk without room. */
const asSaid = (error: unknown) =>
  (error as { errcode?: number } | undefined)?.errcode === 13
    ? new DiskFull({ cause: error })
    : error;

/** One write of a trial, which can fail by itself. */
function inTrial<T>(db: DatabaseSync, trial: Trial, run: () => T): T {
  if (!trial.begun) {
    around.get(db)?.ready();
    const before = written(db);
    db.exec("BEGIN IMMEDIATE");
    trial.begun = { changes: db.createSession(), before };
  }
  if (!db.isTransaction) throw asSaid(trial.failed ?? Error("The write was taken back"));
  const { length } = trial.said;
  db.exec("SAVEPOINT one");
  try {
    const result = run();
    db.exec("RELEASE one");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK TO one; RELEASE one");
    trial.said.length = length;
    trial.failed = error;
    around.get(db)?.takenBack();
    throw asSaid(error);
  }
}
export function transaction<T>(db: DatabaseSync, run: () => T): T {
  const trial = trials.get(db);
  if (trial) return inTrial(db, trial, run);
  around.get(db)?.ready();
  const before = written(db);
  db.exec("BEGIN IMMEDIATE");
  let result: T;
  try {
    result = run();
    db.exec("COMMIT");
  } catch (error) {
    takeBack(db);
    throw asSaid(error);
  }
  // A request that was sent again writes nothing, so nobody hears of it.
  if (written(db) !== before) listeners.get(db)?.();
  return result;
}
/**
 * Runs something that may write, any number of times, and then asks `saves` whether all of that is
 * to be saved. It hears what the writes said of themselves, and can have everything they changed as
 * one piece, which `applyChangeset` does again later. If it isn't saved, nothing of it is there.
 */
export function tries<T>(
  db: DatabaseSync,
  run: () => T,
  saves: (said: readonly unknown[], changes: () => Uint8Array) => boolean,
): T {
  if (trials.has(db)) throw Error("One trial at a time");
  const trial: Trial = { said: [] };
  trials.set(db, trial);
  let saved = false;
  try {
    const result = run();
    const { begun } = trial;
    if (!begun) return result;
    if (!db.isTransaction) throw trial.failed ?? Error("The write was taken back");
    saved = saves(trial.said, () => begun.changes.changeset());
    if (saved) db.exec("COMMIT");
    else takeBack(db);
    return result;
  } catch (error) {
    saved = false;
    if (trial.begun) takeBack(db);
    throw asSaid(error);
  } finally {
    trials.delete(db);
    trial.begun?.changes.close();
    if (saved && trial.begun && written(db) !== trial.begun.before) listeners.get(db)?.();
  }
}

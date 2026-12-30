import { hash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { event } from "../contracts";
import { apart, together } from "../core/computer";
import {
  type Entry,
  entryOf,
  inLine,
  type Line,
  lineOf,
  type Seen,
  same,
  seenIn,
  seenNothing,
} from "../core/light";
import { noteOn, uncut } from "../core/notes";
import { type Details, detailIn, details as detailsIn, keeper, maybeKept } from "./computer";
import { atOnce, goOn, inWrite, ofSqlite, oneByOne, twice, unreadable } from "./damage";

/**
 * The saved state of each project (B160, PH-66, ADR 0091): a slim line for each entry of its
 * history, in blocks with a digest each, whose lines are a list in JSON. `revision` is how many
 * entries the lines are of, and `wrong` says where they were found to say something else than the
 * history. Until that is put right they are neither read nor added to, and the project is read from
 * its history.
 */
export const stateTables = `DROP TABLE IF EXISTS state_block;
DROP TABLE IF EXISTS state;
CREATE TABLE state(
 projectId TEXT PRIMARY KEY NOT NULL REFERENCES project(id),revision INTEGER NOT NULL,wrong TEXT
) STRICT;
CREATE TABLE state_block(
 projectId TEXT NOT NULL REFERENCES state(projectId),block INTEGER NOT NULL,
 lines TEXT NOT NULL,digest TEXT NOT NULL,PRIMARY KEY(projectId,block)
) STRICT;`;
export const stateColumns = [
  "SELECT projectId,revision,wrong FROM state",
  "SELECT projectId,block,lines,digest FROM state_block",
];
/** How many lines a block has. A write writes the last one anew, and only that. */
export const perBlock = 256;
/**
 * A saved state that isn't what the history says: from which entry on, and when that was found. With
 * `lost` it is what belongs to the computer that doesn't fit the history (B104), and the state can
 * be as it should, unless it has `lines` as well. With `changed` the line there is as Hub wrote it,
 * by its digest, so that it is most likely the history that changed since (PH-141).
 */
export type Wrong = { revision: number; at: string; lost?: true; lines?: true; changed?: true };
/** Whether the lines themselves are wrong. Nothing may come from them then, whatever is damaged. */
const badLines = (one: Wrong | undefined) => !!one && (!one.lost || !!one.lines);
/** With `damaged` it is the history that can't be read, and the project comes from its state. */
export type Differs = Wrong & { projectId: string; damaged?: true };

/** Of the lines and of where they belong, so that a row of another project or place is seen too. */
export const digestOf = (projectId: string, block: number, lines: string) =>
  hash("sha256", `${projectId} ${block} ${lines}`, "base64");
type Row = Record<string, unknown>;
const idOf = ({ id }: Row) => String(id);
/**
 * The lines don't fit the history from this entry on, or with `ungiven` the disk didn't give them.
 * With `changed` they are whole and say something else than the history.
 */
class Unfit extends Error {
  readonly lost: boolean = false;
  constructor(
    readonly revision: number,
    readonly ungiven = false,
    readonly changed = false,
  ) {
    super(`The saved state differs from entry ${revision} on`);
  }
}
/** An entry has the marker and the computer has nothing that fits it, or the other way round. */
class Lost extends Unfit {
  override readonly lost = true;
}
/**
 * The history itself can't be read at this entry, or the entry is missing. That says nothing of the
 * state, which is all that is left of the project then, so the project goes on with it.
 */
class Torn extends Error {
  constructor(
    readonly revision: number,
    cause?: unknown,
  ) {
    super(`The history can't be read at entry ${revision}`, { cause });
  }
}
/** The text of a block, which has to be whole and the one that belongs there. */
function textIn({ lines, digest }: Row, projectId: string, block: number) {
  const text = String(lines);
  if (digestOf(projectId, block, text) !== digest) throw new Unfit(block * perBlock + 1);
  return text;
}
const linesIn = (row: Row, projectId: string, block: number): Line[] =>
  JSON.parse(textIn(row, projectId, block));
/** What the entries say up to the last one that was read, by that one, for what comes after it. */
const seenAt = new WeakMap<Entry, Seen>();
function seenAfter(had: readonly Entry[]): Seen {
  const last = had.at(-1);
  if (!last) return seenNothing();
  const seen = seenAt.get(last) ?? seenIn(had);
  seenAt.set(last, seen);
  return { fields: seen.fields, items: new Map(seen.items) };
}
/** An entry as the history has it, which has every note whole. */
function entryIn({ record }: Row) {
  const entry = event.parse(JSON.parse(String(record)));
  uncut(noteOn(entry));
  return entry;
}
/** An entry with what the computer keeps of it, which is then taken from there (B104). */
function withDetails(entry: Entry, kept: Details): Entry {
  const row = kept.get(entry.revision);
  if (!row && !entry.computer) return entry;
  kept.delete(entry.revision);
  if (!row) throw new Lost(entry.revision);
  try {
    return together(entry, detailIn(row, entry.computer));
  } catch {
    throw new Lost(entry.revision);
  }
}
const laterOnes = "SELECT record FROM history WHERE projectId=? AND revision>? ORDER BY revision";
/**
 * The entries after so many of a project as its history has them, one row at a time. One whose
 * details the computer lost has the marker alone, and `lost` hears of the first.
 */
export function wholeHistory(
  db: DatabaseSync,
  projectId: string,
  after = 0,
  lost: (first: Unfit) => void = () => {},
): Entry[] {
  const kept = detailsIn(db).of(projectId, after);
  const out: Entry[] = [];
  let first: Unfit | undefined;
  for (const row of db.prepare(laterOnes).iterate(projectId, after)) {
    const entry = entryIn(row);
    try {
      out.push(withDetails(entry, kept));
    } catch (error) {
      if (!(error instanceof Lost)) throw error;
      first ??= error;
      out.push(entry);
    }
  }
  if (kept.size) first ??= new Lost(Math.min(...kept.keys()));
  if (first) lost(first);
  return out;
}
/** Test runs look closer: nobody may change an entry, and a store that closes is checked as a whole. */
const strict = process.env.HUB_STRICT_STATE === "1";
function frozen<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const part of Object.values(value)) frozen(part);
  }
  return value;
}

/**
 * The saved states in a catalog. `found` hears of each that is found to differ while Hub runs. The
 * writes here belong in a transaction of whoever calls them.
 */
export function savedState(db: DatabaseSync, found: (projectId: string) => void = () => {}) {
  const standing = db.prepare("SELECT revision FROM state WHERE projectId=?");
  const stand = db.prepare(
    "INSERT INTO state VALUES(?,?,NULL) ON CONFLICT DO UPDATE SET revision=excluded.revision",
  );
  const say = db.prepare(
    "INSERT INTO state VALUES(?,0,?) ON CONFLICT DO UPDATE SET wrong=excluded.wrong",
  );
  const blocks = oneByOne(
    db,
    "SELECT block,lines,digest FROM state_block WHERE projectId=? AND block>=? ORDER BY block",
  );
  const blockOf = db.prepare("SELECT lines,digest FROM state_block WHERE projectId=? AND block=?");
  const put = db.prepare(
    "INSERT INTO state_block VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET lines=excluded.lines,digest=excluded.digest",
  );
  const some =
    "SELECT record FROM history WHERE projectId=? AND revision>? AND revision<=? ORDER BY revision";
  const records = db.prepare(some);
  const upToDamage = oneByOne(db, some);
  const later = oneByOne(db, laterOnes);
  const said = db.prepare("SELECT wrong FROM state WHERE projectId=? AND wrong IS NOT NULL");
  const unsay = db.prepare("UPDATE state SET wrong=NULL WHERE projectId=?");
  const marked = oneByOne(
    db,
    `SELECT record FROM history WHERE projectId=? AND instr(record,'"computer"')>0`,
  );
  const details = detailsIn(db);
  const revisionOf = db.prepare("SELECT revision FROM project WHERE id=?");
  const inHistory = db.prepare("SELECT 1 FROM history WHERE projectId=? AND instr(record,?)>0");
  const everyId = () => db.prepare("SELECT id FROM project ORDER BY key").all().map(idOf);
  /** Those that differ. Only Hub changes them, and it reads what it kept of them once. */
  const wrong = new Map<string, Wrong>();
  const at = () => new Date().toISOString();
  const withoutMarks = goOn(db);
  try {
    for (const row of db.prepare("SELECT projectId,wrong FROM state WHERE wrong IS NOT NULL").all())
      wrong.set(String(row.projectId), wrongIn(String(row.wrong)) ?? { revision: 1, at: at() });
  } catch (error) {
    if (!unreadable(error)) throw error;
    withoutMarks(error);
    // Nobody knows which of them differ.
    for (const id of everyId()) wrong.set(id, { revision: 1, at: at() });
  }
  /** Those that were found in a write that isn't saved yet, whose mark goes if that is taken back. */
  const loose = new Set<string>();
  /** Those whose history couldn't be read when it was last asked for, from where on and since when. */
  const torn = new Map<string, Wrong>();
  /**
   * Those whose state the disk didn't give. That it differs is said once the history was read in its
   * place, or a project of which that can't be read would be gone for a disk that failed once.
   */
  const ungiven = new Set<string>();
  /**
   * How often in a row the lines of a write couldn't be added. A state can be read and still not be
   * written, since that goes through other pages of the table too. After a second time the project
   * goes on without it, or no write to it would be saved any more.
   */
  const unadded = new Map<string, number>();
  const isStuck = (projectId: string) => (unadded.get(projectId) ?? 0) > 1;
  // It moves with the writes of others only, such as another program that has the file open.
  const elsewhere = db.prepare("PRAGMA data_version");
  const others = () => elsewhere.get()?.data_version;

  /**
   * Says that a state differs from an entry on. It is kept with the project, for the next time Hub
   * starts. Where that can't be written it is said all the same, and found again after a start. What
   * was said first stays, and what turns out to be lost, or to be wrong in the lines, is added.
   */
  function differ(projectId: string, revision: number, how?: "lost" | "changed") {
    const had = wrong.get(projectId);
    const lost = how === "lost";
    if (had && (lost ? had.lost : badLines(had))) return;
    const both = had ? { lost: true as const, lines: true as const } : lost ? { lost } : {};
    const changed = how === "changed" || had?.changed ? { changed: true as const } : {};
    wrong.set(projectId, { revision, at: at(), ...both, ...changed });
    if (db.isTransaction) loose.add(projectId);
    mark(projectId);
    found(projectId);
  }
  function mark(projectId: string) {
    const without = goOn(db);
    try {
      say.run(projectId, JSON.stringify(wrong.get(projectId)));
    } catch (error) {
      without(error);
    }
  }
  /**
   * From which entry on a state doesn't hold together, by what went wrong as it was used. A line that
   * is no longer JSON, can't be made an entry, or is on a damaged part of the disk is as wrong as
   * any other. Anything else that SQLite says, such as that the file is busy, says nothing of it.
   */
  function unfitFrom(error: unknown): Unfit {
    if (busy(error)) throw error;
    return error instanceof Unfit ? error : new Unfit(1, unreadable(error));
  }
  const busy = (error: unknown) => ofSqlite(error) && !unreadable(error);
  function differFrom(projectId: string, unfit: Unfit) {
    if (unfit.ungiven) ungiven.add(projectId);
    else
      differ(
        projectId,
        unfit.revision,
        unfit.lost ? "lost" : unfit.changed ? "changed" : undefined,
      );
  }
  /** Says that a history can't be read. Nothing of it is kept, since the next look finds it again. */
  function tear(projectId: string, revision: number) {
    if (torn.has(projectId)) return;
    torn.set(projectId, { revision, at: at() });
    found(projectId);
  }
  /** Whether a project still is as whoever asks has it, or someone else wrote in between. */
  const stillAt = (projectId: string, revision?: number) =>
    revisionOf.get(projectId)?.revision === revision;
  /** Whether each marker has the details that belong to it, and those a marker (B104). */
  function complete(projectId: string) {
    try {
      return atOnce(db, () => {
        const kept = details.of(projectId);
        for (const row of marked(projectId)) withDetails(entryIn(row), kept);
        return !kept.size;
      });
    } catch {
      return false;
    }
  }
  /**
   * What `use` makes of a state, or nothing where that can't be used. A write in which the disk
   * doesn't give it is lost, so it ends there, and `ready` has a look before the next one.
   */
  function fitting<T>(projectId: string, use: () => T): T | undefined {
    const writes = inWrite(db);
    const without = goOn(db);
    try {
      return twice(db, use);
    } catch (error) {
      differFrom(projectId, unfitFrom(error));
      without(error);
      if (writes && unreadable(error)) throw error;
      return undefined;
    }
  }
  /**
   * Takes the blocks of a project one after the other, and gives the entries that come after `had`,
   * each with what the computer keeps of it, which is what `kept` has. With `bare` an entry whose
   * details are missing has the marker alone.
   */
  function reader(projectId: string, kept: Details, had: readonly Entry[] = [], bare = false) {
    function detailed(entry: Entry) {
      try {
        return withDetails(entry, kept);
      } catch (error) {
        if (bare && error instanceof Lost) return entry;
        throw error;
      }
    }
    const out: Entry[] = [];
    const seen = seenAfter(had);
    let block = Math.floor(had.length / perBlock);
    return {
      take(row: Row) {
        const first = block * perBlock + 1;
        if (row.block !== block) throw new Unfit(first);
        for (const [i, line] of linesIn(row, projectId, block++).entries()) {
          if (first + i <= had.length) continue;
          const entry = detailed(entryOf(line, first + i, seen));
          out.push(strict ? frozen(entry) : entry);
        }
      },
      /** `revision` is how many there have to be in all. */
      done(revision: number) {
        if (had.length + out.length !== revision) throw new Unfit(had.length + out.length + 1);
        if (kept.size && !bare) throw new Lost(Math.min(...kept.keys()));
        const [was, last] = [had.at(-1), out.at(-1)];
        if (was && last) seenAt.delete(was);
        if (last) seenAt.set(last, seen);
        return out;
      },
    };
  }
  /** Adds these lines after the first `at`, in blocks. */
  function add(projectId: string, at: number, lines: readonly string[]) {
    stand.run(projectId, at + lines.length);
    let next = at;
    while (next < at + lines.length) {
      const block = Math.floor(next / perBlock);
      const inIt = next % perBlock;
      const some = lines.slice(next - at, next - at + perBlock - inIt);
      const more = some.join(",\n");
      // The lines are one list in JSON, which only gets longer.
      const before = inIt && String(blockOf.get(projectId, block)?.lines).slice(0, -1);
      const text = before ? `${before},\n${more}]` : `[${more}]`;
      put.run(projectId, block, text, digestOf(projectId, block, text));
      next += some.length;
    }
  }
  /** The line of an entry as it is stored, which has to give that entry again. */
  function lineFor(entry: Entry, writes: Seen, reads: Seen) {
    const line = JSON.stringify(lineOf(entry, writes));
    if (same(entryOf(JSON.parse(line), entry.revision, reads), inLine(entry))) return line;
    throw new Unfit(entry.revision);
  }
  /** The entries after those in `had`, from the lines, as they are now. */
  function fromLines(projectId: string, revision: number, had: readonly Entry[], bare = false) {
    const has = Number(standing.get(projectId)?.revision ?? 0);
    if (has !== revision) throw new Unfit(Math.min(has, revision) + 1);
    if (had.length === revision) return [];
    const reading = reader(projectId, details.of(projectId, had.length), had, bare);
    for (const row of blocks(projectId, Math.floor(had.length / perBlock))) reading.take(row);
    return reading.done(revision);
  }
  const state = {
    differ,
    /**
     * Before a write, asks once more for what the disk didn't give. What it still doesn't give isn't
     * looked at in the write, which would be refused for it.
     */
    ready() {
      // The write says what is wrong, if it needs what can't be read here.
      try {
        details.again();
      } catch {}
      for (const projectId of [...ungiven])
        try {
          ungiven.delete(projectId);
          const revision = Number(revisionOf.get(projectId)?.revision ?? 0);
          if (!revision || (!isStuck(projectId) && state.read(projectId, revision))) continue;
          ungiven.add(projectId);
          state.whole(projectId, revision);
        } catch (error) {
          // Only while the file is busy. One that can't be read at all isn't read before each write.
          if (busy(error)) ungiven.add(projectId);
          else ungiven.delete(projectId);
        }
    },
    /** What an entry says in the history isn't what the state has it say. */
    differAt(projectId: string, revision: number) {
      const row = records.get(projectId, revision - 1, revision);
      try {
        entryIn(row ?? {});
      } catch {
        return tear(projectId, revision);
      }
      // The state was looked at as it was read.
      differ(projectId, revision, "changed");
    },
    /** After a write was taken back: what it found is kept and said all the same. */
    takenBack() {
      for (const projectId of loose) {
        loose.delete(projectId);
        const now = wrong.get(projectId);
        let stands = !now;
        try {
          stands ||= said.get(projectId)?.wrong === JSON.stringify(now);
        } catch {
          // Whoever made the write hears why that was taken back, and not of this.
        }
        if (stands) continue;
        mark(projectId);
        found(projectId);
      }
    },
    isWrong: (projectId: string) => wrong.has(projectId),
    /** Those that differ, each from which entry on and since when. */
    differs: (): Differs[] => [
      ...[...wrong].map(([projectId, one]) => ({ projectId, ...one })),
      // Of one that lost details both are said, since it goes on from its state too.
      ...[...torn].flatMap(([projectId, one]) =>
        badLines(wrong.get(projectId)) ? [] : [{ projectId, ...one, damaged: true as const }],
      ),
    ],
    /**
     * The entries of a project after those in `had`, or nothing where its state can't be used.
     * `revision` is how many the project has.
     */
    read(projectId: string, revision: number, had: readonly Entry[] = []): Entry[] | undefined {
      if (wrong.has(projectId)) return undefined;
      return fitting(projectId, () =>
        atOnce(db, () => {
          if (!stillAt(projectId, revision)) return undefined;
          return fromLines(projectId, revision, had);
        }),
      );
    },
    /**
     * The same of all these projects, by ID, for whoever reads the whole catalog. All blocks come
     * from one statement, and no more than one is in memory as text. Where a part of the file can't
     * be read, that statement ends, and the projects that are left are read one at a time.
     */
    readAll(revisions: ReadonlyMap<string, number>): Map<string, Entry[]> {
      const all = new Map<string, Entry[]>();
      /** Said at the end, since that is a write to the table that is being read. */
      const unfit = new Map<string, Unfit>();
      let [id, reading]: [string, ReturnType<typeof reader> | undefined] = ["", undefined];
      const trying = (run: () => void) => {
        try {
          run();
        } catch (error) {
          unfit.set(id, unfitFrom(error));
          reading = undefined;
        }
      };
      const done = () => {
        const revision = revisions.get(id) ?? 0;
        trying(() => reading && all.set(id, reading.done(revision)));
      };
      const readThem = () => {
        const asked = [...revisions]
          .filter(([one, revision]) => !wrong.has(one) && stillAt(one, revision))
          .map(([one]) => one);
        const kept = details.ofAll(asked);
        for (const row of db
          .prepare(
            `SELECT b.projectId,s.revision has,b.block,b.lines,b.digest
              FROM state s JOIN state_block b ON b.projectId=s.projectId
              WHERE s.projectId IN (SELECT value FROM json_each(?)) ORDER BY b.projectId,b.block`,
          )
          .iterate(JSON.stringify(asked))) {
          if (row.projectId !== id) {
            done();
            id = String(row.projectId);
            reading = reader(id, kept(id));
            trying(() => {
              const [has, revision] = [Number(row.has), revisions.get(id) ?? 0];
              if (has !== revision) throw new Unfit(Math.min(has, revision) + 1);
            });
          }
          trying(() => reading?.take(row));
        }
        done();
        return asked;
      };
      let asked: Iterable<string> = revisions.keys();
      const without = goOn(db);
      try {
        asked = atOnce(db, readThem);
      } catch (error) {
        if (!unreadable(error)) throw error;
        // `ready` finds out which of them it is.
        if (inWrite(db)) for (const one of revisions.keys()) ungiven.add(one);
        without(error);
        if (inWrite(db)) throw error;
        for (const [one, revision] of revisions) {
          const entries = all.has(one) || unfit.has(one) ? undefined : state.read(one, revision);
          if (entries) all.set(one, entries);
        }
      }
      for (const one of asked)
        if (!all.has(one) && !wrong.has(one) && !ungiven.has(one))
          if (stillAt(one, revisions.get(one))) differFrom(one, unfit.get(one) ?? new Unfit(1));
      return all;
    },
    /**
     * The entries after those in `had` as the history has them, of the `revision` that the project
     * has. What the computer lost of them is said (B104). Where the history can't be read either,
     * a project that lost details, and whose lines are right as far as Hub knows, goes on from its
     * state without those.
     */
    whole(projectId: string, revision: number, had: readonly Entry[] = []): Entry[] {
      let first: Unfit | undefined;
      const hear = (one: Unfit) => {
        first = one;
      };
      const left = () => atOnce(db, () => fromLines(projectId, revision, had, true));
      const canGoOn = () => wrong.has(projectId) && !badLines(wrong.get(projectId));
      // SQLite saves nothing in a write that met damage, so one doesn't go where it may still be.
      if (inWrite(db) && torn.has(projectId) && canGoOn()) return left();
      const without = goOn(db);
      const read = () => {
        const entries = atOnce(db, () => wholeHistory(db, projectId, had.length, hear));
        // Every write adds one entry, so this has to fit.
        const gap = entries.findIndex((entry, i) => entry.revision !== had.length + i + 1);
        const all = gap < 0 && had.length + entries.length === revision;
        if (!all && stillAt(projectId, revision)) throw new Torn(had.length + Math.max(gap, 0) + 1);
        return entries;
      };
      let entries: Entry[];
      try {
        entries = twice(db, read);
      } catch (error) {
        // `ready` finds out before the next write whether the disk failed only this once.
        if (inWrite(db) && unreadable(error)) ungiven.add(projectId);
        without(error);
        if (busy(error)) throw error;
        tear(projectId, error instanceof Torn ? error.revision : 1);
        if (!canGoOn()) throw error;
        return left();
      }
      if (!had.length && torn.delete(projectId)) found(projectId);
      if (ungiven.delete(projectId)) differ(projectId, 1);
      if (first) differFrom(projectId, first);
      return entries;
    },
    /**
     * The projects with this in an entry, by their lines, or by the history of one that differs, and
     * those where neither can be read. The lines are looked at as closely as if they were read, but
     * not made entries, which takes longer.
     */
    having(text: string): string[] {
      const inLines = (projectId: string) => () => {
        let [block, last, inIt] = [0, "[]", false];
        for (const row of blocks(projectId, 0)) {
          if (row.block !== block) throw new Unfit(block * perBlock + 1);
          last = textIn(row, projectId, block++);
          inIt ||= last.includes(text);
        }
        const lines = Math.max(block - 1, 0) * perBlock + JSON.parse(last).length;
        const revision = Number(revisionOf.get(projectId)?.revision);
        if (lines !== revision) throw new Unfit(Math.min(lines, revision) + 1);
        return inIt;
      };
      return everyId().filter((projectId) => {
        // One that only lost details has all of its lines.
        const has =
          !badLines(wrong.get(projectId)) &&
          fitting(projectId, () => atOnce(db, inLines(projectId)));
        if (has !== undefined && !badLines(wrong.get(projectId))) return has;
        try {
          return !!inHistory.get(projectId, text);
        } catch (error) {
          if (!unreadable(error)) throw error;
          return true;
        }
      });
    },
    /**
     * Adds the lines of what a write adds, in its transaction. `had` is what the project had. The
     * last block has to be as it was written, or a new digest would make damage look right. One that
     * only lost details gets them too, so that it can count again once those are back (B104).
     */
    append(projectId: string, had: readonly Entry[], added: readonly Entry[]) {
      if (badLines(wrong.get(projectId))) return;
      const adds = () => {
        const has = Number(standing.get(projectId)?.revision ?? 0);
        if (has !== had.length) throw new Unfit(Math.min(has, had.length) + 1);
        const inIt = has % perBlock;
        if (inIt) {
          const block = Math.floor(has / perBlock);
          const lines = linesIn(blockOf.get(projectId, block) ?? {}, projectId, block);
          if (lines.length !== inIt) throw new Unfit(has - inIt + 1);
        }
        const [writes, reads] = [seenAfter(had), seenAfter(had)];
        add(
          projectId,
          has,
          added.map((entry) => lineFor(entry, writes, reads)),
        );
        return true;
      };
      try {
        if (fitting(projectId, adds)) unadded.delete(projectId);
      } catch (error) {
        if (unreadable(error)) unadded.set(projectId, (unadded.get(projectId) ?? 0) + 1);
        throw error;
      }
    },
    /**
     * Works a project's state out from its history, one row at a time, in place of what was there. A
     * history that can't be read throws, and an entry that its line doesn't give again is `Unfit`.
     */
    build(projectId: string) {
      for (const table of ["state_block", "state"])
        db.prepare(`DELETE FROM ${table} WHERE projectId=?`).run(projectId);
      const [writes, reads] = [seenNothing(), seenNothing()];
      let [at, lines]: [number, string[]] = [0, []];
      const store = () => {
        add(projectId, at, lines);
        at += lines.length;
        lines = [];
      };
      for (const row of later(projectId, 0)) {
        const entry = entryIn(row);
        if (entry.revision !== at + lines.length + 1) throw Error("Missing history");
        lines.push(lineFor(entry, writes, reads));
        if (lines.length === perBlock) store();
      }
      store();
      if (at !== revisionOf.get(projectId)?.revision) throw Error("Missing history");
    },
    /** The rows of a state as they are, without what the disk doesn't give (PH-141). */
    rows(projectId: string): Row[] {
      const given = <T>(read: () => T): T | undefined => {
        try {
          return twice(db, read);
        } catch (error) {
          if (!unreadable(error)) throw error;
          return undefined;
        }
      };
      const all = "SELECT block FROM state_block WHERE projectId=? ORDER BY block";
      return (given(() => db.prepare(all).all(projectId)) ?? []).flatMap(({ block }) => {
        const row = given(() => blockOf.get(projectId, Number(block)));
        return row ? [{ block, ...row }] : [];
      });
    },
    /**
     * The entries of which these rows say something else than the history, each as both have it. It
     * goes as far as the rows are whole, since a line needs those before it.
     */
    against(projectId: string, rows: readonly Row[]) {
      const seen = seenNothing();
      const out: { revision: number; state: Entry; history: Entry | null }[] = [];
      for (const [block, row] of rows.entries())
        try {
          if (row.block !== block) return out;
          const from = block * perBlock;
          const now = records.all(projectId, from, from + perBlock).map(entryIn);
          for (const [i, line] of linesIn(row, projectId, block).entries()) {
            const revision = from + i + 1;
            const [state, history] = [entryOf(line, revision, seen), now[i] ?? null];
            if (!history || !same(state, inLine(history))) out.push({ revision, state, history });
          }
        } catch {
          return out;
        }
      return out;
    },
    /** Counts as right again, once what `build` wrote is saved. */
    right(projectId: string) {
      const { lost } = wrong.get(projectId) ?? {};
      loose.delete(projectId);
      wrong.delete(projectId);
      torn.delete(projectId);
      unadded.delete(projectId);
      // What was read of it since has the marker alone.
      if (lost) found(projectId);
    },
    /**
     * Compares a state with the history, both ways: each line is worked out again, and each has to
     * give the entry. Each marker has to have its details as well, and those a marker. It goes on a
     * block at a time, so that whoever has other things to do can do them in between, and gives the
     * first entry that differs, or nothing. What a project gets meanwhile is looked at as well. A
     * history that can't be read, or has a gap, has nothing to compare with, and is `Torn`. Details
     * that are missing are said only where all lines are right.
     */
    *compare(projectId: string): Generator<undefined, Unfit | Torn | undefined> {
      const [writes, lineReads] = [seenNothing(), seenNothing()];
      const without = goOn(db);
      let lost: Lost | undefined;
      for (let from = 0; ; from += perBlock) {
        const block = from / perBlock;
        let at = from + 1;
        const ofHistory = <T>(read: () => T): T => {
          try {
            return read();
          } catch (error) {
            without(error);
            throw busy(error) ? error : new Torn(at, error);
          }
        };
        /** What is there of these entries, and where the disk doesn't give any more. */
        const read = (): { rows: Row[]; torn?: Torn } => {
          try {
            return { rows: records.all(projectId, from, from + perBlock) };
          } catch (error) {
            without(error);
            if (busy(error)) throw error;
          }
          const rows: Row[] = [];
          try {
            for (const row of upToDamage(projectId, from, from + perBlock)) rows.push(row);
            return { rows };
          } catch (error) {
            without(error);
            if (busy(error)) throw error;
            return { rows, torn: new Torn(from + rows.length + 1, error) };
          }
        };
        try {
          const { rows, torn } = read();
          const stored = blockOf.get(projectId, block);
          // Enough for a block, and to find one that comes after the last entry.
          const kept = details.of(projectId, from, perBlock);
          const lines = stored ? linesIn(stored, projectId, block) : [];
          for (const row of rows) {
            const entry = ofHistory(() => entryIn(row));
            if (entry.revision !== at) return new Torn(at);
            const line = lines[at - from - 1];
            // The digest of the block fits, so nobody but Hub wrote the line.
            const unfit = () => new Unfit(at, false, !!line);
            // The history keeps the marker alone. What it stands for is the computer's.
            if (apart(entry).kind) return unfit();
            if (!line || !same(line, lineOf(entry, writes))) return unfit();
            if (!same(entryOf(line, at, lineReads), inLine(entry))) return new Unfit(at);
            try {
              withDetails(entry, kept);
            } catch (error) {
              if (!(error instanceof Lost)) throw error;
              lost ??= error;
            }
            at++;
          }
          if (torn) return torn;
          if (rows.length < perBlock && revisionOf.get(projectId)?.revision !== at - 1)
            return new Torn(at);
          if (lines.length > rows.length) return new Unfit(at);
          if (rows.length < perBlock) {
            const rest = blocks(projectId, block + 1);
            const more = !rest.next().done;
            // Or it would keep the file from everyone who writes.
            rest.return(undefined);
            if (more || standing.get(projectId)?.revision !== at - 1) return new Unfit(at);
            return lost ?? (kept.size ? new Lost(Math.min(...kept.keys())) : undefined);
          }
        } catch (error) {
          without(error);
          if (busy(error)) throw error;
          return error instanceof Torn ? error : new Unfit(at, unreadable(error));
        }
        yield;
      }
    },
    /** Goes through a history alone, in the same pieces, and says where it can't be read. */
    *readable(projectId: string): Generator<undefined, Torn | undefined> {
      for (let at = 0; ; at += perBlock) {
        try {
          const rows = records.all(projectId, at, at + perBlock).map(entryIn);
          const gap = rows.findIndex((entry, i) => entry.revision !== at + i + 1);
          if (gap >= 0) return new Torn(at + gap + 1);
          if (rows.length < perBlock)
            return revisionOf.get(projectId)?.revision === at + rows.length
              ? undefined
              : new Torn(at + rows.length + 1);
        } catch (error) {
          if (busy(error)) throw error;
          return new Torn(at + 1, error);
        }
        yield;
      }
    },
  };
  /** The first entry that differs, or nothing, all at once. */
  function compared(projectId: string) {
    for (const steps = state.compare(projectId); ; ) {
      const { done, value } = steps.next();
      if (done) return value;
    }
  }
  /** The same, and nothing where the history can't be read. */
  function comparable(projectId: string) {
    const answer = compared(projectId);
    return answer instanceof Torn ? undefined : answer;
  }
  /** Takes a mark away. Where that can't be written now, the next look after a start does it. */
  function clear(projectId: string) {
    try {
      unsay.run(projectId);
    } catch {}
  }
  return {
    ...state,
    compared,
    comparable,
    differFrom,
    /** When a state can't be worked out again because of what the computer lost, that is what is said. */
    foundLost(projectId: string, error: unknown) {
      if (error instanceof Lost) differFrom(projectId, error);
      return error instanceof Lost;
    },
    /** In place of what was there, and compared before it counts. */
    rebuild(projectId: string) {
      state.build(projectId);
      const unfit = compared(projectId);
      if (unfit) throw unfit;
    },
    /**
     * Compares all of them that count as right, or those of `which`. In between it waits for `pause`,
     * and stops once that says so, which is for a store that is closed. One that lost details is
     * compared too, since its lines can be wrong as well, and the disk can have failed to give the
     * details only once. When they are all there, it counts as right, or as one that differs and can
     * be rebuilt (B104). One whose history can't be read is said to be damaged.
     *
     * What wasn't given counts when it isn't given again, since the disk can have failed only once.
     * Lines that say something else were given, so they count at once, unless another program wrote
     * meanwhile. Then the project is compared at one go.
     */
    async compareAll(pause: () => Promise<boolean>, which = everyId()) {
      for (const projectId of which) {
        const before = wrong.get(projectId);
        if (before && badLines(before) && !(before.lost && complete(projectId))) continue;
        /** Takes these steps with others in between, and gives nothing if they are of no use any more. */
        const through = async <T>(steps: Generator<undefined, T>) => {
          for (let step = steps.next(); wrong.get(projectId) === before; step = steps.next()) {
            if (step.done) return { value: step.value };
            if (!(await pause())) return;
          }
        };
        const notGiven = (one: Unfit | Torn | undefined) =>
          one instanceof Torn || !!one?.ungiven || !!one?.lost;
        const atOneGo = () => atOnce(db, () => compared(projectId));
        let version = others();
        let answer = await through(state.compare(projectId));
        if (answer && notGiven(answer.value)) {
          version = others();
          answer = await through(state.compare(projectId));
        }
        if (answer?.value) {
          if (others() !== version) {
            answer = { value: atOneGo() };
            if (notGiven(answer.value)) answer = { value: atOneGo() };
          }
          if (answer?.value instanceof Unfit && answer.value.ungiven) {
            // Without the state and the history there is nothing to say of either.
            const history = await through(state.readable(projectId));
            answer = history && { value: history.value ?? new Unfit(answer.value.revision) };
          }
        }
        if (!answer) {
          if (await pause()) continue;
          return;
        }
        const { value } = answer;
        // Up to where the history can't be read says nothing of lines that were wrong.
        const open = value instanceof Torn && badLines(before);
        if (before && !open && !(value instanceof Lost) && complete(projectId)) {
          if (!(value instanceof Unfit)) clear(projectId);
          state.right(projectId);
        }
        if (value instanceof Torn) {
          tear(projectId, value.revision);
          continue;
        }
        if (value) differFrom(projectId, value);
        // The whole history was read then.
        if ((!value || value.lost) && torn.delete(projectId)) found(projectId);
      }
    },
    /**
     * For test runs, as a store closes: every state is what the history gives, or was said to differ,
     * or the disk doesn't give it, so that nobody can use it either.
     */
    settle() {
      if (!strict) return;
      for (const projectId of everyId()) {
        const unfit = wrong.has(projectId) ? undefined : comparable(projectId);
        if (unfit && !unfit.ungiven) throw Error(`${projectId}: ${unfit.message}`);
      }
    },
  };
}

/** What a mark says, or nothing where it can no longer be read. */
function wrongIn(text: string): Wrong | undefined {
  try {
    const { revision, at, lost, lines, changed } = JSON.parse(text);
    if (!Number.isSafeInteger(revision) || typeof at !== "string") return undefined;
    const more = lines === true ? { lines } : {};
    const both = changed === true ? { changed } : {};
    return { revision, at, ...(lost === true ? { lost, ...more } : {}), ...both };
  } catch {
    return undefined;
  }
}

/**
 * Schema 44: every project gets its state, worked out from its history and compared with it. A line
 * that doesn't give its entry again stops the upgrade, and the catalog stays as it was. A project
 * that can't be read, today as before, is said to differ, so that it doesn't keep the others out.
 */
export function buildStates(db: DatabaseSync) {
  db.exec(stateTables);
  const state = savedState(db);
  for (const id of db.prepare("SELECT id FROM project ORDER BY key").all().map(idOf))
    try {
      state.rebuild(id);
    } catch (error) {
      if (error instanceof Unfit || ofSqlite(error)) throw error;
      db.prepare("DELETE FROM state_block WHERE projectId=?").run(id);
      db.prepare("UPDATE state SET revision=0 WHERE projectId=?").run(id);
      state.differ(id, 1);
    }
}
/**
 * Makes the tables again if one is gone. What was in them isn't there to be compared, so each project
 * is said to differ, and the owner has the states rebuilt.
 */
export function mendStates(db: DatabaseSync) {
  const there = db.prepare(
    "SELECT count(*) n FROM sqlite_schema WHERE type='table' AND name IN ('state','state_block')",
  );
  if (there.get()?.n === 2) return;
  db.exec(stateTables);
  const state = savedState(db);
  for (const { id } of db.prepare("SELECT id FROM project").all()) state.differ(String(id), 1);
}
/**
 * Schema 45 for a catalog that has saved states already: what belongs to the computer leaves its
 * lines as it left the history (B104). They are compared then, and one that differs is reported and
 * isn't rebuilt, as at any other time. So is one that was found to differ before.
 */
export function markStates(db: DatabaseSync) {
  const put = db.prepare("UPDATE state_block SET lines=?,digest=? WHERE projectId=? AND block=?");
  const records = db.prepare("SELECT record FROM history WHERE projectId=? AND revision=?");
  const keep = keeper(db);
  /** Where the history can't be read, its line is all that is left of what the computer keeps. */
  function save(projectId: string, revision: number, line: Line) {
    const { entry, kind, detail } = apart(line);
    try {
      if (kind) entryIn(records.get(projectId, revision) ?? {});
    } catch {
      if (kind) keep(projectId, revision, kind, detail);
    }
    return entry;
  }
  for (const row of db
    .prepare(
      `SELECT projectId,block,lines,digest FROM state_block WHERE ${maybeKept("lines")} ORDER BY projectId,block`,
    )
    .all()) {
    // What is damaged stays that way, or a new digest would make it look right.
    const [id, block] = [String(row.projectId), Number(row.block)];
    if (digestOf(id, block, String(row.lines)) !== row.digest) continue;
    const now = JSON.parse(String(row.lines)).map((one: Line, i: number) =>
      JSON.stringify(save(id, block * perBlock + i + 1, one)),
    );
    const text = `[${now.join(",\n")}]`;
    put.run(text, digestOf(id, block, text), id, block);
  }
  const state = savedState(db);
  const known = new Set(state.differs().map(({ projectId }) => projectId));
  for (const id of db.prepare("SELECT id FROM project ORDER BY key").all().map(idOf)) {
    const unfit = known.has(id) ? undefined : state.comparable(id);
    if (unfit) state.differFrom(id, unfit);
  }
}
/**
 * Compares the states in a copy of a catalog, which is said in it of those that differ, and gives
 * them. In between it lets everything else go on. A copy of an older format is left alone, since the
 * upgrade that it was made for looks at all of it.
 */
export async function compareIn(file: string): Promise<Differs[]> {
  const db = new DatabaseSync(file);
  try {
    if (Number(db.prepare("PRAGMA user_version").get()?.user_version) < 45) return [];
    const state = savedState(db);
    await state.compareAll(() => new Promise((done) => setImmediate(done, true)));
    return state.differs();
  } finally {
    db.close();
  }
}

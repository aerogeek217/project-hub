import { hash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { event } from "../contracts";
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
/** A saved state that isn't what the history says: from which entry on, and when that was found. */
export type Wrong = { revision: number; at: string };
export type Differs = Wrong & { projectId: string };

const digest = (lines: string) => hash("sha256", lines, "base64");
type Row = Record<string, unknown>;
const idOf = ({ id }: Row) => String(id);
const ofSqlite = (error: unknown) =>
  (error as { code?: unknown } | undefined)?.code === "ERR_SQLITE_ERROR";
/** The lines don't fit the history from this entry on. */
class Unfit extends Error {
  constructor(readonly revision: number) {
    super(`The saved state differs from entry ${revision} on`);
  }
}
/** The lines of a block, which has to be whole. `first` is the revision of its first entry. */
function linesIn({ lines, digest: said }: Row, first: number): Line[] {
  const text = String(lines);
  if (digest(text) !== said) throw new Unfit(first);
  return JSON.parse(text);
}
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
const laterOnes = "SELECT record FROM history WHERE projectId=? AND revision>? ORDER BY revision";
/** The entries after so many of a project as its history has them, one row at a time. */
export function wholeHistory(db: DatabaseSync, projectId: string, after = 0): Entry[] {
  const out: Entry[] = [];
  for (const row of db.prepare(laterOnes).iterate(projectId, after)) out.push(entryIn(row));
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
    "INSERT INTO state VALUES(?,0,?) ON CONFLICT DO UPDATE SET wrong=coalesce(state.wrong,excluded.wrong)",
  );
  const blocks = db.prepare(
    "SELECT block,lines,digest FROM state_block WHERE projectId=? AND block>=? ORDER BY block",
  );
  const blockOf = db.prepare("SELECT lines,digest FROM state_block WHERE projectId=? AND block=?");
  const put = db.prepare(
    "INSERT INTO state_block VALUES(?,?,?,?) ON CONFLICT DO UPDATE SET lines=excluded.lines,digest=excluded.digest",
  );
  const records = db.prepare(
    "SELECT record FROM history WHERE projectId=? AND revision>? AND revision<=? ORDER BY revision",
  );
  const later = db.prepare(laterOnes);
  const revisionOf = db.prepare("SELECT revision FROM project WHERE id=?");
  /** Those that differ. Only Hub changes them, and it reads what it kept of them once. */
  const wrong = new Map<string, Wrong>();
  for (const row of db.prepare("SELECT projectId,wrong FROM state WHERE wrong IS NOT NULL").all())
    wrong.set(String(row.projectId), JSON.parse(String(row.wrong)));

  /**
   * Says that a state differs from an entry on. It is kept with the project, for the next time Hub
   * starts. Where that can't be written it is said all the same, and found again after a start.
   */
  function differ(projectId: string, revision: number) {
    if (wrong.has(projectId)) return;
    const now = { revision, at: new Date().toISOString() };
    wrong.set(projectId, now);
    try {
      say.run(projectId, JSON.stringify(now));
    } catch {}
    found(projectId);
  }
  /**
   * From which entry on a state doesn't hold together, by what went wrong as it was used. A line that
   * isn't JSON any more, or can't be made an entry, is as wrong as any other. That the file can't be
   * read or written says nothing of what is in it.
   */
  function unfitFrom(error: unknown) {
    if (ofSqlite(error)) throw error;
    return error instanceof Unfit ? error.revision : 1;
  }
  function fitting<T>(projectId: string, use: () => T): T | undefined {
    try {
      return use();
    } catch (error) {
      differ(projectId, unfitFrom(error));
      return undefined;
    }
  }
  /** Takes the blocks of a project one after the other, and gives the entries that come after `had`. */
  function reader(had: readonly Entry[] = []) {
    const out: Entry[] = [];
    const seen = seenAfter(had);
    let block = Math.floor(had.length / perBlock);
    return {
      take(row: Row) {
        const first = block * perBlock + 1;
        if (row.block !== block++) throw new Unfit(first);
        for (const [i, line] of linesIn(row, first).entries()) {
          if (first + i <= had.length) continue;
          const entry = entryOf(line, first + i, seen);
          out.push(strict ? frozen(entry) : entry);
        }
      },
      /** `revision` is how many there have to be in all. */
      done(revision: number) {
        if (had.length + out.length !== revision) throw new Unfit(had.length + out.length + 1);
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
      put.run(projectId, block, text, digest(text));
      next += some.length;
    }
  }
  /** The line of an entry as it is stored, which has to give that entry again. */
  function lineFor(entry: Entry, writes: Seen, reads: Seen) {
    const line = JSON.stringify(lineOf(entry, writes));
    if (same(entryOf(JSON.parse(line), entry.revision, reads), inLine(entry))) return line;
    throw new Unfit(entry.revision);
  }
  const state = {
    differ,
    /** Those that differ, each from which entry on and since when. */
    differs: (): Differs[] => [...wrong].map(([projectId, one]) => ({ projectId, ...one })),
    /**
     * The entries of a project after those in `had`, or nothing where its state can't be used.
     * `revision` is how many the project has.
     */
    read(projectId: string, revision: number, had: readonly Entry[] = []): Entry[] | undefined {
      if (wrong.has(projectId)) return undefined;
      return fitting(projectId, () => {
        const has = Number(standing.get(projectId)?.revision ?? 0);
        if (has !== revision) throw new Unfit(Math.min(has, revision) + 1);
        if (had.length === revision) return [];
        const reading = reader(had);
        for (const row of blocks.iterate(projectId, Math.floor(had.length / perBlock)))
          reading.take(row);
        return reading.done(revision);
      });
    },
    /**
     * The same of all these projects, by ID, for whoever reads the whole catalog. All blocks come
     * from one statement, and no more than one is in memory as text.
     */
    readAll(revisions: ReadonlyMap<string, number>): Map<string, Entry[]> {
      const all = new Map<string, Entry[]>();
      /** Said at the end, since that is a write to the table that is being read. */
      const unfit = new Map<string, number>();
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
      const asked = JSON.stringify([...revisions.keys()].filter((one) => !wrong.has(one)));
      for (const row of db
        .prepare(
          `SELECT b.projectId,s.revision has,b.block,b.lines,b.digest
            FROM state s JOIN state_block b ON b.projectId=s.projectId
            WHERE s.projectId IN (SELECT value FROM json_each(?)) ORDER BY b.projectId,b.block`,
        )
        .iterate(asked)) {
        if (row.projectId !== id) {
          done();
          id = String(row.projectId);
          reading = reader();
          trying(() => {
            const [has, revision] = [Number(row.has), revisions.get(id) ?? 0];
            if (has !== revision) throw new Unfit(Math.min(has, revision) + 1);
          });
        }
        trying(() => reading?.take(row));
      }
      done();
      for (const one of revisions.keys())
        if (!all.has(one) && !wrong.has(one)) differ(one, unfit.get(one) ?? 1);
      return all;
    },
    whole: (projectId: string, after = 0) => wholeHistory(db, projectId, after),
    /** The projects with this in an entry, by their lines, or by the history of one that differs. */
    having(text: string): string[] {
      const saved = db
        .prepare("SELECT DISTINCT projectId FROM state_block WHERE instr(lines,?)>0")
        .all(text)
        .map((row) => String(row.projectId));
      const others = [...wrong.keys()].filter((id) =>
        db.prepare("SELECT 1 FROM history WHERE projectId=? AND instr(record,?)>0").get(id, text),
      );
      return [...new Set([...saved, ...others])];
    },
    /**
     * Adds the lines of what a write adds, in its transaction. `had` is what the project had. The
     * last block has to be as it was written, or a new digest would make damage look right.
     */
    append(projectId: string, had: readonly Entry[], added: readonly Entry[]) {
      if (wrong.has(projectId)) return;
      fitting(projectId, () => {
        const has = Number(standing.get(projectId)?.revision ?? 0);
        if (has !== had.length) throw new Unfit(Math.min(has, had.length) + 1);
        const inIt = has % perBlock;
        if (inIt) {
          const first = has - inIt + 1;
          const lines = linesIn(blockOf.get(projectId, Math.floor(has / perBlock)) ?? {}, first);
          if (lines.length !== inIt) throw new Unfit(first);
        }
        const [writes, reads] = [seenAfter(had), seenAfter(had)];
        add(
          projectId,
          has,
          added.map((entry) => lineFor(entry, writes, reads)),
        );
      });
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
      for (const row of later.iterate(projectId, 0)) {
        const entry = entryIn(row);
        if (entry.revision !== at + lines.length + 1) throw Error("Missing history");
        lines.push(lineFor(entry, writes, reads));
        if (lines.length === perBlock) store();
      }
      store();
      if (at !== revisionOf.get(projectId)?.revision) throw Error("Missing history");
    },
    /** Counts as right again, once what `build` wrote is saved. */
    right: (projectId: string) => wrong.delete(projectId),
    /**
     * Compares a state with the history, both ways: each line is worked out again, and each has to
     * give the entry. It goes on a block at a time, so that whoever has other things to do can do
     * them in between, and gives the first entry that differs, or nothing. What a project gets
     * meanwhile is looked at as well.
     */
    *compare(projectId: string): Generator<undefined, number | undefined> {
      const [writes, lineReads] = [seenNothing(), seenNothing()];
      for (let from = 0; ; from += perBlock) {
        const rows = records.all(projectId, from, from + perBlock);
        const stored = blockOf.get(projectId, from / perBlock);
        let at = from + 1;
        try {
          const lines = stored ? linesIn(stored, at) : [];
          for (const row of rows) {
            const entry = entryIn(row);
            const line = lines[at - from - 1];
            if (!line || entry.revision !== at || !same(line, lineOf(entry, writes))) return at;
            if (!same(entryOf(line, at, lineReads), inLine(entry))) return at;
            at++;
          }
          if (lines.length > rows.length) return at;
        } catch {
          return at;
        }
        const all = at - 1;
        if (rows.length < perBlock) {
          const ends = [standing.get(projectId)?.revision, revisionOf.get(projectId)?.revision];
          const more = blocks.all(projectId, from / perBlock + 1).length > 0;
          return ends.every((one) => one === all) && !more ? undefined : all + 1;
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
  const everyId = () => db.prepare("SELECT id FROM project ORDER BY key").all().map(idOf);
  return {
    ...state,
    /** In place of what was there, and compared before it counts. */
    rebuild(projectId: string) {
      state.build(projectId);
      const at = compared(projectId);
      if (at) throw new Unfit(at);
    },
    /**
     * Compares all of them that count as right. In between it waits for `pause`, and stops once that
     * says so, which is for a store that is closed.
     */
    async compareAll(pause: () => Promise<boolean>) {
      for (const projectId of everyId()) {
        const steps = state.compare(projectId);
        for (let step = steps.next(); !wrong.has(projectId); step = steps.next()) {
          if (step.done) {
            if (step.value) differ(projectId, step.value);
            break;
          }
          if (!(await pause())) return;
        }
      }
    },
    /** For test runs, as a store closes: every state is what the history gives, or was said to differ. */
    settle() {
      if (!strict) return;
      for (const projectId of everyId()) {
        const at = wrong.has(projectId) ? undefined : compared(projectId);
        if (at) throw Error(`The saved state of ${projectId} differs from entry ${at} on`);
      }
    },
  };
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
 * Compares the states in a copy of a catalog, which is said in it of those that differ, and gives
 * them. In between it lets everything else go on.
 */
export async function compareIn(file: string): Promise<Differs[]> {
  const db = new DatabaseSync(file);
  try {
    if (Number(db.prepare("PRAGMA user_version").get()?.user_version) < 44) return [];
    const state = savedState(db);
    await state.compareAll(() => new Promise((done) => setImmediate(done, true)));
    return state.differs();
  } finally {
    db.close();
  }
}

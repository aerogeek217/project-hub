import { hash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { event } from "../contracts";
import { apart, type Kind } from "../core/computer";
import { oneByOne, unreadable } from "./damage";

/**
 * What of the projects' histories belongs to this computer (B104, PH-21, ADR 0092): one row for each
 * entry that has the marker `computer`, with where a folder was or what a named launch left. Nothing
 * of it ever leaves with a project (send.ts). It refers to the entry by its revision, and a row
 * without one is reported and refuses nothing, as in state.ts. `digest` is of all the others, since
 * nothing else says what the record was once it is damaged or stands with another entry.
 */
export const computerTable = `CREATE TABLE IF NOT EXISTS computer_entry(
 projectId TEXT NOT NULL REFERENCES project(id),revision INTEGER NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('location','launch')),record TEXT NOT NULL,
 digest TEXT NOT NULL,PRIMARY KEY(projectId,revision)
) STRICT;`;
export const computerColumns = "SELECT projectId,revision,kind,record,digest FROM computer_entry";

type Row = Record<string, unknown>;
const digestOf = ({ projectId, revision, kind, record }: Row) =>
  hash("sha256", JSON.stringify([projectId, revision, kind, record]), "base64");
/**
 * Writes what the computer keeps of an entry, in the transaction that writes the entry. A row that is
 * there already belongs to no entry, so it is nothing to keep, and would only stand in the way.
 */
export function keeper(db: DatabaseSync) {
  const add = db.prepare("INSERT OR REPLACE INTO computer_entry VALUES(?,?,?,?,?)");
  return (projectId: string, revision: number, kind: Kind, detail: unknown) => {
    const record = JSON.stringify(detail);
    add.run(projectId, revision, kind, record, digestOf({ projectId, revision, kind, record }));
  };
}
/** What a row says, for an entry with this marker. It throws unless that is what was written. */
export function detailIn(row: Row, kind: Kind | undefined): unknown {
  if (row.kind !== kind || row.digest !== digestOf(row)) throw Error("Not what was written");
  return JSON.parse(String(row.record));
}

/** What the computer keeps of the entries of a project, by revision. */
export type Details = Map<number, Row>;
/**
 * Reads those rows, up to where the table is damaged. A row that isn't read is as one that isn't
 * there, and the entry's marker tells of it. So damage there says nothing of any other project.
 */
export function details(db: DatabaseSync) {
  const after = oneByOne(
    db,
    `${computerColumns} WHERE projectId=? AND revision>? ORDER BY revision LIMIT ?`,
  );
  /** Of the entries after this one, and at most so many. */
  function of(projectId: string, revision = 0, limit = -1): Details {
    const rows: Details = new Map();
    try {
      for (const row of after(projectId, revision, limit)) rows.set(Number(row.revision), row);
    } catch (error) {
      if (!unreadable(error)) throw error;
    }
    return rows;
  }
  return {
    of,
    /** Of many projects with one statement, or with one for each where that finds the table damaged. */
    ofAll(projectIds: readonly string[]): (projectId: string) => Details {
      const all = new Map<string, Details>();
      try {
        for (const row of db
          .prepare(`${computerColumns} WHERE projectId IN (SELECT value FROM json_each(?))`)
          .iterate(JSON.stringify(projectIds))) {
          const id = String(row.projectId);
          const rows: Details = all.get(id) ?? new Map();
          all.set(id, rows.set(Number(row.revision), row));
        }
      } catch (error) {
        if (!unreadable(error)) throw error;
        return of;
      }
      return (id) => all.get(id) ?? new Map();
    },
  };
}

/** The entries that may have one of these. A note that only says the word has it in other quotes. */
export const maybeKept = (column: string) =>
  `(instr(${column},'"location"')>0 OR instr(${column},'"launch"')>0)`;
const entries = "SELECT count(*) n FROM history";
const kept = "SELECT count(*) n FROM computer_entry";
/** How many entries have a marker. */
const markers = `SELECT count(*) n FROM history WHERE instr(record,'"computer"')>0
 AND json_type(record,'$.computer') IS NOT NULL`;
/** How many rows have an entry that says so, and that has nothing more of it. */
const pairs = `SELECT count(*) n FROM computer_entry c JOIN history h
 ON h.projectId=c.projectId AND h.revision=c.revision
 WHERE json_extract(h.record,'$.computer')=c.kind AND json_type(h.record,'$.'||c.kind) IS NULL`;

/**
 * Schema 45: moves what belongs to the computer out of the histories. **It is the one step that
 * writes stored entries anew,** and only those with a location or a launch, where the marker takes
 * its place. An entry that can't be read, today as before, stays as it is, and so does every other.
 * One that isn't JSON stops the upgrade, as it stops the backup before that.
 * Unless each marker has its row in the end, it throws, and the catalog is as it was.
 */
export function moveDetails(db: DatabaseSync) {
  const counts = () =>
    [entries, kept, pairs, markers].map((sql) => Number(db.prepare(sql).get()?.n));
  const before = counts();
  const read = db.prepare("SELECT record FROM history WHERE projectId=? AND revision=?");
  const keep = keeper(db);
  const write = db.prepare("UPDATE history SET record=? WHERE projectId=? AND revision=?");
  let moved = 0;
  for (const { projectId, revision } of db
    .prepare(`SELECT projectId,revision FROM history WHERE ${maybeKept("record")}`)
    .all()) {
    const at = [String(projectId), Number(revision)] as const;
    const entry = JSON.parse(String(read.get(...at)?.record));
    if (!event.safeParse(entry).success) continue;
    const { entry: left, kind, detail } = apart(entry as object);
    if (!kind) continue;
    keep(...at, kind, detail);
    write.run(JSON.stringify(left), ...at);
    moved++;
  }
  // As many entries as before, and one more row, pair and marker for each that was moved.
  const wanted = before.map((n, i) => (i ? n + moved : n));
  if (counts().some((n, i) => n !== wanted[i])) throw Error("Migration failed");
}

import type { DatabaseSync } from "node:sqlite";
import { type DiscussionEntry, discussionEntry } from "../contracts/discussions";
import { jsonIn, textOf } from "../core/arriving";
import type { Entry } from "../core/light";
import { type Keeps, type Known, outside, talkOutside } from "../core/outside";
import { savedState } from "./state";

/*
 * What may leave this computer of a project (B104, B106, ADR 0092, ADR 0098). **Everything that is
 * sent comes from here, and nothing else may read a project to send it.** tests/would-send.test.ts
 * searches what `wouldSend` gives for every path, and synced.ts makes what it sends with the same
 * two functions, so that search says something of what is sent. The owner's rules and lists go by
 * themselves (apps/desktop/syncing.ts), and pictures by the names of their files.
 */

/**
 * What an entry may have. It names what goes and not what stays, so that a new field stays until
 * someone has thought about it. `location` and `launch` never go: the entry has `computer` there.
 */
const inEntry = new Set([
  ...["revision", "at", "actor", "agent", "session", "key", "part", "before", "after"],
  ...["work", "github", "computer"],
]);
/**
 * Fields of the work in an entry in which an agent names a build, what it tested or what it writes,
 * and gives a whole path for that often enough. **A whole path in one of them stays here,** and what
 * goes says so in its place (packages/core/outside.ts). What people and agents write as text isn't
 * among them: that goes as it was written, and Hub tells the owner of it before the first copy.
 */
export const mayHoldPath = ["build", "candidate", "resources", "retest.from", "retest.to"] as const;

/** What another copy has in that place, for a text that is only compared with it and never sent. */
export type Theirs = { text: string; known: Known };

/** An entry of the history, from how it is stored to how it goes. */
export function sentEntry(record: string, keeps: Keeps, theirs?: Theirs): string {
  const entry: Entry = JSON.parse(record);
  const other = Object.keys(entry).find((key) => !inEntry.has(key));
  if (other) throw Error(`"${other}" in an entry stays on this computer`);
  const like = theirs && { its: jsonIn(theirs.text), known: theirs.known };
  return JSON.stringify(outside(entry, keeps, like));
}
/** The same for what is said in a topic, which goes with the topic it is in. */
export function sentMessage(topic: string, record: string, keeps: Keeps, theirs?: Theirs): string {
  const entry: DiscussionEntry = JSON.parse(record);
  if (staysHere(entry)) throw Error("A topic that is shared stays on this computer");
  const its = theirs && jsonIn(theirs.text);
  const like = theirs && { its: Array.isArray(its) ? its[1] : undefined, known: theirs.known };
  return textOf(topic, talkOutside(entry, keeps, like));
}

/**
 * Whether something in a topic is from another project or for one. Such a topic stays on this
 * computer for good, with all that is in it, since the other project may not sync (PH-14).
 */
export const staysHere = (entry: DiscussionEntry) =>
  entry.type === "share" ||
  entry.type === "unshare" ||
  ("project" in entry && !!entry.project) ||
  (entry.by.kind === "Agent" && !!entry.by.project);
/** The topics of project `?1` that stay. */
const staying = `SELECT discussionId FROM discussion WHERE projectId=?1 AND (
  json_extract(record,'$.type') IN ('share','unshare') OR json_extract(record,'$.project') IS NOT NULL
  OR json_extract(record,'$.by.project') IS NOT NULL)`;
/** What is said in those that go, in the order in which it was stored, after the first so many. */
export const goingMessages = `SELECT requestId,discussionId,record FROM discussion
 WHERE projectId=?1 AND discussionId NOT IN (${staying}) ORDER BY place LIMIT ?3 OFFSET ?2`;

/** The files of a project's cover and of what it keeps, by what they are named after. */
function* picturesIn({ after, work }: Entry): Generator<string> {
  if (after.cover) yield after.cover;
  if (work && "kept" in work && work.kept) yield work.kept.artifact;
}
export const picturesOf = (entries: Iterable<Entry>) => [
  ...new Set([...entries].flatMap((entry) => [...picturesIn(entry)])),
];

/**
 * All that would be sent of a project in Hub, or nothing for one that isn't in Hub. It throws for a
 * project whose saved state or folders don't fit its history, until that is settled. It compares all
 * of it first, and reads it in the same transaction, so that nothing else can go.
 *
 * Title, status and the rest are in the last entry, which is compared, so the project's row isn't
 * sent. Neither are its folders (`project_location`), what the computer keeps of the history
 * (`computer_entry`), the requests and commands that writes came with, the saved state, which the
 * server works out itself, and what Tools & runs left (`operations`).
 */
export function wouldSend(db: DatabaseSync, projectId: string, keeps: Keeps) {
  db.exec("SAVEPOINT sending");
  try {
    const project = db
      .prepare(
        `SELECT id,revision FROM project
          WHERE id=? AND id NOT IN (SELECT projectId FROM removed_project)`,
      )
      .get(projectId);
    if (!project) return undefined;
    fitsHistory(db, projectId);
    const rows = db.prepare("SELECT record FROM history WHERE projectId=? ORDER BY revision");
    const entries = rows.all(projectId).map(({ record }) => sentEntry(String(record), keeps));
    const said = db.prepare(goingMessages).all(projectId, 0, -1);
    const messages = said.map((row) =>
      sentMessage(String(row.discussionId), String(row.record), keeps),
    );
    const former = db.prepare("SELECT key FROM project_key WHERE projectId=? AND current=0");
    return {
      ...{ id: projectId, revision: Number(project.revision), entries, messages },
      former: former.all(projectId).map(({ key }) => String(key)),
      pictures: picturesOf(entries.map((text): Entry => JSON.parse(text))),
    };
  } finally {
    db.exec("RELEASE sending");
  }
}
/** Throws unless a project's saved state and folders fit its history. */
export function fitsHistory(db: DatabaseSync, projectId: string) {
  const state = savedState(db);
  const known = state.differs().some((one) => one.projectId === projectId);
  if (known || state.compared(projectId)) throw Error("This project doesn't fit its history");
}
/** What is said, as the catalog stores it. */
export const saidIn = (record: string) => discussionEntry.parse(JSON.parse(record));

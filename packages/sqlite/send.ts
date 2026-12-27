import type { DatabaseSync } from "node:sqlite";
import { savedState } from "./state";

/*
 * What may leave this computer of a project (B104, PH-21, ADR 0092). Nothing is sent today. Once
 * something is, **`wouldSend` is where it has to come from, and nothing else may read a project to
 * send it.** tests/would-send.test.ts searches what this gives for every path, so it says something
 * of what is sent only as long as that comes from here. Discussions, rules and pictures aren't in
 * it. Whoever sends those adds them here, with a test.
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
 * and gives a whole path for that often enough. **They go as they are today.** Before anything is
 * sent, what looks like a whole path in them has to stay here (B106, ADR 0090). What people and
 * agents write as text isn't among them: that goes as it was written.
 */
export const mayHoldPath = ["build", "candidate", "resources", "retest.from", "retest.to"] as const;
/** The same for a line of the saved state, which says what changed in place of before and after. */
const inLine = new Set([...inEntry, "fields", "item"]);
function only(record: object, may: ReadonlySet<string>) {
  const other = Object.keys(record).find((key) => !may.has(key));
  if (other) throw Error(`"${other}" in an entry stays on this computer`);
}

/**
 * All that may be sent of a project in Hub, as it is stored, or nothing for one that isn't in Hub.
 * It throws for a project whose saved state or folders don't fit its history, until that is settled.
 * It compares all of it first, and reads it in the same transaction, so that nothing else can go.
 *
 * Title, status and the rest are in the last entry, which is compared, so the project's row isn't
 * sent. Neither are its folders (`project_location`), what the computer keeps of the history
 * (`computer_entry`), the requests and commands that writes came with, and what Tools & runs left
 * (`operations`).
 */
export function wouldSend(db: DatabaseSync, projectId: string) {
  const all = (sql: string) => db.prepare(sql).all(projectId);
  db.exec("SAVEPOINT sending");
  try {
    const [project] = all(
      `SELECT id,revision FROM project
        WHERE id=? AND id NOT IN (SELECT projectId FROM removed_project)`,
    );
    if (!project) return undefined;
    const state = savedState(db);
    const known = state.differs().some((one) => one.projectId === projectId);
    if (known || state.compared(projectId)) throw Error("This project doesn't fit its history");
    const history = all("SELECT revision,record FROM history WHERE projectId=? ORDER BY revision");
    for (const { record } of history) only(JSON.parse(String(record)), inEntry);
    const lines = all(
      "SELECT block,lines,digest FROM state_block WHERE projectId=? ORDER BY block",
    );
    for (const block of lines)
      for (const line of JSON.parse(String(block.lines))) only(line, inLine);
    const keys = all("SELECT key,current FROM project_key WHERE projectId=? ORDER BY key");
    return { ...project, keys, history, state: lines };
  } finally {
    db.exec("RELEASE sending");
  }
}

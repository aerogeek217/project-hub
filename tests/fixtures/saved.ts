import { DatabaseSync } from "node:sqlite";
import type { Project } from "../../packages/contracts";
import { standing } from "../../packages/contracts/takenBack";
import { apart, together } from "../../packages/core/computer";
import { entryOf, lineOf, seenNothing } from "../../packages/core/light";
import { type Notes, noteOn } from "../../packages/core/notes";
import { moveDetails } from "../../packages/sqlite/computer";
import { buildStates } from "../../packages/sqlite/state";

/** For a project that was never saved, so all its notes are whole. */
export const allThere: Notes = () => new Map();
/**
 * A project as Hub reads it from its saved state: each entry made a line, and read from it again
 * (B160), with what the computer keeps of it (B104). `whole` gets the notes that are only there with
 * their start then.
 */
export function fromLines(p: Project, whole = new Map<number, string>()): Project {
  const [writes, reads] = [seenNothing(), seenNothing()];
  for (const entry of p.history) {
    const note = noteOn(entry);
    if (typeof note === "string") whole.set(entry.revision, note);
  }
  const history = p.history.map((entry) => {
    const read = entryOf(JSON.parse(JSON.stringify(lineOf(entry, writes))), entry.revision, reads);
    return together(read, apart(entry).detail);
  });
  return { ...p, history: standing(history) };
}
/**
 * After a test wrote in the history by itself, as nobody else does: works the saved states out again,
 * so that they are what that history gives. One that can't be read any more is said to differ. What
 * it wrote of a folder or a launch goes to the computer's table (B104).
 */
export function resaved(path: string) {
  const db = new DatabaseSync(path);
  try {
    moveDetails(db);
    buildStates(db);
  } finally {
    db.close();
  }
}

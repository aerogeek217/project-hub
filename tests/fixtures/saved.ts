import type { Project } from "../../packages/contracts";
import { standing } from "../../packages/contracts/takenBack";
import { entryOf, lineOf, seenNothing } from "../../packages/core/light";

/** A project as Hub reads it from its saved state: each entry made a line, and read from it again (B160). */
export function fromLines(p: Project): Project {
  const [writes, reads] = [seenNothing(), seenNothing()];
  const history = p.history.map((entry) =>
    entryOf(JSON.parse(JSON.stringify(lineOf(entry, writes))), entry.revision, reads),
  );
  return { ...p, history: standing(history) };
}

import type { Project } from "../contracts";
import { changeAt, historySince, type Owner } from "./clients";
import { type HeardBack, hearsBack, takenBackIn } from "./hearsBack";
import { shortHistory } from "./known";

/**
 * What the tool `project` gives an agent that coordinates: the project with the start of its
 * history, what changed since a revision, or one change whole. Undefined is that there is no such
 * change. `whole` is whether the agent's program can ask for a note in full (B171).
 */
export function projectSaid(
  db: Pick<Owner, "notes">,
  p: Project,
  { since, revision }: { since?: number | undefined; revision?: number | undefined },
  {
    holder,
    requestId,
    heard,
    whole,
  }: { holder: string; requestId: string; heard: HeardBack | null | undefined; whole: boolean },
) {
  const hears = takenBackIn(hearsBack(holder, p, requestId, heard));
  const head = { ok: true as const, requestId, id: p.id, title: p.title, revision: p.revision };
  if (revision !== undefined) {
    const change = changeAt(p, revision, db.notes);
    return change && { ...head, change, ...hears };
  }
  if (since !== undefined)
    return { ...head, ...historySince(p, since, db.notes, 50, whole), ...hears };
  const project = shortHistory(p, (inspected) => !inspected && !whole);
  return { ok: true as const, requestId, project, ...hears };
}
/** A row of the tool `projects`. */
export const projectRow = ({ id, title, revision, status, priority }: Project) => ({
  ...{ id, title, revision, status, priority },
});
export const noChange = "The project has no change with that revision.";

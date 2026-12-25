import type { Project } from "../../packages/contracts";
import type { WorkInput } from "../../packages/contracts/work";
import { finishes } from "../../packages/core/settle";
import { workspace } from "../../packages/core/work";

/**
 * Hub looks for a question to the owner before each write of theirs that finishes work, and before
 * no other (B150, ADR 0071). So whatever a write of theirs left Done, in any test that uses this,
 * has to be among what `finishes` said of it before.
 */
export function knewBefore(before: Project, action: unknown, after: Project) {
  if (after.id !== before.id || after === before) return;
  const [was, is] = [before, after].map((p) => workspace(p).items);
  const done = [...(is?.values() ?? [])].filter(
    ({ id, stage }) => stage === "Done" && was?.has(id) && was.get(id)?.stage !== "Done",
  );
  if (!done.length) return;
  const known = finishes(before, action as WorkInput);
  const missed = done.filter(({ id }) => !known.includes(id)).map(({ title }) => title);
  if (missed.length)
    throw Error(`Hub doesn't look for a question before this finishes ${missed.join(", ")}`);
}

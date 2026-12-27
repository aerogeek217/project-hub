import type { Project } from "../contracts";
import type { Item, WorkInput } from "../contracts/work";
import { markedAt } from "./computerOnly";
import { fieldsOf, live } from "./control";
import { itemKeys } from "./keys";
import { agentTasks } from "./tiers";
import { workspace } from "./work";

/** What the checkbox on an issue's page says (UX_SPEC, "Issue page"). */
export const computerBox = {
  label: "Only for agents on my computer",
  off: "Then agents in the cloud aren't offered this and can't start on it.",
  on: "Agents in the cloud aren't offered this and can't start on it.",
  above: (key: string) => `This goes with ${key}, which is only for agents on your computer.`,
  busy: "Someone is working on this now. You can change this once they're done.",
} as const;
/**
 * How the checkbox stands, or undefined where there's none: on what can't have the mark, on closed
 * work, and where no agent can come from the cloud, unless something has the mark already.
 */
export function computerMark(
  p: Project,
  item: Item,
  { cloud, now }: { cloud: boolean; now: number },
): { on: boolean; line: string; fixed: boolean } | undefined {
  const { items } = workspace(p);
  const at = markedAt(item, items);
  if (item.kind !== "Issue" && item.kind !== "Subtask") return undefined;
  // A step has none of its own, unless it had the mark before it became one.
  const step = agentTasks(p).has(item.id) && !item.computerOnly;
  if (step || item.stage === "Done" || item.suggestion === "dismissed") return undefined;
  if (!at && !cloud) return undefined;
  if (at && at !== item)
    return { on: true, line: computerBox.above(itemKeys(p).get(at.id) ?? at.title), fixed: true };
  if (live(item, now)) return { on: !!at, line: computerBox.busy, fixed: true };
  return { on: !!at, line: at ? computerBox.on : computerBox.off, fixed: false };
}
/** The write of the checkbox, on the issue as it is. */
export const markAction = (item: Item, on: boolean): WorkInput => ({
  type: "edit",
  id: item.id,
  fields: { ...fieldsOf(item), computerOnly: on },
});

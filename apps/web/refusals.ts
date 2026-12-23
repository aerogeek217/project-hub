import type { WorkInput } from "../../packages/contracts/work";

/** Why a write to a project's work was refused, in words. */
export const messages = {
  claimed:
    "This item has an active claim. Release it before changing its worker or narrowing what it writes.",
  cycle: "That link creates a cycle. Choose a different parent or dependency.",
  blocked:
    "Resolve dependencies before starting work: each prerequisite must be Done, or in Review for a retest.",
  held: "This item is on hold. Lift the hold before starting it or marking it Done.",
  reserved:
    "Another item in Doing or Review writes the same files. Finish that item or release its reservation first.",
  unscoped:
    "This project needs to know what the work writes. Choose Edit and fill in Writes under More fields.",
  mismatch: "The retest names another candidate now. Reload current work before changing it.",
  started: "This check has started. Record a new retest for another candidate.",
  open: "A work session is already open in this project. Finish it before starting another.",
  over: "The time for this has ended.",
  sessionPaused: "This item belongs to a paused work session. Resume the session first.",
  expired: "The claim has expired. Claim again before reporting.",
  conflict: "The project changed. Reload current work and check the worker before retrying.",
  invalid: "Check the fields, dates, parent and links. Subtasks need a parent.",
  storage: "Could not confirm the change. Reload before trying again.",
  forbidden: "This change is not yours to make.",
  limited: "Too many requests are open. Answer some before adding more.",
};
/** Why a write was refused. About triage Hub says it in whole sentences, for the owner as well (B64). */
export const refusedWith = (
  { type }: WorkInput,
  { reason, why }: { reason: keyof typeof messages; why?: string | undefined },
) => (type === "triage" && why ? why : messages[reason]);

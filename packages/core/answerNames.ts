/**
 * What the owner's buttons are called wherever the same answer is given (B149, W26). Each says what
 * happens next. Approve is for a plan, finished work and a requirement. A new bug or an idea is added
 * or won't be done, so nothing is called Accept.
 */

/**
 * Finished work: `pieces` is how many issues close with it, none for a requirement whose work was
 * done before, and `spot` a look at closed work.
 */
export const approveWords = ({ pieces = 1, spot = false } = {}) =>
  spot
    ? "Looks good"
    : pieces < 1
      ? "Approve and mark as met"
      : `Approve and close${pieces === 1 ? "" : pieces === 2 ? " both" : ` all ${pieces}`}`;
/** What opens the field for more work to come out of it. */
export const withMoreWords = ({ pieces = 1, spot = false } = {}) =>
  spot
    ? "Looks good, but add follow-ups…"
    : pieces < 1
      ? "Approve and add follow-ups…"
      : "Approve, close and add follow-ups…";
/** What sends that, with how many there are by now. */
export const addMoreWords = (n: number, { pieces = 1, spot = false } = {}) =>
  `${spot ? "Add" : pieces < 1 ? "Approve and add" : "Approve, close and add"} ${n > 1 ? `${n} follow-ups` : "follow-up"}`;
export const fixWords = "Send back to fix…";

/**
 * Going on where Hub can never read the messages of a project, and so can't tell whether somebody
 * asked something first (B150). Each says what it does, like the button it follows.
 */
export const anywayWords = {
  approve: (spot = false) => (spot ? "Looks good anyway" : "Approve anyway"),
  status: (name: string) => `Set to ${name} anyway`,
  epic: "Close epic anyway",
} as const;

/** A plan: `starts` is whether an agent can start as soon as it's approved. */
export const planYes = (starts: boolean) =>
  starts ? "Approve and start work" : "Approve the plan";
export const planNo = "Send back for changes…";

/** A requirement an agent suggests, or a change to one. */
export const needYes = (isNew: boolean) =>
  isNew ? "Approve the requirement" : "Approve the change";
export const needNo = (isNew: boolean) => (isNew ? "Drop" : "Keep the old text");

/** A new bug or an idea to work on, on every page, by where it goes (B153). */
export const addWords = {
  backlog: "Add to backlog",
  epic: "Add to epic",
  plan: "Add to the plan",
} as const;
/** A new bug or an idea nobody should work on. */
export const wontDo = "Won't do";

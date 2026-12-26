import { startName } from "../contracts/preferences";

/**
 * What the owner calls the columns for epics and the statuses of issues that Hub relies on (B154,
 * ADR 0078). Hub goes by the ID of each, which is its name as well until the owner renames it, but
 * for Doing, which starts as In progress (B183). A text says the owner's name, since that is what
 * they see. Pure.
 */
type Row = { id: string; name: string };
type Lists = { lanes?: readonly Row[]; stages?: readonly Row[] };
type Own = "Now" | "Next" | "Later" | "To do" | "Doing" | "Review" | "Done";
export type Names = Readonly<Record<Own, string>>;

const all = (of: (list: "lanes" | "stages", id: Own) => string): Names => ({
  Now: of("lanes", "Now"),
  Next: of("lanes", "Next"),
  Later: of("lanes", "Later"),
  "To do": of("stages", "To do"),
  Doing: of("stages", "Doing"),
  Review: of("stages", "Review"),
  Done: of("stages", "Done"),
});
/** For the owner. */
export const namesOf = (lists: Lists = {}): Names =>
  all((list, id) => lists[list]?.find((row) => row.id === id)?.name || startName(id));
/**
 * For agents: the owner's name, and behind it the one that the tools take where that is another,
 * as in "Someday (Later)".
 */
export function toolNames(lists: Lists = {}): Names {
  const own = namesOf(lists);
  return all((_, id) => (own[id] === id ? id : `${own[id]} (${id})`));
}
/** As they are before the owner renames any. */
export const hubNames = namesOf();

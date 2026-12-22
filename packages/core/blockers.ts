import type { Item } from "../contracts/work";

/**
 * Prerequisites still open. A prerequisite is met when it is Done. One the item
 * lists as a retest is also met in Review, so its candidate can be checked
 * before the owner closes it, unless that prerequisite is on hold (B70,
 * ADR 0046, which amends B52), and only while the candidate its review
 * delivered is the one the retest names (B74). Apart from work.ts, so that the
 * rules on levels can use it without an import cycle.
 */
export function blockedBy(item: Item, items: ReadonlyMap<string, Item>) {
  const tested = new Map(item.retests.map((r) => [r.dependency, r.candidate]));
  return item.dependencies.filter((id) => {
    const dep = items.get(id);
    if (dep?.stage === "Done") return false;
    const named = tested.get(id);
    return !(
      dep?.stage === "Review" &&
      !dep.hold &&
      named !== undefined &&
      named === dep.candidate
    );
  });
}

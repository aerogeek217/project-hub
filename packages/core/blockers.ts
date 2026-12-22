import type { Item } from "../contracts/work";

/**
 * Where an item is now: itself, or what it was merged into, however often that was merged on
 * (B64). A requirement it became is no item, so then it is itself.
 */
export function landed(id: string, items: ReadonlyMap<string, Item>) {
  const seen = new Set<string>();
  let at = id;
  while (!seen.has(at)) {
    seen.add(at);
    const into = items.get(at)?.into;
    if (into?.type !== "item" || !items.has(into.id)) break;
    at = into.id;
  }
  return at;
}

/**
 * Prerequisites still open. A prerequisite is met when it is Done, and one that was merged
 * into other work when that is. One that was merged into this item is part of it, so nothing
 * waits for that (B64). One the item
 * lists as a retest is also met in Review, so its candidate can be checked
 * before the owner closes it, unless that prerequisite is on hold (B70,
 * ADR 0046, which amends B52), and only while the candidate its review
 * delivered is the one the retest names (B74). Apart from work.ts, so that the
 * rules on levels can use it without an import cycle.
 */
export function blockedBy(item: Item, items: ReadonlyMap<string, Item>) {
  const tested = new Map(item.retests.map((r) => [r.dependency, r.candidate]));
  return item.dependencies.filter((id) => {
    const at = landed(id, items);
    const dep = items.get(at);
    if (dep?.stage === "Done" || at === item.id) return false;
    const named = tested.get(id);
    return !(
      dep?.stage === "Review" &&
      !dep.hold &&
      named !== undefined &&
      named === dep.candidate
    );
  });
}

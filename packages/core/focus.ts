import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import type { SessionHold } from "./harness";
import { epicOf, heldByEpic } from "./later";
import { listed, waitsForCoordinator } from "./requests";
import { agentTasks, perProject, takenIn } from "./tiers";
import { nextUpOrder, orderKept, workspace } from "./work";

export { nextUpOrder };

/** Area key for items with no epic ancestor. */
export const otherArea = "other";
export const nextUpLimit = 5;

export type Bucket = "ideas" | "planned" | "inWork" | "done";
/** An epic at the top of a project, or what is under none ("No epic"). */
export type Area = {
  id: string;
  title: string;
  epic: Item | null;
};
export type Focus = {
  areas: Area[];
  nextUp: Item[];
  /** Harness sessions linked to this project, needing you first. */
  sessions: SessionHold[];
};

/** Containers are areas or markers, not work to count. Dismissed items are hidden. */
export function counted(item: Item) {
  return (item.kind === "Issue" || item.kind === "Subtask") && item.suggestion !== "dismissed";
}

/**
 * What nobody has taken in is no plan, whatever its lane: it waits in triage or is parked. The
 * rest is planned, in Later as well (B65, ADR 0064).
 */
export function bucket(item: Item): Bucket {
  if (!takenIn(item)) return "ideas";
  if (item.stage === "Done") return "done";
  if (item.stage === "Doing" || item.stage === "Review") return "inWork";
  return "planned";
}

/**
 * Something waits on a person: open work an agent's question holds, or an item
 * in Review that is the owner's to check. The check open on it says whose it is:
 * the owner's Verify counts even when the item names an agent reviewer. Without
 * one, as in reviews from before B60, it is the owner's when the reviewer is a
 * person or nobody, whoever sent it there (B58). An agent's review waits on
 * nobody: see `inAgentReview`. Neither does work under the owner's own hold,
 * which cannot be accepted until the hold is lifted: it reads as held (B70).
 */
export function waiting(item: Item) {
  if (awaitingDecision(item)) return true;
  if (item.stage !== "Review" || item.hold) return false;
  return item.check ? item.check.kind === "verify" : item.reviewer?.kind !== "Agent";
}

/** Open work held by an agent's question, until the owner answers it (B60). */
export function awaitingDecision(item: Item) {
  return item.stage !== "Done" && !!item.hold && !!item.heldFor;
}
/** How work held by a question reads. The question itself is a request of its own. */
export const decisionWords = "Waiting for your answer";

/**
 * The owner's "not yet" on open work (B70, ADR 0046). It reads On hold
 * wherever the item shows, never as moving or waiting on you. A question's hold
 * is not one: see `awaitingDecision`. Test `item.hold` for either, which is
 * what stops a claim, a start and Done.
 */
export function onHold(item: Item) {
  return item.stage !== "Done" && !!item.hold && !item.heldFor;
}
/** A held item's words. The reason itself is the owner's text, shown where there is room. */
export const holdWords = "On hold";
/** A hold in words, and whether it waits on the owner, which alone is amber (B60). */
export function holdText(item: Item) {
  if (awaitingDecision(item)) return { text: decisionWords, wait: true };
  return onHold(item) ? { text: holdWords, wait: false } : null;
}
/** A review sent back for corrections, until someone claims it (B73). */
export const returnedWords = "Sent back";

/**
 * In an agent's review, by one it names or by any coordinator: a Review is open on it or,
 * without a check, its reviewer is an agent. Kept out of what
 * the Inbox counts, and never amber.
 */
export function inAgentReview(item: Item) {
  if (item.stage !== "Review") return false;
  return item.check ? item.check.kind === "review" : item.reviewer?.kind === "Agent";
}
/**
 * The agents reviewing an item: those its open Reviews name, else its agent reviewer (B60).
 * None while it waits for any coordinator: see `waitsForCoordinator`.
 */
export function reviewersOf(item: Item): string[] {
  if (!inAgentReview(item)) return [];
  if (item.check?.kind === "review") return item.check.for;
  return item.reviewer ? [item.reviewer.name] : [];
}

/** Who reviews work that no agent is named for, in a sentence. */
export const anyAgent = "another agent";
/** How finished work reads that an agent has to review: the one it is for, or any other (PH-118). */
export const agentWait = (name = anyAgent) => `Waiting for ${name} to review it`;

/** Who a waiting item waits on: the person its reviewer field names, else you. */
export function reviewerName(item: Item) {
  return item.reviewer?.kind === "Human" ? item.reviewer.name : "you";
}

/**
 * Work that waits, or is in Review, in words: a decision first, then the agent that has to review
 * it, or that any other has to, else who it waits on. The page of the issue says the same.
 */
export function reviewText(item: Item) {
  if (awaitingDecision(item)) return decisionWords;
  if (waitsForCoordinator(item)) return agentWait();
  return inAgentReview(item)
    ? agentWait(listed(reviewersOf(item)))
    : `Waiting for ${reviewerName(item)}`;
}

/** Topmost epic ancestor, or the item itself when it is a top-level epic. */
export function areaOf(item: Item, items: ReadonlyMap<string, Item>) {
  let area: Item | undefined = item.kind === "Epic" ? item : undefined;
  const seen = new Set<string>([item.id]);
  let parent = item.parent ? items.get(item.parent) : undefined;
  while (parent && !seen.has(parent.id)) {
    seen.add(parent.id);
    if (parent.kind === "Epic") area = parent;
    parent = parent.parent ? items.get(parent.parent) : undefined;
  }
  return area?.id ?? otherArea;
}

/**
 * Whether an item can stand in Up next, which shows the first few of these. An epic or a milestone
 * never does, and neither does what waits for an epic under Later (B153).
 */
export const forNextUp = (p: Project, item: Item, now = Date.now()) =>
  counted(item) && bucket(item) === "planned" && !heldByEpic(p, item, workspace(p).items, { now });

/**
 * A project's epics at the top, as areas its work and requirements go under, and the work that comes
 * next. Pure: it adds no fields and writes nothing. Both hold the owner's work only; agent tasks
 * never appear (B59). `rank` orders priority IDs, lower first, and receives the project's priority
 * for items that inherit it.
 */
export function focus(
  p: Project,
  rank: (priority: string) => number,
  holds: SessionHold[] = [],
): Focus {
  const { items } = workspace(p);
  const agent = agentTasks(p);
  const order = new Map([...items.keys()].map((id, i) => [id, i]));
  const areas: Area[] = [...items.values()]
    .filter((i) => i.kind === "Epic" && !agent.has(i.id) && areaOf(i, items) === i.id)
    .map((epic) => ({ id: epic.id, title: epic.title, epic }));
  const known = new Set(areas.map(({ id }) => id));
  const work = [...items.values()].filter((i) => counted(i) && !agent.has(i.id));
  if (work.some((i) => !known.has(areaOf(i, items))))
    areas.push({ id: otherArea, title: "No epic", epic: null });
  return {
    areas,
    nextUp: work
      .filter((item) => forNextUp(p, item))
      .sort(nextUpCompare(p, rank, order))
      .slice(0, nextUpLimit),
    sessions: holds,
  };
}

/** The places the owner's orders give, which the whole history is read for. */
const placesKept = perProject((p) => new Map(orderKept(p).map((id, i) => [id, i])));
/**
 * The one order of planned work (B153): what the owner put in order by hand first, and then by
 * priority. With the same priority, what is in an epic under Now comes first, and what is in none
 * goes with those under Next. Then what is due sooner, and the oldest. A lane that is stored on an
 * issue itself says nothing. `order` maps item IDs to their creation position.
 */
export function nextUpCompare(
  p: Project,
  rank: (priority: string) => number,
  order: ReadonlyMap<string, number>,
) {
  const priority = (i: Item) => rank(i.priority ?? p.priority);
  const { items } = workspace(p);
  const lanes = new Map<string, number>();
  const lane = (i: Item) => {
    const had = lanes.get(i.id);
    if (had !== undefined) return had;
    const at = epicOf(p, i, items)?.lane;
    const turn = at === "Now" ? 0 : at === "Later" ? 2 : 1;
    lanes.set(i.id, turn);
    return turn;
  };
  const kept = placesKept(p);
  const placed = (i: Item) => kept.get(i.id) ?? Number.POSITIVE_INFINITY;
  return (a: Item, b: Item) =>
    placed(a) - placed(b) ||
    priority(a) - priority(b) ||
    lane(a) - lane(b) ||
    (a.due ?? "9999-12-31").localeCompare(b.due ?? "9999-12-31") ||
    (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
}

/** An idea of the owner's, parked from the start: it is under Ideas and planned nowhere (B64). */
export const ideaAction = (fields: {
  title: string;
  description?: string;
  parent?: string | null;
}) => ({
  type: "create" as const,
  fields: { kind: "Issue" as const, ...fields },
  suggest: "park" as const,
  origin: "idea" as const,
});
/** Initials for an avatar: first letters of up to two words. */
export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? `${words[0]?.[0]}${words[1]?.[0]}` : name.slice(0, 2);
  return letters.toUpperCase();
}

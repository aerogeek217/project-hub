import type { Project } from "../contracts";
import type { Item, Participant, WorkInput } from "../contracts/work";
import type { SessionHold } from "./harness";
import { listed, waitsForCoordinator } from "./requests";
import { agentTasks, ownerOf, takenIn, waitsInTriage } from "./tiers";
import { blockedBy, nextUpOrder, returned, workspace } from "./work";

export { nextUpOrder };

/** Area key for items with no epic ancestor. */
export const otherArea = "other";
export const nextUpLimit = 5;

export type Bucket = "ideas" | "planned" | "inWork" | "done";
/** Plan columns, left to right (ADR 0027). */
export const buckets: { id: Bucket; label: string }[] = [
  { id: "ideas", label: "Ideas" },
  { id: "planned", label: "Planned" },
  { id: "inWork", label: "In work" },
  { id: "done", label: "Done" },
];
export type Holder = {
  item: Item;
  who: Participant | null;
  waiting: boolean;
  /** A linked harness session holding the item (ADR 0028). */
  session?: SessionHold;
  /** Sent back from review for corrections, and nobody has claimed it since (B73). */
  returned?: boolean;
};
export type Area = {
  id: string;
  title: string;
  epic: Item | null;
  /** The owner's work in the area; agent tasks roll up into it (B59). */
  items: Item[];
  counts: Record<Bucket, number>;
  blocked: number;
  current: Holder | null;
};
export type Focus = {
  areas: Area[];
  nextUp: Item[];
  /** How much is planned for later, which Up next never shows (B65). */
  later: number;
  ideas: Item[];
  done: number;
  total: number;
  waiting: number;
  /** Harness sessions linked to this project, needing you first. */
  sessions: SessionHold[];
  /** Linked sessions whose source reports they need you. */
  sessionsWaiting: number;
};

/** Containers are areas or markers, not work to count. Dismissed items are hidden. */
export function counted(item: Item) {
  return (item.kind === "Issue" || item.kind === "Subtask") && item.suggestion !== "dismissed";
}

/**
 * What nobody has taken in is no plan, whatever its lane: it waits in triage or is parked. The
 * rest is planned, in Later as well, which only says not now (B65, ADR 0064).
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
export const decisionWords = "Waiting on you · decision";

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
/** The same for the next thing to do as a table keeps it: only that it is held, and by a question. */
export function nextHold(next: { held?: boolean; waits?: boolean }) {
  if (!next.held) return null;
  return next.waits ? { text: decisionWords, wait: true } : { text: holdWords, wait: false };
}
/** A review sent back for corrections, until someone claims it (B73). */
export const returnedWords = "Returned for corrections";

/**
 * In an agent's review, by one it names or by any coordinator: a Review is open on it or,
 * without a check, its reviewer is an agent. Kept out of Needs you and its
 * counts, and never amber.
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

/** How work reads that waits for any agent that coordinates (B63). */
export const coordinatorWait = "Waiting for a coordinator";

/** Who a waiting item waits on: the person its reviewer field names, else you. */
export function reviewerName(item: Item) {
  return item.reviewer?.kind === "Human" ? item.reviewer.name : "you";
}

/**
 * Work that waits, or is in Review, in words: a decision first, then "In review
 * by <agent>" for an agent's review, or that it waits for a coordinator, else who it waits on.
 */
export function reviewText(item: Item) {
  if (awaitingDecision(item)) return decisionWords;
  if (waitsForCoordinator(item)) return coordinatorWait;
  return inAgentReview(item)
    ? `In review by ${listed(reviewersOf(item))}`
    : `Waiting on ${reviewerName(item)}`;
}

/** Topmost epic ancestor, or the item itself when it is a top-level epic. */
export function areaOf(item: Item, items: Map<string, Item>) {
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

/** Whether an item can stand in Up next, which shows the first few of these. An epic or a milestone never does. */
export const forNextUp = (item: Item) =>
  counted(item) && bucket(item) === "planned" && (item.lane === "Now" || item.lane === "Next");

function blocked(item: Item, items: Map<string, Item>) {
  return item.stage !== "Done" && blockedBy(item, items).length > 0;
}

/**
 * Who holds an area's work now. `tasks` are the area's agent tasks: an agent
 * at work on one, or a session linked to one, shows on the owner's work it
 * counts under (`lift`), and never waits on you (B59).
 */
function holder(
  list: Item[],
  tasks: Item[],
  now: Date,
  holds: SessionHold[],
  lift: (item: Item) => Item,
  back: ReadonlyMap<string, unknown> = new Map(),
): Holder | null {
  // A linked session is the current holder; amber only for a reported wait (ADR 0028).
  const open = new Map(list.filter((i) => i.stage !== "Done").map((i) => [i.id, i]));
  for (const t of tasks) if (t.stage !== "Done") open.set(t.id, lift(t));
  const mine = holds.filter((h) => h.itemId && open.has(h.itemId));
  const session = mine.find((h) => h.needsYou) ?? mine[0];
  const sessionItem = session?.itemId ? open.get(session.itemId) : undefined;
  const asAgent = (h: SessionHold): Participant => ({ kind: "Agent", name: h.name.slice(0, 80) });
  if (session?.needsYou && sessionItem)
    return { item: sessionItem, who: asAgent(session), waiting: true, session };
  const active = list.filter((i) => bucket(i) === "inWork");
  // A question can hold work nobody has started, when it was asked from a task under it (B60).
  const review = active.find(waiting) ?? list.find(awaitingDecision);
  // Only a named person is shown as the holder; with no reviewer, nobody stands in for you,
  // and a decision is always yours.
  if (review)
    return {
      item: review,
      who: !awaitingDecision(review) && review.reviewer?.kind === "Human" ? review.reviewer : null,
      waiting: true,
    };
  if (session && sessionItem)
    return { item: sessionItem, who: asAgent(session), waiting: false, session };
  const working = [...active, ...tasks.filter((t) => bucket(t) === "inWork")];
  if (!working.length) return null;
  const live = (i: Item) => !!i.lease && Date.parse(i.lease.until) > now.getTime();
  const pick =
    working.filter(live).sort((a, b) => b.revision - a.revision)[0] ??
    working.slice().sort((a, b) => b.revision - a.revision)[0];
  if (!pick) return null;
  return {
    item: lift(pick),
    who: pick.worker,
    waiting: false,
    ...(back.has(pick.id) && !live(pick) ? { returned: true } : {}),
  };
}

/**
 * Read projection behind the project page and Plan. Pure: derives everything from the
 * project's work events, adds no fields and writes nothing. Counts, areas, Next up
 * and ideas hold the owner's work only; agent tasks never appear (B59).
 * `rank` orders priority IDs, lower first, and receives the project's
 * priority for items that inherit it.
 */
export function focus(
  p: Project,
  rank: (priority: string) => number,
  now = new Date(),
  holds: SessionHold[] = [],
): Focus {
  const { items } = workspace(p);
  const agent = agentTasks(p);
  const order = new Map([...items.keys()].map((id, i) => [id, i]));
  const areas = new Map<string, Area>();
  const make = (id: string, epic: Item | null): Area => ({
    id,
    title: epic?.title ?? "Other",
    epic,
    items: [],
    counts: { ideas: 0, planned: 0, inWork: 0, done: 0 },
    blocked: 0,
    current: null,
  });
  for (const item of items.values())
    if (item.kind === "Epic" && !agent.has(item.id) && areaOf(item, items) === item.id)
      areas.set(item.id, make(item.id, item));
  const all = [...items.values()].filter(counted);
  const work = all.filter((i) => !agent.has(i.id));
  for (const item of work) {
    const id = areaOf(item, items);
    let area = areas.get(id);
    if (!area) {
      area = make(otherArea, null);
      areas.set(otherArea, area);
    }
    area.items.push(item);
    area.counts[bucket(item)]++;
    // Nobody may start what isn't taken in, so nothing holds it up. Portfolio counts it the same.
    if (takenIn(item) && blocked(item, items)) area.blocked++;
  }
  const tasks = new Map<string, Item[]>();
  for (const task of all) {
    if (!agent.has(task.id)) continue;
    const id = areaOf(task, items);
    const list = tasks.get(id) ?? [];
    list.push(task);
    tasks.set(id, list);
  }
  const lift = (i: Item) => ownerOf(i, items, agent);
  const back = returned(p);
  for (const area of areas.values())
    area.current = holder(area.items, tasks.get(area.id) ?? [], now, holds, lift, back);
  const other = areas.get(otherArea);
  areas.delete(otherArea);
  const list = [...areas.values()];
  if (other) list.push(other);
  const nextUp = work
    .filter(forNextUp)
    .sort(nextUpCompare(p, rank, order))
    .slice(0, nextUpLimit);
  return {
    areas: list,
    nextUp,
    later: work.filter((i) => bucket(i) === "planned" && i.lane === "Later").length,
    ideas: work.filter((i) => bucket(i) === "ideas" && !waitsInTriage(i)),
    done: work.filter((i) => i.stage === "Done").length,
    total: work.length,
    waiting: work.filter(waiting).length,
    sessions: holds,
    sessionsWaiting: holds.filter((h) => h.needsYou).length,
  };
}

/**
 * The Next up rule: the owner's latest explicit order first, then Now before
 * Next, priority, due date and creation order. `order` maps item IDs to their
 * creation position.
 */
export function nextUpCompare(
  p: Project,
  rank: (priority: string) => number,
  order: Map<string, number>,
) {
  const priority = (i: Item) => rank(i.priority ?? p.priority);
  const lane = (i: Item) => (i.lane === "Now" ? 0 : 1);
  const explicit = new Map(nextUpOrder(p).map((id, i) => [id, i]));
  const placed = (i: Item) => explicit.get(i.id) ?? Number.POSITIVE_INFINITY;
  return (a: Item, b: Item) =>
    placed(a) - placed(b) ||
    lane(a) - lane(b) ||
    priority(a) - priority(b) ||
    (a.due ?? "9999-12-31").localeCompare(b.due ?? "9999-12-31") ||
    (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0);
}

/** Move one Next up item by `step` places and return the order to record. */
export function reorder(ids: string[], id: string, step: number) {
  const from = ids.indexOf(id);
  const to = Math.max(0, Math.min(ids.length - 1, from + step));
  if (from < 0 || from === to) return ids;
  const next = ids.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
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
export type AddAs = "idea" | "planned";
/**
 * Quick add from the project page (ADR 0027): an Issue under the open area's epic, or
 * with no parent from Other or no open area. An idea is parked, as Add idea does, and
 * planned work goes to Next. Sent through the normal create command, so the revision
 * check and agent grants are unchanged.
 */
export function quickAdd(title: string, as: AddAs, area: Area | null): WorkInput {
  const fields = { title: title.trim(), parent: area?.epic?.id ?? null };
  if (as === "idea") return ideaAction(fields);
  return { type: "create", fields: { kind: "Issue", ...fields, lane: "Next" } };
}

/** Initials for an avatar: first letters of up to two words. */
export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? `${words[0]?.[0]}${words[1]?.[0]}` : name.slice(0, 2);
  return letters.toUpperCase();
}

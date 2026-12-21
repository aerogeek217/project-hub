import type { Project } from "../contracts";
import type { Item, Participant, WorkInput } from "../contracts/work";
import type { SessionHold } from "./harness";
import { agentTasks, ownerOf } from "./tiers";
import { blockedBy, returned, workspace } from "./work";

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
  ideas: Item[];
  /** Agent ideas waiting for the owner to accept or dismiss. */
  suggestions: Item[];
  dismissed: number;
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

/** Ideas are uncommitted To do items in the Later lane (ADR 0027). */
export function bucket(item: Item): Bucket {
  // An agent idea is not planned until the owner accepts it, whatever its lane.
  if (item.suggestion === "open") return "ideas";
  if (item.stage === "Done") return "done";
  if (item.stage === "Doing" || item.stage === "Review") return "inWork";
  return item.lane === "Later" ? "ideas" : "planned";
}

/**
 * Something waits on a person: an item in Review whose reviewer is a person or
 * nobody, whoever sent it there, so a review with no reviewer still reaches the
 * owner (B58). An agent reviewer waits on nobody: see `inAgentReview`. Neither
 * does work the owner holds, which cannot be accepted until the hold is
 * lifted: it reads as held (B70).
 */
export function waiting(item: Item) {
  return item.stage === "Review" && item.reviewer?.kind !== "Agent" && !item.hold;
}

/**
 * The owner's "not yet" on open work (B70, ADR 0046). It reads On hold
 * wherever the item shows, never as moving or waiting on you.
 */
export function onHold(item: Item) {
  return item.stage !== "Done" && !!item.hold;
}
/** A held item's words. The reason itself is the owner's text, shown where there is room. */
export const holdWords = "On hold";
/** A review sent back for corrections, until someone claims it (B73). */
export const returnedWords = "Returned for corrections";

/**
 * In Review with an agent as reviewer, such as a coordinator: kept out of Needs
 * you and its counts, and never amber.
 */
export function inAgentReview(item: Item) {
  return item.stage === "Review" && item.reviewer?.kind === "Agent";
}

/** Who a waiting item waits on: the person its reviewer field names, else you. */
export function reviewerName(item: Item) {
  return item.reviewer?.kind === "Human" ? item.reviewer.name : "you";
}

/** A Review item in words: "In review by <agent>" for an agent's review, else who it waits on. */
export function reviewText(item: Item) {
  return item.reviewer?.kind === "Agent"
    ? `In review by ${item.reviewer.name}`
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
  const review = active.find(waiting);
  // Only a named person is shown as the holder; with no reviewer, nobody stands in for you.
  if (review)
    return {
      item: review,
      who: review.reviewer?.kind === "Human" ? review.reviewer : null,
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
    if (blocked(item, items)) area.blocked++;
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
    .filter((i) => bucket(i) === "planned" && (i.lane === "Now" || i.lane === "Next"))
    .sort(nextUpCompare(p, rank, order))
    .slice(0, nextUpLimit);
  return {
    areas: list,
    nextUp,
    ideas: work.filter((i) => bucket(i) === "ideas" && i.suggestion !== "open"),
    suggestions: work.filter((i) => i.suggestion === "open"),
    dismissed: [...items.values()].filter((i) => i.suggestion === "dismissed").length,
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

/** Item IDs of the newest Next up order event, or none. */
export function nextUpOrder(p: Project) {
  for (let i = p.history.length - 1; i >= 0; i--) {
    const work = p.history[i]?.work;
    if (work?.type === "order") return work.ids;
  }
  return [];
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

export type AddAs = "idea" | "planned";
/**
 * Quick add from the project page (ADR 0027): an Issue under the open area's epic, or
 * with no parent from Other or no open area. An idea goes to the Later lane
 * and planned work to Next. Sent through the normal create command, so the
 * revision check and agent grants are unchanged.
 */
export function quickAdd(title: string, as: AddAs, area: Area | null): WorkInput {
  return {
    type: "create",
    fields: {
      kind: "Issue",
      title: title.trim(),
      parent: area?.epic?.id ?? null,
      lane: as === "idea" ? "Later" : "Next",
    },
  };
}

/** Initials for an avatar: first letters of up to two words. */
export function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? `${words[0]?.[0]}${words[1]?.[0]}` : name.slice(0, 2);
  return letters.toUpperCase();
}

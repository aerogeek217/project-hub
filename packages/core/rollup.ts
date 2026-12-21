import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { bucket, counted } from "./focus";
import { itemKeys } from "./keys";
import { workspace } from "./work";

/**
 * Per-project facts the Now page rolls up (B58). Pure: derived from the
 * project's history alone and cached per project object, like the portfolio
 * table, because a saved project is always a new object.
 */

/** The last word on an item: an agent's newest entry when there is one, else the newest entry. */
export type Heard = { at: string; agent?: string; session?: string };
/** The latest move of an item to Done, and who made it. */
export type Closed = {
  at: string;
  actor: "Owner" | "Migration" | "Agent";
  agent?: string;
  session?: string;
};
export type Facts = {
  items: Map<string, Item>;
  keys: Map<string, string>;
  /** Child items by parent ID. */
  children: Map<string, Item[]>;
  heard: Map<string, Heard>;
  closed: Map<string, Closed>;
  /** When each item was created and by whom: the creator it names, or the agent that wrote it. */
  created: Map<string, { at: string; by: string | null }>;
  /** Open work an agent holds as its worker in Doing or Review. */
  held: Item[];
  /** Open agent ideas waiting for the owner to accept or dismiss (ADR 0027). */
  ideas: Item[];
  /** Top-level work, not ideas: how much is done out of planned, in work and done. */
  top: { done: number; total: number };
  /** Top-level work that is Done, with its latest close and its time, newest first: what Landed reads. */
  landings: { item: Item; close: Closed; at: number }[];
};

/** A counted item whose parent is not counted work: it sits under an area or at the root. */
export function isTop(item: Item, items: Map<string, Item>) {
  if (!counted(item)) return false;
  const parent = item.parent ? items.get(item.parent) : undefined;
  return !parent || !counted(parent);
}

const cache = new WeakMap<Project, Facts>();
/**
 * A reload gives every project a new object, so facts are also kept by ID and
 * a stamp of the history they came from. Revision alone could repeat after a
 * restore followed by new writes; the last entry's time tells those apart.
 */
const byId = new Map<string, { stamp: string; value: Facts }>();
const stampOf = (p: Project) =>
  `${p.revision}:${p.history.length}:${p.history[p.history.length - 1]?.at ?? ""}`;
export function facts(p: Project): Facts {
  const hit = cache.get(p);
  if (hit) return hit;
  const stamp = stampOf(p);
  const kept = byId.get(p.id);
  if (kept?.stamp === stamp) {
    cache.set(p, kept.value);
    return kept.value;
  }
  const { items } = workspace(p);
  const byAgent = new Map<string, Heard>();
  const byAnyone = new Map<string, Heard>();
  const closed = new Map<string, Closed>();
  const created = new Map<string, { at: string; by: string | null }>();
  const stage = new Map<string, Item["stage"]>();
  for (const entry of p.history) {
    const w = entry.work;
    if (!w || w.type === "snooze" || w.type === "order" || w.type === "document") continue;
    const id = w.item.id;
    const heard: Heard = {
      at: entry.at,
      ...(entry.agent ? { agent: entry.agent } : {}),
      ...(entry.session ? { session: entry.session } : {}),
    };
    byAnyone.set(id, heard);
    if (entry.actor === "Agent") byAgent.set(id, heard);
    if (w.type === "create" && !created.has(id))
      created.set(id, { at: entry.at, by: w.item.creator?.name ?? entry.agent ?? null });
    if (w.item.stage === "Done" && stage.get(id) !== "Done")
      closed.set(id, {
        at: entry.at,
        actor: entry.actor,
        ...(entry.agent ? { agent: entry.agent } : {}),
        ...(entry.session ? { session: entry.session } : {}),
      });
    stage.set(id, w.item.stage);
  }
  const children = new Map<string, Item[]>();
  const heard = new Map<string, Heard>();
  const held: Item[] = [];
  const ideas: Item[] = [];
  const top = { done: 0, total: 0 };
  for (const item of items.values()) {
    const said = byAgent.get(item.id) ?? byAnyone.get(item.id);
    if (said) heard.set(item.id, said);
    if (item.parent) children.set(item.parent, [...(children.get(item.parent) ?? []), item]);
    if (!counted(item)) continue;
    const open = item.stage !== "Done";
    if (item.suggestion === "open" && open) ideas.push(item);
    if (
      open &&
      item.worker?.kind === "Agent" &&
      (item.stage === "Doing" || item.stage === "Review")
    )
      held.push(item);
    if (isTop(item, items) && bucket(item) !== "ideas") {
      top.total++;
      if (item.stage === "Done") top.done++;
    }
  }
  const landings: Facts["landings"] = [];
  for (const [id, close] of closed) {
    const item = items.get(id);
    if (item?.stage === "Done" && isTop(item, items))
      landings.push({ item, close, at: Date.parse(close.at) });
  }
  landings.sort((a, b) => b.at - a.at);
  const value: Facts = {
    items,
    keys: itemKeys(p),
    children,
    heard,
    closed,
    created,
    held,
    ideas,
    top,
    landings,
  };
  cache.set(p, value);
  byId.set(p.id, { stamp, value });
  return value;
}

/** Counted work under an item at any depth: its tasks, until B59 tells agent tasks apart. */
export function tasksOf(p: Project, item: Item) {
  const { children } = facts(p);
  const out: Item[] = [];
  const seen = new Set([item.id]);
  const stack = [...(children.get(item.id) ?? [])];
  while (stack.length) {
    const next = stack.pop();
    if (!next || seen.has(next.id)) continue;
    seen.add(next.id);
    if (counted(next)) out.push(next);
    stack.push(...(children.get(next.id) ?? []));
  }
  return out;
}

/** The top-level work an item belongs to: itself, or its nearest counted ancestor at the top. */
export function topOf(item: Item, items: Map<string, Item>) {
  let current = item;
  const seen = new Set<string>();
  while (!isTop(current, items) && !seen.has(current.id)) {
    seen.add(current.id);
    const parent = current.parent ? items.get(current.parent) : undefined;
    if (!parent) break;
    current = parent;
  }
  return current;
}

/**
 * Where live work shows (B58): its top-level work while that is open; else its
 * nearest open ancestor, as when the owner closed the issue while an agent still
 * works on a task under it; else the item itself, as in a parent cycle.
 */
export function shownUnder(item: Item, items: Map<string, Item>) {
  const top = topOf(item, items);
  if (top.stage !== "Done" && isTop(top, items)) return top;
  const seen = new Set([item.id]);
  let parent = item.parent ? items.get(item.parent) : undefined;
  while (parent && !seen.has(parent.id)) {
    if (counted(parent) && parent.stage !== "Done") return parent;
    seen.add(parent.id);
    parent = parent.parent ? items.get(parent.parent) : undefined;
  }
  return item;
}

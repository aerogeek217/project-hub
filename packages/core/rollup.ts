import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { bucket, counted, inAgentReview } from "./focus";
import { itemKeys } from "./keys";
import { requests } from "./requests";
import { type RequirementView, requirements } from "./requirements";
import { agentTasks, ownerOf, perProject } from "./tiers";
import { blockedBy, type Returned, returned, workspace } from "./work";

/**
 * Per-project facts the Agents page and Projects roll up (B58). Pure: derived from the
 * project's history alone and cached per project object, like the portfolio
 * table, because a saved project is always a new object.
 */

/** The last word on an item: an agent's newest entry when there is one, else the newest entry. */
export type Heard = { at: string; agent?: string; session?: string };
/** The latest move of an item to Done, and who made it. */
export type Closed = {
  at: string;
  revision: number;
  actor: "Owner" | "Migration" | "Agent";
  agent?: string;
  session?: string;
  /** Closed by that agent before the owner checked it, and not checked since (B60). */
  unchecked?: true;
  /** The helper that did the work, on the word of the agent that closed it (B63). */
  doneBy?: string;
  /** Closed by that agent, and the owner has looked at it since and passed it (B63). */
  checked?: true;
  /** The spot check on this close, while the owner hasn't answered it (B63). */
  spot?: string;
};
export type Facts = {
  /** Every item, both tiers, so dependencies on hidden agent tasks still resolve. */
  items: ReadonlyMap<string, Item>;
  keys: ReadonlyMap<string, string>;
  /** Agent tasks by ID (B59): left out of every count and list of the owner's work. */
  agent: ReadonlySet<string>;
  /** Child items by parent ID. */
  children: Map<string, Item[]>;
  heard: Map<string, Heard>;
  closed: Map<string, Closed>;
  /** What an agent was the last to put in Review, whether it asked for a check or not (B133). */
  sent: Set<string>;
  /**
   * When each item was created and by whom: the creator it names, or the agent
   * that wrote it; and the agent Hub recorded for the create, if any.
   */
  created: Map<string, { at: string; by: string | null; agent?: string }>;
  /**
   * Open work an agent holds as its worker in Doing or Review, its own tasks
   * included, and open work in an agent's review, whoever did it.
   */
  held: Item[];
  /** Top-level work, not ideas: how much is done out of planned, in work and done. */
  top: { done: number; total: number };
  /**
   * What `landed` reads, newest first: top-level work that is Done, with its latest
   * close and its time, and any other work whose latest close was an agent's that
   * the owner did not check, such as a subtask or an epic (B60), or checked later (B63).
   */
  landings: { item: Item; close: Closed; at: number }[];
  /** Reviews sent back for corrections that nobody has claimed since (B73). */
  returned: Map<string, Returned>;
  /** Requirements the owner wants, accepted ones, and how many of those are verified (B62). */
  wanted: { verified: number; total: number };
  /** Requirements an agent proposed, or proposed to change, which wait for the owner. */
  proposals: RequirementView[];
  /** Verified requirements by when the owner checked them, newest first, with the work that same answer closed. */
  verified: { view: RequirementView; at: number; closed: string[] }[];
};

const none: ReadonlySet<string> = new Set();
/**
 * Counted owner work whose parent is not counted work: it sits under an area
 * or at the root. An agent task is never top-level work (B59).
 */
export function isTop(item: Item, items: ReadonlyMap<string, Item>, agent = none) {
  if (!counted(item) || agent.has(item.id)) return false;
  const parent = item.parent ? items.get(item.parent) : undefined;
  return !parent || !counted(parent);
}

/** Cached per project object, and across a reload by ID and history stamp. */
export const facts = perProject((p): Facts => {
  const { items } = workspace(p);
  const agent = agentTasks(p);
  const byAgent = new Map<string, Heard>();
  const byAnyone = new Map<string, Heard>();
  const closed = new Map<string, Closed>();
  const sent = new Set<string>();
  const created: Facts["created"] = new Map();
  const stage = new Map<string, Item["stage"]>();
  for (const entry of p.history) {
    const w = entry.work;
    if (!w || !("item" in w)) continue;
    const id = w.item.id;
    const heard: Heard = {
      at: entry.at,
      ...(entry.agent ? { agent: entry.agent } : {}),
      ...(entry.session ? { session: entry.session } : {}),
    };
    byAnyone.set(id, heard);
    if (entry.actor === "Agent") byAgent.set(id, heard);
    if (w.type === "create" && !created.has(id))
      created.set(id, {
        at: entry.at,
        by: w.item.creator?.name ?? entry.agent ?? null,
        ...(entry.agent ? { agent: entry.agent } : {}),
      });
    if (w.item.stage === "Done" && stage.get(id) !== "Done")
      closed.set(id, {
        at: entry.at,
        revision: entry.revision,
        actor: entry.actor,
        ...(entry.agent ? { agent: entry.agent } : {}),
        ...(entry.session ? { session: entry.session } : {}),
        ...(w.unchecked ? { unchecked: true as const } : {}),
        ...(w.doneBy ? { doneBy: w.doneBy } : {}),
        ...(w.raise?.spot ? { spot: w.raise.id } : {}),
      });
    // A Pass on its spot check says that the owner has looked. The agent closed it still.
    const close = closed.get(id);
    if (close?.spot && w.resolve?.some((r) => r.id === close.spot && r.outcome === "passed")) {
      const { unchecked: _since, spot: _answered, ...rest } = close;
      closed.set(id, { ...rest, checked: true });
    }
    if (w.item.stage === "Review" && stage.get(id) !== "Review") {
      if (entry.actor === "Agent") sent.add(id);
      else sent.delete(id);
    }
    stage.set(id, w.item.stage);
  }
  const children = new Map<string, Item[]>();
  const heard = new Map<string, Heard>();
  const held: Item[] = [];
  const top = { done: 0, total: 0 };
  for (const item of items.values()) {
    const said = byAgent.get(item.id) ?? byAnyone.get(item.id);
    if (said) heard.set(item.id, said);
    if (item.parent) children.set(item.parent, [...(children.get(item.parent) ?? []), item]);
    if (!counted(item)) continue;
    const open = item.stage !== "Done";
    if (
      open &&
      ((item.worker?.kind === "Agent" && (item.stage === "Doing" || item.stage === "Review")) ||
        inAgentReview(item))
    )
      held.push(item);
    if (isTop(item, items, agent) && bucket(item) !== "ideas") {
      top.total++;
      if (item.stage === "Done") top.done++;
    }
  }
  const landings: Facts["landings"] = [];
  for (const [id, close] of closed) {
    const item = items.get(id);
    if (item?.stage === "Done" && (isTop(item, items, agent) || close.unchecked || close.checked))
      landings.push({ item, close, at: Date.parse(close.at) });
  }
  landings.sort((a, b) => b.at - a.at);
  const views = [...requirements(p).values()];
  const met = views.filter((view) => view.status === "verified");
  return {
    items,
    keys: itemKeys(p),
    agent,
    children,
    heard,
    closed,
    sent,
    created,
    held,
    top,
    landings,
    returned: returned(p),
    wanted: {
      verified: met.length,
      total: views.filter((view) => view.record.state === "accepted").length,
    },
    proposals: views.filter((view) => view.proposal && view.record.state !== "dropped"),
    verified: met
      .flatMap((view) => {
        const { checked } = view;
        return checked
          ? [{ view, at: Date.parse(checked.at), closed: closedBy(p, checked.revision) }]
          : [];
      })
      .sort((a, b) => b.at - a.at),
  };
});

/** The work a check of a requirement closed in the same write, by the entry that says it is met. */
function closedBy(p: Project, revision: number) {
  const w = p.history.find((entry) => entry.revision === revision)?.work;
  const known = requests(p);
  return (w?.type === "requirement" && w.check ? w.check.requests : []).flatMap(
    (id) => known.get(id)?.on ?? [],
  );
}

/** Agent tasks under an item at any depth (B59): what its roll-up counts and Show agent work lists. */
export function tasksOf(p: Project, item: Item) {
  const { children, agent } = facts(p);
  const out: Item[] = [];
  const seen = new Set([item.id]);
  const stack = [...(children.get(item.id) ?? [])];
  while (stack.length) {
    const next = stack.pop();
    if (!next || seen.has(next.id)) continue;
    seen.add(next.id);
    if (counted(next) && agent.has(next.id)) out.push(next);
    stack.push(...(children.get(next.id) ?? []));
  }
  return out;
}

/** How an item's agent tasks stand. Each task counts once: done, else blocked, else in work, else to do. */
export type Rollup = { done: number; inWork: number; blocked: number; toDo: number; total: number };
/**
 * The roll-up of an owner item (B59, ADR 0044): its agent tasks at any depth,
 * as done, in work (Doing or Review), blocked (open with open prerequisites,
 * hidden tasks included), to do and total.
 */
export function rollupOf(p: Project, item: Item): Rollup {
  return rollUp(tasksOf(p, item), facts(p).items);
}
/** A roll-up in words, "2 of 5 agent tasks done, 1 blocked"; null with no agent tasks (B59). */
export function rollupWords(r: Rollup) {
  if (!r.total) return null;
  return `Agents' own issues: ${r.done} of ${r.total} done${r.blocked ? `, ${r.blocked} blocked` : ""}`;
}
/** Count tasks as a roll-up; `items` is every item, so a hidden prerequisite still blocks. */
export function rollUp(tasks: Item[], items: ReadonlyMap<string, Item>): Rollup {
  const r: Rollup = { done: 0, inWork: 0, blocked: 0, toDo: 0, total: 0 };
  for (const task of tasks) {
    r.total++;
    if (task.stage === "Done") r.done++;
    else if (blockedBy(task, items).length) r.blocked++;
    else if (task.stage === "Doing" || task.stage === "Review") r.inWork++;
    else r.toDo++;
  }
  return r;
}

/** The top-level work an item belongs to: itself, or its nearest counted ancestor at the top. */
export function topOf(item: Item, items: ReadonlyMap<string, Item>, agent = none) {
  let current = item;
  const seen = new Set<string>();
  while (!isTop(current, items, agent) && !seen.has(current.id)) {
    seen.add(current.id);
    const parent = current.parent ? items.get(current.parent) : undefined;
    if (!parent) break;
    current = parent;
  }
  return current;
}

/**
 * Where live work shows (B58): its top-level work while that is open; else its
 * nearest open owner work above it, as when the owner closed the issue while an
 * agent still works on a task under it; else the owner's work it counts under,
 * so an agent task never stands alone (B59); else the item itself, as in a
 * parent cycle.
 */
export function shownUnder(item: Item, items: ReadonlyMap<string, Item>, agent = none) {
  const top = topOf(item, items, agent);
  if (top.stage !== "Done" && isTop(top, items, agent)) return top;
  const seen = new Set([item.id]);
  let parent = item.parent ? items.get(item.parent) : undefined;
  while (parent && !seen.has(parent.id)) {
    if (counted(parent) && !agent.has(parent.id) && parent.stage !== "Done") return parent;
    seen.add(parent.id);
    parent = parent.parent ? items.get(parent.parent) : undefined;
  }
  return ownerOf(item, items, agent);
}

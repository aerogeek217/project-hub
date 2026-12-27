import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { readingOf } from "./readings";

/**
 * Two tiers (ADR 0044, B59). The owner's tier holds the work the owner files
 * or accepts; the agent tier holds the steps agents make to deliver it. Tier
 * is derived from history, never stored, so a B58 build reads the same catalog
 * and shows agent tasks as ordinary subtasks. Depends only on contracts, so
 * work rules can use it without an import cycle.
 */

/** The last value for each project ID, of each projection that is kept. */
const allById: { delete(id: string): void }[] = [];
/**
 * Lets go of what is kept for a project beyond its own object, for a program that has more of them
 * than its memory holds (B102). Whatever is asked for next is worked out again.
 */
export function forgetProject(id: string) {
  for (const byId of allById) for (const one of [id, `${id} other`]) byId.delete(one);
}
/** Projects that say something else than the one with that ID and revision does. */
const others = new WeakSet<Project>();
/** Keeps what is worked out of this apart from what is worked out of the project itself (B106). */
export function otherReading(p: Project): Project {
  others.add(p);
  return p;
}
/**
 * Cache a pure projection per project object and, because a reload gives every
 * project a new object, by ID and a stamp of the history it came from.
 * Revision alone could repeat after a restore followed by new writes; the last
 * entry's time tells those apart. One that Hub had to read again from its
 * history is another reading (B160).
 */
export function perProject<T>(compute: (p: Project) => T): (p: Project) => T {
  const cache = new WeakMap<Project, T>();
  const byId = new Map<string, { stamp: string; value: T }>();
  allById.push(byId);
  return (p) => {
    const hit = cache.get(p);
    if (hit !== undefined) return hit;
    const id = others.has(p) ? `${p.id} other` : p.id;
    const stamp = `${p.revision}:${p.history.length}:${p.history[p.history.length - 1]?.at ?? ""}:${readingOf(p)}`;
    const kept = byId.get(id);
    if (kept?.stamp === stamp) {
      cache.set(p, kept.value);
      return kept.value;
    }
    const value = compute(p);
    cache.set(p, value);
    byId.set(id, { stamp, value });
    return value;
  };
}

/**
 * The same for what is asked of the same object again and again, as every page asks what the items
 * of every project are. A write makes a new project, so nothing here gets old (B141).
 */
export function perObject<P extends object, T>(compute: (p: P) => T): (p: P) => T {
  const cache = new WeakMap<P, { value: T }>();
  return (p) => {
    const kept = cache.get(p) ?? { value: compute(p) };
    cache.set(p, kept);
    return kept.value;
  };
}

/**
 * Whether the owner has taken an item in: they planned it themselves, or it was accepted in
 * triage. What waits there, is parked or was put away counts as planned nowhere (ADR 0063).
 */
export const takenIn = ({ suggestion }: Item) =>
  suggestion === undefined || suggestion === "accepted";
/** Whether an item waits in triage for someone to say what becomes of it. */
export const waitsInTriage = ({ suggestion }: Item) => suggestion === "open";
/**
 * Whether Hub wrote an entry to park an idea when it was updated, and not the owner or an agent
 * (B65, ADR 0064). It isn't news: nobody did anything, and nobody has anything to do.
 */
export const sortedByHub = ({ actor, work }: Pick<Project["history"][number], "actor" | "work">) =>
  actor === "Migration" && work?.type === "triage";
/** When something last happened in a project, or to one item in it. The sorting at an update doesn't count. */
export function lastTouched({ history }: Pick<Project, "history">, item?: Item) {
  for (let i = item?.revision ?? history.length; i > 0; i--) {
    const entry = history[i - 1];
    if (!entry || sortedByHub(entry)) continue;
    const { work, at } = entry;
    if (!item || (work && "item" in work && work.item.id === item.id)) return at;
  }
  return undefined;
}
/** Whether an item was put away or parked: nobody means to do it as things stand. */
export const setAside = ({ suggestion }: Item) =>
  suggestion === "dismissed" || suggestion === "parked";
/**
 * Whether an item is a bug the owner reported, or filed when they failed a check. `made` has the
 * items an agent made, whatever those say.
 */
export const ownersReport = (item: Item, made: ReadonlySet<string>) =>
  (item.origin === "report" || item.found !== undefined) && !made.has(item.id);

const work = (i: Item | undefined) => i?.kind === "Issue" || i?.kind === "Subtask";

/** Where an agent's task sits: a subtask directly under an issue or subtask, never a suggestion. */
export function placedAsTask(item: Item, items: Pick<ReadonlyMap<string, Item>, "get">) {
  return (
    item.kind === "Subtask" &&
    item.suggestion === undefined &&
    work(item.parent ? items.get(item.parent) : undefined)
  );
}

/**
 * The items an agent made: its create entry is an agent's, or it names an agent as creator.
 * Worked out anew and not kept, for a project as a write would leave it: a refused write's
 * result would otherwise answer for the next one with its revision and time.
 */
export function madeIn(p: Project): ReadonlySet<string> {
  const made = new Set<string>();
  for (const { work: w, actor } of p.history)
    if (w?.type === "create" && (actor === "Agent" || w.item.creator?.kind === "Agent"))
      made.add(w.item.id);
  return made;
}
/** The same for a project as it is, worked out once. */
export const agentMade = perProject(madeIn);
/** Whether an item is an agent's task beside the others as they are in `items`, now or at an earlier moment. */
export function taskAmong(
  item: Item,
  items: Pick<ReadonlyMap<string, Item>, "get">,
  made: Pick<ReadonlySet<string>, "has">,
) {
  return made.has(item.id) && !item.ownerCheck && placedAsTask(item, items);
}

/**
 * Agent tasks by item ID. An item is an agent task when it is a subtask an
 * agent made, directly under an issue or subtask, and not a suggestion, which
 * always goes to triage. Tier does not pass down: work the owner adds under an
 * agent task stays the owner's, shown, counted and never closed by an agent's
 * review. An agent made it when Hub recorded its create entry as an agent's,
 * or the item names an agent as its creator, as items filed before schema 17
 * do. A named person never outweighs an agent's entry, so an agent cannot lift
 * its own step into the owner's tier. Everything else is the owner's,
 * including issues agents filed before B59, and so is an item the owner marked
 * to check themselves, wherever it sits (B60).
 */
export const agentTasks = perProject((p): ReadonlySet<string> => {
  const items = new Map<string, Item>();
  for (const { work: w } of p.history) if (w && "item" in w) items.set(w.item.id, w.item);
  const made = agentMade(p);
  return new Set([...items.values()].filter((i) => taskAmong(i, items, made)).map((i) => i.id));
});

/**
 * The tier an edit moves an item an agent made into, by giving it another
 * parent, or undefined when it stays in its own. The owner's mark does not
 * count: marked work would become a task as soon as the mark is cleared (B60).
 */
export function tierMove(p: Project, before: Item, after: Item, items: ReadonlyMap<string, Item>) {
  const was = placedAsTask(before, items);
  const is = placedAsTask(after, items);
  if (was === is || !agentMade(p).has(after.id)) return undefined;
  return is ? ("agent" as const) : ("owner" as const);
}

/** Whether an item is an agent's task rather than the owner's work. */
export function isAgentTask(p: Project, item: Item | string) {
  return agentTasks(p).has(typeof item === "string" ? item : item.id);
}

/**
 * The owner's work an item counts under: the item itself when it is the
 * owner's, else its nearest ancestor in the owner's tier. A parent loop, which
 * validation refuses, gives back the item itself.
 */
export function ownerOf(item: Item, items: ReadonlyMap<string, Item>, agent: ReadonlySet<string>) {
  let current = item;
  const seen = new Set<string>();
  while (agent.has(current.id) && !seen.has(current.id)) {
    seen.add(current.id);
    const parent = current.parent ? items.get(current.parent) : undefined;
    if (!parent) break;
    current = parent;
  }
  return agent.has(current.id) ? item : current;
}

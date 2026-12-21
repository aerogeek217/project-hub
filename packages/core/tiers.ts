import type { Project } from "../contracts";
import type { Item } from "../contracts/work";

/**
 * Two tiers (ADR 0044, B59). The owner's tier holds the work the owner files
 * or accepts; the agent tier holds the steps agents make to deliver it. Tier
 * is derived from history, never stored, so a B58 build reads the same catalog
 * and shows agent tasks as ordinary subtasks. Depends only on contracts, so
 * work rules can use it without an import cycle.
 */

/**
 * Cache a pure projection per project object and, because a reload gives every
 * project a new object, by ID and a stamp of the history it came from.
 * Revision alone could repeat after a restore followed by new writes; the last
 * entry's time tells those apart.
 */
export function perProject<T>(compute: (p: Project) => T): (p: Project) => T {
  const cache = new WeakMap<Project, T>();
  const byId = new Map<string, { stamp: string; value: T }>();
  return (p) => {
    const hit = cache.get(p);
    if (hit !== undefined) return hit;
    const stamp = `${p.revision}:${p.history.length}:${p.history[p.history.length - 1]?.at ?? ""}`;
    const kept = byId.get(p.id);
    if (kept?.stamp === stamp) {
      cache.set(p, kept.value);
      return kept.value;
    }
    const value = compute(p);
    cache.set(p, value);
    byId.set(p.id, { stamp, value });
    return value;
  };
}

const work = (i: Item | undefined) => i?.kind === "Issue" || i?.kind === "Subtask";

/**
 * Agent tasks by item ID. An item is an agent task when it is a subtask an
 * agent made, under an issue or subtask, and not a suggestion; anything under
 * an agent task is agent work too, except suggestions, which always go to
 * triage. An agent made it when Hub recorded its create entry as an agent's,
 * or the item names an agent as its creator, as items filed before schema 17
 * do. A named person never outweighs an agent's entry, so an agent cannot lift
 * its own step into the owner's tier. Everything else is the owner's,
 * including issues agents filed before B59.
 */
export const agentTasks = perProject((p): ReadonlySet<string> => {
  const items = new Map<string, Item>();
  const made = new Set<string>();
  for (const entry of p.history) {
    const w = entry.work;
    if (!w || w.type === "snooze" || w.type === "order" || w.type === "document") continue;
    items.set(w.item.id, w.item);
    if (w.type === "create" && (entry.actor === "Agent" || w.item.creator?.kind === "Agent"))
      made.add(w.item.id);
  }
  const tier = new Map<string, boolean>();
  const agent = new Set<string>();
  for (const start of items.values()) {
    // Walk up to an item whose tier is known, then settle the path on the way back.
    const path: Item[] = [];
    const onPath = new Set<string>();
    let current: Item | undefined = start;
    while (current && !tier.has(current.id) && !onPath.has(current.id)) {
      if (current.suggestion !== undefined) {
        tier.set(current.id, false);
        break;
      }
      const parent: Item | undefined = current.parent ? items.get(current.parent) : undefined;
      if (current.kind === "Subtask" && made.has(current.id) && work(parent)) {
        tier.set(current.id, true);
        break;
      }
      path.push(current);
      onPath.add(current.id);
      current = parent;
    }
    // A parent loop, which validation refuses, settles as the owner's.
    const known = current ? (tier.get(current.id) ?? false) : false;
    for (const item of path) tier.set(item.id, known);
    if (tier.get(start.id)) agent.add(start.id);
  }
  return agent;
});

/** Whether an item is an agent's task rather than the owner's work. */
export function isAgentTask(p: Project, item: Item | string) {
  return agentTasks(p).has(typeof item === "string" ? item : item.id);
}

/**
 * The owner's work an item counts under: the item itself when it is the
 * owner's, else its nearest ancestor in the owner's tier. A parent loop, which
 * validation refuses, gives back the item itself.
 */
export function ownerOf(item: Item, items: Map<string, Item>, agent: ReadonlySet<string>) {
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

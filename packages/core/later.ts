import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { itemKeys } from "./keys";
import { hubNames, type Names } from "./names";
import { quoted } from "./requests";
import { requirements } from "./requirements";
import { perProject, takenIn } from "./tiers";
import { openPackage } from "./workSession";

/*
 * The lane of an epic says when its turn is, and that goes for the issues in it (B153, ADR 0077).
 * An issue has no lane of its own that counts. Pure, and work.ts and next.ts both ask here.
 */

type Items = ReadonlyMap<string, Item>;
/** The epic each requirement the owner agreed to belongs to. */
export type Asked = ReadonlyMap<string, string>;
const askedIn = perProject((p): Asked => {
  const out = new Map<string, string>();
  for (const { record } of requirements(p).values())
    if (record.state === "accepted" && record.capability) out.set(record.id, record.capability);
  return out;
});
/**
 * The planned epic an issue counts in, as on its card (picture.ts, rule 3): the nearest above it,
 * or else that of the first requirement it is linked to. An epic counts in itself. `asked` is for
 * a replay, which has the requirements as they were then.
 */
export function epicOf(
  p: Project,
  item: Item,
  items: Items,
  asked: Asked = askedIn(p),
): Item | undefined {
  const planned = (i: Item | undefined) => (i?.kind === "Epic" && takenIn(i) ? i : undefined);
  const chain = new Map<string, Item>();
  for (let at: Item | undefined = item; at && !chain.has(at.id); ) {
    if (planned(at)) return at;
    chain.set(at.id, at);
    at = at.parent ? items.get(at.parent) : undefined;
  }
  for (const { cites = [] } of chain.values())
    for (const cited of cites) {
      const epic = planned(items.get(asked.get(cited) ?? ""));
      if (epic) return epic;
    }
  return undefined;
}

/** The agent each item is for, where it was the owner who said so and that still stands. */
const given = perProject((p): ReadonlyMap<string, string> => {
  const had = new Map<string, string | undefined>();
  const out = new Map<string, string>();
  for (const { work, actor } of p.history) {
    if (!work || !("item" in work)) continue;
    const { id, assignee } = work.item;
    const name = assignee?.kind === "Agent" ? assignee.name : undefined;
    const said = name !== had.get(id) || work.type === "assign";
    had.set(id, name);
    if (!name || (said && actor === "Agent")) out.delete(id);
    else if (said) out.set(id, name);
  }
  return out;
});

/** Some work, and all that it is part of. */
function* upFrom(item: Item, items: Items) {
  const seen = new Set<string>();
  for (let at: Item | undefined = item; at && !seen.has(at.id); ) {
    yield at;
    seen.add(at.id);
    at = at.parent ? items.get(at.parent) : undefined;
  }
}
/**
 * Whether the owner gave this agent the work, or what it is part of, by name. Without `agent` it
 * is whether they gave it to any.
 */
function byName(p: Project, item: Item, items: Items, agent: string | undefined) {
  return [...upFrom(item, items)].some(({ id }) => {
    const to = given(p).get(id);
    return to !== undefined && (agent === undefined || to === agent);
  });
}

/** The statuses of projects that agents leave alone, by ID, each with the owner's name for it. */
export type Inactive = ReadonlyMap<string, string>;
/**
 * The name of the status that keeps Hub from offering some work, or undefined (B154, ADR 0078).
 * What the owner gave this agent by name they want all the same. Every place that offers work asks
 * here, and a claim doesn't.
 */
export function restsWith(
  p: Project,
  item: Item,
  items: Items,
  { inactive, agent }: { inactive?: Inactive | undefined; agent?: string | undefined },
): string | undefined {
  const name = inactive?.get(p.status);
  return name === undefined || byName(p, item, items, agent) ? undefined : name;
}

/**
 * The epic under Later that keeps agents from starting on some work, or undefined. What somebody
 * has begun goes on, with all that is under it. And what the owner gave this agent by name, or put
 * in the open work session, they want now. Without `agent` it is whether they gave it to any.
 * `now` is in milliseconds. One of the owner's own lanes keeps nobody from anything.
 */
export function heldByEpic(
  p: Project,
  item: Item,
  items: Items,
  { now, agent }: { now: number; agent?: string | undefined },
): Item | undefined {
  const epic = epicOf(p, item, items);
  if (epic?.lane !== "Later" || epic.stage === "Done") return undefined;
  if (byName(p, item, items, agent)) return undefined;
  const picked = openPackage(p, now)?.items;
  for (const at of upFrom(item, items)) {
    if (at.kind !== "Epic" && (at.stage === "Doing" || at.stage === "Review")) return undefined;
    if (picked?.includes(at.id)) return undefined;
  }
  return epic;
}

/**
 * What the owner reads on the page of an epic under Later (B152): whether agents leave all of it
 * alone, or still go on with something there. What the owner works on themselves is no agent's.
 */
export function alongWords(
  p: Project,
  epic: Item,
  items: Items,
  { now, names = hubNames }: { now: number; names?: Names },
) {
  const begun = (i: Item) => i.kind !== "Epic" && (i.stage === "Doing" || i.stage === "Review");
  const goesOn = [...items.values()].filter(
    (i) =>
      i.kind !== "Epic" &&
      i.stage !== "Done" &&
      takenIn(i) &&
      epicOf(p, i, items)?.id === epic.id &&
      !heldByEpic(p, i, items, { now }),
  );
  const started = goesOn.some((i) => begun(i) && i.worker?.kind !== "Human");
  const given = goesOn.some((i) => ![...upFrom(i, items)].some(begun));
  const still = `while the epic is under ${names.Later}.`;
  if (started && given)
    return `Agents finish what has been started here and work on what you've assigned to them. They start nothing else ${still}`;
  if (started) return `Agents finish what has been started here, and start nothing else ${still}`;
  if (given)
    return `Agents work on what you've assigned to them here, and on nothing else ${still}`;
  return `Agents leave these issues alone ${still}`;
}

/** Why an agent doesn't start on that, so that whoever reads it knows what the owner can do. */
export function heldByEpicWords(p: Project, item: Item, epic: Item, names: Names = hubNames) {
  const keys = itemKeys(p);
  const name = (i: Item) => keys.get(i.id) ?? i.id.slice(0, 8);
  return `${name(item)} belongs to the epic ${quoted(epic.title, 80)} (${name(epic)}), and the owner has that under ${names.Later}. Leave it until they move the epic to ${names.Now} or ${names.Next}, or give this issue to you by name.`;
}
/**
 * What an agent's write would begin although it waits for an epic under Later, or undefined. Like
 * `untaken` it looks only at the result, so a claim, an edit and a new item are all the same to it.
 * Nor does an agent take work out of such an epic and begin it in one write.
 */
export function begunUnderLater(
  p: Project,
  { before, after }: Record<"before" | "after", Items>,
  by: { now: number; agent: string },
): { item: Item; epic: Item } | undefined {
  const begun = (i: Item | undefined) => i?.stage === "Doing" || i?.stage === "Review";
  for (const item of after.values()) {
    const was = before.get(item.id);
    if (!begun(item) || begun(was)) continue;
    for (const one of [{ ...item, stage: "To do" as const }, was]) {
      const epic = one && heldByEpic(p, one, before, by);
      if (epic) return { item, epic };
    }
  }
  return undefined;
}

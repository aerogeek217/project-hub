import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { ownEntries } from "./assignments";
import { landed } from "./blockers";
import { type Discussion, fold } from "./discussions";
import { holderOf, owner, personId } from "./issuePanel";
import { itemByNumber, namesIn, prefixesOf } from "./keys";
import { facts } from "./rollup";
import { ownerOf, perProject } from "./tiers";

/*
 * Talk on an issue (B150, W28, ADR 0079): on which issue a topic shows now, who has that issue and
 * so hears of it, and when its questions are over. All of it is worked out when it is read, so it
 * follows a handover and a merge, and nothing is stored. Pure.
 */

/**
 * The issue that talk about some work shows on: what that was merged into, and for an agent's own
 * step the owner's work above it, however often either happened.
 */
export function standsOn(p: Project, id: string): Item | undefined {
  const { items, agent } = facts(p);
  const seen = new Set<string>();
  let at = items.get(id);
  while (at && !seen.has(at.id)) {
    seen.add(at.id);
    const next: Item = ownerOf(items.get(landed(at.id, items)) ?? at, items, agent);
    if (next.id === at.id) break;
    at = next;
  }
  return at;
}

/** Where a topic stands, and what follows from that. */
export type Spot = {
  item: Item;
  /** Whoever has the issue: the worker, else whom it is for. None when nobody does. */
  holder: Discussion["to"];
  /** Since when they have it. What was written before is no news to them. */
  since: string;
  /** When it was put away as something nobody will do, and whether the owner did that. */
  away: { at: string; owner: boolean } | null;
};
function spotOn(p: Project, item: Item): Spot {
  const own = ownEntries(p, item.id);
  const has = holderOf(item);
  const id = has && personId(has);
  let since = "";
  for (const { at, work } of [...own].reverse()) {
    const had = holderOf(work.item);
    if ((had && personId(had)) !== id) break;
    since = at;
  }
  let away: Spot["away"] = null;
  if (item.suggestion === "dismissed" && !item.into)
    for (const { at, actor, work } of [...own].reverse()) {
      if (work.item.suggestion !== "dismissed") break;
      away = { at, owner: actor === "Owner" };
    }
  const holder = !has ? null : id === personId(owner) ? ({ kind: "Owner" } as const) : has;
  return { item, holder, since, away };
}
const known = perProject((_p: Project) => new Map<string, Spot | undefined>());
/** Where a topic stands in its own project, or undefined for one about the whole project. */
export function spotOf(p: Project, d: Pick<Discussion, "about">): Spot | undefined {
  if (!d.about) return undefined;
  const spots = known(p);
  if (!spots.has(d.about)) {
    const item = standsOn(p, d.about);
    spots.set(d.about, item && spotOn(p, item));
  }
  return spots.get(d.about);
}

type Named = { kind: string; name?: string } | null | undefined;
const sameName = (a: Named, b: Named) =>
  !!a && !!b && a.kind === b.kind && fold(a.name ?? "") === fold(b.name ?? "");
/**
 * Whom a topic is put to: whoever it names, or else whoever has the issue. Nobody answers their own
 * question, so where they have it themselves it is for anyone.
 */
export const putTo = (d: Discussion, spot: Spot | undefined): Discussion["to"] =>
  d.to ?? (spot && !sameName(spot.holder, d.by) ? spot.holder : null);
/**
 * Whether what was asked is over because nobody will do the work. One to the owner is only over
 * when they said so themselves, and one that was asked since then stands.
 */
export function overWith(d: Discussion, spot: Spot | undefined) {
  if (!spot?.away) return false;
  const asked = d.resolutions.reduce(
    (last, { ended }) => (ended?.how === "reopened" && ended.at > last ? ended.at : last),
    d.at,
  );
  return asked < spot.away.at && (putTo(d, spot)?.kind !== "Owner" || spot.away.owner);
}
/** From when on a message is news for whoever has the issue. Moving a topic there tells nobody. */
export const newsFrom = (d: Discussion, spot: Spot) =>
  d.moved && d.moved > spot.since ? d.moved : spot.since;

/**
 * The one issue that a text names, or undefined when it names none or several. `elsewhere` says
 * whether another project has a prefix, since a text that names its work too isn't about one issue.
 */
export function onlyNamed(
  p: Project,
  text: string,
  elsewhere: (prefix: string) => boolean = () => false,
): Item | undefined {
  const mine = new Set(prefixesOf(p));
  const found = new Map<string, Item>();
  for (const name of namesIn(text)) {
    if (typeof name !== "string" && !mine.has(name.prefix)) {
      if (elsewhere(name.prefix)) return undefined;
      continue;
    }
    const id = typeof name === "string" ? name : itemByNumber(p, name.number);
    const item = id === undefined ? undefined : standsOn(p, id);
    if (item) found.set(item.id, item);
  }
  return found.size === 1 ? [...found.values()][0] : undefined;
}

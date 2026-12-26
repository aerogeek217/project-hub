import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { type ItemEntry, ownEntries } from "./assignments";
import { landed } from "./blockers";
import { type Discussion, fold } from "./discussions";
import { holderOf, owner, personId } from "./issuePanel";
import { itemByNumber, namesIn, prefixesOf } from "./keys";
import { facts } from "./rollup";
import { ownerOf, perProject } from "./tiers";
import type { Wrote } from "./undo";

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

/** Somebody who has some work, and since when. */
type Holder = { who: NonNullable<Discussion["to"]>; since: string };
/** Where a topic stands, and what follows from that. */
export type Spot = {
  item: Item;
  /** Whoever has the issue: the worker, else whom it is for. None when nobody does. */
  holder: Discussion["to"];
  /** Whoever hears what is written there: who has the issue, and who works on a step of it. */
  hears: Holder[];
  /** Whether a question that was put there at some time is the owner's, whoever has it by now. */
  owners: (since: string) => boolean;
  /** When it was put away as something nobody will do, and whether the owner did that. */
  away: { at: string; owner: boolean } | null;
  /** Whether talk about some work is on this issue now. */
  has: (work: string | null) => boolean;
};
const isOwner = (who: Item["assignee"]) => !!who && personId(who) === personId(owner);
/** Who has some work, and since when. */
function heldBy(p: Project, item: Item): Holder[] {
  const who = holderOf(item);
  if (!who) return [];
  let since = "";
  for (const { at, work } of [...ownEntries(p, item.id)].reverse()) {
    const had = holderOf(work.item);
    if (!had || personId(had) !== personId(who)) break;
    since = at;
  }
  return [{ who: isOwner(who) ? { kind: "Owner" } : who, since }];
}
/** The steps that somebody works on, by the issue that they show on. */
const stepsOn = perProject((p) => {
  const { items, agent } = facts(p);
  const out = new Map<string, Item[]>();
  for (const id of agent) {
    const step = items.get(id);
    const on = step?.worker && step.stage !== "Done" ? standsOn(p, id)?.id : undefined;
    if (step && on && on !== id) out.set(on, [...(out.get(on) ?? []), step]);
  }
  return out;
});
const same = (a: Item["assignee"], b: Item["assignee"] | undefined) =>
  !!a && !!b && personId(a) === personId(b);
/** Whether what was put on some work at `from` is the owner's by the end of these entries of it. */
function theirsBy(entries: readonly ItemEntry[], from: string, before: boolean) {
  let was = entries.filter(({ at }) => at < from).at(-1)?.work.item;
  let theirs = before || (!!was && isOwner(holderOf(was)));
  for (const { actor, work } of entries.filter(({ at }) => at >= from)) {
    const { item } = work;
    const [who, had] = [holderOf(item), was ? holderOf(was) : null];
    const gives =
      (!!who && !isOwner(who) && !same(who, had)) ||
      (!!item.assignee && !isOwner(item.assignee) && !same(item.assignee, was?.assignee));
    if (isOwner(who)) theirs = true;
    else if (actor === "Owner" && gives) theirs = false;
    was = item;
  }
  return theirs;
}
/**
 * Whether a question about some work is the owner's when it names nobody. It is once they have the
 * issue, from when it was put there on, and it stays theirs until they give the issue to somebody
 * else themselves. So no agent makes it its own by claiming the issue, handing it on or merging it.
 */
function ownersOn(p: Project, about: string, since: string) {
  const { items, agent } = facts(p);
  const seen = new Set<string>();
  let theirs = false;
  let from = since;
  let at = items.get(about);
  while (at && !seen.has(at.id)) {
    const { id, into }: Item = at;
    seen.add(id);
    const up: Item = ownerOf(at, items, agent);
    const next = up.id === id && into?.type === "item" ? items.get(into.id) : undefined;
    const own = ownEntries(p, id);
    // Where it was merged into other work, the question went along with that entry.
    let end = own.length;
    while (next && end > 0 && own[end - 1]?.work.item.into?.id === next.id) end--;
    const merged = own[end];
    if (up.id === id && !(merged && merged.at < from)) {
      theirs = theirsBy(own.slice(0, end), from, theirs) && merged?.actor !== "Owner";
      from = merged?.at ?? from;
    }
    at = up.id === id ? next : up;
  }
  return theirs;
}
function spotOn(p: Project, about: string, item: Item): Spot {
  const own = ownEntries(p, item.id);
  let away: Spot["away"] = null;
  if (item.suggestion === "dismissed" && !item.into)
    for (const { at, actor, work } of [...own].reverse()) {
      if (work.item.suggestion !== "dismissed") break;
      away = { at, owner: actor === "Owner" };
    }
  const has: Spot["has"] = (work) => !!work && standsOn(p, work)?.id === item.id;
  const holds = heldBy(p, item);
  const steps = (stepsOn(p).get(item.id) ?? []).flatMap((step) => heldBy(p, step));
  const found = new Map<string, boolean>();
  const owners: Spot["owners"] = (since) => {
    const kept = found.get(since) ?? ownersOn(p, about, since);
    found.set(since, kept);
    return kept;
  };
  return { item, holder: holds[0]?.who ?? null, hears: [...holds, ...steps], owners, away, has };
}
const known = perProject((_p: Project) => new Map<string, Spot | undefined>());
/** Where a topic stands in its own project, or undefined for one about the whole project. */
export function spotOf(p: Project, d: Pick<Discussion, "about">): Spot | undefined {
  if (!d.about) return undefined;
  const spots = known(p);
  if (!spots.has(d.about)) {
    const item = standsOn(p, d.about);
    spots.set(d.about, item && spotOn(p, d.about, item));
  }
  return spots.get(d.about);
}

/** What agents wrote on issues, for whether an answer there can still be taken back (B166). */
export const agentsWrote = (p: Project, topics: readonly Discussion[]): Wrote[] =>
  topics.flatMap((d) => {
    const on = spotOf(p, d)?.item.id;
    if (!on) return [];
    return [
      ...d.messages.flatMap(({ by, at }) =>
        by.kind === "Agent" ? [{ on, agent: by.name, at }] : [],
      ),
      ...d.resolutions.flatMap(({ by, at }) =>
        by.kind === "Agent" ? [{ on, agent: by.name, at, closed: true as const }] : [],
      ),
    ];
  });

type Named = { kind: string; name?: string } | null | undefined;
const sameName = (a: Named, b: Named) =>
  !!a && !!b && a.kind === b.kind && fold(a.name ?? "") === fold(b.name ?? "");
/**
 * Whom a topic is put to: whoever it names, or else whoever has the issue. Nobody answers their own
 * question, so where they have it themselves it is for anyone. One that was the owner's stays that.
 */
export function putTo(d: Discussion, spot: Spot | undefined, moving = false): Discussion["to"] {
  if (d.to || !spot) return d.to;
  const since = (!moving && d.places.at(-1)?.at) || "9999";
  if (d.kind !== "update" && d.by.kind !== "Owner" && spot.owners(since)) return { kind: "Owner" };
  return sameName(spot.holder, d.by) ? null : spot.holder;
}
/**
 * Whether what was asked is over because nobody will do the work. One to the owner is only over
 * when they said so themselves, and one that was asked since then stands.
 */
export function overWith(d: Discussion, spot: Spot | undefined, moving = false) {
  if (!spot?.away) return false;
  const asked = d.resolutions.reduce(
    (last, { ended }) => (ended?.how === "reopened" && ended.at > last ? ended.at : last),
    d.at,
  );
  return asked < spot.away.at && (putTo(d, spot, moving)?.kind !== "Owner" || spot.away.owner);
}
/** Whether something was written on this issue since somebody has it, so it's news to them. */
export const isNews = (x: { at: string; on: string | null }, spot: Spot, { since }: Holder) =>
  x.at >= since && spot.has(x.on);
/**
 * Whether a question waits for the owner, also when that is only since they have the issue, or
 * would if it stood on `about`. No agent answers or closes it then, or takes it away from them.
 */
export function waitsForOwner(p: Project, d: Discussion, about = d.about) {
  const spot = spotOf(p, { about });
  const moving = about !== d.about;
  const open =
    d.kind !== "update" && d.state === "open" && !d.answered && !overWith(d, spot, moving);
  return open && putTo(d, spot, moving)?.kind === "Owner";
}

/**
 * The one issue that a text names, or undefined when it names none or several. Anything else in it
 * that looks like a key counts, whether there is such work or not. So the answer says nothing of
 * other projects (B150).
 */
export function onlyNamed(p: Project, text: string): Item | undefined {
  const mine = new Set(prefixesOf(p));
  const found = new Map<string, Item>();
  for (const name of namesIn(text)) {
    const key = typeof name !== "string";
    const id = !key ? name : mine.has(name.prefix) ? itemByNumber(p, name.number) : undefined;
    const item = id === undefined ? undefined : standsOn(p, id);
    if (item) found.set(item.id, item);
    else if (key) return undefined;
  }
  return found.size === 1 ? [...found.values()][0] : undefined;
}

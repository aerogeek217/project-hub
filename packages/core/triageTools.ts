import type { Project } from "../contracts";
import type { Item, TriageOutcome, WorkEvent } from "../contracts/work";
import { type Alike, alike } from "./alike";
import { imagesNamed, picturesOn } from "./images";
import { author, brief, withKey } from "./index";
import { itemKeys } from "./keys";
import { anyStandard, levelOf, type Standard } from "./levels";
import { setAside } from "./tiers";
import {
  type Answer,
  mergedInto,
  originOf,
  reportedBy,
  type There,
  trailOf,
  withAsker,
} from "./trail";
import {
  adviceOn,
  type Decided,
  decides,
  did,
  leftWhy,
  reportsDays,
  reportsLimit,
  type WaitsFor,
  whatBecame,
} from "./triage";
import { type Entry, entryOf, standingOf, type TriageReader } from "./triageSays";
import { workspace } from "./work";

/*
 * What the agents' tools give of triage (H37, B64, ADR 0063): what looks like something, what
 * became of what an agent reported, and what an answer came to. Names of work are its keys.
 */

const keyOf = (p: Project, id: string) => itemKeys(p).get(id) ?? id;

/** What the reply to `issue` or `idea` adds: who decides on it, and what is there already. */
export const filedSays = {
  waits:
    "This waits in triage, so don't start on it before it's accepted. queue tells you under reports what became of it.",
  /** For an idea, which the owner doesn't see before another agent has sorted it (B129). */
  sorted:
    "Another agent with full access sorts this before the owner sees it, so don't start on it. If a helper of yours suggested it, you can sort it yourself with triage and doneBy. queue tells you under reports what became of it.",
  /** The same for an agent with a key for the cloud (B105). */
  sortedKey:
    "Another agent sorts this before the owner sees it, so don't start on it. queue tells you under reports what became of it.",
  /** The same while no such agent is there. */
  unsorted:
    "No other agent with full access is there to sort this, so it waits and the owner isn't asked. Don't start on it. queue tells you under reports what became of it.",
  /** Goes after the words for a report that a coordinator sorts. */
  urgent:
    "If the owner should know of it now, as with a security problem, use triage with leave: true.",
  alike:
    "Look at alike first. If one of those is the same, use triage with drop on yours, and name it in note.",
} as const;
export function filed(
  p: Project,
  id: string,
  standard: Standard,
  there: There | undefined,
  client: string,
): {
  suggestion: "open";
  decides: WaitsFor;
  alike?: Alike[];
  says: string;
} {
  const { items } = workspace(p);
  const item = items.get(id);
  const like = alike(p, id);
  const who = (item && decides(p, item, items, standard, there)) ?? "owner";
  const idea = !!item && originOf(item) === "idea";
  const waits = idea
    ? filedSays[who === "nobody" ? "unsorted" : withKey(client) ? "sortedKey" : "sorted"]
    : [filedSays.waits, who === "coordinator" && filedSays.urgent].filter(Boolean).join(" ");
  return {
    suggestion: "open",
    decides: who,
    ...(like.length ? { alike: like } : {}),
    says: like.length ? `${filedSays.alike} ${waits}` : waits,
  };
}

/** An answer that stands, as whoever reported it and whoever reads the item get it. */
export function outcomeOf(p: Project, item: Item, answer: Answer) {
  const { outcome, under, by, at, revision, note, doneBy } = answer;
  // It may have become a requirement, which `standingOf` names as well.
  const into = item.into && standingOf(p, item, workspace(p).items, anyStandard, undefined)?.into;
  return {
    outcome: did[outcome],
    ...(into ? { into } : {}),
    ...(under ? { under: keyOf(p, under) } : {}),
    by: author(by),
    at,
    revision,
    ...(note ? brief(note) : {}),
    // That agent's word on who reported it, not Hub's.
    ...(doneBy ? { saysDoneBy: doneBy } : {}),
  };
}
/** How an entry stands, whole: with the answer that stands, once it has one. */
export function wholeEntry(p: Project, item: Item, { says: _says, ...entry }: Entry) {
  const answer = trailOf(p, item.id)?.answer;
  return { ...entry, ...(answer ? { answer: outcomeOf(p, item, answer) } : {}) };
}
/** Accepted work that was put away since was dropped, for whoever reported it. */
const latest = ({ answer, away }: Decided): Answer =>
  away ? { outcome: "drop", ...away } : answer;
const day = 86_400_000;
/**
 * What became of what an agent of this name reported in the last days, the newest first, so that
 * nobody has to look for it and the same isn't reported again.
 */
export function reportsOf(projects: readonly Project[], agent: string, now: number) {
  const since = now - reportsDays * day;
  return projects
    .flatMap((p) =>
      whatBecame(p, agent, since).map((one) => ({ p, id: one.id, answer: latest(one) })),
    )
    .sort((a, b) => b.answer.at.localeCompare(a.answer.at))
    .slice(0, reportsLimit)
    .flatMap(({ p, id, answer }) => {
      const item = workspace(p).items.get(id);
      if (!item) return [];
      const what = { id, key: keyOf(p, id), title: item.title };
      return [{ projectId: p.id, project: p.title, ...what, ...outcomeOf(p, item, answer) }];
    });
}

/**
 * What was merged into some work: whoever does or checks it sees all of its text. The note is the
 * word of whoever merged it, such as what of it isn't covered yet.
 */
const mergedLimit = 10;
export function alsoReported(p: Project, item: Item) {
  const all = mergedInto(item.id, workspace(p).items);
  if (!all.length) return {};
  const rows = all.slice(0, mergedLimit).map((one) => {
    const { by, answer } = trailOf(p, one.id) ?? {};
    return {
      id: one.id,
      key: keyOf(p, one.id),
      title: one.title,
      ...(one.description ? { description: one.description } : {}),
      by: by ? (by.agent ?? "Agent") : "Owner",
      ...(answer?.note ? { merged: { by: author(answer.by), ...brief(answer.note) } } : {}),
      ...imagesNamed(p, picturesOn(p, one.id)?.images),
    };
  });
  return {
    alsoReported: rows,
    ...(all.length > rows.length ? { moreReported: all.length - rows.length } : {}),
  };
}

/** The newest advice on an entry, and why it can no longer be done when that is so. */
export function adviceFor(p: Project, item: Item) {
  const advice = adviceOn(p, item, workspace(p).items);
  if (!advice) return {};
  const { outcome, into, under, left, by, at, revision, note, gone } = advice;
  return {
    advice: {
      ...(outcome ? { outcome } : {}),
      ...(into ? { into: keyOf(p, into.id) } : {}),
      ...(under ? { under: keyOf(p, under) } : {}),
      ...(left ? { left } : {}),
      by: author(by),
      at,
      revision,
      ...(note ? brief(note) : {}),
      ...(gone ? { gone } : {}),
    },
  };
}

type Triaged = NonNullable<Extract<WorkEvent, { item: Item }>["triage"]>;
/** What one history entry decided or advised, for a list of what happened. */
export function triagedIn(p: Project, work: WorkEvent) {
  const said: Triaged | undefined = "triage" in work ? work.triage : undefined;
  if (!said) return {};
  const { outcome, into, under, advice, left } = said;
  return {
    triage: {
      ...(outcome ? { outcome } : {}),
      ...(into?.type === "item" ? { into: keyOf(p, into.id) } : {}),
      ...(under ? { under: keyOf(p, under) } : {}),
      ...(advice ? { advice } : {}),
      ...(left ? { left } : {}),
    },
  };
}

/** What the reply to an accept says besides, since it moves the item as well. */
export const acceptedSays = "This is planned work now.";
/**
 * The stage of an item as a reply gives it. What was put away before anybody began is in To do as
 * the record has it, but nobody is going to do it, so a reply says nothing of that.
 */
export const stageSaid = (item: Item) =>
  setAside(item) && item.stage === "To do" ? {} : { stage: item.stage };
/** How the reply to an answer says that Hub kept it as advice. */
export const savedSays = {
  owner: "Saved as advice. The owner decides here.",
  coordinator: "Saved as advice. Another agent with full access sorts this first.",
  nobody:
    "Saved as advice. An agent with full access sorts this first, and no other one is there now.",
  /** In Hands-on, for one that could put it to the owner. */
  pass: "Saved as advice. The owner decides here, but isn't asked yet: pass leave: true if they should see this now.",
  left: "Left to the owner, with your note.",
  /** Goes after the reason, where a coordinator decides but not on this. */
  theirs: "Saved as advice, and left to the owner.",
} as const;
/**
 * What an agent's `triage` came to, from the entry it wrote, so that sent again it gets the same
 * reply. Why an answer is the owner's isn't kept, so it is worked out from what was there before.
 */
export function triageReply(
  p: Project,
  reader: TriageReader,
  standard: Standard,
):
  | { settled: true; outcome?: TriageOutcome; into?: string; under?: string; says?: string }
  | { advice: true; left?: true; says: string }
  | undefined {
  const last = p.history.at(-1);
  const work = last?.work;
  if (work?.type !== "triage" || !work.triage) return undefined;
  const { outcome, into, under, advice, left } = work.triage;
  if (!advice) {
    const next = outcome === "accept" && work.item.stage === "To do";
    return { settled: true, ...triagedIn(p, work).triage, ...(next ? { says: acceptedSays } : {}) };
  }
  const { items } = workspace(p);
  const item = items.get(work.item.id);
  const before = { ...p, revision: p.revision - 1, history: p.history.slice(0, -1) };
  const had = workspace(before).items;
  const was = had.get(work.item.id);
  const call = { outcome, into: into?.id, under };
  const level = was && levelOf(before, was, had, standard).level;
  const who = level && {
    agent: reader.agent,
    client: reader.client,
    level,
  };
  const withdraws =
    outcome === "drop" && work.doneBy === undefined && was && who && reportedBy(before, was, who);
  // Advice from one that settles none, or what the agent left itself, needs no reason from Hub.
  const why =
    was && (reader.full || withdraws)
      ? leftWhy(before, was, call, reader.agent, had, standard)
      : undefined;
  if (left) return { advice, left, says: why ? `${why} ${savedSays.theirs}` : savedSays.left };
  const waits = item && decides(p, item, items, standard, withAsker(reader.there, reader));
  // Where a coordinator settles nothing, it is the one that has to put it to the owner.
  const own = item && entryOf(p, item, items, standard, reader)?.own;
  const passes = reader.full && !own && waits === "coordinator";
  const says = savedSays[passes ? "pass" : (waits ?? "owner")];
  return { advice, says: why ? `${why} ${says}` : says };
}

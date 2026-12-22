import type { Project } from "../contracts";
import type { Item, TriageOutcome, WorkEvent } from "../contracts/work";
import { landed } from "./blockers";
import { type Author, isAgent, openOn, type Party, type Who } from "./requests";
import { agentMade, ownersReport, perProject, takenIn, waitsInTriage } from "./tiers";

/*
 * What the history says of the reports and ideas in a project (H37, B64, ADR 0063): who reported
 * one, what was advised and answered, and whether it is with the owner. An entry is a report or
 * an idea while it waits in triage. All of it is worked out and nothing is stored. Apart from
 * triage.ts, which has the rules, so that the rules on levels can use it without an import cycle.
 */

type Items = ReadonlyMap<string, Item>;
/** What was decided on an entry, by an agent or the owner, with whichever button or call. */
export type Answer = {
  outcome: Exclude<TriageOutcome, "back">;
  revision: number;
  at: string;
  by: Author;
  note?: string;
  /** The helper that reported it, on the word of the agent that answered. */
  doneBy?: string;
  into?: NonNullable<Item["into"]>;
  under?: string;
};
/** What an agent would do with an entry. It changes nothing. */
export type Advice = Omit<Answer, "outcome" | "doneBy"> & {
  /** None when the agent couldn't tell and left it to the owner. */
  outcome?: TriageOutcome;
  left?: true;
};
/** What the history says of an item that is or was in triage. */
export type Trail = {
  id: string;
  /** The agent that reported it. None when the owner did. */
  by?: Party;
  /** When it came into triage: first, or when it was last put back. */
  at: string;
  /** Where it waited, for putting it back. */
  from: Pick<Item, "lane" | "parent">;
  /** The answer that stands. None while it waits. */
  answer?: Answer;
  /** Since it came into triage or its text last changed, oldest first. */
  advice: readonly Advice[];
  /** Why it is with the owner for as long as it waits: an agent left it, or they put it back. */
  kept?: { why: "left" | "back"; by: Author; at: string };
  /** Whether anybody ever claimed it or took it out of To do. */
  begun: boolean;
  /** Whether the owner has written anything on it since the answer. */
  touched: boolean;
};

export const byAgent = ({ actor }: Author) => actor === "Agent";
const authorOf = ({ actor, agent, session }: Project["history"][number]): Author => ({
  actor,
  ...(agent ? { agent } : {}),
  ...(session ? { session } : {}),
});
/** An answer by what became of the item, so one given with `accept`, `dismiss` or a start counts too. */
function answerIn(work: Extract<WorkEvent, { item: Item }>): Answer["outcome"] {
  const { suggestion, into } = work.item;
  if (suggestion === "accepted" || into?.type === "requirement") return "accept";
  if (suggestion === "parked") return "park";
  return into ? "merge" : "drop";
}
/** The same for every item of a project that is or was in triage, by its ID. */
export const trails = perProject((p): ReadonlyMap<string, Trail> => {
  const made = agentMade(p);
  const filed = new Map<string, Party>();
  const last = new Map<string, Item>();
  const out = new Map<string, Trail>();
  for (const entry of p.history) {
    const { work, revision, at } = entry;
    if (!work || !("item" in work)) continue;
    const { item } = work;
    const had = last.get(item.id);
    last.set(item.id, item);
    // One from before schema 17 has no agent on its entry, only the one it names itself.
    if (work.type === "create" && made.has(item.id))
      filed.set(item.id, {
        agent: entry.agent ?? (item.creator?.kind === "Agent" ? item.creator.name : undefined),
        session: entry.session,
      });
    const known = out.get(item.id);
    // An idea of the owner's is parked from the start, and never waited.
    if (!known && !waitsInTriage(item) && item.suggestion !== "parked") continue;
    const by = authorOf(entry);
    const reporter = filed.get(item.id);
    const trail: Trail = known ?? {
      id: item.id,
      ...(reporter ? { by: reporter } : {}),
      at,
      from: { lane: item.lane, parent: item.parent },
      advice: [],
      begun: false,
      touched: false,
    };
    out.set(item.id, trail);
    if (item.stage !== "To do" || work.type === "claim") trail.begun = true;
    if (had && (had.title !== item.title || had.description !== item.description))
      trail.advice = [];
    const said = work.triage;
    const more = {
      revision,
      at,
      by,
      ...(work.note && said ? { note: work.note } : {}),
      ...(said?.under ? { under: said.under } : {}),
    };
    if (waitsInTriage(item)) {
      if (had && !waitsInTriage(had)) {
        // What an agent answered and the owner put back is theirs from then on.
        if (!byAgent(by) && trail.answer && byAgent(trail.answer.by))
          trail.kept = { why: "back", by, at };
        delete trail.answer;
        Object.assign(trail, { at, advice: [], touched: false });
      }
      if (said?.advice) {
        const { outcome, into, left } = said;
        const advice = { ...more, ...(outcome ? { outcome } : {}), ...(into ? { into } : {}) };
        trail.advice = [...trail.advice, { ...advice, ...(left ? { left } : {}) }];
        if (left) trail.kept ??= { why: "left", by, at };
      }
      continue;
    }
    // Planned work that is put away or brought back has had its answer.
    const settled = had && !waitsInTriage(had) && trail.answer?.outcome === "accept";
    if (settled || (had && had.suggestion === item.suggestion && !said)) {
      if (!byAgent(by)) trail.touched = true;
      continue;
    }
    if (had && waitsInTriage(had)) trail.from = { lane: had.lane, parent: had.parent };
    trail.answer = {
      outcome: answerIn(work),
      ...more,
      ...(work.doneBy && said ? { doneBy: work.doneBy } : {}),
      ...(item.into ? { into: item.into } : {}),
    };
    trail.touched = false;
  }
  return out;
});
/** What the history says of an item in triage, or undefined for one that never was there. */
export const trailOf = (p: Project, id: string) => trails(p).get(id);

/**
 * Whether an item is out of the plan because of triage: it waits there, or it was parked,
 * merged, dropped or made a requirement from there. Not planned work that was put away since.
 * `item` may be as a write would leave it.
 */
export function outOfPlan(p: Project, item: Item) {
  if (takenIn(item)) return false;
  if (item.suggestion !== "dismissed" || item.into?.type === "requirement") return true;
  const trail = trailOf(p, item.id);
  return !!trail && trail.answer?.outcome !== "accept";
}
/** Whether it was the owner who put an item away last, from triage or as planned work. */
export function ownersAway(p: Project, id: string) {
  let theirs = false;
  let had: Item["suggestion"];
  for (const { work, actor } of p.history) {
    if (!work || !("item" in work) || work.item.id !== id) continue;
    const { suggestion } = work.item;
    if (suggestion === "dismissed" && had !== suggestion) theirs = actor === "Owner";
    had = suggestion;
  }
  return theirs;
}
/** The nearest item at or above this one that is out of the plan, so that no agent works here. */
export function waitsAbove(p: Project, item: Item, items: Items) {
  const seen = new Set<string>();
  let at: Item | undefined = item;
  while (at && !seen.has(at.id)) {
    if (outOfPlan(p, at)) return at;
    seen.add(at.id);
    at = at.parent ? items.get(at.parent) : undefined;
  }
  return undefined;
}

/** Something an agent begins or adds, and what it is on or under that nobody has accepted. */
export type Untaken = { item: Item; at: Item; added: boolean };
/**
 * What an agent's write may not leave behind, or undefined: work it begins on something out of
 * the plan, or anything planned that it adds or moves under one. Like `unplanned` it looks at
 * every item and only at the result, so a claim, a review, an edit and a step are all the same
 * to it. What was in Doing or Review already can be finished, with its steps: no agent has got
 * anything there since B64.
 */
export function untaken(
  p: Project,
  { before, after }: Record<"before" | "after", Items>,
): Untaken | undefined {
  for (const item of after.values()) {
    const at = waitsAbove(p, item, after);
    const stage = at && before.get(at.id)?.stage;
    if (!at || stage === "Doing" || stage === "Review") continue;
    const was = before.get(item.id);
    const added = !waitsInTriage(item) && !(was && waitsAbove(p, was, before));
    const rested = !was || was.stage === "To do" || was.stage === "Done";
    const begins = rested && item.stage !== "To do" && item.stage !== was?.stage;
    if (added || begins) return { item, at, added };
  }
  return undefined;
}

/**
 * Whether something came in as a report or as an idea. An item from before B64 doesn't say, but
 * `issue` always started its text with the scope.
 */
export const originOf = ({ origin, description }: Item) =>
  origin ?? (description.startsWith("Scope\n") ? "report" : "idea");
/** Whether it is a bug the owner reported, in triage, planned since, or a priority from the start. */
export const ownersBug = (p: Project, item: Item) => ownersReport(item, agentMade(p));
/** Whether this agent reported an entry, told apart as for work it did (B63). */
export function reportedBy(p: Project, item: Item, who: Who) {
  const by = trailOf(p, item.id)?.by;
  return !!by && isAgent(item, by, who);
}
/** Everything that was merged into an item, also by way of something else, oldest first. */
export const mergedInto = (id: string, items: Items) =>
  [...items.values()].filter((i) => i.id !== id && i.into && landed(i.id, items) === id);
/**
 * What of the owner's keeps agents from putting an item away, in triage or once it is planned:
 * they reported it or accepted it, or a bug of theirs or anything they merged is in it.
 */
export function ownersIn(p: Project, item: Item, items: Items) {
  if (ownersBug(p, item)) return "reported" as const;
  const { answer } = trailOf(p, item.id) ?? {};
  if (answer?.outcome === "accept" && !byAgent(answer.by)) return "accepted" as const;
  const theirs = mergedInto(item.id, items).some((part) => {
    const merged = trailOf(p, part.id)?.answer;
    return ownersBug(p, part) || (!!merged && !byAgent(merged.by));
  });
  return theirs ? ("merged" as const) : undefined;
}

/**
 * Why an entry is with the owner, so that no agent settles it: an agent left it to them, they
 * put it back after an agent had answered it, or a question to them about it is open.
 */
export function withOwner(p: Project, item: Item) {
  const { kept } = trailOf(p, item.id) ?? {};
  if (kept) return { why: kept.why, by: kept.by };
  const asked = openOn(p, item).find((r) => r.kind === "decide");
  return asked ? { why: "asked" as const, by: asked.by } : undefined;
}

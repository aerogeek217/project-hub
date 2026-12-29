import type { Project } from "../contracts";
import type { SessionInfo } from "../contracts/clients";
import type { Item, TriageOutcome, WorkEvent } from "../contracts/work";
import { landed } from "./blockers";
import { holderSession, isNamed, tellingSession, withKey } from "./index";
import { uncut } from "./notes";
import { type Author, isAgent, openOn, type Who } from "./requests";
import { grantOf, type Party } from "./rounds";
import { agentMade, ownersReport, perProject, placedAsTask, takenIn, waitsInTriage } from "./tiers";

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
/** What the history says of an item that is or was in triage, or was parked. */
export type Trail = {
  id: string;
  /** The agent that reported it. None when the owner did. */
  by?: Party;
  /** When it came into triage: first, or when it was last put back. */
  at: string;
  /** What it was and where it waited, for putting it back: the owner can accept an idea as an epic (B129). */
  from: Pick<Item, "kind" | "kindId" | "lane" | "parent">;
  /** The answer that stands. None while it waits. */
  answer?: Answer;
  /** Since it came into triage or its text last changed, oldest first. */
  advice: readonly Advice[];
  /** Whether an agent ever answered it, also when the owner has answered it since. */
  answeredByAgent: boolean;
  /** Why it is with the owner for as long as it waits: an agent left it, or they put it back. */
  kept?: { why: "left" | "back"; by: Author; at: string };
  /** The agent that last put it to the owner, and its reason, while that is why they have it (B129). */
  passed?: { by: Author; at: string; why: string; revision: number };
  /** Whether anybody ever claimed it or took it out of To do. */
  begun: boolean;
  /**
   * Whether it was planned work when it was parked (B65). It isn't triage's to decide on then,
   * so it never goes back there, also once it is planned again.
   */
  wasPlanned: boolean;
  /** The answer that made an idea of it, for when that is dropped and put back (B65). */
  parked?: Answer;
  /**
   * What it was and where it stood when the owner answered an idea they had kept, for as long as
   * it isn't one (B132). Put back it is that again, and never waits in triage on the way.
   */
  idea?: Trail["from"];
  /** The lane the owner last gave it since it came here. An agent's choice of one isn't here. */
  lane?: Item["lane"];
  /** Whether the owner has written anything on it since the answer, taking back a later one included. */
  touched: boolean;
  /** Who put it away once it was planned, while that stands. */
  away?: Pick<Answer, "revision" | "at" | "by">;
};

export const byAgent = ({ actor }: Author) => actor === "Agent";
/** Whether Hub gave the answer that stands: it kept an idea as one when it was updated (B65). */
export const hubKept = (answer: Pick<Answer, "by"> | undefined) => answer?.by.actor === "Migration";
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
const placeOf = ({ kind, kindId, lane, parent }: Item): Trail["from"] => ({
  kind,
  ...(kindId ? { kindId } : {}),
  lane,
  parent,
});
/** The same for every item of a project that is or was in triage, by its ID. */
export const trails = perProject((p): ReadonlyMap<string, Trail> => {
  const made = agentMade(p);
  const filed = new Map<string, Party>();
  const last = new Map<string, Item>();
  const begun = new Set<string>();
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
    if (item.stage !== "To do" || work.type === "claim") begun.add(item.id);
    const known = out.get(item.id);
    // An idea of the owner's is parked from the start and never waited, and nor did planned
    // work they make an idea of (B65).
    if (!known && !waitsInTriage(item) && item.suggestion !== "parked") continue;
    const by = authorOf(entry);
    const reporter = filed.get(item.id);
    const trail: Trail = known ?? {
      id: item.id,
      ...(reporter ? { by: reporter } : {}),
      at,
      from: placeOf(item),
      advice: [],
      answeredByAgent: false,
      begun: false,
      wasPlanned: false,
      touched: false,
    };
    out.set(item.id, trail);
    trail.begun = begun.has(item.id);
    if (had && (had.title !== item.title || had.description !== item.description))
      trail.advice = [];
    const said = work.triage;
    if (known && had && !said && !byAgent(by) && had.lane !== item.lane) trail.lane = item.lane;
    const more = {
      revision,
      at,
      by,
      ...(work.note && said ? { note: uncut(work.note) } : {}),
      ...(said?.under ? { under: said.under } : {}),
    };
    if (waitsInTriage(item)) {
      if (had && !waitsInTriage(had)) {
        // What an agent ever answered and the owner puts back is theirs from then on, or the
        // agent could give the same answer again.
        if (!byAgent(by) && trail.answeredByAgent) {
          trail.kept = { why: "back", by, at };
          delete trail.passed;
        }
        delete trail.answer;
        delete trail.idea;
        Object.assign(trail, { at, advice: [], touched: false });
      }
      if (said?.advice) {
        const { outcome, into, left } = said;
        const advice = { ...more, ...(outcome ? { outcome } : {}), ...(into ? { into } : {}) };
        trail.advice = [...trail.advice, { ...advice, ...(left ? { left } : {}) }];
        if (left) {
          trail.kept ??= { why: "left", by, at };
          if (trail.kept.why === "left")
            trail.passed = { by, at, why: uncut(work.note) ?? "", revision };
        }
      }
      continue;
    }
    // Planned work that is put away or brought back has had its answer. Parked it is an idea
    // again, which is a new one (B65).
    const parks = !!had && takenIn(had) && item.suggestion === "parked";
    const again = said?.outcome === "back";
    // What goes back to being an idea is the one it was before it was planned (B132).
    if (parks && !again) trail.wasPlanned = true;
    const settled = had && !waitsInTriage(had) && !parks && trail.answer?.outcome === "accept";
    // The owner kept an idea of theirs once more (B153). Nothing was decided, so nobody hears of it.
    const longer =
      had?.suggestion === "parked" &&
      said?.outcome === "park" &&
      !byAgent(by) &&
      !!trail.answer &&
      !byAgent(trail.answer.by);
    if (settled || longer || (had && had.suggestion === item.suggestion && !said)) {
      if (!byAgent(by)) trail.touched = true;
      if (settled && takenIn(item)) delete trail.away;
      else if (settled && takenIn(had)) trail.away = { revision, at, by };
      continue;
    }
    if (had && waitsInTriage(had)) trail.from = placeOf(had);
    const answer: Answer = {
      outcome: answerIn(work),
      ...more,
      ...(work.doneBy && said ? { doneBy: work.doneBy } : {}),
      ...(item.into ? { into: item.into } : {}),
    };
    // Put back it is the idea it was, by whoever made it one.
    trail.answer = again ? (trail.parked ?? answer) : answer;
    // One that was dropped and is answered once more still was that idea.
    if (item.suggestion === "parked" || byAgent(by)) delete trail.idea;
    else if (had?.suggestion === "parked") trail.idea = placeOf(had);
    if (trail.answer.outcome === "park") trail.parked = trail.answer;
    trail.touched = again && !byAgent(by);
    if (byAgent(by)) trail.answeredByAgent = true;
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
/** What the owner has put away, from triage or as planned work, by who did that last. */
const away = perProject((p): ReadonlySet<string> => {
  const out = new Set<string>();
  const gone = new Set<string>();
  for (const { work, actor } of p.history) {
    if (!work || !("item" in work)) continue;
    const { id, suggestion } = work.item;
    if (suggestion !== "dismissed") {
      gone.delete(id);
      out.delete(id);
    } else if (!gone.has(id)) {
      gone.add(id);
      if (actor === "Owner") out.add(id);
    }
  }
  return out;
});
export const ownersAway = (p: Project, id: string) => away(p).has(id);
/**
 * The nearest item at or above this one that no agent works on or under: it is out of the plan,
 * or planned work that the owner put away. `item` may be as a write would leave it.
 */
export function waitsAbove(p: Project, item: Item, items: Items) {
  const seen = new Set<string>();
  let at: Item | undefined = item;
  while (at && !seen.has(at.id)) {
    if (outOfPlan(p, at) || (at.suggestion === "dismissed" && ownersAway(p, at.id))) return at;
    seen.add(at.id);
    at = at.parent ? items.get(at.parent) : undefined;
  }
  return undefined;
}

const begun = (i: Item | undefined) => i?.stage === "Doing" || i?.stage === "Review";
/**
 * Whether an item is an agent's own step for work that has begun, or a bug the owner found when
 * they checked that, by the nearest such work above it: whoever has that goes on with it, also
 * where nobody begins anything (B64). `was` has the items before a write, which can't begin that
 * work and add the step in one.
 */
export function forBegun(
  item: Item,
  { items, was = items, made }: { items: Items; was?: Items; made: (i: Item) => boolean },
) {
  const seen = new Set<string>();
  let at: Item | undefined = item;
  const partOf = (i: Item) => i.found !== undefined || (!i.ownerCheck && made(i));
  while (at && !seen.has(at.id) && placedAsTask(at, items) && partOf(at)) {
    seen.add(at.id);
    at = at.parent ? items.get(at.parent) : undefined;
    if (at && begun(was.get(at.id))) return true;
  }
  return false;
}

/** Something an agent begins or adds, and what it is on or under that nobody has accepted. */
export type Untaken = { item: Item; at: Item; added: boolean };
/**
 * What an agent's write may not leave behind, or undefined: work it begins on something out of
 * the plan, or anything planned that it adds, moves or brings back under one. Like `unplanned` it
 * looks at every item and only at the result, so a claim, a review, an edit and a step are all the
 * same to it. What was in Doing or Review already can be finished, with agents' own steps for it
 * and the bugs a failed check found in it, wherever it is: no agent has got anything there since
 * B64. What else is planned under it is no part of that. Nor does an agent take planned work out
 * from under one, by a move or back to triage, or it could begin on it there.
 */
export function untaken(
  p: Project,
  { before, after }: Record<"before" | "after", Items>,
): Untaken | undefined {
  // What is new in an agent's write is that agent's.
  const made = (i: Item) => !before.has(i.id) || agentMade(p).has(i.id);
  const over = ({ parent }: Item, items: Items) => {
    const above = parent ? items.get(parent) : undefined;
    return above && waitsAbove(p, above, items);
  };
  for (const item of after.values()) {
    const was = before.get(item.id);
    const left = was && !outOfPlan(p, was) ? over(was, before) : undefined;
    const moved = item.parent !== was?.parent && over(item, after)?.id !== left?.id;
    if (left && (moved || waitsInTriage(item))) return { item, at: left, added: false };
    const at = waitsAbove(p, item, after);
    if (!at || forBegun(item, { items: after, was: before, made })) continue;
    const there = !!was && (takenIn(was) || !takenIn(item)) && !!waitsAbove(p, was, before);
    const added = !waitsInTriage(item) && !there;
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
export function reportedBy(p: Project, item: Item, who: Omit<Who, "closer" | "kept">) {
  const by = trailOf(p, item.id)?.by;
  return !!by && isAgent(item, by, who);
}
/**
 * Whether two entries are one agent's, by name, and by session where both are known. With a key for
 * the cloud either is enough: all of its sessions are one agent, and one on a computer can have an
 * access there under another name (B105). An entry doesn't say that it came with a key, so this is
 * known of whoever asks and not yet of the author.
 */
export const sameAgent = (a: Party | undefined, b: Party) => {
  const named = isNamed(a?.agent, b);
  const session = !!a?.session && a.session === b.session;
  if (withKey(b.grant ?? "")) return named || session;
  return named && (session || !a?.session || !b.session);
};
/** An agent that asks something, as `sameAgent` tells it apart: its name, and what its client says. */
export const askerOf = ({ agent, client }: Pick<Who, "agent" | "client">): Party => ({
  agent,
  grant: grantOf(client),
  session: holderSession(client),
});
/**
 * An agent with full access that Hub has heard from in the last hours, by the name of its grant,
 * with the sessions it heard. None of those when no call named one. `key` is the client of one with
 * a key for the cloud, all of whose sessions are one agent (B105).
 */
export type Present = { name: string; sessions: readonly string[]; key?: string };
/**
 * Why an agent that has access isn't there: Hub hasn't heard from it for hours, since that moment
 * in milliseconds, or what it has is for one project, which finishes and sorts nothing (B89).
 */
export type Away = { since: number } | { limited: true };
/**
 * All agents with access, those that are there and those that aren't, which only words may go by.
 * One that isn't in it at all isn't connected. Undefined where nobody has said yet who is there.
 */
export type There = readonly (
  | Present
  /** `writes` is the one project that a limited access may write in, if it may (B182). */
  | ({ name: string } & Away & { writes?: string; key?: string })
)[];
/** Those of them that are there. */
export const presentIn = (there: There | undefined): readonly Present[] =>
  (there ?? []).flatMap((one) => ("sessions" in one ? [one] : []));
/** The same for each, by the grants that are open. */
export const thereIn = (
  grants: readonly Pick<SessionInfo, "name" | "scope" | "heard" | "last" | "started">[],
): There =>
  grants.map(({ name, scope, heard, last, started }) => {
    if (scope) return { name, limited: true, ...(scope.write ? { writes: scope.projectId } : {}) };
    return heard ? { name, sessions: heard } : { name, since: last ?? started };
  });
/** Why an agent of this name isn't there, for the words. Undefined for one that has no access. */
export function awayOf(there: There | undefined, name: string): Away | undefined {
  const all = (there ?? []).filter((one) => one.name === name);
  const times = all.flatMap((one) => ("since" in one ? [one.since] : []));
  if (times.length) return { since: Math.max(...times) };
  return all.some((one) => "limited" in one) ? { limited: true } : undefined;
}
/** The same with the agent that asks, which is there itself when it has full access. */
export function withAsker(
  there: There | undefined,
  { agent, client, full }: Pick<Who, "agent" | "client"> & { full: boolean },
): There | undefined {
  const session = tellingSession(client);
  const asks: Present = withKey(client)
    ? { name: agent, sessions: [], key: client }
    : { name: agent, sessions: session ? [session] : [] };
  return full ? [...(there ?? []), asks] : there;
}
/**
 * Whether anyone who is there could sort what someone reported or suggested: under another name,
 * or under the same one from another session. Without a known session the name decides (B129).
 */
export const someoneSorts = (by: Party | undefined, there: There | undefined) =>
  presentIn(there).some(({ name: agent, sessions, key }) =>
    sessions.length
      ? sessions.some((session) => !sameAgent(by, { agent, session }))
      : !sameAgent(by, key === undefined ? { agent } : askerOf({ agent, client: key })),
  );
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
 * put it back after an agent had answered it, or a question to them about it is open. A question
 * from the author of an idea is one like any other, but puts no idea before them (B129).
 */
export function withOwner(p: Project, item: Item) {
  const { kept, by } = trailOf(p, item.id) ?? {};
  if (kept) return { why: kept.why, by: kept.by };
  const own = (r: { by: Party }) => originOf(item) === "idea" && sameAgent(by, r.by);
  const asked = openOn(p, item).find((r) => r.kind === "decide" && !own(r));
  return asked ? { why: "asked" as const, by: asked.by } : undefined;
}

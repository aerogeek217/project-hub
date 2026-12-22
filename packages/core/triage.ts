import type { Project } from "../contracts";
import type { Item, ReviewLevel, ReviewSetting, WorkCommand, WorkEvent } from "../contracts/work";
import { landed } from "./blockers";
import { itemKeys } from "./keys";
import { levelOf, partDelegated, stricter } from "./levels";
import {
  type Author,
  helperNameWrong,
  isAgent,
  openOn,
  type Party,
  quoted,
  type Who,
} from "./requests";
import { agentMade, agentTasks, perProject } from "./tiers";

/*
 * Triage (H37, B64, ADR 0063). An entry is a report or an idea while it waits: an item whose
 * suggestion is open. Everything here is worked out from the history and nothing is stored: who
 * reported it, what was advised and answered, whether it is with the owner, and what an agent's
 * answer comes to. work.ts applies it.
 */

type Items = ReadonlyMap<string, Item>;
/** What an agent or the owner sends about one item. */
export type TriageCall = Omit<Extract<WorkCommand["action"], { type: "triage" }>, "type" | "id">;
type Outcome = NonNullable<TriageCall["outcome"]>;
/** What was decided on an entry, by an agent or the owner, with whichever button or call. */
export type Answer = {
  outcome: Exclude<Outcome, "back">;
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
  outcome?: Outcome;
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

const waits = (item: Item) => item.suggestion === "open";
const planned = (item: Item) => item.suggestion === undefined || item.suggestion === "accepted";
const byAgent = ({ actor }: Author) => actor === "Agent";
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
const trails = perProject((p): ReadonlyMap<string, Trail> => {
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
    if (!known && !waits(item) && item.suggestion !== "parked") continue;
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
    if (waits(item)) {
      if (had && !waits(had)) {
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
    const settled = had && !waits(had) && trail.answer?.outcome === "accept";
    if (settled || (had && had.suggestion === item.suggestion && !said)) {
      if (!byAgent(by)) trail.touched = true;
      continue;
    }
    if (had && waits(had)) trail.from = { lane: had.lane, parent: had.parent };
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
 * merged or dropped from there. Not planned work that was put away since.
 */
export function outOfPlan(p: Project, item: Item) {
  if (planned(item)) return false;
  const trail = trailOf(p, item.id);
  return !!trail && trail.answer?.outcome !== "accept";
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

/**
 * Whether something came in as a report or as an idea. An item from before B64 doesn't say, but
 * `issue` always started its text with the scope.
 */
export const originOf = ({ origin, description }: Item) =>
  origin ?? (description.startsWith("Scope\n") ? "report" : "idea");
/** Whether it is a bug the owner reported, in triage, planned since, or a priority from the start. */
export const ownersBug = (p: Project, item: Item) =>
  item.origin === "report" && !agentMade(p).has(item.id);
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
/** Whether agents settle such an entry at a level: the owner's bug anywhere but in Hands-on, an agent's in Delegated. */
const settledAt = (bug: boolean, level: ReviewLevel) =>
  bug ? level !== "hands-on" : level === "delegated";
/**
 * Whom an entry waits for. `connected` is `coordinator` of `Judged`: whether an agent with full
 * access is there to decide. Without one it is the owner, which hides nothing.
 */
export function decides(
  p: Project,
  item: Item,
  items: Items,
  standard: ReviewSetting | undefined,
  connected: boolean | undefined,
): "owner" | "coordinator" | undefined {
  if (!waits(item)) return undefined;
  const bug = ownersBug(p, item);
  if (!connected || withOwner(p, item) || (!bug && !trailOf(p, item.id)?.by)) return "owner";
  return settledAt(bug, levelOf(p, item, items, standard).level) ? "coordinator" : "owner";
}

/**
 * The planned work that would wait for something put away once this item is, or, when it is
 * merged into other work, for itself: that work waits for it already. The oldest first.
 */
export function stranded(item: Item, items: Items, into?: string) {
  if (item.stage === "Done") return [];
  const needs = (i: Item) => i.dependencies.map((id) => landed(id, items));
  const waiting = [...items.values()].filter(
    (i) => planned(i) && i.stage !== "Done" && needs(i).includes(item.id),
  );
  if (into === undefined) return waiting;
  const seen = new Set<string>();
  const open = [landed(into, items)];
  while (open.length) {
    const id = open.pop() as string;
    const at = items.get(id);
    if (seen.has(id) || !at || at.stage === "Done") continue;
    seen.add(id);
    open.push(...needs(at));
  }
  return waiting.filter((i) => seen.has(i.id));
}

/** How many entries under one agent's name can wait in a project at once. */
export const triageLimit = 50;
/** Whether an agent has as many entries waiting as it can have, by name, whichever session. */
export const tooMany = (p: Project, agent: string, items: Items) =>
  [...trails(p).values()].filter((t) => {
    const item = items.get(t.id);
    return t.by?.agent === agent && !!item && waits(item);
  }).length >= triageLimit;

/** Why something about triage can't be, or whose it is, in plain words. */
export const triageWords = {
  outcome: "Say in outcome what should happen: accept, merge, park or drop. Back undoes that.",
  into: "Say in into which work already covers this.",
  intoOnly: "into goes with merge and with nothing else.",
  underOnly: "under goes with accept and with nothing else.",
  leaveBack: "leave is for something that waits in triage. Leave it out to put this back.",
  note: "Say why in note. The owner and whoever reported it will read it.",
  mine: "This is yours to answer, so leave out leave and doneBy.",
  never: "This was never in triage.",
  waiting: "This is in triage already.",
  planned: "This is planned work, so there is nothing to decide in triage.",
  putAway: "This was planned work when it was put away, so it doesn't go back to triage.",
  started: "Somebody has started this, so it can't go back to triage.",
  instead:
    "Use triage for this, and say why in note: accept, merge, park or drop. Drop also takes back what you reported.",
  back: "This was put away from triage, so it only goes back there. Use triage with back.",
  limit: `${triageLimit} of your reports already wait here. Withdraw what isn't needed any more before you report another.`,
  work: "This is still in triage, so nobody works on it yet. Wait until it's accepted.",
  gone: "This was put away from triage, so nobody works on it.",
  own: "This was reported from your session. If a helper reported it, pass its name as doneBy and say in note what you checked. If you reported it yourself, leave it to another agent, or to the owner with leave: true.",
  ownByName:
    "This was reported under your name. Leave it to another agent, or to the owner with leave: true.",
  helperPlace:
    "Hub takes your word for who reported something only where agents decide on each other's reports. Leave doneBy out.",
  helperKnown: "Hub already has who reported this, and it wasn't your session. Leave doneBy out.",
  helperSelf: "doneBy names the helper that reported this, not you.",
  helperTaken:
    "Give the helper a name that nobody could take for the owner, for Hub, for a coordinator or for you.",
  helperLeave:
    "doneBy goes with an answer of yours. Leave it out when you leave this to the owner.",
  ownersBack: "Only the owner puts this back in triage.",
  fullBack: "Only the owner or an agent with full access puts this back in triage.",
  ownBack:
    "This was reported from your session, so another agent or the owner puts it back. If a helper reported it, pass its name as doneBy.",
  holdsBack: "Other work is in this or under it, so only the owner puts it back in triage.",
  ownersAnswer: "The owner decided on this or has written on it since, so only they change it.",
  text: "Only the agent that reported this changes its text while it waits. Add what you know with comment.",
  textAway:
    "This was put away from triage, so its text stays as it was. Add what you know with comment.",
  textTheirs: "The owner has this now, so its text stays as it is. Add what you know with comment.",
  claimed: "Somebody is working on this. Take it over first, or wait until they are done.",
} as const;
/** Why an answer is the owner's to give, so that Hub keeps it as advice and leaves the entry to them. */
export const ownersWords = {
  idea: "The owner decides whether an idea is worth building.",
  done: "This is linked to a requirement and already done, so only the owner accepts it.",
  looser: "The owner checks less there than where this is, so only they put it there.",
  place: "The owner decides there, so only they put this there.",
  begun: "Somebody has begun on this, so only the owner puts it away.",
  marked: "The owner wants to check this themselves, so only they put it away.",
  under: "There is other work under this, so only the owner puts it away.",
  reported: "The owner reported this, so only they put it away.",
  accepted: "The owner accepted this, so only they put it away.",
  merged: "Something the owner reported or merged is in this, so only they put it away.",
  holds: "Something was merged into this, so only the owner puts it away.",
} as const;
const keyOf = (p: Project, id: string) => itemKeys(p).get(id) ?? id.slice(0, 8);
/** Work that would be left waiting, as a reason why only the owner puts something away. */
export function strandedWords(p: Project, left: readonly Item[]) {
  const [first, ...rest] = left.map((i) => keyOf(p, i.id));
  const who = rest.length ? `${first} and ${rest.length} more wait` : `${first} waits`;
  return `${who} for this, and couldn't go on.`;
}

/** Why an entry can't go under or into some work, whoever asks, or undefined. */
function targetWrong(
  p: Project,
  item: Item,
  call: Pick<TriageCall, "into" | "under">,
  items: Items,
) {
  const id = call.into ?? call.under;
  if (id === undefined) return undefined;
  const on = items.get(id);
  if (!on) return "That work isn't in this project.";
  const key = keyOf(p, id);
  if (id === item.id) return "Name other work than this.";
  const merges = call.into !== undefined;
  const kinds = merges ? ["Issue", "Subtask"] : ["Epic", "Issue", "Subtask"];
  if (!kinds.includes(on.kind))
    return `${key} is ${on.kind === "Epic" ? "an epic" : "a milestone"}, so nothing goes ${merges ? "into" : "under"} it here. Name an issue or a subtask${merges ? "" : ", or an epic"}.`;
  if (agentTasks(p).has(id)) return `${key} is an agent's own step. Name the work above it.`;
  if (waits(on)) return merges ? undefined : `${key} is still in triage itself. Name planned work.`;
  if (!planned(on)) return `${key} was put away. Name other work, or accept this.`;
  if (on.stage === "Done") return `${key} is done. Name other work, or accept this.`;
  if (!merges && on.stage === "Review")
    return `${key} is in review, so nothing new goes under it. Name other work, or try again later.`;
  if (!merges && within(on, item.id, items)) return `${key} is under this itself. Name other work.`;
  return undefined;
}
/** Whether an item is somewhere under another. */
function within(item: Item, above: string, items: Items) {
  const seen = new Set<string>();
  let at: Item | undefined = item;
  while (at?.parent && !seen.has(at.id)) {
    if (at.parent === above) return true;
    seen.add(at.id);
    at = items.get(at.parent);
  }
  return false;
}
/** What of a call doesn't go together, whoever sends it, or undefined. */
function callWrong({ outcome, into, under, leave }: TriageCall) {
  if (!outcome && !leave) return triageWords.outcome;
  if (outcome === "back" && leave) return triageWords.leaveBack;
  if (outcome === "merge" && into === undefined) return triageWords.into;
  if (outcome !== "merge" && into !== undefined) return triageWords.intoOnly;
  if (outcome !== "accept" && under !== undefined) return triageWords.underOnly;
  return undefined;
}
const did = { accept: "accepted", merge: "merged", park: "parked", drop: "dropped" } as const;
/** Why there is nothing to decide on an item that doesn't wait in triage. */
export function answeredWords(p: Project, item: Item) {
  const { answer } = trailOf(p, item.id) ?? {};
  if (!answer) return triageWords.planned;
  const { by, outcome, into } = answer;
  const where = outcome === "merge" && into ? ` into ${keyOf(p, into.id)}` : "";
  return `${by.agent ?? "The owner"} has already ${did[outcome]} this${where}, so there is nothing left to decide.`;
}

/** What an agent's call comes to. `why` is for its reply, and with `left` says why it is the owner's. */
export type Verdict =
  | { does: "settle" }
  | { does: "advise"; left?: true; why?: string }
  | { does: "refuse"; reason: "invalid" | "forbidden"; why: string };
/** The agent that asks. `full` is whether it has full access: left out where nobody knows, it is no. */
export type Asker = { agent: string; client: string; full: boolean };
const invalid = (why: string): Verdict => ({ does: "refuse", reason: "invalid", why });
const forbidden = (why: string): Verdict => ({ does: "refuse", reason: "forbidden", why });
/** Why an agent can't say that a helper of its own reported this, or undefined. */
function helperRefused(helper: string, agent: string, own: boolean, level: ReviewLevel) {
  if (level !== "delegated") return triageWords.helperPlace;
  if (!own) return triageWords.helperKnown;
  const wrong = helperNameWrong(helper, agent);
  return wrong && triageWords[wrong === "self" ? "helperSelf" : "helperTaken"];
}
/**
 * What an agent's call about an entry comes to. It settles the entry where agents decide on it
 * and the answer is theirs to give. Where the owner decides it is advice, and so it is where a
 * coordinator would decide but only the owner can give this answer: then the entry is left to
 * them as well. Refused is only what can't be done at all, or not by this agent.
 */
export function agentTriage(
  p: Project,
  item: Item,
  call: TriageCall,
  asker: Asker,
  items: Items,
  standard: ReviewSetting | undefined,
): Verdict {
  const wrong = callWrong(call);
  if (wrong) return invalid(wrong);
  if (call.note === undefined) return invalid(triageWords.note);
  const level = (i: Item) => levelOf(p, i, items, standard).level;
  const here = level(item);
  const { agent, client, full } = asker;
  const own = reportedBy(p, item, {
    agent,
    client,
    level: here,
    shared: partDelegated(p, standard),
  });
  const { outcome, doneBy } = call;
  if (doneBy !== undefined) {
    if (call.leave) return invalid(triageWords.helperLeave);
    const refused = helperRefused(doneBy, agent, own, here);
    if (refused) return invalid(refused);
  }
  const ownWords = here === "delegated" ? triageWords.own : triageWords.ownByName;
  if (outcome === "back") {
    const cannot = backWrong(p, item, items);
    if (cannot) return invalid(cannot);
    const trail = trailOf(p, item.id);
    const there = level({ ...item, parent: trail?.from.parent ?? null });
    if (here !== "delegated" || there !== "delegated") return forbidden(triageWords.ownersBack);
    if (!full) return forbidden(triageWords.fullBack);
    if (!trail?.answer || !byAgent(trail.answer.by) || trail.touched)
      return forbidden(triageWords.ownersAnswer);
    if (item.cites || item.ownerCheck) return forbidden(triageWords.ownersBack);
    if (mergedInto(item.id, items).length || hasBelow(item, items))
      return forbidden(triageWords.holdsBack);
    return own && doneBy === undefined ? forbidden(triageWords.ownBack) : { does: "settle" };
  }
  if (!waits(item)) return invalid(answeredWords(p, item));
  const target = targetWrong(p, item, call, items);
  if (target) return invalid(target);
  if (call.leave) return { does: "advise", left: true };
  const bug = ownersBug(p, item);
  const withdraws = outcome === "drop" && own && doneBy === undefined;
  const reporter = trailOf(p, item.id)?.by;
  const theirs =
    here === "hands-on" ||
    !!withOwner(p, item) ||
    (!withdraws && (!full || (!bug && !reporter) || !settledAt(bug, here)));
  if (theirs) return { does: "advise" };
  if (own && doneBy === undefined && !withdraws) return forbidden(ownWords);
  const into = call.into === undefined ? undefined : items.get(call.into);
  if (into && waits(into))
    return invalid(
      `${keyOf(p, into.id)} is in triage itself. Accept one of the two, then merge the other into it.`,
    );
  if (into?.stage === "Review")
    return invalid(
      `${keyOf(p, into.id)} is in review, so nothing can be merged into it now. Accept this, or try again later.`,
    );
  const why = ownersAnswer(p, item, call, items, here, level);
  return why ? { does: "advise", left: true, why } : { does: "settle" };
}
/** Whether anything that wasn't put away is directly under an item. */
const hasBelow = ({ id }: Item, items: Items) =>
  [...items.values()].some((i) => i.parent === id && i.suggestion !== "dismissed");
/** Why an answer a coordinator gives is the owner's to give, or undefined when it isn't. */
function ownersAnswer(
  p: Project,
  item: Item,
  { outcome, into, under }: TriageCall,
  items: Items,
  here: ReviewLevel,
  level: (item: Item) => ReviewLevel,
) {
  const bug = ownersBug(p, item);
  const target = into === undefined ? undefined : items.get(into);
  const there = under === undefined ? target && level(target) : level({ ...item, parent: under });
  if (outcome === "accept") {
    if (!bug && originOf(item) === "idea") return ownersWords.idea;
    if (item.cites && item.stage === "Done") return ownersWords.done;
  }
  if (there && stricter(here, there) !== there) return ownersWords.looser;
  if (there && !settledAt(bug, there)) return ownersWords.place;
  if (outcome === "accept") return undefined;
  // Whatever keeps work from being put away needs one of these three: a check or a concern on
  // it came with work on it, and one that a step under it reported with that step.
  if (item.ownerCheck) return ownersWords.marked;
  if (trailOf(p, item.id)?.begun) return ownersWords.begun;
  if (hasBelow(item, items)) return ownersWords.under;
  // A merge takes along what is in it. Else somebody else's report would go with this one.
  if (outcome !== "merge") {
    if (bug) return ownersWords.reported;
    if (mergedInto(item.id, items).length) return ownersWords.holds;
  }
  const left = stranded(item, items, into);
  return left.length ? strandedWords(p, left) : undefined;
}
/** Why an item can't go back to triage, whoever asks, or undefined. */
function backWrong(p: Project, item: Item, items: Items) {
  const trail = trailOf(p, item.id);
  if (!trail) return triageWords.never;
  if (waits(item)) return triageWords.waiting;
  if (trail.answer?.outcome !== "accept") return undefined;
  if (item.into?.type !== "requirement" && !planned(item)) return triageWords.putAway;
  const begun = [...items.values()].some((i) => i.stage !== "To do" && within(i, item.id, items));
  return trail.begun || begun ? triageWords.started : undefined;
}
/**
 * Why the owner can't answer an entry like this, or undefined. They can at any stage, and also
 * for one that was parked or put away from triage. Only a live claim stops them. What an answer
 * would leave waiting is for the window to say (`stranded`), and never stops them.
 */
export function ownerTriage(
  p: Project,
  item: Item,
  call: TriageCall,
  items: Items,
  now: Date,
): { reason: "invalid" | "claimed"; why: string } | undefined {
  const no = (why: string | undefined) => (why ? { reason: "invalid" as const, why } : undefined);
  if (call.leave || call.doneBy !== undefined) return no(triageWords.mine);
  const wrong =
    callWrong(call) ??
    (call.outcome === "back"
      ? backWrong(p, item, items)
      : outOfPlan(p, item)
        ? targetWrong(p, item, call, items)
        : answeredWords(p, item));
  if (wrong) return no(wrong);
  const claimed = item.lease && Date.parse(item.lease.until) > now.getTime();
  return claimed ? { reason: "claimed", why: triageWords.claimed } : undefined;
}

/** An item as an answer leaves it. Only for a call that `agentTriage` settles or `ownerTriage` allows. */
export function answered(p: Project, item: Item, { outcome, into, under }: TriageCall): Item {
  const { into: _was, ...rest } = item;
  if (outcome === "accept")
    return {
      ...rest,
      suggestion: "accepted",
      ...(item.stage === "To do" ? { lane: "Next" } : {}),
      ...(under === undefined ? {} : { parent: under }),
    };
  // Nobody works on what is put away or waits. What was finished stays that.
  const still: Item = { ...rest, lease: null };
  if (item.stage === "Doing" || item.stage === "Review") {
    still.stage = "To do";
    delete still.stageId;
  }
  if (outcome === "back") return { ...still, ...trailOf(p, item.id)?.from, suggestion: "open" };
  if (outcome === "park") return { ...still, suggestion: "parked", lane: "Later" };
  return {
    ...still,
    suggestion: "dismissed",
    ...(into === undefined ? {} : { into: { type: "item", id: into } }),
  };
}
/** What the history entry says of a call: what was decided, or what an agent would do. */
export function recorded(
  { outcome, into, under }: TriageCall,
  advised?: { left?: true },
): NonNullable<Extract<WorkEvent, { item: Item }>["triage"]> {
  return {
    ...(outcome ? { outcome } : {}),
    ...(into === undefined ? {} : { into: { type: "item", id: into } }),
    ...(under === undefined ? {} : { under }),
    ...(advised ? { advice: true, ...(advised.left ? { left: true } : {}) } : {}),
  };
}

/** Why an agent can't change the text of an item, or undefined for planned work, which has rules of its own. */
export function textWrong(p: Project, item: Item, who: Who) {
  if (!outOfPlan(p, item)) return undefined;
  if (!waits(item)) return triageWords.textAway;
  if (withOwner(p, item)) return triageWords.textTheirs;
  return reportedBy(p, item, who) ? undefined : triageWords.text;
}

/**
 * The newest advice on an entry, or undefined. `gone` is why it can't be done any more, as when
 * the work it would go into is done by now.
 */
export function adviceOn(
  p: Project,
  item: Item,
  items: Items,
): (Advice & { gone?: string }) | undefined {
  const advice = waits(item) ? trailOf(p, item.id)?.advice.at(-1) : undefined;
  if (!advice) return undefined;
  const { into, under } = advice;
  const call = { ...(into ? { into: into.id } : {}), ...(under ? { under } : {}) };
  const gone = targetWrong(p, item, call, items);
  return { ...advice, ...(gone ? { gone } : {}) };
}
/** An answer that stands, with the item it is on. */
export type Decided = { id: string; answer: Answer; withdrew?: true };
/** The answers agents gave since a time that still stand, newest first, for the owner to look over. */
export function decidedByAgents(p: Project, since: number): Decided[] {
  return standing(p, since).filter(({ answer }) => byAgent(answer.by));
}
/** How many of an agent's reports it is told about at once, and for how long after the answer. */
export const reportsLimit = 10;
export const reportsDays = 7;
/**
 * What became of the reports under an agent's name since a time, newest first, but for those it
 * withdrew. By name and not by session, since whoever comes back later has to know as well.
 */
export function whatBecame(p: Project, agent: string, since: number): Decided[] {
  return standing(p, since)
    .filter(({ id, withdrew }) => !withdrew && trailOf(p, id)?.by?.agent === agent)
    .slice(0, reportsLimit);
}
function standing(p: Project, since: number): Decided[] {
  const out: Decided[] = [];
  for (const { id, answer, by } of trails(p).values()) {
    if (!answer || Date.parse(answer.at) < since) continue;
    // Its own, by name and by session where both are known. Else it reads as dropped, which it was.
    const one = answer.by;
    const same = !!by?.agent && by.agent === one.agent;
    const mine = same && (!by.session || !one.session || by.session === one.session);
    const withdrew = answer.outcome === "drop" && mine && answer.doneBy === undefined;
    out.push({ id, answer, ...(withdrew ? { withdrew: true } : {}) });
  }
  return out.sort((a, b) => b.answer.revision - a.answer.revision);
}
/** Who reported something, on the word of the agent that answered it, so never as Hub's own. */
export const reportedByWords = (doneBy: string | undefined) =>
  doneBy === undefined ? "" : `It says ${quoted(doneBy)} reported it.`;

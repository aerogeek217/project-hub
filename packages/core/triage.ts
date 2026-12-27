import type { Project } from "../contracts";
import type { Item, ReviewLevel, WorkCommand, WorkEvent } from "../contracts/work";
import { landed } from "./blockers";
import { withKey } from "./index";
import { itemKeys } from "./keys";
import { levelOf, levelWords, type Standard, type Standing, stricter } from "./levels";
import { helperNameWrong, quoted, type Who } from "./requests";
import { agentTasks, takenIn, waitsInTriage } from "./tiers";
import {
  type Advice,
  type Answer,
  askerOf,
  byAgent,
  hubKept,
  mergedInto,
  originOf,
  outOfPlan,
  ownersBug,
  reportedBy,
  sameAgent,
  someoneSorts,
  type There,
  type Trail,
  trailOf,
  trails,
  type Untaken,
  waitsAbove,
  withOwner,
} from "./trail";

/*
 * The rules of triage (H37, B64, ADR 0063): whom an entry waits for, what an agent's answer to
 * it comes to, and what the owner can do. trail.ts says what the history has of an entry, and
 * work.ts writes what is decided here.
 */

type Items = ReadonlyMap<string, Item>;
/** What an agent or the owner sends about one item. */
export type TriageCall = Omit<Extract<WorkCommand["action"], { type: "triage" }>, "type" | "id">;

/**
 * Whether a coordinator settles such an entry with this answer at a level. In Hands-on it settles
 * none. In Checkpoints it takes an agent's report or idea off the owner's hands, but accepts only
 * the owner's own bugs (B129).
 */
const settledAt = (bug: boolean, outcome: TriageCall["outcome"], level: ReviewLevel) =>
  level === "delegated" || (level === "checkpoints" && (bug || outcome !== "accept"));
/** Whom an entry waits for. The owner can answer any of them, whoever it waits for. */
export type WaitsFor = "owner" | "coordinator" | "nobody";
/**
 * Whom an entry waits for, asked here and nowhere else. `there` is who with full access Hub has
 * heard from. What an agent reports or suggests waits for one of those first, at every level,
 * until it is put to the owner (B129, W23), but only where one is there that isn't its author.
 * Else a report is the owner's, since it may be a real fault, and an idea waits for nobody yet.
 */
export function decides(
  p: Project,
  item: Item,
  items: Items,
  standard: Standard,
  there: There | undefined,
): WaitsFor | undefined {
  if (!waitsInTriage(item)) return undefined;
  const bug = ownersBug(p, item);
  const by = trailOf(p, item.id)?.by;
  if (withOwner(p, item) || (!bug && !by)) return "owner";
  if (!someoneSorts(by, there)) return !bug && originOf(item) === "idea" ? "nobody" : "owner";
  const owners = bug && levelOf(p, item, items, standard).level === "hands-on";
  return owners ? "owner" : "coordinator";
}

/**
 * The planned work that would wait for something put away once this item is, or, when it is
 * merged into other work, for itself: that work waits for it already, by way of something else.
 * Work that waits for what is merged into it just has that to do as well. Then entries count too,
 * also parked and dropped ones, since they can be planned later and nobody asks again. The oldest
 * first.
 */
export function stranded(item: Item, items: Items, into?: string) {
  if (item.stage === "Done") return [];
  const needs = (i: Item) => i.dependencies.map((id) => landed(id, items));
  const waiting = [...items.values()].filter(
    (i) => (into !== undefined || takenIn(i)) && i.stage !== "Done" && needs(i).includes(item.id),
  );
  if (into === undefined) return waiting;
  const seen = new Set<string>();
  const target = landed(into, items);
  const open = [target];
  while (open.length) {
    const id = open.pop() as string;
    const at = items.get(id);
    if (seen.has(id) || !at || at.stage === "Done") continue;
    seen.add(id);
    open.push(...needs(at));
  }
  return waiting.filter((i) => seen.has(i.id) && i.id !== target);
}

/** How many reports under one agent's name can wait in a project at once. */
export const triageLimit = 50;
/** The same for its ideas, which never take the place of a report (B129). */
export const ideasLimit = 20;
/**
 * Why an agent can't file one more, or undefined: as many of that kind wait as it can have, by
 * name, whichever session.
 */
export function tooMany(p: Project, agent: string, items: Items, kind: "report" | "idea") {
  const waiting = [...trails(p).values()].filter((t) => {
    const item = items.get(t.id);
    return t.by?.agent === agent && !!item && waitsInTriage(item) && originOf(item) === kind;
  }).length;
  if (kind === "idea") return waiting >= ideasLimit ? triageWords.limitIdeas : undefined;
  return waiting >= triageLimit ? triageWords.limit : undefined;
}

/**
 * Whether the coordinator of the open work session puts a report into its own package with this
 * answer: under its epic, or under a picked issue, where that is Delegated (B138). Then the level
 * there decides and not the one where the report waits, since the owner has handed that work over.
 * Never an idea, which is a wish for more work, and nothing that has been put to the owner.
 */
export function joinsPackage(
  p: Project,
  item: Item,
  { outcome, leave, under }: TriageCall,
  agent: string,
  items: Items,
  standard: Standard,
) {
  if (outcome !== "accept" || leave || under === undefined || !waitsInTriage(item)) return false;
  if ((!ownersBug(p, item) && originOf(item) === "idea") || withOwner(p, item)) return false;
  const { level, from, coordinator } = levelOf(p, { ...item, parent: under }, items, standard);
  return from === "session" && level === "delegated" && coordinator === agent;
}

/** Why something about triage can't be, or whose it is, in plain words. */
export const triageWords = {
  outcome: "Say in outcome what should happen: accept, merge, park or drop. Back undoes that.",
  into: "Say in into which work already covers this.",
  elsewhere: "That issue isn't in this project.",
  intoOnly: "into goes with merge and with nothing else.",
  underOnly: "under goes with accept and with nothing else.",
  asOnly: "What it becomes, its lane and its priority go with accept and with nothing else.",
  ownersKind:
    "Only the owner says what an idea becomes, its lane and its priority, so leave out kind, lane and priority. If you'd give it another priority, say so in note.",
  epicIdea: "Only an idea can become an epic, and this is a bug.",
  epicStarted: "Someone has started this, so it can't become an epic.",
  epicLinked: "This is linked to a requirement, and an epic can't be. Take that link away first.",
  epicHolds:
    "A bug was merged into this, and nobody would fix it in an epic. Restore that bug first.",
  leaveBack: "leave is for something that waits in triage. Leave it out to restore this.",
  note: "Say why in note. The owner and whoever reported it will read it.",
  mine: "This is yours to answer, so leave out leave and doneBy.",
  never: "Nobody has decided anything on this, so there's nothing to undo.",
  waiting: "This is waiting for a decision already.",
  planned: "This is planned already, so there's nothing left to decide.",
  putAway: "This was planned when it was dropped, so it can't go back to the new bugs and ideas.",
  wasPlanned:
    "This was planned when it was kept for later, so it can't go back to the new bugs and ideas.",
  sorted: "Hub kept this as an idea when it was updated",
  gone: "This was planned when it was dropped, so there's nothing left to decide.",
  parkGone: "This won't be done, so it can't become an idea. Restore it first.",
  parkHolds: "Only an issue can become an idea, not an epic or a milestone.",
  parkStep: "This is an agent subtask, so it can't become an idea.",
  parkStarted: "Someone has started this, so it can't become an idea.",
  parkUnder: "Someone has started on an issue under this, so it can't become an idea.",
  started: "Someone has started this, so it can't go back to the new bugs and ideas.",
  instead:
    "Use triage for this, and say why in note: accept, merge, park or drop. Drop also takes back what you reported.",
  back: "This was decided on in triage, so it only goes back there. Use triage with back.",
  ownersAway: "The owner took this out of the plan, so only they restore it.",
  limit: `${triageLimit} of your reports already wait here. Withdraw what is no longer needed before you report another.`,
  limitIdeas: `${ideasLimit} of your ideas already wait here. Look through those first, and take back with triage and drop what is no longer needed, before you suggest another.`,
  own: "This was reported from your session or under your name. If a helper reported it, pass its name as doneBy and say in note what you checked. If you reported it yourself, leave it to another agent, or to the owner with leave: true.",
  ownIdea:
    "This was suggested from your session or under your name, so another agent sorts it before the owner sees it. If a helper suggested it, pass its name as doneBy and say in note what you checked.",
  /** The same once someone else has put it to them. */
  ownIdeaThere:
    "This was suggested from your session or under your name, and the owner has it already, so leave out leave. With an outcome and a note Hub keeps what you'd do as advice.",
  helperPlace:
    "The owner decides on this themselves here, so doneBy goes only with leave: true, which puts it to them.",
  helperKnown: "Hub already has who reported this, and it wasn't your session. Leave doneBy out.",
  helperSelf: "doneBy names the helper that reported this, not you.",
  /** With a key for the cloud, where Hub can't tell a helper from the agent itself (B105). */
  helperKey:
    "All that is reported with your key counts as yours, a helper's report too, so doneBy changes nothing here. Leave it out: another agent or the owner sorts this.",
  helperTaken:
    "Give the helper a name that nobody could take for the owner, for Hub, for a coordinator or for you.",
  ownersBack: "Only the owner restores this to triage.",
  fullBack: "Only the owner or an agent with full access restores this to triage.",
  ownBack:
    "This was reported from your session, so another agent or the owner restores it. If a helper reported it, pass its name as doneBy.",
  holdsBack:
    "Other work is in this, under it or waits for it, so only the owner restores it to triage.",
  ownersAnswer: "The owner decided on this or has written on it since, so only they change it.",
  text: "Only the agent that reported this changes its text while it waits. Add what you know with comment.",
  textAway:
    "This was decided on in triage, so its text stays as it was. Add what you know with comment.",
  textParked: "This is parked, so its text stays as it is. Add what you know with comment.",
  textTheirs: "The owner has this now, so its text stays as it is. Add what you know with comment.",
  claimed:
    "An agent is working on this right now. Wait until it's done, or open the issue to take it over.",
} as const;
/** Why an answer is the owner's to give, so that Hub keeps it as advice and leaves the entry to them. */
export const ownersWords = {
  idea: "The owner decides whether an idea is worth building.",
  accepts: "The owner decides here what gets done, so only they accept this.",
  done: "This is linked to a requirement and already done, so only the owner accepts it.",
  looser: "The owner reviews less there than where this is, so only they put it there.",
  closer: "Who may close work is different there, so only the owner puts this there.",
  place: "The owner decides there, so only they put this there.",
  begun: "Someone has begun on this, so only the owner drops, parks or merges it.",
  marked: "The owner wants to review this themselves, so only they drop, park or merge it.",
  under: "There is other work under this, so only the owner drops, parks or merges it.",
  reported: "The owner reported this, so only they drop or park it.",
  accepted: "The owner accepted this, so only they drop it.",
  merged: "Something the owner reported or merged is in this, so only they drop it.",
  holds: "Something was merged into this, so only the owner drops or parks it.",
} as const;
/** The Merge box asks for one place after another, so the keys are worked out once for a project. */
const keysIn = new WeakMap<Project, ReadonlyMap<string, string>>();
function keyOf(p: Project, id: string) {
  const keys = keysIn.get(p) ?? itemKeys(p);
  keysIn.set(p, keys);
  return keys.get(id) ?? id.slice(0, 8);
}
/** Why no agent begins this, or adds it there, naming what nobody has accepted. */
export function untakenWords(p: Project, { item, at, added }: Untaken) {
  const what = item.id === at.id ? "This" : `${keyOf(p, at.id)} above this`;
  const waits = waitsInTriage(at);
  if (!waits && !outOfPlan(p, at))
    return item.id === at.id
      ? levelWords.ownersAway
      : `The owner dropped ${keyOf(p, at.id)} above this, so leave it.`;
  const parked = at.suggestion === "parked";
  const how = waits ? "is still in triage" : parked ? "is parked" : "isn't planned";
  const then = waits ? " yet. Wait until it's accepted." : ".";
  return `${what} ${how}, so ${added ? "no work goes under it" : "nobody works on it"}${then}`;
}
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
  if (!on) return triageWords.elsewhere;
  const key = keyOf(p, id);
  if (id === item.id) return "Name another issue, not this one.";
  const merges = call.into !== undefined;
  const kinds = merges ? ["Issue", "Subtask"] : ["Epic", "Issue", "Subtask"];
  if (!kinds.includes(on.kind))
    return `${key} is ${on.kind === "Epic" ? "an epic" : "a milestone"}, so nothing can go ${merges ? "into" : "under"} it here. Name an issue or a subtask${merges ? "" : ", or an epic"}.`;
  if (agentTasks(p).has(id)) return `${key} is an agent subtask. Name the issue above it.`;
  if (waitsInTriage(on))
    return merges ? undefined : `${key} isn't planned itself yet. Name an issue that is.`;
  if (!takenIn(on)) return `${key} isn't planned. Name another issue, or accept this.`;
  if (on.stage === "Done") return `${key} is done. Name another issue, or accept this.`;
  if (!merges && on.stage === "Review")
    return `${key} is in review, so nothing new can go under it. Name another issue, or try again later.`;
  if (!merges && within(on, item.id, items))
    return `${key} is under this itself. Name another issue.`;
  return placeWrong(p, on, items, key);
}
/** Why the owner can't make an epic of something, or put it where they say, or undefined (B129). */
function epicWrong(p: Project, item: Item, { kind, under }: TriageCall, items: Items) {
  if (kind !== "Epic") return undefined;
  if (originOf(item) !== "idea") return triageWords.epicIdea;
  if (item.stage !== "To do") return triageWords.epicStarted;
  if (item.cites) return triageWords.epicLinked;
  if (mergedInto(item.id, items).some((one) => originOf(one) === "report"))
    return triageWords.epicHolds;
  const on = under === undefined ? undefined : items.get(under);
  return on && on.kind !== "Epic"
    ? `${keyOf(p, on.id)} isn't an epic, so no epic can go under it. Name an epic, or none.`
    : undefined;
}
/** Why nothing is accepted or merged into a place: no agent could work on it there. */
function placeWrong(p: Project, place: Item | null | undefined, items: Items, name = "this") {
  const at = place && waitsAbove(p, place, items);
  if (!at) return undefined;
  const key = `${keyOf(p, at.id)}, which ${name} is under,`;
  return waitsInTriage(at)
    ? `${key} isn't planned yet. Decide on that first, or put this somewhere else.`
    : `${key} isn't planned. Put this somewhere else.`;
}
/** The same for an answer that accepts an entry where it is. */
const hereWrong = (p: Project, item: Item, { outcome, under, kind }: TriageCall, items: Items) =>
  outcome === "accept" && under === undefined && item.parent && kind === undefined
    ? placeWrong(p, items.get(item.parent), items)
    : undefined;
/** Whether an item is somewhere under another. */
export function within(item: Item, above: string, items: Items) {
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
function callWrong({ outcome, into, under, leave, kind, lane, priority }: TriageCall) {
  if (!outcome && !leave) return triageWords.outcome;
  if (outcome === "back" && leave) return triageWords.leaveBack;
  if (outcome === "merge" && into === undefined) return triageWords.into;
  if (outcome !== "merge" && into !== undefined) return triageWords.intoOnly;
  if (outcome !== "accept" && under !== undefined) return triageWords.underOnly;
  if (outcome !== "accept" && (kind ?? lane ?? priority) !== undefined) return triageWords.asOnly;
  return undefined;
}
/** What an answer did, as a word an agent reads. */
export const did = {
  accept: "accepted",
  merge: "merged",
  park: "parked",
  drop: "dropped",
} as const;
/** Whether an item was put away as planned work, so not from triage. */
const goneFromPlan = (p: Project, item: Item) => !takenIn(item) && !outOfPlan(p, item);
/** What each answer was, inside a sentence. */
const decided = {
  accept: "accepted this",
  merge: "merged this",
  park: "kept this for later",
  drop: "dropped this",
} as const;
/** The same for the owner, by what their buttons say. */
const said = { ...decided, accept: "added this to the plan", drop: "said no to this" } as const;
/** Why there is nothing to decide on an item that doesn't wait in triage. `reader` is who asks. */
export function answeredWords(p: Project, item: Item, reader: "agent" | "owner" = "agent") {
  // What triage made of it once isn't how it stands now.
  if (goneFromPlan(p, item)) return triageWords.gone;
  const { answer } = trailOf(p, item.id) ?? {};
  if (!answer) return triageWords.planned;
  const { by, outcome, into } = answer;
  if (hubKept(answer)) return `${triageWords.sorted}, so there's nothing left to decide.`;
  const where = outcome === "merge" && into ? ` into ${keyOf(p, into.id)}` : "";
  const who = by.agent ? `${by.agent} has` : reader === "owner" ? "You have" : "The owner has";
  return `${who} already ${(reader === "owner" ? said : decided)[outcome]}${where}, so there's nothing left to decide.`;
}

/** What an agent's call comes to. `why` is for its reply: why the answer is the owner's to give. */
export type Verdict =
  | { does: "settle" }
  | { does: "advise"; left?: true; why?: string }
  | { does: "refuse"; reason: "invalid" | "forbidden"; why: string };
/** The agent that asks. `full` is whether it has full access: left out where nobody knows, it is no. */
export type Asker = { agent: string; client: string; full: boolean };
const invalid = (why: string): Verdict => ({ does: "refuse", reason: "invalid", why });
const forbidden = (why: string): Verdict => ({ does: "refuse", reason: "forbidden", why });
/**
 * Why an agent can't say that a helper of its own reported this, or undefined. A session that
 * works alone with helpers coordinates them, so it can wherever it has something to say: with an
 * answer it may give, and at every level to put it to the owner (B129).
 */
function helperRefused(helper: string, { agent, client }: Asker, own: boolean, answers: boolean) {
  if (withKey(client)) return triageWords.helperKey;
  if (!answers) return triageWords.helperPlace;
  if (!own) return triageWords.helperKnown;
  const wrong = helperNameWrong(helper, agent);
  return wrong && triageWords[wrong === "self" ? "helperSelf" : "helperTaken"];
}
/**
 * What an agent's call about an entry comes to. It settles the entry where agents decide on it
 * and the answer is theirs to give. Where the owner decides it is advice, and so it is where a
 * coordinator would decide but only the owner can give this answer: then the entry is left to
 * them as well. `leave` passes it on to them at every level, but for an idea never from its
 * author: another agent sorts that first (B129). Who that is goes by name and session at every
 * level. To accept one or put it back it goes by how the level tells agents apart as well (B63).
 * What goes into a package its coordinator settles whatever the level is here: see `joinsPackage`.
 * Refused is only what can't be done at all, or not by this agent.
 */
export function agentTriage(
  p: Project,
  item: Item,
  call: TriageCall,
  asker: Asker,
  items: Items,
  standard: Standard,
): Verdict {
  if ((call.kind ?? call.lane ?? call.priority) !== undefined)
    return forbidden(triageWords.ownersKind);
  const wrong = callWrong(call);
  if (wrong) return invalid(wrong);
  if (call.note === undefined) return invalid(triageWords.note);
  const standing = (i: Item) => levelOf(p, i, items, standard);
  const level = (i: Item) => standing(i).level;
  const here = level(item);
  const { agent, client, full } = asker;
  const { outcome, doneBy } = call;
  const joins = joinsPackage(p, item, call, agent, items, standard);
  /** By how the level tells agents apart, as for closing work. */
  const strictly = reportedBy(p, item, {
    agent,
    client,
    level: here,
  });
  const author = sameAgent(trailOf(p, item.id)?.by, askerOf(asker));
  const own = outcome === "back" ? strictly : author;
  if (doneBy !== undefined) {
    const refused = helperRefused(doneBy, asker, own, !!call.leave || joins || here !== "hands-on");
    if (refused) return invalid(refused);
  }
  const mine = own && doneBy === undefined;
  const idea = originOf(item) === "idea";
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
    if (mergedInto(item.id, items).length || hasBelow(item, items) || waitedFor(item, items))
      return forbidden(triageWords.holdsBack);
    return mine ? forbidden(triageWords.ownBack) : { does: "settle" };
  }
  if (!waitsInTriage(item)) return invalid(answeredWords(p, item));
  const target = targetWrong(p, item, call, items);
  if (target) return invalid(target);
  const kept = !!withOwner(p, item);
  if (call.leave)
    return mine && idea
      ? forbidden(triageWords[kept ? "ownIdeaThere" : "ownIdea"])
      : { does: "advise", left: true };
  const withdraws = outcome === "drop" && (author || strictly) && doneBy === undefined;
  const theirs = here === "hands-on" && !joins;
  if (theirs || kept || (!withdraws && (!full || ownersIdea(p, item)))) return { does: "advise" };
  if (mine && !withdraws) return forbidden(triageWords[idea ? "ownIdea" : "own"]);
  const into = call.into === undefined ? undefined : items.get(call.into);
  if (into && waitsInTriage(into))
    return invalid(
      `${keyOf(p, into.id)} is in triage itself. Accept one of the two, then merge the other into it.`,
    );
  if (into?.stage === "Review")
    return invalid(
      `${keyOf(p, into.id)} is in review, so nothing can be merged into it now. Accept this, or try again later.`,
    );
  const why = ownersAnswer(p, item, call, { items, standing, joins });
  // Taking back an idea never puts it to the owner, or its author could that way (B129).
  if (why && idea && withdraws && (author || !full)) return { does: "advise", why };
  if (why) return { does: "advise", left: true, why };
  if (outcome === "accept" && strictly && doneBy === undefined) return forbidden(triageWords.own);
  const stuck = hereWrong(p, item, call, items);
  return stuck ? invalid(stuck) : { does: "settle" };
}
/** Whether something in triage is an idea of the owner's own, which no agent decides on. */
const ownersIdea = (p: Project, item: Item) => !ownersBug(p, item) && !trailOf(p, item.id)?.by;
/**
 * Why Hub left an entry to the owner that a coordinator had an answer to, or undefined where it
 * had nothing to add: the agent left it itself, or only advised. `p` is from before the answer.
 */
export function leftWhy(
  p: Project,
  item: Item,
  call: TriageCall,
  agent: string,
  items: Items,
  standard: Standard,
) {
  const standing = (i: Item) => levelOf(p, i, items, standard);
  const here = standing(item).level;
  const joins = joinsPackage(p, item, call, agent, items, standard);
  if (!call.outcome || (here === "hands-on" && !joins)) return undefined;
  if (withOwner(p, item) || ownersIdea(p, item)) return undefined;
  return ownersAnswer(p, item, call, { items, standing, joins });
}
/** Whether anything that wasn't put away is directly under an item. */
const hasBelow = ({ id }: Item, items: Items) =>
  [...items.values()].some((i) => i.parent === id && i.suggestion !== "dismissed");
/**
 * Whether planned work depends on what was merged away. That waits for the other work now, and
 * would wait for this again once it is back, maybe while this waits for it.
 */
const waitedFor = ({ id, into }: Item, items: Items) =>
  !!into &&
  [...items.values()].some((i) => takenIn(i) && i.stage !== "Done" && i.dependencies.includes(id));
/** Why an answer a coordinator gives is the owner's to give, or undefined when it isn't. */
function ownersAnswer(
  p: Project,
  item: Item,
  { outcome, into, under }: TriageCall,
  { items, standing, joins }: { items: Items; standing: (item: Item) => Standing; joins: boolean },
) {
  const bug = ownersBug(p, item);
  const target = into === undefined ? undefined : items.get(into);
  const here = standing(item).level;
  const placed = under === undefined ? undefined : standing({ ...item, parent: under });
  const there = placed ? placed.level : target && standing(target).level;
  if (outcome === "accept") {
    if (!bug && originOf(item) === "idea") return ownersWords.idea;
    if (!joins && !settledAt(bug, outcome, here)) return ownersWords.accepts;
    if (item.cites && item.stage === "Done") return ownersWords.done;
    if (joins) return undefined;
  }
  if (there && stricter(here, there) !== there) return ownersWords.looser;
  if (there && !settledAt(bug, outcome, there)) return ownersWords.place;
  if (placed && placed.level !== "hands-on" && placed.coordinator !== standing(item).coordinator)
    return ownersWords.closer;
  if (outcome === "accept") return undefined;
  // Whatever keeps work from being put away needs one of these three: a check or a concern on
  // it came with work on it, and one that a step under it reported with that step.
  if (item.ownerCheck) return ownersWords.marked;
  if (trailOf(p, item.id)?.begun) return ownersWords.begun;
  if (hasBelow(item, items)) return ownersWords.under;
  // A merge takes along what is in it. Else someone else's report would go with this one.
  if (outcome !== "merge") {
    if (bug) return ownersWords.reported;
    if (mergedInto(item.id, items).length) return ownersWords.holds;
  }
  const left = stranded(item, items, into);
  return left.length ? strandedWords(p, left) : undefined;
}
/**
 * Whether putting an item back makes it the idea it was, and not something that waits in triage:
 * whatever the owner made of an idea they had kept, also of one that Hub or they had made of
 * planned work (B65, B132). Work that was put away once it was planned goes back to the plan.
 */
export const backAsIdea = (p: Project, item: Item) =>
  !!trailOf(p, item.id)?.idea && (takenIn(item) || outOfPlan(p, item));
/** Why an item can't go back to triage, whoever asks, or undefined. */
function backWrong(p: Project, item: Item, items: Items) {
  const trail = trailOf(p, item.id);
  if (!trail) return triageWords.never;
  if (waitsInTriage(item)) return triageWords.waiting;
  const idea = backAsIdea(p, item);
  if (!idea && hubKept(trail.answer))
    return `${triageWords.sorted}, so it can't go back to the new bugs and ideas.`;
  if (!idea && trail.wasPlanned) return triageWords.wasPlanned;
  const { parent } = (idea ? trail.idea : undefined) ?? trail.from;
  const was = parent && items.get(parent);
  if (was && within(was, item.id, items))
    return `This was under ${keyOf(p, was.id)}, and that is under this now. Move ${keyOf(p, was.id)} first.`;
  if (idea) {
    if (!takenIn(item)) return undefined;
    if (item.stage !== "To do") return triageWords.parkStarted;
    return begunUnder(item, items) ? triageWords.parkUnder : undefined;
  }
  if (trail.answer?.outcome !== "accept") return undefined;
  if (item.into?.type !== "requirement" && !takenIn(item)) return triageWords.putAway;
  return trail.begun || begunUnder(item, items) ? triageWords.started : undefined;
}
/** Whether anything under an item has left To do. */
const begunUnder = ({ id }: Item, items: Items) =>
  [...items.values()].some((i) => i.stage !== "To do" && within(i, id, items));
/**
 * Why the owner can't make an idea of planned work, or undefined (B65). It is for work of theirs
 * that nobody has started, so that nothing is left half done where nobody works on it.
 */
function parkWrong(p: Project, item: Item, items: Items) {
  if (!takenIn(item)) return triageWords.parkGone;
  if (item.kind !== "Issue" && item.kind !== "Subtask") return triageWords.parkHolds;
  if (agentTasks(p).has(item.id)) return triageWords.parkStep;
  if (item.stage !== "To do") return triageWords.parkStarted;
  return begunUnder(item, items) ? triageWords.parkUnder : undefined;
}
/**
 * Why the owner can't answer an entry like this, or undefined. They can at any stage, and also
 * for one that was parked or put away from triage. Only a live claim stops them. What an answer
 * would leave waiting is for the window to say (`stranded`), and never stops them. Of planned
 * work they can only make an idea again, with park.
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
        ? (targetWrong(p, item, call, items) ??
          hereWrong(p, item, call, items) ??
          epicWrong(p, item, call, items))
        : call.outcome === "park"
          ? parkWrong(p, item, items)
          : answeredWords(p, item, "owner"));
  if (wrong) return no(wrong);
  const claimed = item.lease && Date.parse(item.lease.until) > now.getTime();
  return claimed ? { reason: "claimed", why: triageWords.claimed } : undefined;
}

/**
 * An item as an answer leaves it. Only for a call that `agentTriage` settles or `ownerTriage`
 * allows, and for what Hub parks itself when it is updated.
 */
export function answered(
  p: Project,
  item: Item,
  { outcome, into, under, kind, lane: chosen, priority }: TriageCall,
): Item {
  const { into: _was, ...had } = item;
  // Where the owner says what it becomes it stands at the top, or under what they name (B132).
  // What it was called before, such as a kind of issue of their own, isn't one of an epic (B129).
  const { kindId: _id, ...plain } = had;
  const rest: Omit<Item, "into"> =
    kind === undefined ? had : { ...(kind === item.kind ? had : plain), kind, parent: null };
  if (outcome === "accept") {
    // What only Hub took for an idea is planned again as it was, which is for later, unless the
    // owner chose another lane since. An agent can change that too, but not decide it (B65).
    const trail = trailOf(p, item.id);
    const lane = hubKept(trail?.answer) ? (trail?.lane ?? "Later") : "Next";
    return {
      ...rest,
      suggestion: "accepted",
      ...(item.stage === "To do" ? { lane: chosen ?? lane } : {}),
      ...(priority === undefined ? {} : { priority }),
      ...(under === undefined ? {} : { parent: under }),
    };
  }
  // Nobody works on what is put away or waits. What was finished stays that.
  const still: Item = { ...rest, lease: null };
  if (item.stage === "Doing" || item.stage === "Review") {
    still.stage = "To do";
    delete still.stageId;
  }
  if (outcome === "back") {
    const trail = trailOf(p, item.id);
    const idea = backAsIdea(p, item);
    const had: NonNullable<typeof trail>["from"] = (idea ? trail?.idea : trail?.from) ?? {
      kind: item.kind,
      lane: item.lane,
      parent: item.parent,
    };
    const { kind: was, kindId, ...from } = had;
    const back: Item = { ...still, ...from, suggestion: idea ? "parked" : "open" };
    if (was === item.kind) return back;
    const { kindId: _now, ...as } = back;
    return { ...as, kind: was, ...(kindId ? { kindId } : {}) };
  }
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
export function textWrong(p: Project, item: Item, who: Omit<Who, "closer" | "kept">) {
  if (!outOfPlan(p, item)) return undefined;
  if (item.suggestion === "parked") return triageWords.textParked;
  if (!waitsInTriage(item)) return triageWords.textAway;
  if (withOwner(p, item)) return triageWords.textTheirs;
  return reportedBy(p, item, who) ? undefined : triageWords.text;
}

/**
 * The newest advice on an entry, or undefined. `gone` is why it can no longer be done, as when
 * the work it would go into is done by now.
 */
export function adviceOn(
  p: Project,
  item: Item,
  items: Items,
): (Advice & { gone?: string }) | undefined {
  const advice = waitsInTriage(item) ? trailOf(p, item.id)?.advice.at(-1) : undefined;
  if (!advice) return undefined;
  const { outcome, into, under } = advice;
  const call = { outcome, into: into?.id, under };
  const gone = targetWrong(p, item, call, items) ?? hereWrong(p, item, call, items);
  return { ...advice, ...(gone ? { gone } : {}) };
}
/** An answer that stands, with the item it is on. `away` is who put accepted work away since. */
export type Decided = {
  id: string;
  answer: Answer;
  withdrew?: true;
  away?: NonNullable<Trail["away"]>;
};
/**
 * The answers agents gave since a time that still stand, newest first, for the owner to look
 * over. An agent that put away what was accepted decided something as well.
 */
export function decidedByAgents(p: Project, since: number): Decided[] {
  return standing(p, since).filter(({ answer, away }) =>
    [answer, away].some((one) => one && byAgent(one.by) && Date.parse(one.at) >= since),
  );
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
    .filter(({ id, withdrew, away }) => {
      const by = trailOf(p, id)?.by;
      return !withdrew && by?.agent === agent && !(away && sameAgent(by, away.by));
    })
    .slice(0, reportsLimit);
}
function standing(p: Project, since: number): Decided[] {
  const out: Decided[] = [];
  for (const { id, answer, away, by } of trails(p).values()) {
    if (!answer || Date.parse((away ?? answer).at) < since) continue;
    // Its own. Else it reads as dropped, which it was.
    const mine = sameAgent(by, answer.by);
    const withdrew = answer.outcome === "drop" && mine && answer.doneBy === undefined;
    out.push({
      id,
      answer,
      ...(withdrew ? { withdrew: true } : {}),
      ...(away ? { away } : {}),
    });
  }
  const last = ({ answer, away }: Decided) => (away ?? answer).revision;
  return out.sort((a, b) => last(b) - last(a));
}
/** Who reported something, on the word of the agent that answered it, so never as Hub's own. */
export const reportedByWords = (doneBy: string | undefined, agent = "It") =>
  doneBy === undefined ? "" : `${agent} says ${quoted(doneBy)} reported it.`;
/**
 * The note of advice as it is kept. Only an answer has a place for a helper's name in the history,
 * so with advice, and what is passed on, Hub says it above the agent's own words (B129).
 */
export const adviceNote = ({ note, doneBy }: TriageCall) =>
  doneBy === undefined ? note : [reportedByWords(doneBy), note].filter(Boolean).join("\n\n");

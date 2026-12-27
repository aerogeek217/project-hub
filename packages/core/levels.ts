import type { Project } from "../contracts";
import type { WorkPackage } from "../contracts/levels";
import type { Action as PlanAction } from "../contracts/planning";
import { drawsNothing, hiddenText, inert } from "../contracts/requests";
import {
  type Item,
  type ReviewLevel,
  type ReviewSetting,
  reviewLevels,
  type WorkCommand,
} from "../contracts/work";
import { gateWords, timeGate } from "./assignments";
import { blockedBy } from "./blockers";
import { closedSays } from "./computerOnly";
import { itemKeys } from "./keys";
import { heldByEpic, heldByEpicWords } from "./later";
import { hubNames, type Names } from "./names";
import {
  type GoAhead,
  goAhead,
  goAheadIn,
  type Marks,
  marks,
  marksIn,
  notYet,
  type PlanState,
  planAsk,
  planWords,
  takesPlans,
} from "./plans";
import {
  deliveredHere,
  helperCounts,
  itsOwnWords,
  ledItself,
  listed,
  looksFirst,
  namesItsOwn,
  openOn,
  ownersToClose,
  ownWork,
  requests,
  reviewerOf,
  reviewersIn,
  reviewsBefore,
  reviewsItself,
  roundCounts,
  sentIt,
  unanswered,
  type Who,
  withTheOwner,
} from "./requests";
import { wholeOf } from "./rounds";
import {
  agentMade,
  agentTasks,
  madeIn,
  ownerOf,
  perProject,
  setAside,
  takenIn,
  taskAmong,
  waitsInTriage,
} from "./tiers";
import {
  type Away,
  awayOf,
  mergedInto,
  outOfPlan,
  ownersAway,
  presentIn,
  type There,
} from "./trail";
import { inWork, keptSince } from "./waits";
import { openPackage } from "./workSession";

/**
 * How much the owner checks (H36, ADR 0044, "B63 notes"). A level is judged at
 * each write and never stored on the work, so a change holds from the next write
 * on. Only the owner sets one.
 */

type Action = WorkCommand["action"];
/**
 * What a level goes by beside the project: what the owner chose for every project without its own,
 * and the time in milliseconds, since a work session sets its package's level only until it ends
 * (B138). They come together, so that whoever leaves out the time doesn't compile.
 */
export type Standard = {
  review: ReviewSetting | undefined;
  now: number;
  /** What whoever reads it calls the columns and the statuses. Left out they have Hub's own names. */
  names?: Names;
};
/** For what says the same at every level and at any time. */
export const anyStandard: Standard = { review: undefined, now: 0 };
/**
 * What an agent's write is judged by, beside the project. `standard` is the
 * default for every project without its own level, or undefined when the owner
 * has set none. `pick` is the draw for this write: whether a close that may be
 * picked for the owner to look at is. Whoever names an agent has to say both.
 */
export type Judged = {
  standard: ReviewSetting | undefined;
  pick: boolean;
  /**
   * Whether any agent with full access is connected, so that finished work can wait for one
   * to check it. What waits in triage goes by who that is instead: see `There`. Left out it is no, and that work goes to the owner, which hides nothing.
   */
  coordinator?: boolean;
  /**
   * Who with full access Hub has heard from in the last hours. Where the owner chose a coordinator,
   * finished work waits for it only while it is one of them (B138). Where they chose nobody, another
   * agent may settle the review of one that isn't (B89), but not when this is left out. Else left
   * out it is nobody.
   */
  there?: There | undefined;
  /**
   * Whether the agent that writes has full access, which settling something in triage needs.
   * Left out it is no, and what it would do is kept as advice (B64).
   */
  full?: boolean;
  /** The IDs of the priorities, highest first, which Up next goes by (B115). */
  priorities?: readonly string[];
  /** What the owner calls the columns and the statuses, for what a refusal says of them (B154). */
  names?: Names;
  /** After how many returns by agents the owner looks at work themselves, if they said so (B117). */
  returns?: number;
};
/** One close in this many is picked, by a draw nobody can foresee. */
export const spotEvery = 5;
/** The level of some work, whose setting decides it, and who closes what others finish there. */
export type Standing = {
  level: ReviewLevel;
  from: "session" | "area" | "project" | "default" | "hub";
  /** The epic whose level it is, when it is an area's. */
  area?: string;
  /**
   * The one agent that may close it, by the name of its access (B138). None where the owner chose
   * none, and none in Hands-on, where no agent closes anything.
   */
  coordinator?: string;
};

/** The levels by name, as agents and exports have them. The owner's words are in levelPage.ts. */
export const levelNames: Record<ReviewLevel, string> = {
  "hands-on": "Hands-on",
  checkpoints: "Checkpoints",
  delegated: "Delegated",
};
/** What a level refuses, or what is refused about a level, in plain words. */
export const levelWords = {
  set: "Only the owner sets the review level.",
  lists:
    "Only the owner changes the lists in Settings, such as the issue types and the order of priorities. You can add a category or a tag to the end of its list. Ask the owner for anything else.",
  same: "That changes nothing about who approves finished work here.",
  area: "Choose who approves finished work for the project, or for one of its areas: a top-level epic you have taken in.",
  package: "Pick one epic or up to 20 issues that are still in this project.",
  packageDone: "There's no open issue in there. Pick work that still has something to do.",
  add: "Only the owner adds work here. Send it to their triage with issue.",
  triage: "Only the owner takes in or drops work here. Leave it in their triage.",
  dismiss: "Only the owner drops work here. If you think it should go, ask them with decide.",
  restore:
    "Only the owner restores work that was dropped or parked here. Send it to their triage with issue, and say why.",
  ownersAway: "The owner dropped this, so leave it.",
  freeIdea:
    "Only the owner decides what becomes of an idea that belongs to no project. Add what you know to it as a turn.",
  byHand: "Put in review by hand, this would wait for the owner with nothing to review.",
  closeWithNote: "Close this with close and a note, once it is in review.",
  heldWithNote:
    "It is on hold. Once the hold is lifted, close it with close and a note, while it is in review.",
  note: "Say in note what you checked and how. It may be all the owner sees.",
  heldNote:
    "It is on hold. Once the hold is lifted, close it with a note that says what you checked and how. It may be all the owner sees.",
  spot: "Only the owner answers a spot check.",
  putAway: "Hub picked this work for the owner to look at, so only they drop it.",
  putAwayOwed: "This is with the owner, who hasn't answered yet, so only they drop it.",
} as const;

/** A level alone, as a project and an area have it: who coordinates is apart from it (B138). */
type Own = Pick<ReviewSetting, "level">;
/**
 * The project's own setting and those of its areas, from history: the newest
 * entry counts, and `null` follows the level above again. An entry that isn't
 * the owner's sets nothing. No write makes one, and none would loosen anything.
 * `coordinator` is the project's own as well, or undefined where it has the one of the other
 * projects. It is apart from `own`, since a project may have either without the other (B138).
 */
export const levelsIn = perProject((p) => {
  let own: Own | undefined;
  let coordinator: string | undefined;
  const areas = new Map<string, Own>();
  for (const { work: w, actor } of p.history) {
    if (w?.type !== "level" || actor !== "Owner") continue;
    const { level, capability } = w;
    if (w.coordinator !== undefined) coordinator = w.coordinator ?? undefined;
    const set = level === null ? undefined : { level };
    if (capability === undefined) own = set;
    else if (set) areas.set(capability, set);
    else areas.delete(capability);
  }
  return { own, coordinator, areas: areas as ReadonlyMap<string, Own> };
});

/**
 * How much the owner checks an item, and which one agent may close it. Nothing else says either
 * (B138). While a work session is open its choices hold for its package, and nothing in there goes
 * by the project. Everywhere else the nearest epic with a level decides, the item itself included,
 * then the project, then the default, then Checkpoints. The nearest and not the topmost, or an
 * owner who puts a Hands-on area under another epic would loosen it without noticing. The
 * coordinator is the project's, or the one of all projects. `item` may be as a write would leave
 * it. Not kept with the project: the default and the time change without a revision.
 */
export function levelOf(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  { review, now }: Standard,
): Standing {
  const { own, areas, coordinator } = levelsIn(p);
  const work = openPackage(p, now);
  const led = (at: Omit<Standing, "coordinator">, name: string | undefined): Standing =>
    name && at.level !== "hands-on" ? { ...at, coordinator: name } : at;
  const seen = new Set<string>();
  let area: Omit<Standing, "coordinator"> | undefined;
  let at: Item | undefined = item;
  while (at && (work || (areas.size && !area)) && !seen.has(at.id)) {
    seen.add(at.id);
    if (work?.items.includes(at.id))
      return led({ level: work.level, from: "session" }, work.coordinator);
    const set = area ? undefined : areas.get(at.id);
    if (set) area = { ...set, from: "area", area: at.id };
    at = at.parent ? items.get(at.parent) : undefined;
  }
  const { level } = own ?? review ?? { level: "checkpoints" as const };
  const from = own ? "project" : review ? "default" : "hub";
  return led(area ?? { level, from }, coordinator ?? review?.coordinator);
}

/** Whether the owner checks less at `a` than at `b`. */
const looser = (a: ReviewLevel, b: ReviewLevel) =>
  reviewLevels.indexOf(a) > reviewLevels.indexOf(b);
/** The stricter of two levels, for a write that moves work and closes it at once. */
export const stricter = (a: ReviewLevel, b: ReviewLevel) => (looser(a, b) ? b : a);

/** Whether the owner's setting is the same in both. */
export const sameSetting = (a: ReviewSetting | undefined, b: ReviewSetting | undefined) =>
  a?.level === b?.level && a?.coordinator === b?.coordinator;

/** Why the owner's `level` action can't be, in plain words, or undefined when it can. */
export function levelWrong(
  p: Project,
  { level, capability, coordinator }: Extract<Action, { type: "level" }>,
  items: ReadonlyMap<string, Item>,
) {
  const { own, areas, coordinator: named = null } = levelsIn(p);
  const had = capability === undefined ? own : areas.get(capability);
  if (capability !== undefined && level !== null) {
    const epic = items.get(capability);
    if (epic?.kind !== "Epic" || epic.parent || !takenIn(epic)) return levelWords.area;
  }
  if (coordinator !== undefined && coordinator !== named) return undefined;
  return (had?.level ?? null) === level ? levelWords.same : undefined;
}

/** What is still to do of the owner's in the work picked for a session: issues, and none of the steps agents made. */
export function openWork(
  p: Project,
  picked: readonly string[],
  items: ReadonlyMap<string, Item>,
): Item[] {
  const steps = agentTasks(p);
  return [...items.values()].filter(
    (i) =>
      (i.kind === "Issue" || i.kind === "Subtask") &&
      i.stage !== "Done" &&
      takenIn(i) &&
      !steps.has(i.id) &&
      inWork(i, items, picked),
  );
}

/**
 * What is wrong with the work the owner picked for a session, or undefined (B138): it is one epic
 * or a few issues that they have taken in, with something open of theirs in it. A session with
 * nothing to do in its package would only have someone else close work.
 */
export function packageWrong(
  p: Project,
  { items: picked }: WorkPackage,
  items: ReadonlyMap<string, Item>,
) {
  const work = picked.map((id) => items.get(id));
  const one = work.length === 1 && work[0]?.kind === "Epic";
  if (!work.every((i) => i && takenIn(i) && (one || i.kind === "Issue"))) return levelWords.package;
  return openWork(p, picked, items).length ? undefined : levelWords.packageDone;
}

/**
 * Whether the owner's next check of the work a bug was found in is sure to come and to
 * list the bug. In Hands-on a bug closes on its own review only then, or nobody would
 * look at the fix. So that work:
 * - is in Hands-on too, or an agent could close it.
 * - can't close itself, as another bug can and a step an agent made. Not even when the
 *   owner marked it, since they may clear the mark after this bug has closed.
 * - hasn't been put away or parked, nor been Done since the bug was filed: once the owner accepted
 *   it, an agent could reopen it for the bug to close and never send it to them again.
 * - isn't in Review. The owner may have read that check with the bug still open, and their
 *   answer may be on its way: then neither it nor the next check would show them the fix.
 */
export function checkComes(
  p: Project,
  bug: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
) {
  const failed = items.get(requests(p).get(bug.found ?? "")?.on ?? "");
  if (!failed || setAside(failed) || failed.stage === "Review") return false;
  if (failed.found || (failed.kind === "Subtask" && agentMade(p).has(failed.id))) return false;
  if (levelOf(p, failed, items, standard).level !== "hands-on") return false;
  const since = p.history.findIndex(({ work: w }) => w && "item" in w && w.item.id === bug.id);
  return !p.history
    .slice(since)
    .some(({ work: w }) => w && "item" in w && w.item.id === failed.id && w.item.stage === "Done");
}

/**
 * Whether a bug may close on its own review in Hands-on: the next check shows the owner the fix,
 * and it is still the bug their Fail asked for, or has a go-ahead. An agent that has reworded it
 * sends a plan first, and doesn't finish it from To do instead. Once started it isn't asked for.
 */
export function fixCloses(
  p: Project,
  bug: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
) {
  const asked = bug.stage !== "To do" || goAhead(p, bug, items).state === "approved";
  return asked && checkComes(p, bug, items, standard);
}
/**
 * Whether the owner still has to see some work an agent does over: they are owed a look at it
 * where agents check each other, or at any level it was with them and they haven't answered (B63).
 */
export function stillOwed(p: Project, item: Item, standard: Standard) {
  return (pickable(p, item, standard) && owed(p, item.id)) || !!unanswered(p, item.id).length;
}
/**
 * Whether a bug a failed check filed closes with the next review an agent sends of it, unless
 * that reports a problem. Not one in Review: that review has been sent, and it is at a check.
 * Nor one nobody would see the fix of, or that the owner is still owed a look at or an answer
 * on. These are the conditions in `review` that `ownersToClose` doesn't cover.
 */
export function closesItself(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
) {
  if (!item.found || item.stage === "Review" || stillOwed(p, item, standard)) return false;
  // Something merged into it is more than their check asked for, so it goes to one of its own (B64).
  if (mergedInto(item.id, items).length) return false;
  const { level } = levelOf(p, item, items, standard);
  return level !== "hands-on" || fixCloses(p, item, items, standard);
}

/**
 * Why an agent can't move work to Review by hand where the owner checks everything: it
 * would wait for them with no check, and so with no word of what was done and fixed. It
 * says how to send it from where it is. `claimed` is when this agent has it, which a hold
 * doesn't stop, unless the review would close it, as it does a bug a check found (`closes`).
 * The caller looks first at what else bars a claim, a missing plan included.
 */
export function byHandWords(
  { stage, hold }: Item,
  { claimed, closes }: { claimed: boolean; closes: boolean },
  { Doing }: Names = hubNames,
) {
  const waits = "It is on hold. Once the hold is lifted,";
  const how = claimed
    ? hold && closes
      ? `${waits} send it with review.`
      : "Send it with review instead."
    : hold
      ? `${waits} claim it, then send it with review.`
      : stage === "Done"
        ? `Move it back to ${Doing} and claim it, then send it with review.`
        : "Claim it, then send it with review.";
  return `${levelWords.byHand} ${how}`;
}

/** Work someone has begun and nobody has finished. */
const begun = ({ stage }: Item) => stage === "Doing" || stage === "Review";
/**
 * How it stands with the plan for an item, as agents read it: only for the owner's issues and
 * subtasks that are still To do where they check everything, and not for a bug a check found,
 * which needs none.
 */
export function planOn(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
): GoAhead | undefined {
  if (item.stage !== "To do" || !takesPlans(item) || !takenIn(item)) return undefined;
  if (levelFor(p, item, items, standard) !== "hands-on") return undefined;
  const now = goAhead(p, item, items);
  return now.bug ? undefined : now;
}
/** Where the plan for some work stands while that keeps an agent from starting it, or undefined. */
export function planWaits(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
) {
  const state = planOn(p, item, items, standard)?.state;
  return state === "approved" ? undefined : state;
}
/**
 * Whether an agent may start on some work, as far as the owner's go-ahead goes. Never on what is
 * Done, whatever was said to it since: taking it up again ends that.
 */
const mayStart = (marks: Marks, item: Item, items: ReadonlyMap<string, Item>) =>
  item.stage !== "Done" && takenIn(item) && goAheadIn(marks, item, items).state === "approved";
/**
 * Whether the owner's go-ahead keeps an agent from claiming work of theirs, at the level it has:
 * it has no approved plan, or they haven't taken it in. What else bars a claim is in work.ts.
 */
export const claimWaits = (
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
) =>
  levelFor(p, item, items, standard) === "hands-on" &&
  takesPlans(item) &&
  !begun(item) &&
  !mayStart(marks(p), item, items);
/**
 * The owner's work an agent's own step waits for, where the owner checks everything: the
 * nearest above it, while that is neither begun nor could be, for want of a go-ahead or because
 * it waits for other work. Undefined when the step may start, and for anything that is no
 * agent's step.
 */
function stepWaits(p: Project, step: Item, items: ReadonlyMap<string, Item>, standard: Standard) {
  const tasks = agentTasks(p);
  if (!tasks.has(step.id)) return undefined;
  if (levelOf(p, step, items, standard).level !== "hands-on") return undefined;
  const on = ownerOf(step, items, tasks);
  const free = begun(on) || (mayStart(marks(p), on, items) && !blockedBy(on, items).length);
  return free ? undefined : on;
}
/** The keys of what some work still waits for. */
const waitsOn = (p: Project, item: Item, items: ReadonlyMap<string, Item>) =>
  blockedBy(item, items).map((id) => itemKeys(p).get(id) ?? id.slice(0, 8));
/** The time that keeps the owner's work from being started or gone on with, or null (PH-4). */
const gateAt = (p: Project, item: Item, items: ReadonlyMap<string, Item>, now: Date) =>
  timeGate(p, ownerOf(item, items, agentTasks(p)), now);
/**
 * When some work can be claimed, apart from what the owner says to a plan: "once its hold is
 * lifted". The first thing a claim would be refused for, or undefined when it can be now. An
 * agent told to claim work it can't have would try again and again.
 */
function claimAfter(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  now: Date,
  { agent, names = hubNames }: { agent: string | undefined; names?: Names | undefined },
) {
  const gate = gateAt(p, item, items, now);
  if (gate?.reason === "sessionPaused") return "once the owner resumes its work session";
  if (gate) return "once the owner or the coordinator has given it more time";
  if (item.hold) return "once its hold is lifted";
  const epic = heldByEpic(p, item, items, { now: now.getTime(), agent });
  if (epic)
    return `once the owner has moved its epic ${itemKeys(p).get(epic.id) ?? epic.id.slice(0, 8)} from ${names.Later} to ${names.Now} or ${names.Next}, or given it to you by name`;
  const first = waitsOn(p, item, items);
  return first.length ? `once ${listed(first)} ${first.length > 1 ? "are" : "is"} done` : undefined;
}
/**
 * Why an agent's plan for `on` can't be asked, or undefined when it can. Whatever way it comes,
 * the owner reads a plan with Hub's own answers and nothing else to choose.
 */
export function planWrong(
  p: Project,
  on: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
  { decide: d, blocks }: Pick<Extract<Action, { type: "ask" }>, "decide" | "blocks">,
  now: Date,
  agent: string,
) {
  const { options, fallback } = planAsk("", "");
  const { recommend, options: given } = d ?? {};
  const own = JSON.stringify(given) !== JSON.stringify(options) || d?.fallback !== fallback;
  if (own || blocks || recommend !== undefined) return planWords.answers;
  if (!d.why || drawsNothing(d.why)) return planWords.empty;
  if (!takesPlans(on)) return planWords.kinds;
  if (levelFor(p, on, items, standard) !== "hands-on") return planWords.unasked;
  if (!takenIn(on)) return untakenHere(p, on);
  const key = itemKeys(p).get(on.id) ?? on.id;
  if (on.stage === "Done") return planWords.finished(key, standard.names);
  const then = claimAfter(p, on, items, now, { agent, names: standard.names });
  if (begun(on)) {
    const gate = gateAt(p, on, items, now);
    return gate ? planWords.stopped(key, gateWords(gate)) : planWords.started(key, then);
  }
  const go = goAhead(p, on, items);
  if (go.bug) return planWords.bug(key, then);
  if (go.state === "approved") return planWords.approved(key, itemKeys(p).get(go.on), then);
  return go.state === "waiting" ? notYet(p, on, go, { then, names: standard.names }) : undefined;
}
/**
 * Why an agent's write may not stand, when it leaves any of the owner's issues or subtasks begun
 * where they approve plans first, and it wasn't before, or undefined. Like `loosened` it looks at
 * every item and only at the result: a claim, an edit, work that is reopened, and begun work that
 * is moved there or goes along with its epic. `next` is the project with the write, so what the
 * write itself changed ends an approval too. Nothing about it is kept, as it may be refused.
 *
 * An agent's own step goes by the owner's work it is for, or all of that could be done in steps:
 * it starts once that work is begun, or has a go-ahead and waits for nothing else. One an agent
 * finishes from To do has started too. One that has begun can always be finished, unless it is moved to other work.
 */
export function unplanned(
  p: Project,
  next: Project,
  { before, after }: Record<"before" | "after", ReadonlyMap<string, Item>>,
  standard: Standard,
  wrote: string | undefined,
) {
  const strict = (item: Item, items: ReadonlyMap<string, Item>) =>
    levelOf(p, item, items, standard).level === "hands-on";
  const made = madeIn(next);
  const stepsIn = (items: ReadonlyMap<string, Item>) => {
    const steps = [...items.values()].filter((i) => taskAmong(i, items, made));
    const ids = new Set(steps.map((i) => i.id));
    /** The work an agent's step is for, or undefined for anything else. */
    return (item: Item) => (ids.has(item.id) ? ownerOf(item, items, ids) : undefined);
  };
  const [wasFor, isFor] = [stepsIn(before), stepsIn(after)];
  /** Each item that has begun with this write, and the work whose go-ahead it needs. */
  const began = [...after.values()].flatMap((item) => {
    const was = before.get(item.id);
    const on = isFor(item);
    const had = !!was && begun(was);
    if (!on) {
      if (!begun(item) || !takesPlans(item) || !strict(item, after)) return [];
      return had && !wasFor(was) && strict(was, before) ? [] : [{ item, on: item }];
    }
    if (item.stage === "To do" || begun(on) || !strict(item, after)) return [];
    if (had && wasFor(was)?.id === on.id) return [];
    return was && was.stage !== "To do" && item.stage === "Done" ? [] : [{ item, on }];
  });
  if (!began.length) return undefined;
  // The write may have ended a plan that waits, by starting the work. It still counts here.
  const { plans } = marks(p);
  const now = { ...marksIn(next), plans };
  const early = ({ on }: { on: Item }) => !mayStart(now, on, after);
  // What the owner's own work waits for has its own refusal, at every level.
  const wrong = began.filter(
    (one) => early(one) || (one.on !== one.item && blockedBy(one.on, after).length > 0),
  );
  const named = wrong.find(({ item }) => item.id === wrote) ?? wrong[0];
  if (!named) return undefined;
  const { item, on } = named;
  const words = early(named)
    ? startWords(p, before.get(on.id) ?? on, before, standard)
    : planWords.blocked(itemKeys(p).get(on.id) ?? on.id.slice(0, 8), waitsOn(p, on, after));
  return on === item ? words : planWords.step(words);
}
/**
 * The same for one piece of work as it is, before anything else is looked at: undefined when it
 * is begun, needs no plan, or may start.
 */
export function startBars(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
) {
  if (!takesPlans(item) || begun(item)) return undefined;
  return mayStart(marks(p), item, items) ? undefined : startWords(p, item, items, standard);
}
/** Why nobody begins on something that isn't planned, where the owner checks everything. */
function untakenHere(p: Project, item: Item) {
  if (waitsInTriage(item)) return levelWords.triage;
  return !outOfPlan(p, item) && ownersAway(p, item.id) ? levelWords.ownersAway : levelWords.restore;
}
/**
 * What an agent does instead of starting some work, as it is before the write: send a plan,
 * from wherever it is, or wait for the owner's answer.
 */
function startWords(p: Project, item: Item, items: ReadonlyMap<string, Item>, standard: Standard) {
  const key = itemKeys(p).get(item.id) ?? item.id.slice(0, 8);
  if (levelOf(p, item, items, standard).level !== "hands-on") {
    if (takenIn(item)) return planWords.movedIn(key, standard.names);
    return waitsInTriage(item)
      ? planWords.findingIn(key, standard.names)
      : planWords.putAwayIn(key);
  }
  if (!takenIn(item)) return untakenHere(p, item);
  // Approved as it is, it is what the same write changes that ends that.
  const why =
    item.stage === "Done"
      ? planWords.done(key, standard.names)
      : (notYet(p, item, goAhead(p, item, items), { names: standard.names }) ??
        planWords.apart(key));
  return item.hold ? `${why} ${planWords.held}` : why;
}

/** What decides on an idea that belongs to no project. All else in the planning journal adds to it. */
const decidesIdea = new Set<PlanAction["type"]>(["promote", "move", "drop", "back"]);
/**
 * Why no agent does this to an idea that belongs to no project, or undefined: what becomes of one
 * is the owner's at every level (B65), as is whether an idea in a project is worth building. Made
 * a project, it starts with work that the history has as theirs.
 */
export const ideaWrong = ({ type }: Pick<PlanAction, "type">) =>
  decidesIdea.has(type) ? levelWords.freeIdea : undefined;

/**
 * Whether an agent's close of this work may be picked for the owner to look at: an issue or a
 * subtask, in a project where any part is Delegated. Not only in that part, or an agent could move
 * work to where none is picked and close it there. A close of either needs a note everywhere.
 */
export function pickable(p: Project, item: Item, standard: Standard) {
  return roundCounts(item) && partDelegated(p, standard);
}
/**
 * Whether any part of a project is Delegated: the project as it applies, an area, or the package of
 * the open work session.
 */
export function partDelegated(p: Project, { review, now }: Standard) {
  const { own, areas } = levelsIn(p);
  const parts = [own ?? review, ...areas.values(), openPackage(p, now)];
  return parts.some((set) => set?.level === "delegated");
}

/** For what is asked of some work alone, and not of an agent. */
export const noAgent = { agent: "", client: "" };
/**
 * An agent as the rules on who did some work and who may close it see it (`Who`), where that work is
 * now. Whoever asks for a place the work isn't in, such as one it would move to, puts that together.
 */
export function whoAt(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
  { agent, client }: Pick<Who, "agent" | "client">,
): Who {
  const { level, coordinator: closer } = levelOf(p, item, items, standard);
  const kept = !!keptSince(p, item, standard.now)?.theirs;
  return { agent, client, level, closer, kept };
}

/**
 * What is still owed to the owner on some work, so that the next close that may be
 * picked is: `look` when a spot check on it ended before they answered, `again` when
 * they sent it back, moved it back out of Review by hand or reopened it. Nothing once
 * they pass or close it themselves.
 */
export function owed(p: Project, id: string): "look" | "again" | undefined {
  const known = requests(p);
  let due: "look" | "again" | undefined;
  let stage: Item["stage"] | undefined;
  for (const { work: w, actor } of p.history) {
    if (!w || !("item" in w) || w.item.id !== id) continue;
    const was = stage;
    stage = w.item.stage;
    const owner = actor === "Owner";
    const spot = w.resolve?.find((r) => known.get(r.id)?.raise.spot)?.outcome;
    const undone = stage === "To do" || stage === "Doing";
    if (owner && ((was === "Review" && undone) || (was === "Done" && stage !== "Done")))
      due = "again";
    else if (spot === "ended") due = "look";
    else if (owner && stage === "Done" && (was !== "Done" || spot === "passed")) due = undefined;
  }
  return due;
}

/**
 * What an agent's close that may be picked still lacks, or undefined. The note is all
 * the owner has for work they don't look at, so it says something and hides nothing,
 * and only `close` asks for one. Work on hold can't be closed either way, so it says that.
 */
export function noteMissing(a: Action, { hold }: Item) {
  if (a.type !== "close")
    return {
      reason: "forbidden" as const,
      words: hold ? levelWords.heldWithNote : levelWords.closeWithNote,
    };
  if (!a.note || drawsNothing(a.note))
    return { reason: "invalid" as const, words: hold ? levelWords.heldNote : levelWords.note };
  return inert(a.note) ? undefined : { reason: "invalid" as const, words: hiddenText };
}

/**
 * Why an agent's write may not stand, when it leaves any of the owner's work
 * where they check less than before, or where another agent may close it (B138), or undefined. Into
 * Hands-on it may, since there no agent closes anything. It looks at every item and
 * only at the result, so a way nobody thought of is refused as well. Finished
 * work and findings count too: an agent could else move them first and reopen
 * or take them in later. An agent's own tasks don't. `before` and `after` are the
 * items without and with the write. `wrote` is the item the write names, which
 * the reason names first. `joins` is a report that the coordinator of a package just accepted into
 * it, which triage has judged: whatever else that write moves is held against it (B138).
 */
export function loosened(
  p: Project,
  { before, after }: Record<"before" | "after", ReadonlyMap<string, Item>>,
  standard: Standard,
  { wrote, joins }: { wrote: string | undefined; joins?: string | undefined },
) {
  if (!levelsIn(p).areas.size && !openPackage(p, standard.now)) return undefined;
  const tasks = agentTasks(p);
  // An agent's write changes no level, so both are judged by the project as it was.
  const moved = [...before.values()].flatMap((was) => {
    const now = after.get(was.id);
    if (tasks.has(was.id) || !now || was.id === joins) return [];
    const [had, has] = [levelOf(p, was, before, standard), levelOf(p, now, after, standard)];
    const less = looser(has.level, had.level);
    const other = has.level !== "hands-on" && has.coordinator !== had.coordinator;
    return less || other ? [{ id: was.id, less }] : [];
  });
  const named = moved.find((i) => i.id === wrote) ?? moved[0];
  if (!named) return undefined;
  const key = itemKeys(p).get(named.id) ?? named.id.slice(0, 8);
  return named.less
    ? `This would put ${key} where the owner reviews less. Only the owner does that.`
    : `This would change who may close ${key}. Only the owner does that.`;
}

/**
 * The level of an item as agents read it, or undefined for a task of an agent's own: that
 * closes with its review at every level, so a level would only mislead.
 */
export function levelFor(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
) {
  return agentTasks(p).has(item.id) ? undefined : levelOf(p, item, items, standard).level;
}
/**
 * What agents read beside an item of how it is checked there: its level, and the one agent the
 * owner chose to close what others finish, where they chose one (B138). Neither for a task.
 */
export function toldOf(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
): { level?: ReviewLevel; coordinator?: string } {
  if (agentTasks(p).has(item.id)) return {};
  const { level, coordinator } = levelOf(p, item, items, standard);
  return { level, ...(coordinator === undefined ? {} : { coordinator }) };
}
/** What a level means for an agent, in one sentence. None may promise what Hub would refuse. */
export const agentWords = {
  held: "This is on hold, so nobody closes it until the hold is lifted. Read this again then.",
  owners:
    "As it stands only the owner closes this, whatever the level here, so send it to review once it's finished.",
  bug: "This bug comes from a failed review, so sending it to review closes it unless something in it has to go to the owner.",
  bugHandsOn:
    "The owner reviews everything here, so send this fix to review, and they see it in their next review.",
  handsOn:
    "The owner reviews everything here, so no agent closes their work or decides on findings: send what you finish to review.",
  planNeeded:
    "The owner approves plans here first: send yours with decide and plan: true, and don't start until they say go ahead.",
  planWaiting: "A plan for this waits for the owner, so nobody starts until they say go ahead.",
  planApproved:
    "The owner said go ahead to a plan for this. Read it with requests, claim the work and follow it, then send it to them with review.",
  planTurnedDown:
    "The owner turned down the last plan for this. Read why with requests, then send a new one with decide and plan: true.",
  triage: "Only the owner takes in work here, so leave this until they do.",
  own: "You did or filed this yourself, so you can't close it. Once it's finished, send it to review.",
  ownDelegated:
    "This is your own, so another agent closes it once it's in review. If a helper of yours does it, you may, once you have reviewed it.",
  withOwner: "This is with the owner for review, so leave it to them.",
  // A grant for one project has no tool that closes the owner's work.
  sendCheckpoints: "Send finished work here to review. You can't close it.",
  sendDelegated:
    "Agents review each other's work here, so send yours to review and the owner or another agent closes it, never you.",
  small:
    "You may close what someone else did here if it's small and internal and its tests pass, with a note that says what you checked and how. New features, visible changes and security go to the owner.",
  delegated:
    "Agents review each other's work here: look at what someone else delivers, then close it with a note that says what you checked and how, send it back, or leave it to the owner.",
} as const;
/** Whether Hub has heard from an agent with full access of this name in the last hours. */
export const heard = (there: There | undefined, name: string) =>
  presentIn(there).some((one) => one.name === name);
/**
 * Whether the agent some work names to review it is asked first, once `who` sends it. Always where
 * the owner chose nobody (B138). Where they did, that one goes on with it once Hub hasn't heard
 * from the named one for hours. So a review is asked for as long as Hub hears from either of them.
 * What the coordinator did itself waits for the named one alone. Work that names the coordinator
 * goes to it as all work does there. `item` is as the review leaves it.
 */
export function asksFirst(
  p: Project,
  item: Item,
  who: Who,
  { name, there }: { name: string; there: There | undefined },
) {
  const { closer } = who;
  if (closer === undefined) return true;
  if (name === closer) return !looksFirst(item, who) && heard(there, name);
  const own = closer === who.agent || ledItself(p, item, closer);
  return heard(there, name) || (!own && heard(there, closer));
}
/**
 * Why agents that were named aren't there, as another agent reads it (B89): "it isn't connected",
 * or "Hub hasn't heard from it lately". Several can have a reason each.
 */
export function awaySays(names: readonly string[], there: There | undefined) {
  const parts: string[] = [];
  const say = (is: (why: Away | undefined) => boolean, words: (who: string[]) => string) => {
    const who = names.filter((name) => is(awayOf(there, name)));
    if (who.length) parts.push(words(who));
  };
  const called = (who: string[], all: string) =>
    who.length < names.length ? listed(who) : who.length > 1 ? all : "it";
  const verb = (who: string[], one: string, more: string) => (who.length > 1 ? more : one);
  say(
    (why) => !why,
    (who) => `${called(who, "they")} ${verb(who, "isn't", "aren't")} connected`,
  );
  say(
    (why) => !!why && "since" in why,
    (who) => `Hub hasn't heard from ${called(who, "them")} lately`,
  );
  say(
    (why) => !!why && "limited" in why,
    (who) => `${called(who, "they")} ${verb(who, "doesn't", "don't")} have full access`,
  );
  return listed(parts);
}
/**
 * The same where the owner chose the one agent that closes what others finish (B138). The first
 * four are for all the others, and `away` is for when that agent isn't there, with why. At
 * Checkpoints that agent looks first, and closes only what is small and internal (B155).
 */
export const ledWords = {
  delegated: (name: string) =>
    `Send finished work here to review. ${name} reviews and closes it, so don't ask the owner to.`,
  away: (name: string, there?: There) =>
    `Send finished work here to review. ${name} reviews and closes work here, but ${awaySays([name], there)}, so for now it goes to the owner.`,
  checkpoints: (name: string) =>
    `Send finished work here to review. ${name} looks at it first, closes what is small and internal, and passes the rest on to the owner.`,
  sent: (name: string) =>
    `This is in review, and only ${name} or the owner closes it, so go on with something else.`,
  /** Where that agent did some of it. */
  theirs: (name: string) =>
    `Send finished work here to review. ${name} closes work here, but did some of this one, so it goes to the owner.`,
  sentOwn: "This is in review, and only the owner closes it, so go on with something else.",
  /** What that agent reads itself. */
  yours:
    "You review finished work here. Close it with a note that says what you checked and how, send it back, or leave it to the owner.",
  /** The same at Checkpoints. */
  small:
    "You review finished work here first. Close with a note only what is small, internal and tested. Hand new features, visible changes, security and doubts to the owner, or send it back.",
  own: "You did this or part of it yourself, so you can't close it: once it's in review, only the owner does.",
  ownDelegated:
    "You did this or part of it yourself, so only the owner closes it once it's in review. If a helper of yours did it, you may, once you have reviewed it.",
  /** While it waits for whoever was asked to look first. */
  ownWaits: (names: string) =>
    `You did this or part of it yourself. It waits for a review by ${names}, and after that only the owner closes it.`,
  /** For what it has only filed or begun: that isn't doing it, once someone else has. */
  begun:
    "Once another agent sends this to review, you review it and close it. What you send in yourself, only the owner closes.",
  begunSmall:
    "Once another agent sends this to review, you look at it before the owner, and close it if it's small and internal. What you send in yourself, only the owner closes.",
  begunDelegated:
    "Once another agent sends this to review, you review it and close it. What you send in yourself, only the owner closes, unless a helper of yours did it.",
  /** For an epic or a milestone that isn't ready to be looked at as a whole. */
  whole:
    "Once everything under this is done or dropped, you review it as a whole and close it, if another agent did any of it. Otherwise only the owner does.",
  /** Goes before any of these where an agent is asked to look first. */
  first: (name: string) => `This names ${name} to look at it first.`,
} as const;
/** The same for work that other agents still have to review. */
export const waitsWords = (names: string[]) =>
  names.length === 1
    ? `This waits for a review by ${names[0]}, so you can't close it before that is settled.`
    : `This waits for reviews by ${listed(names)}, so you can't close it before those are settled.`;
/** The same for work that isn't delivered yet and names another agent to review it. */
export const reviewerWords = (name: string) =>
  `This names ${name} to review it first, so once it's finished you can't close it before that is settled.`;
/** What an approved plan means while nobody can claim the work: `then` is when they can. */
export const planLater = (then: string) =>
  `The owner said go ahead to a plan for this. Nobody can claim it now, so read the plan with requests and claim the work ${then}.`;
/** The same for work someone else has a live claim on. */
export const claimedWords = (worker: Item["worker"]) => {
  const owner = worker?.kind === "Human" && worker.name === "Owner";
  const who = owner ? "The owner" : (worker?.name ?? "Someone else");
  return `${who} is working on this now, so you can't close it before they let go of it.`;
};
/** The same for an agent's own step, by how it stands with the owner's work it is for. */
export const stepWords = {
  needed: (key: string) =>
    `This is a step of ${key}, which isn't in work: send a plan for ${key} first, with decide and plan: true, and don't start until the owner says go ahead.`,
  waiting: (key: string) =>
    `This is a step of ${key}, and a plan for that waits for the owner, so nobody starts until they say go ahead.`,
  /** With a go-ahead, or needing none, what is left is the work it comes after. */
  approved: (key: string, first: string[]) =>
    `This is a step of ${key}, which waits for ${listed(first)}, so leave it until ${first.length > 1 ? "those are" : "that is"} done.`,
  "turned-down": (key: string) =>
    `This is a step of ${key}, and the owner turned down the last plan for that. Read why with requests, then send a new one for ${key} with decide and plan: true.`,
  triage: (key: string) =>
    `This is a step of ${key}, which the owner hasn't taken in, so leave it.`,
  done: (key: string) =>
    `This is a step of ${key}, which is done, so leave it unless that is taken up again.`,
};
/** What an agent is told of its own step that can't start yet, by the work `on` it is for. */
function stepSays(p: Project, on: Item, items: ReadonlyMap<string, Item>) {
  const key = itemKeys(p).get(on.id) ?? on.id.slice(0, 8);
  if (on.stage === "Done") return stepWords.done(key);
  if (!takenIn(on)) return stepWords.triage(key);
  return stepWords[goAhead(p, on, items).state](key, waitsOn(p, on, items));
}
const planSays: Record<PlanState, string> = {
  needed: agentWords.planNeeded,
  waiting: agentWords.planWaiting,
  approved: agentWords.planApproved,
  "turned-down": agentWords.planTurnedDown,
};
/**
 * What the level of an item means for the agent that reads it (B63). For work in Review,
 * `agentSays` in coordinators.ts comes first, so nothing else gives this to an agent. It comes with the
 * item, so a connector with an older guide learns it as well. `full` is full access, the
 * only kind of grant that can close the owner's work, and `now` tells a live claim from one
 * that has run out. `there` is who with full access Hub has heard from: without the agent the
 * owner chose, finished work goes to the owner. Undefined for an agent's task, unless that
 * can't start yet.
 */
export function levelSays(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
  {
    agent,
    client,
    full,
    now,
    there,
  }: { agent: string; client: string; full: boolean; now: number; there?: There | undefined },
) {
  const { names: called } = standard;
  const has = item.lease?.client === client && Date.parse(item.lease.until) > now;
  const begins = item.stage === "To do" || item.stage === "Doing";
  const closed = begins && !has ? closedSays(p, client, item, items, now) : undefined;
  if (closed) return closed;
  // Nobody starts on it before its epic's turn, whatever else is said of it (B153).
  const later =
    item.stage === "To do" && takesPlans(item) && takenIn(item)
      ? heldByEpic(p, item, items, { now, agent })
      : undefined;
  if (agentTasks(p).has(item.id)) {
    if (later) return heldByEpicWords(p, item, later, called);
    const on = item.stage === "To do" ? stepWaits(p, item, items, standard) : undefined;
    return on && stepSays(p, on, items);
  }
  const who = whoAt(p, item, items, standard, { agent, client });
  const { level, closer } = who;
  const open = item.stage !== "Done";
  if (open && item.hold) return agentWords.held;
  // Before who closes it, since it can't be started yet.
  const plan = planOn(p, item, items, standard);
  const reader = { agent, names: called };
  const then = plan?.state === "approved" && claimAfter(p, item, items, new Date(now), reader);
  if (then) return planLater(then);
  if (later) return heldByEpicWords(p, item, later, called);
  if (plan) return planSays[plan.state];
  if (level === "hands-on" && open && takesPlans(item) && !takenIn(item)) return agentWords.triage;
  if (open && ownersToClose(p, item)) return agentWords.owners;
  if (open && item.found && level === "hands-on") return agentWords.bugHandsOn;
  if (closesItself(p, item, items, standard) && open) return agentWords.bug;
  if (level === "hands-on") return agentWords.handsOn;
  // An agent handed it to them and they haven't answered, or it names a person to check it.
  if (open && withTheOwner(p, item, who))
    return item.check?.kind === "verify" ? agentWords.withOwner : agentWords.owners;
  const lead = closer !== undefined && closer === agent && full;
  /** With who is asked first, where that is someone else, for work that isn't sent yet. */
  const asked = (says: string) => {
    const name = open && item.stage !== "Review" ? reviewerOf(item) : undefined;
    if (!name || name === agent || name === closer || ledItself(p, item, name)) return says;
    return asksFirst(p, item, who, { name, there }) ? `${ledWords.first(name)} ${says}` : says;
  };
  if (closer !== undefined && !lead) {
    const own = ledItself(p, item, closer);
    if (item.stage === "Review") return own ? ledWords.sentOwn : ledWords.sent(closer);
    if (own) return asked(ledWords.theirs(closer));
    if (!heard(there, closer)) return asked(ledWords.away(closer, there));
    return asked(ledWords[level](closer));
  }
  if (!full) return level === "delegated" ? agentWords.sendDelegated : agentWords.sendCheckpoints;
  if (!lead && openOn(p, item).some((r) => namesItsOwn(p, r, item, who))) return itsOwnWords;
  if (lead && open && wholeOf(p, item) && !deliveredHere(p, item, who)) return ledWords.whole;
  if (open && ownWork(p, item, who)) {
    // What someone else sent since is no helper's of this agent.
    const helped = helperCounts(p, item, who) && (item.stage !== "Review" || sentIt(p, item, who));
    if (!lead) return helped ? agentWords.ownDelegated : agentWords.own;
    const names = item.stage === "Review" ? reviewersIn(openOn(p, item)) : [];
    if (names.length) return ledWords.ownWaits(listed(names));
    if (item.stage !== "Review" && !deliveredHere(p, item, who))
      return asked(
        level !== "delegated"
          ? ledWords.begunSmall
          : helped
            ? ledWords.begunDelegated
            : ledWords.begun,
      );
    return asked(helped ? ledWords.ownDelegated : ledWords.own);
  }
  // The agent the owner chose waits for no other agent's review.
  const names = lead ? [] : reviewsBefore(p, item, who);
  if (names.length) return waitsWords(names);
  // Another's, since work this agent has a claim on is its own.
  const claimed = !!item.lease && Date.parse(item.lease.until) > now;
  // Its review will ask that agent first, unless it is the one working on it.
  const first = open && !lead && item.stage !== "Review" ? reviewerOf(item) : undefined;
  const itself =
    first && ((claimed && item.worker?.name === first) || reviewsItself(p, item, first, who));
  // Nor does it wait for one that isn't there, where any other may settle that review (B89).
  const gone = first && level === "delegated" && there && !heard(there, first);
  if (first && first !== agent && !itself && !gone) return reviewerWords(first);
  if (claimed) return claimedWords(item.worker);
  if (level === "delegated") return lead ? asked(ledWords.yours) : agentWords.delegated;
  if (lead) return asked(ledWords.small);
  return agentWords.small;
}

import type { Project } from "../contracts";
import { drawsNothing, hiddenText, inert } from "../contracts/requests";
import {
  type Item,
  type ReviewLevel,
  type ReviewSetting,
  reviewLevels,
  type WorkCommand,
} from "../contracts/work";
import { itemKeys } from "./keys";
import { listed, ownersToClose, ownWork, requests, reviewsBefore } from "./requests";
import { agentMade, agentTasks, perProject } from "./tiers";

/**
 * How much the owner checks (H36, ADR 0044, "B63 notes"). A level is judged at
 * each write and never stored on the work, so a change holds from the next write
 * on. Only the owner sets one.
 */

type Action = WorkCommand["action"];
/**
 * What an agent's write is judged by, beside the project. `standard` is the
 * default for every project without its own level, or undefined when the owner
 * has set none. `pick` is the draw for this write: whether a close that may be
 * picked for the owner to look at is. Whoever names an agent has to say both.
 */
export type Judged = { standard: ReviewSetting | undefined; pick: boolean };
/** One close in this many is picked, by a draw nobody can foresee. */
export const spotEvery = 5;
/** The level of some work, the agent who checks there, and whose setting decides it. */
export type Standing = ReviewSetting & {
  from: "area" | "project" | "default" | "hub";
  /** The epic whose level it is, when it is an area's. */
  area?: string;
};

/** The levels by name, as the owner reads them. */
export const levelNames: Record<ReviewLevel, string> = {
  "hands-on": "Hands-on",
  checkpoints: "Checkpoints",
  delegated: "Delegated",
};
/** What a level refuses, or what is refused about a level, in plain words. */
export const levelWords = {
  set: "Only the owner sets how much they check.",
  same: "That changes nothing about how much you check here.",
  area: "Set how much you check for the project, or for one of its areas: a top-level epic you have taken in.",
  noChecker: "Hub can't send work to an agent you name to check it yet. Leave the agent out.",
  noPlans: "Hub doesn't take plans yet. Ask a question with options instead.",
  add: "Only the owner adds work here. Send it to their triage with issue.",
  triage: "Only the owner takes in or puts away work here. Leave it in their triage.",
  dismiss: "Only the owner puts away work here. If you think it should go, ask them with decide.",
  restore:
    "Only the owner brings back work that was put away here. Send it to their triage with issue, and say why.",
  promote:
    "The owner checks everything, so only they make a project of an idea. Add what you have to the idea as a turn, and leave the rest to them.",
  byHand: "Moved to Review by hand, this would wait for the owner with nothing to check.",
  closeWithNote: "Close this with close and a note, once it is in Review.",
  heldWithNote:
    "It is on hold. Once the hold is lifted, close it with close and a note, from Review.",
  note: "Say in note what you checked and how. It may be all the owner sees.",
  heldNote:
    "It is on hold. Once the hold is lifted, close it with a note that says what you checked and how. It may be all the owner sees.",
  spot: "Only the owner answers a spot check.",
  putAway: "Hub picked this work for the owner to look at, so only they put it away.",
} as const;

/**
 * The project's own setting and those of its areas, from history: the newest
 * entry counts, and `null` follows the level above again. An entry that isn't
 * the owner's sets nothing. No write makes one, and none would loosen anything.
 */
export const levelsIn = perProject((p) => {
  let own: ReviewSetting | undefined;
  const areas = new Map<string, ReviewSetting>();
  for (const { work: w, actor } of p.history) {
    if (w?.type !== "level" || actor !== "Owner") continue;
    const { level, reviewer, capability } = w;
    const set = level === null ? undefined : { level, ...(reviewer ? { reviewer } : {}) };
    if (capability === undefined) own = set;
    else if (set) areas.set(capability, set);
    else areas.delete(capability);
  }
  return { own, areas: areas as ReadonlyMap<string, ReviewSetting> };
});

/**
 * How much the owner checks an item: the nearest epic with a level decides, the
 * item itself included, then the project, then the default, then Checkpoints.
 * The nearest and not the topmost, or an owner who puts a Hands-on area under
 * another epic would loosen it without noticing. `item` may be as a write would
 * leave it. Not kept with the project: the default changes without a revision.
 */
export function levelOf(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: ReviewSetting | undefined,
): Standing {
  const { own, areas } = levelsIn(p);
  const seen = new Set<string>();
  let at: Item | undefined = item;
  while (at && areas.size && !seen.has(at.id)) {
    seen.add(at.id);
    const set = areas.get(at.id);
    if (set) return { ...set, from: "area", area: at.id };
    at = at.parent ? items.get(at.parent) : undefined;
  }
  if (own) return { ...own, from: "project" };
  if (standard) return { ...standard, from: "default" };
  return { level: "checkpoints", from: "hub" };
}

/** Whether the owner checks less at `a` than at `b`. */
const looser = (a: ReviewLevel, b: ReviewLevel) =>
  reviewLevels.indexOf(a) > reviewLevels.indexOf(b);
/** The stricter of two levels, for a write that moves work and closes it at once. */
export const stricter = (a: ReviewLevel, b: ReviewLevel) => (looser(a, b) ? b : a);

/** Whether the owner's setting is the same in both: a level, and the agent who checks. */
export const sameSetting = (a: ReviewSetting | undefined, b: ReviewSetting | undefined) =>
  a?.level === b?.level && a?.reviewer === b?.reviewer;

/** Why the owner's `level` action can't be, in plain words, or undefined when it can. */
export function levelWrong(
  p: Project,
  { level, reviewer, capability }: Extract<Action, { type: "level" }>,
  items: ReadonlyMap<string, Item>,
) {
  // Until step 8 of B63 sends work to that agent, a name would promise what nothing does.
  if (reviewer !== undefined) return levelWords.noChecker;
  const { own, areas } = levelsIn(p);
  const had = capability === undefined ? own : areas.get(capability);
  if (capability !== undefined && level !== null) {
    const epic = items.get(capability);
    const planned = epic?.suggestion === undefined || epic.suggestion === "accepted";
    if (epic?.kind !== "Epic" || epic.parent || !planned) return levelWords.area;
  }
  return (had?.level ?? null) === level ? levelWords.same : undefined;
}

/**
 * Whether the owner's next check of the work a bug was found in is sure to come and to
 * list the bug. In Hands-on a bug closes on its own review only then, or nobody would
 * look at the fix. So that work:
 * - is in Hands-on too, or an agent could close it.
 * - can't close itself, as another bug can and a step an agent made. Not even when the
 *   owner marked it, since they may clear the mark after this bug has closed.
 * - hasn't been put away, nor been Done since the bug was filed: once the owner accepted
 *   it, an agent could reopen it for the bug to close and never send it to them again.
 * - isn't in Review. The owner may have read that check with the bug still open, and their
 *   answer may be on its way: then neither it nor the next check would show them the fix.
 */
export function checkComes(
  p: Project,
  bug: Item,
  items: Map<string, Item>,
  standard: ReviewSetting | undefined,
) {
  const failed = items.get(requests(p).get(bug.found ?? "")?.on ?? "");
  if (!failed || failed.suggestion === "dismissed" || failed.stage === "Review") return false;
  if (failed.found || (failed.kind === "Subtask" && agentMade(p).has(failed.id))) return false;
  if (levelOf(p, failed, items, standard).level !== "hands-on") return false;
  const since = p.history.findIndex(({ work: w }) => w && "item" in w && w.item.id === bug.id);
  return !p.history
    .slice(since)
    .some(({ work: w }) => w && "item" in w && w.item.id === failed.id && w.item.stage === "Done");
}

/**
 * Why an agent can't move work to Review by hand where the owner checks everything: it
 * would wait for them with no check, and so with no word of what was done and fixed. It
 * says how to send it from where it is. `claimed` is when this agent has it, which a hold
 * doesn't stop. The caller looks first at what else bars a claim.
 */
export function byHandWords({ stage, hold }: Item, claimed: boolean) {
  const how = claimed
    ? "Send it with review instead."
    : hold
      ? "It is on hold. Once the hold is lifted, claim it, then send it with review."
      : stage === "Done"
        ? "Move it back to Doing and claim it, then send it with review."
        : "Claim it, then send it with review.";
  return `${levelWords.byHand} ${how}`;
}

/**
 * Refuses an agent that makes a project of an idea while the owner checks everything by
 * default. The new project starts with work, recorded as the owner's, and has no level of
 * its own yet, so the default is the one that holds.
 */
export function promoteWrong(standard: ReviewSetting | undefined) {
  return standard?.level === "hands-on" ? levelWords.promote : undefined;
}

/**
 * Whether an agent's close of this work needs a note and may be picked for the owner
 * to look at: an issue or a subtask, in a project where any part is Delegated. Not
 * only in that part, or an agent could move work to where neither is asked and close
 * it there. Epics and milestones close as in Checkpoints.
 */
export function pickable(p: Project, { kind }: Item, standard: ReviewSetting | undefined) {
  return (kind === "Issue" || kind === "Subtask") && partDelegated(p, standard);
}
/** Whether any part of a project is Delegated: the project as it applies, or an area. */
function partDelegated(p: Project, standard: ReviewSetting | undefined) {
  const { own, areas } = levelsIn(p);
  return [own ?? standard, ...areas.values()].some((set) => set?.level === "delegated");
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
 * where they check less than before, or undefined. It looks at every item and
 * only at the result, so a way nobody thought of is refused as well. Finished
 * work and findings count too: an agent could else move them first and reopen
 * or take them in later. An agent's own tasks don't. `before` and `after` are the
 * items without and with the write. `wrote` is the item the write names, which
 * the reason names first.
 */
export function loosened(
  p: Project,
  { before, after }: Record<"before" | "after", ReadonlyMap<string, Item>>,
  { standard }: Judged,
  wrote: string | undefined,
) {
  if (!levelsIn(p).areas.size) return undefined;
  const tasks = agentTasks(p);
  // An agent's write changes no level, so both are judged by the project as it was.
  const level = (item: Item, items: ReadonlyMap<string, Item>) =>
    levelOf(p, item, items, standard).level;
  const moved = [...before.values()].filter((was) => {
    const is = after.get(was.id);
    return !tasks.has(was.id) && !!is && looser(level(is, after), level(was, before));
  });
  const named = moved.find((i) => i.id === wrote) ?? moved[0];
  if (!named) return undefined;
  const key = itemKeys(p).get(named.id) ?? named.id.slice(0, 8);
  return `This would put ${key} where the owner checks less. Only the owner does that.`;
}

/**
 * The level of an item as agents read it, or undefined for a task of an agent's own: that
 * closes with its review at every level, so a level would only mislead.
 */
export function levelFor(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: ReviewSetting | undefined,
) {
  return agentTasks(p).has(item.id) ? undefined : levelOf(p, item, items, standard).level;
}
/** What a level means for an agent, in one sentence. None may promise what Hub would refuse. */
export const agentWords = {
  held: "This is on hold, so nobody closes it until the hold is lifted. Read this again then.",
  owners:
    "As it stands only the owner closes this, whatever the level here, so send it to review once it's finished.",
  bug: "A failed check found this bug, so its review closes it unless something in it has to go to the owner.",
  bugHandsOn:
    "The owner checks everything here, so send this fix to review, and they see it in their next check.",
  handsOn:
    "The owner checks everything here, so no agent closes their work or decides on findings: send what you finish to review.",
  own: "You did or filed this yourself, so you can't close it: once it's in review, the owner or another agent does.",
  // A grant for one project has no tool that closes the owner's work.
  sendCheckpoints:
    "Send finished work here to review: it goes to the owner to check, unless another agent looks at it first, and you can't close it.",
  sendDelegated:
    "Agents check each other's work here, so send yours to review and the owner or another agent closes it, never you.",
  small:
    "Finished work here goes to the owner, but you may close a small, low-risk fix with passing tests that someone else did.",
  smallNote:
    "Finished work here goes to the owner, but you may close a small, low-risk fix with passing tests that someone else did, with close and a note that says what you checked and how.",
  delegated:
    "Agents check each other's work here: look at what someone else delivers, then close it with a note that says what you checked and how, send it back, or leave it to the owner.",
} as const;
/** The same for work that other agents still have to review. */
export const waitsWords = (names: string[]) =>
  names.length === 1
    ? `This waits for a review by ${names[0]}, so you can't close it before that is settled.`
    : `This waits for reviews by ${listed(names)}, so you can't close it before those are settled.`;
/**
 * What the level of an item means for the agent that reads it (B63). It comes with the
 * item, so a connector with an older guide learns it as well. `full` is full access, the
 * only kind of grant that can close the owner's work. Undefined for an agent's task.
 */
export function levelSays(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: ReviewSetting | undefined,
  { agent, client, full }: { agent: string; client: string; full: boolean },
) {
  const level = levelFor(p, item, items, standard);
  if (!level) return undefined;
  const open = item.stage !== "Done";
  if (open && item.hold) return agentWords.held;
  if (open && ownersToClose(p, item)) return agentWords.owners;
  if (open && item.found) return level === "hands-on" ? agentWords.bugHandsOn : agentWords.bug;
  if (level === "hands-on") return agentWords.handsOn;
  if (!full) return level === "delegated" ? agentWords.sendDelegated : agentWords.sendCheckpoints;
  if (open && ownWork(p, item, agent, client)) return agentWords.own;
  const names = reviewsBefore(p, item, agent, client);
  if (names.length) return waitsWords(names);
  if (level === "delegated") return agentWords.delegated;
  return partDelegated(p, standard) ? agentWords.smallNote : agentWords.small;
}

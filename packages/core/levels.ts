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
import { requests } from "./requests";
import { agentTasks, perProject } from "./tiers";

/**
 * How much the owner checks (H36, ADR 0044, "B63 notes"). A level is judged at
 * each write and never stored on the work, so a change holds from the next write
 * on. Only the owner sets one.
 */

type Action = WorkCommand["action"];
/**
 * What an agent's write is judged by, beside the project: `standard` is the
 * default for every project without its own level, or undefined when the owner
 * has set none. Whoever names an agent has to say which.
 */
export type Judged = { standard: ReviewSetting | undefined };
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
  closeWithNote: "Close this with close and a note, once it is in Review.",
  note: "Say in note what you checked and how. It may be all the owner sees.",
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
 * Whether the work a bug was found in is still open, so that the owner's next
 * check of it lists the bug. In Hands-on a bug closes on its own review only
 * then: once that work is Done or put away, nobody would look at the fix.
 */
export function foundOpen(p: Project, bug: Item, items: ReadonlyMap<string, Item>) {
  const failed = items.get(requests(p).get(bug.found ?? "")?.on ?? "");
  return !!failed && failed.stage !== "Done" && failed.suggestion !== "dismissed";
}

/**
 * What an agent's close of the owner's work still lacks where the owner leaves the
 * checking to agents, or undefined. The note is all the owner has for work they
 * don't look at, so it says something and hides nothing, and only `close` asks for
 * one. Epics and milestones close as in Checkpoints.
 */
export function noteMissing(level: ReviewLevel, { kind }: Item, a: Action) {
  if (level !== "delegated" || (kind !== "Issue" && kind !== "Subtask")) return undefined;
  if (a.type !== "close") return { reason: "forbidden" as const, words: levelWords.closeWithNote };
  if (!a.note || drawsNothing(a.note))
    return { reason: "invalid" as const, words: levelWords.note };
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

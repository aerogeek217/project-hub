import type { Project } from "../contracts";
import type { decide, Resolution } from "../contracts/requests";
import type { Item } from "../contracts/work";
import { itemKeys } from "./keys";
import type { Request } from "./requests";
import { perProject } from "./tiers";

/**
 * Plans where the owner checks everything (B63, ADR 0044, "B63 notes"): how an agent means to
 * do some work, which the owner approves before anyone starts. A plan is a question with
 * Hub's own two answers, so it opens, waits and is settled as any request does. Whether an
 * approval still holds is worked out from the history and never stored. Free of work.ts and
 * levels.ts, which apply this.
 */

type Asked = ReturnType<typeof decide.parse>;
/** A plan as Hub asks it. The agent writes what it is, and nothing of what the owner can say. */
export const planAsk = (question: string, why: string): Asked & { why: string } => ({
  question,
  why,
  options: [{ title: "Go ahead" }, { title: "Not like this" }],
  fallback: "Nobody starts on it until you answer.",
  plan: true,
});
/** The owner's answers, by their place in what `planAsk` offers. */
export const planChoice = { go: 0, no: 1 } as const;
/** A plan, as against any other question. */
export const isPlan = (r: Pick<Request, "raise">) => r.raise.decide?.plan === true;

export type PlanState = "needed" | "waiting" | "approved" | "turned-down";
/**
 * How it stands with the owner's go-ahead for some work. `on` is the item the plan is on, the
 * work itself or what it is under. `lapsed` says that there was a go-ahead, on `on`, which has
 * ended or doesn't cover the item.
 * `bug` is a bug a check found: the owner's Fail asked for it, so it needs no plan.
 */
export type GoAhead = { state: PlanState; on: string; lapsed?: true; bug?: true };
type Plan = { id: string; on: string; sent: number; answer?: { go: boolean; at: number } };
export type Marks = {
  plans: ReadonlyMap<string, Plan[]>;
  /** The last entry since which an item isn't what the owner had read, by revision. */
  ended: ReadonlyMap<string, number>;
  /** When a failed check filed a bug. */
  found: ReadonlyMap<string, number>;
};
/**
 * What the history says about plans. An item stops being what the owner had read when an
 * agent files it, changes its title or description or moves it, and when it is Done or put
 * away, whoever does that. Nothing the owner does otherwise counts. Not kept, for a project as
 * a write would leave it: a refused write's result would otherwise answer for the next one.
 */
export function marksIn(p: Project): Marks {
  const items = new Map<string, Item>();
  const ended = new Map<string, number>();
  const found = new Map<string, number>();
  const plans = new Map<string, Plan[]>();
  const byId = new Map<string, Plan>();
  for (const { revision, actor, work: w } of p.history) {
    if (!w || !("item" in w)) continue;
    const { item, raise } = w;
    const was = items.get(item.id);
    items.set(item.id, item);
    const over = item.stage === "Done" || item.suggestion === "dismissed";
    if (over || (actor === "Agent" && changed(was, item))) ended.set(item.id, revision);
    if (!was && item.found) found.set(item.id, revision);
    if (raise?.decide?.plan) {
      const plan = { id: raise.id, on: item.id, sent: revision };
      byId.set(raise.id, plan);
      plans.set(item.id, [...(plans.get(item.id) ?? []), plan]);
    }
    for (const { id, outcome, choice } of w.resolve ?? []) {
      const plan = byId.get(id);
      if (!plan) continue;
      if (outcome === "answered") plan.answer = { go: choice === planChoice.go, at: revision };
      // Dismissed, or ended with nothing left to approve, it is as if it had never been sent.
      else plans.set(plan.on, plans.get(plan.on)?.filter((one) => one !== plan) ?? []);
    }
  }
  return { plans, ended, found };
}
/** The same for a project as it is, worked out once. */
export const marks = perProject(marksIn);
/** Whether a write changed what an item says or where it is, or made it. */
export function changed(was: Item | undefined, is: Item) {
  return was?.title !== is.title || was.description !== is.description || was.parent !== is.parent;
}
/**
 * Why a plan that waits on an item ends with a write, since nothing is left to approve, or
 * undefined when it stays. So the owner is never asked about work that has been started,
 * finished or put away, or that an agent has changed since they were asked.
 */
export function planOver(was: Item, is: Item, byAgent: boolean): Resolution["why"] {
  if (is.stage === "Done" || is.suggestion === "dismissed") return "closed";
  if (is.stage !== "To do") return "moved";
  return byAgent && changed(was, is) ? "superseded" : undefined;
}
/** The same in the plain words of an export. */
export const planEndings: Record<NonNullable<Resolution["why"]>, string> = {
  superseded: "an agent changed the work",
  closed: "the work was finished or put away",
  moved: "the work was started",
  returned: "the work was sent back",
};

/** The kinds that are work. An epic or a milestone holds some and needs no plan. */
export const takesPlans = ({ kind }: Item) => kind === "Issue" || kind === "Subtask";
/**
 * How it stands with the go-ahead for an item, wherever it is. A plan counts on the item or on
 * the work above it, up to the issue, while nothing between has ended it since it was sent. One
 * that waits comes first, or the owner's word that nobody starts would not hold. Then their
 * newest answer. A no needs a newer yes, whatever has changed since.
 */
export function goAheadIn(
  { plans, ended, found }: Marks,
  item: Item,
  items: ReadonlyMap<string, Item>,
): GoAhead {
  const filed = found.get(item.id);
  if (filed !== undefined && (ended.get(item.id) ?? 0) <= filed)
    return { state: "approved", on: item.id, bug: true };
  const seen = new Set<string>();
  let since = 0;
  let newest: (Required<Plan> & { holds: boolean }) | undefined;
  for (let at: Item | undefined = item; at && takesPlans(at) && !seen.has(at.id); ) {
    seen.add(at.id);
    since = Math.max(since, ended.get(at.id) ?? 0);
    for (const plan of plans.get(at.id) ?? []) {
      const holds = plan.sent > since;
      const { answer } = plan;
      if (!answer) {
        if (holds) return { state: "waiting", on: at.id };
      } else if (!newest || answer.at > newest.answer.at) newest = { ...plan, answer, holds };
    }
    at = at.kind === "Subtask" && at.parent ? items.get(at.parent) : undefined;
  }
  if (!newest) return { state: "needed", on: item.id };
  if (!newest.answer.go) return { state: "turned-down", on: newest.on };
  if (newest.holds) return { state: "approved", on: newest.on };
  return { state: "needed", on: newest.on, lapsed: true };
}
export const goAhead = (p: Project, item: Item, items: ReadonlyMap<string, Item>) =>
  goAheadIn(marks(p), item, items);

const send = "with decide and plan: true, and claim it once they say go ahead.";
/** What is refused about a plan, or without one, in plain words. An item goes by its key. */
export const planWords = {
  needed: (key: string) =>
    `The owner approves plans here first. Send yours for ${key} ${send} If they've already told you to start, ask them to move it to Doing. If your decide has no plan, restart your Hub connector.`,
  lapsed: (key: string, on = key) =>
    on === key
      ? `The owner said go ahead for ${key}, but it has been changed, moved or finished since. Send a new plan ${send}`
      : `The owner's go-ahead for ${on} doesn't cover ${key}: it was added, changed, moved or finished since, or ${on} was. Send a plan for ${key} ${send}`,
  waiting: (key: string, on = key) =>
    `A plan for ${on} waits for the owner. Claim ${on === key ? "it" : key} once they say go ahead.`,
  turnedDown: (on: string) =>
    `The owner turned down the last plan for ${on}. Read why with requests, then send a new one.`,
  done: (key: string) =>
    `${key} is Done, and the owner approves plans here before work starts again. Move it back to To do, then send a plan ${send}`,
  movedIn: (key: string) =>
    `The owner approves plans there before work starts. Leave ${key} where it is, or move it there as To do and then send a plan with decide and plan: true.`,
  apart: (key: string) =>
    `The owner said go ahead for ${key} as it is. Claim it without changing its title, its description or where it is.`,
  held: "It is on hold too, so that has to be lifted first.",
  answers:
    "Hub writes the answers to a plan. Put the plan in question and why, with plan: true, and leave out options, recommend, default and blocks.",
  empty:
    "Put the plan itself in why: what you'll change, how, and how the owner can tell that it works.",
  unasked: "The owner doesn't ask for plans here. Claim the work, or ask a question with options.",
  kinds: "A plan is for an issue or a subtask. Send one for the work you want to start.",
  started: (key: string) =>
    `${key} is already started, so it needs no plan. Claim it, or ask a question with options.`,
  finished: (key: string) => `${key} is Done. Move it back to To do before you send a plan for it.`,
  bug: (key: string) =>
    `${key} is a bug the owner asked you to fix, so it needs no plan. Claim it.`,
  approved: (key: string, on = key) =>
    `The owner already said go ahead for ${on}${on === key ? "" : `, which covers ${key}`}. Claim it, or ask a question with options.`,
  document: "A plan's answer writes no document, so leave decision out.",
  note: "Say in note what should be different. It is all the agent has to go on.",
} as const;

/** Why work can't be started, by how it stands with the go-ahead, or undefined when it can. */
export function notYet(p: Project, item: Item, { state, on, lapsed }: GoAhead) {
  const keys = itemKeys(p);
  const [key, at] = [keys.get(item.id) ?? item.id.slice(0, 8), keys.get(on) ?? on.slice(0, 8)];
  switch (state) {
    case "approved":
      return undefined;
    case "waiting":
      return planWords.waiting(key, at);
    case "turned-down":
      return planWords.turnedDown(at);
    case "needed":
      return lapsed ? planWords.lapsed(key, at) : planWords.needed(key);
  }
}

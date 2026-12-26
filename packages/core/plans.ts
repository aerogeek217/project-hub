import type { Project } from "../contracts";
import type { decide, Resolution } from "../contracts/requests";
import type { Item } from "../contracts/work";
import { itemKeys } from "./keys";
import { hubNames, type Names } from "./names";
import { listed, type Request } from "./requests";
import { perProject, takenIn } from "./tiers";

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
 * `since` is the entry with which an approval began to count, and the item that is about: the
 * owner's yes, or what took away a newer plan that nobody was to start before.
 */
export type GoAhead = {
  state: PlanState;
  on: string;
  lapsed?: true;
  bug?: true;
  since?: { event: number; on: string };
};
/** `gone` is when it ended without an answer. From then on it counts for nothing. */
type Plan = {
  id: string;
  on: string;
  sent: number;
  answer?: { go: boolean; at: number };
  gone?: number;
};
export type Marks = {
  plans: ReadonlyMap<string, Plan[]>;
  /** The last entry since which an item isn't what the owner had read, by revision. */
  ended: ReadonlyMap<string, number>;
  /** When a failed check filed a bug. */
  found: ReadonlyMap<string, number>;
  /** What an agent let an item start without: since when it waited for that, and until when. */
  freed: ReadonlyMap<string, { since: number; at: number }[]>;
};
/**
 * What the history says about plans. An item stops being what the owner had read when an
 * agent files it, changes its title or description or moves it, and when it is Done, put away
 * or in their triage or comes from there, whoever does that: a plan sent meanwhile didn't list
 * it. Nothing the owner does otherwise counts.
 * A blocker an agent takes away is noted apart, as it only ends what was said while it was
 * there. Not kept from one call to the next, for a project as a write would leave it: a
 * refused write's result would otherwise answer for the next one.
 */
export function marksIn(p: Project): Marks {
  const items = new Map<string, Item>();
  const ended = new Map<string, number>();
  const found = new Map<string, number>();
  const plans = new Map<string, Plan[]>();
  const byId = new Map<string, Plan>();
  const waits = new Map<string, Map<string, number>>();
  const freed = new Map<string, { since: number; at: number }[]>();
  for (const { revision, actor, work: w } of p.history) {
    if (!w || !("item" in w)) continue;
    const { item, raise } = w;
    const was = items.get(item.id);
    const byAgent = actor === "Agent";
    const since = waits.get(item.id);
    for (const dep of byAgent ? unblocked(was, item, items) : [])
      freed.set(item.id, [
        ...(freed.get(item.id) ?? []),
        { since: since?.get(dep) ?? 0, at: revision },
      ]);
    if (item.dependencies.length || since)
      waits.set(
        item.id,
        new Map(item.dependencies.map((dep) => [dep, since?.get(dep) ?? revision])),
      );
    items.set(item.id, item);
    if (aside(item) || aside(was) || (byAgent && changed(was, item))) ended.set(item.id, revision);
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
      else plan.gone = revision;
    }
  }
  return { plans, ended, found, freed };
}
/** The same for a project as it is, worked out once. */
export const marks = perProject(marksIn);
/**
 * Whether nothing is left to approve on an item: it is Done, or waits in triage, is parked or was
 * put away. A go-ahead for the work above would leave it out as well.
 */
export const aside = (item: Item | undefined) =>
  !!item && (item.stage === "Done" || !takenIn(item));
/**
 * What an item no longer waits for after a write though it isn't Done: taken off the list, or
 * named as something the item only retests, which lets it start sooner. `items` is before it.
 */
function unblocked(was: Item | undefined, is: Item, items: ReadonlyMap<string, Item>) {
  const retests = (item: Item, dep: string) => item.retests.some((r) => r.dependency === dep);
  return (was?.dependencies ?? []).filter(
    (dep) =>
      items.get(dep)?.stage !== "Done" &&
      (!is.dependencies.includes(dep) || (retests(is, dep) && !(was && retests(was, dep)))),
  );
}
/** Whether a write changed what an item says or where it is, or made it. */
export function changed(was: Item | undefined, is: Item) {
  return was?.title !== is.title || was.description !== is.description || was.parent !== is.parent;
}
/**
 * Why a plan that waits on an item ends with a write, since nothing is left to approve, or
 * undefined when it stays. So the owner is never asked about work that has been started,
 * finished or put away, or that an agent has changed or unblocked since they were asked.
 */
export function planOver(
  was: Item,
  is: Item,
  byAgent: boolean,
  items: ReadonlyMap<string, Item>,
): Resolution["why"] {
  if (aside(is)) return "closed";
  if (is.stage !== "To do") return "moved";
  const other = changed(was, is) || unblocked(was, is, items).length > 0;
  return byAgent && other ? "superseded" : undefined;
}
/** The same in the plain words of an export. */
export const planEndings: Record<NonNullable<Resolution["why"]>, string> = {
  superseded: "an agent changed the work",
  closed: "the work was finished or taken out of the plan",
  moved: "the work was started",
  returned: "the work was sent back",
};

/** The kinds that are work. An epic or a milestone holds some and needs no plan. */
export const takesPlans = ({ kind }: Item) => kind === "Issue" || kind === "Subtask";
/**
 * How it stands with the go-ahead for an item, wherever it is. A plan counts on the item or on
 * the work above it, up to the issue, while nothing between has ended it since it was sent, and
 * no agent has taken away what the owner knew the work would wait for when they answered. One
 * that waits comes first, or the owner's word that nobody starts would not hold. Then their
 * newest answer. A no needs a newer yes, whatever has changed since.
 */
export function goAheadIn(
  { plans, ended, found, freed }: Marks,
  item: Item,
  items: ReadonlyMap<string, Item>,
): GoAhead {
  const seen = new Set<string>();
  /** Whether none of the work so far has lost a blocker it had when the owner said this. */
  const waits = (said: number) =>
    ![...seen].some((id) => freed.get(id)?.some(({ since, at }) => since <= said && at > said));
  const filed = found.get(item.id);
  if (filed !== undefined && (ended.get(item.id) ?? 0) <= filed)
    return { state: "approved", on: item.id, bug: true };
  let since = 0;
  let newest: { on: string; answer: NonNullable<Plan["answer"]>; holds: boolean } | undefined;
  /** The last plan that waited, and so kept everyone from this, until it ended unanswered. */
  let gone: GoAhead["since"];
  for (let at: Item | undefined = item; at && takesPlans(at) && !seen.has(at.id); ) {
    seen.add(at.id);
    since = Math.max(since, ended.get(at.id) ?? 0);
    for (const plan of plans.get(at.id) ?? []) {
      const { answer } = plan;
      const holds = plan.sent > since && (!answer || waits(answer.at));
      if (plan.gone !== undefined) {
        if (holds && plan.gone > (gone?.event ?? 0)) gone = { event: plan.gone, on: at.id };
      } else if (!answer) {
        if (holds) return { state: "waiting", on: at.id };
      } else if (!newest || answer.at > newest.answer.at) newest = { on: at.id, answer, holds };
    }
    at = at.kind === "Subtask" && at.parent ? items.get(at.parent) : undefined;
  }
  if (!newest) return { state: "needed", on: item.id };
  if (!newest.answer.go) return { state: "turned-down", on: newest.on };
  if (newest.holds) {
    const yes = { event: newest.answer.at, on: newest.on };
    return { state: "approved", on: newest.on, since: gone && gone.event > yes.event ? gone : yes };
  }
  return { state: "needed", on: newest.on, lapsed: true };
}
export const goAhead = (p: Project, item: Item, items: ReadonlyMap<string, Item>) =>
  goAheadIn(marks(p), item, items);

const send = "with decide and plan: true, and claim it once they say go ahead.";
/** What is refused about a plan, or without one, in plain words. An item goes by its key. */
export const planWords = {
  needed: (key: string, { Doing }: Names = hubNames) =>
    `The owner approves plans here first. Send yours for ${key} ${send} If they've already told you to start, ask them to move it to ${Doing}. If your decide has no plan, restart your Hub connector.`,
  lapsed: (key: string, on = key) =>
    on === key
      ? `The owner said go ahead for ${key}, but it has been changed, moved or finished since. Send a new plan ${send}`
      : `The owner's go-ahead for ${on} doesn't cover ${key}: it was added, changed, moved, finished or reopened since, or ${on} was. Send a plan for ${key} ${send}`,
  /** `then` is what else has to happen before a claim, as `claimAfter` in levels.ts has it. */
  waiting: (key: string, on = key, then?: string) =>
    `A plan for ${on} waits for the owner. Claim ${on === key ? "it" : key} once they say go ahead${then ? `, and ${then}` : ""}.`,
  turnedDown: (on: string) =>
    `The owner turned down the last plan for ${on}. Read why with requests, then send a new one.`,
  done: (key: string, names: Names = hubNames) =>
    `${key} is done, and the owner approves plans here before work starts again. Move it back to ${names["To do"]}, then send a plan ${send}`,
  movedIn: (key: string, names: Names = hubNames) =>
    `The owner approves plans there before work starts. Leave ${key} where it is, or move it there as ${names["To do"]} and then send a plan with decide and plan: true.`,
  /** The same for work that can't have a plan yet, in the owner's triage or put away. */
  findingIn: (key: string, names: Names = hubNames) =>
    `The owner approves plans there before work starts, and they haven't taken in ${key} yet. Leave it where it is, or move it there as ${names["To do"]} for them to take in.`,
  putAwayIn: (key: string) =>
    `The owner approves plans there before work starts, and ${key} isn't planned. Leave it where it is. If it should be done there, send it to their triage with issue, and say why.`,
  apart: (key: string) =>
    `The owner said go ahead for ${key} as it is. Claim it without changing its title, its description, where it is or what it waits for.`,
  /** An agent's own step, which goes by the work it is for. */
  step: (why: string) => `A step of yours starts once the work above it may. ${why}`,
  blocked: (key: string, first: string[]) =>
    `${key} waits for ${listed(first)}, so nobody starts on it before ${first.length > 1 ? "those are" : "that is"} done.`,
  held: "It is on hold too, so that has to be lifted first.",
  answers:
    "Hub writes the answers to a plan. Put the plan in question and why, with plan: true, and leave out options, recommend, default and blocks.",
  empty:
    "Put the plan itself in why: what you'll change, how, and how the owner can tell that it works.",
  unasked: "The owner doesn't ask for plans here. Claim the work, or ask a question with options.",
  kinds: "A plan is for an issue or a subtask. Send one for the work you want to start.",
  started: (key: string, then?: string) =>
    `${key} is already started, so it needs no plan. Claim it${then ? ` ${then}` : ""}, or ask a question with options.`,
  /** The same once its time is over or paused, with what still works then. */
  stopped: (key: string, why: string) => `${key} is already started, so it needs no plan. ${why}`,
  finished: (key: string, names: Names = hubNames) =>
    `${key} is done. Move it back to ${names["To do"]} before you send a plan for it.`,
  bug: (key: string, then?: string) =>
    `${key} is a bug the owner asked you to fix, so it needs no plan. Claim it${then ? ` ${then}` : ""}.`,
  approved: (key: string, on = key, then?: string) =>
    `The owner already said go ahead for ${on}${on === key ? "" : `, which covers ${key}`}. Claim ${on === key || !then ? "it" : key}${then ? ` ${then}` : ""}, or ask a question with options.`,
  document: "A plan's answer writes no document, so leave decision out.",
  note: "Say in note what should be different. It is all the agent has to go on.",
} as const;

/**
 * Why work can't be started, by how it stands with the go-ahead, or undefined when it can. `then`
 * is what else a claim would wait for, and `names` what the reader calls the statuses.
 */
export function notYet(
  p: Project,
  item: Item,
  { state, on, lapsed }: GoAhead,
  { then, names }: { then?: string | undefined; names?: Names | undefined } = {},
) {
  const keys = itemKeys(p);
  const [key, at] = [keys.get(item.id) ?? item.id.slice(0, 8), keys.get(on) ?? on.slice(0, 8)];
  switch (state) {
    case "approved":
      return undefined;
    case "waiting":
      return planWords.waiting(key, at, then);
    case "turned-down":
      return planWords.turnedDown(at);
    case "needed":
      return lapsed ? planWords.lapsed(key, at) : planWords.needed(key, names);
  }
}

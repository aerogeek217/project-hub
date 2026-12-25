import type { Project, WorkResult } from "../contracts";
import type { DiscussionsWaiting, WaitingFound } from "../contracts/discussions";
import type { Item, WorkInput } from "../contracts/work";
import { awaitingDecision, counted } from "./focus";
import { claimed, holderOf, owner, personId } from "./issuePanel";
import { levelFor, type Standard } from "./levels";
import { goAhead, isPlan, planChoice } from "./plans";
import { isCheck, openOn, quoted, requests } from "./requests";
import { requirements } from "./requirements";
import { facts } from "./rollup";
import { isAgentTask } from "./tiers";
import { type TalkAsk, talkAsks } from "./topics";
import { nameOf } from "./triagePage";
import { workspace } from "./work";

/*
 * What has to be settled before the owner's work is done or put away (W21, B152): what an agent
 * holds, and a check, a question or a plan that waits, on the work itself or on any step under it.
 * A question in the messages on an issue holds back what finishes the work, like one that was sent
 * with choices, and nothing else (B150). The page of an epic, the board, the panel and several at
 * once all ask here first, by what the window has. Whatever finishes work is then sent in one way,
 * which looks once more. Pure.
 */

/** What waits for the owner in messages. Without it there are none, as in the demo. */
type Talk = DiscussionsWaiting;
/** Why nobody can say what waits there: a look that failed, or messages Hub can never read. */
export type Unseen = "unread" | "unreadable";
/** What a look right before a write gives (ADR 0071). */
export type Look = Talk | Unseen;
/** Reads what waits in the messages of a project, once more if that fails. */
export async function lookTwice(look: () => Promise<WaitingFound>): Promise<Look> {
  for (let left = 2; left > 0; left--) {
    try {
      const found = await look();
      return "unreadable" in found ? "unreadable" : found;
    } catch {
      // Once more, and then the owner decides.
    }
  }
  return "unread";
}

/** The writes that can finish work. A test goes through all others to see that they don't. */
export type Finishing = Extract<
  WorkInput,
  { type: "edit" | "review" | "close" | "verify" | "answer" }
>;
/**
 * The work that a write finishes or approves. A question to the owner about any of it comes first.
 * Setting work to Done is about the steps left in it too. Approving is about the work that was
 * handed in, and goes through while a step in it asks something.
 */
export function finishes(p: Project, action: WorkInput): string[] {
  const { items } = workspace(p);
  const on = (all: readonly string[]) => all.flatMap((id) => requests(p).get(id)?.on ?? []);
  switch (action.type) {
    case "edit": {
      const item = items.get(action.id);
      if (!item || item.stage === "Done" || action.fields.stage !== "Done") return [];
      const steps = stepsOf(p, item).filter(({ stage }) => stage !== "Done");
      return [item, ...steps].map(({ id }) => id);
    }
    case "review": {
      // An agent's own step is done once it's handed in, and so can a bug be that a check found
      // (B60, B63). All else goes to a check.
      const item = items.get(action.id);
      return item && (item.found || isAgentTask(p, item)) ? [item.id] : [];
    }
    case "close":
      return [action.id, ...(action.closes ?? [])];
    case "verify": {
      const { back = [], closes = [] } = action;
      const met = action.requirements.filter((one) => one.met);
      const work = met.flatMap(({ id }) => requirements(p).get(id)?.work ?? []);
      const returned = new Set(on(back));
      const all = [...on(action.requests), ...work, ...closes];
      return [...new Set(all)].filter((id) => !returned.has(id));
    }
    case "answer": {
      const plan = requests(p).get(action.request);
      return plan && isPlan(plan) && action.choice === planChoice.go ? [plan.on] : [];
    }
    default:
      return [];
  }
}
/** Why a write that finishes work wasn't sent. `talk` is what waited then, which is newer than what the window has. */
export type Held =
  { ok: false; held: "asked"; asks: TalkAsk; talk: Talk } | { ok: false; held: Unseen };
/**
 * The one way a write goes out (B150, ADR 0071). If it finishes work, Hub looks right before it for
 * a question to the owner in the messages, which changes no project. With one, or when nobody can
 * say, it isn't sent. `known` is what the window has, for when the look fails. With `anyway` the
 * owner goes on where the messages can't be read at all.
 */
export async function afterLook(
  p: Project,
  action: WorkInput,
  { look, known, anyway }: { look: () => Promise<Look>; known: () => Talk; anyway?: boolean },
  write: () => Promise<WorkResult>,
): Promise<WorkResult | Held> {
  const work = finishes(p, action);
  if (!work.length) return write();
  const found = await look();
  if (found === "unreadable") return anyway ? write() : { ok: false, held: found };
  const talk = found === "unread" ? known() : found;
  // What is asked about an agent's own step stands on the issue above it, and counts there.
  const asks = talkAsks(p, work, talk).find(({ item }) => work.includes(item));
  if (asks) return { ok: false, held: "asked", asks, talk };
  return found === "unread" ? { ok: false, held: found } : write();
}
/** What is in the way where Hub can never read the messages of a project. */
export const blindWords = (p: Project, name: string) =>
  `Hub can't read the messages of ${quoted(p.title)}, so it can't tell whether somebody asked you something about ${name} first.`;
/** Why nothing was changed when nobody could say whether a question waits. `more` is whether some was. */
export function unseenWords(p: Project, unseen: Unseen, name: string, more = false) {
  if (unseen === "unread")
    return `Hub couldn't check whether an agent asked you something about ${name}, so nothing${more ? " more" : ""} was changed.`;
  return `${blindWords(p, name)} Nothing${more ? " more" : ""} was changed.`;
}
/** The same for any of the reasons, about what a write was for. */
export function heldWords(p: Project, action: WorkInput, held: Held) {
  if (held.held === "asked")
    return `${held.asks.who} asked you something about ${nameOf(p, held.asks.item)}, so nothing was changed. Answer that first.`;
  return unseenWords(p, held.held, "id" in action && action.id ? nameOf(p, action.id) : "this");
}

/** Who works on it now, but for the owner. While they do, what it says is theirs. */
export function heldBy(item: Item, now: number) {
  if (!claimed(item, now)) return undefined;
  const who = holderOf(item);
  return who && personId(who) === personId(owner) ? undefined : (who?.name ?? "somebody");
}
/**
 * Whether an agent's finished work waits for a check: one it asked for, whoever that is up to, or
 * else since an agent was the last to put it in Review. No move answers that, and none ends it.
 * Nobody waits on what the owner put there themselves, so that moves like anything else.
 */
export const waitsForCheck = (p: Project, item: Item) =>
  item.stage === "Review" &&
  (openOn(p, item).some(isCheck) || (facts(p).sent.has(item.id) && !isAgentTask(p, item)));

/** What it waits with, for the owner or for a check, and what somebody opens to settle that. */
export type Asks = { why: string; is: "plan" | "question" | "check"; talk?: TalkAsk };
export function asking(p: Project, item: Item, talk: Talk = []): Asks | undefined {
  const answer = { why: "waits for your answer", is: "question" } as const;
  if (awaitingDecision(item)) return answer;
  const open = openOn(p, item);
  if (open.some(isPlan)) return { why: "has a plan for you to read", is: "plan" };
  if (open.some(({ kind }) => kind === "decide")) return answer;
  // What is asked about a step stands on the issue above it, and is told of there. What is done
  // isn't finished by anything any more, so a question on it is in the way of nothing.
  const asked =
    item.stage === "Done"
      ? undefined
      : talkAsks(p, [item.id], talk).find((one) => one.item === item.id);
  if (asked) return { ...answer, talk: asked };
  if (!waitsForCheck(p, item)) return undefined;
  const check = open.find(isCheck);
  return { why: check?.for ? "waits for a check" : "waits for your check", is: "check" };
}
/** The same as the end of a sentence about it. */
export const asksWords = (p: Project, item: Item, talk?: Talk) => asking(p, item, talk)?.why;
/**
 * What comes before another status. A check stays open while the work stays in Review, and a
 * question in the messages is only in the way of Done.
 */
export function asksFirst(p: Project, item: Item, to: Item["stage"] | undefined, talk?: Talk) {
  const asks = asking(p, item, to === "Done" ? talk : undefined);
  return asks?.is === "check" && to === "Review" ? undefined : asks;
}

/** Something that isn't settled, and why, as the end of a sentence about it. */
export type Unsettled = { id: string; why: string };
export function unsettled(p: Project, item: Item, now: number, talk?: Talk): Unsettled | undefined {
  const who = heldBy(item, now);
  const why = who ? `is with ${who}` : asksWords(p, item, talk);
  return why ? { id: item.id, why } : undefined;
}
/** Every step under some work at any depth, the owner's and agents' own. What won't be done is out. */
function stepsOf(p: Project, item: Item): Item[] {
  const { children } = facts(p);
  const out: Item[] = [];
  const seen = new Set([item.id]);
  const add = (id: string) => {
    for (const one of children.get(id) ?? []) {
      if (seen.has(one.id) || !counted(one)) continue;
      seen.add(one.id);
      out.push(one);
      add(one.id);
    }
  };
  add(item.id);
  return out;
}
/** The first step in some work that waits for the owner or for a check, whoever has it. */
export const askingStep = (p: Project, item: Item): Unsettled | undefined =>
  stepsOf(p, item).flatMap((step) => {
    const why = asksWords(p, step);
    return why ? [{ id: step.id, why }] : [];
  })[0];
/** What under some work isn't settled, but not the work itself. */
export const unsettledSteps = (p: Project, item: Item, now: number, talk?: Talk): Unsettled[] =>
  stepsOf(p, item).flatMap((step) => unsettled(p, step, now, talk) ?? []);
/** "has SY-3 in it, which is with Builder", as the end of a sentence about the work above. */
export const stepWhy = (p: Project, { id, why }: Unsettled) =>
  `has ${nameOf(p, id)} in it, which ${why}`;

/**
 * Whether an agent may start on some work, or on a step in it, and would need a new plan for that
 * once the work was done or put away and came back (plans.ts). So no Undo leaves it as it was.
 */
export function endsGoAhead(p: Project, item: Item, standard: Standard) {
  const { items } = facts(p);
  return [item, ...stepsOf(p, item)].some(
    (one) =>
      one.stage === "To do" &&
      !isAgentTask(p, one) &&
      levelFor(p, one, items, standard) === "hands-on" &&
      goAhead(p, one, items).state === "approved",
  );
}

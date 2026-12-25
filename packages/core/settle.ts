import type { Project } from "../contracts";
import type { DiscussionsWaiting } from "../contracts/discussions";
import type { Item } from "../contracts/work";
import { awaitingDecision, counted } from "./focus";
import { claimed, holderOf, owner, personId } from "./issuePanel";
import { levelFor, type Standard } from "./levels";
import { goAhead, isPlan } from "./plans";
import { isCheck, openOn } from "./requests";
import { facts } from "./rollup";
import { isAgentTask } from "./tiers";
import { type TalkAsk, talkAsks } from "./topics";
import { nameOf } from "./triagePage";

/*
 * What has to be settled before the owner's work is done or put away (W21, B152): what an agent
 * holds, and a check, a question or a plan that waits, on the work itself or on any step under it.
 * A question in the messages on an issue counts like one that was sent with choices (B150), so each
 * of these takes what waits for the owner in messages. The page of an epic, the board, the panel and
 * several at once all ask here. Pure.
 */

/** What waits for the owner in messages. Without it there are none, as in the demo. */
type Talk = DiscussionsWaiting;
/** For whoever writes a change: that, as the window has it, and how to read it again. */
export type Looks = {
  talk?: Talk | undefined;
  /**
   * Read before a write, since a question in the messages changes no project (B150). Undefined when
   * it can't be read.
   */
  look?: (() => Promise<Talk | undefined>) | undefined;
};
/**
 * Reads what waits in messages, once more if that fails. Undefined when it fails again, and then
 * nobody can say whether a question was asked, so nothing is approved or closed (ADR 0071).
 */
export async function lookTwice(look: () => Promise<Talk>): Promise<Talk | undefined> {
  for (let left = 2; left > 0; left--) {
    try {
      return await look();
    } catch {
      // Once more, and then the owner decides.
    }
  }
  return undefined;
}
/** Why something stays open when that couldn't be read. */
export const unreadWords = (name: string) =>
  `Hub couldn't check whether an agent asked you something about ${name}, so nothing was changed. Try again.`;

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
  // What is asked about a step stands on the issue above it, and is told of there.
  const asked = talkAsks(p, [item.id], talk).find((one) => one.item === item.id);
  if (asked) return { ...answer, talk: asked };
  if (!waitsForCheck(p, item)) return undefined;
  const check = open.find(isCheck);
  return { why: check?.for ? "waits for a check" : "waits for your check", is: "check" };
}
/** The same as the end of a sentence about it. */
export const asksWords = (p: Project, item: Item, talk?: Talk) => asking(p, item, talk)?.why;
/** What comes before another status. A check stays open while the work stays in Review. */
export function asksFirst(p: Project, item: Item, to: Item["stage"] | undefined, talk?: Talk) {
  const asks = asking(p, item, talk);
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

import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { type ItemEntry, ofItem } from "./activity";
import { type Check, requestRowId, sentBy, wentWords } from "./checks";
import { isPlan } from "./plans";
import { forCoordinator, isCheck, isSpot, openOn, type Request, requests } from "./requests";
import { endedCheck } from "./wholeCheck";

/**
 * Why what the owner reads can no longer be answered, and the request that asks now, if there is
 * one (B141, W21). An answer is for what was on the screen: what came after it is shown first.
 */
export type Stopped = { text: string; next?: string };

/** What an agent sent in the place of a request that ended: a plan, or work to check. */
function sentWords(p: Project, had: Request, next: string) {
  const newer = requests(p).get(next);
  if (!newer || had.resolution?.outcome !== "ended" || isSpot(newer)) return undefined;
  // This time an agent may check it first, which says more.
  if (forCoordinator(newer) && !forCoordinator(had)) return undefined;
  const by = (isPlan(had) ? newer.by.agent : sentBy(p, newer)) ?? "An agent";
  return `${by} sent a newer ${isPlan(had) ? "plan" : "version"}.`;
}
/** `check` is the check of whole requirements that the request was in, as the owner read it. */
export function stoppedBy(p: Project, r: Request, check?: Check, now?: number): Stopped {
  if (check?.requirements.length) return endedCheck(p, check);
  const { text, next } = wentWords(p, r, false, now);
  return { text: (next && sentWords(p, r, next)) || text, ...(next ? { next } : {}) };
}

/**
 * The same for a line that stands alone, where "this" would say nothing: `name` is the key or the
 * title of what it was about (B211).
 */
export function aloneWords(text: string, name: string) {
  const at = text.indexOf(name);
  if (at >= 0 && !/\d/.test(text.charAt(at + name.length)))
    return text.replace("this plan", "its plan");
  const said = text
    .replace(/^This question\b/, `The question about ${name}`)
    .replace(/\bthis plan\b/, `the plan for ${name}`)
    .replace(/^This(?= is\b)|\bthis\b/, name);
  return said === text ? `${name}: ${text}` : said;
}

/** The last thing written on some work, or the last that `is` true of. */
export function lastOn(p: Project, item: string | undefined, is: (e: ItemEntry) => boolean) {
  for (let i = p.history.length - 1; item && i >= 0; i--) {
    const e = p.history[i];
    if (e && ofItem(e) && e.work.item.id === item && is(e)) return e;
  }
  return undefined;
}
/** The last thing an agent wrote on some work. */
export const lastByAgent = (p: Project, item: string | undefined) =>
  lastOn(p, item, (e) => e.actor === "Agent");
/** Its number, to tell later whether there is more. */
export const agentWrote = (p: Project, item: string | undefined) => lastByAgent(p, item)?.revision;
/** That some work changed since the owner read it, at that revision, and which agent did it. */
export function changedBy(p: Project, item: string | undefined, read: number) {
  const last = lastByAgent(p, item);
  if (!last || last.revision <= read) return { text: "This has changed since you opened it." };
  const by = last.agent;
  return { text: `${by ?? "An agent"} changed this while you had it open.`, ...(by ? { by } : {}) };
}
/**
 * The same for finished work that no request was about, such as what was moved to Review by hand:
 * `next` is the row of the check that an agent has asked for since, and `by` the agent that wrote on
 * it (B181).
 */
export function stoppedWork(p: Project, item: Item, read: number) {
  const next = openOn(p, item).find((r) => isCheck(r) && !isSpot(r));
  if (next) {
    const by = sentBy(p, next) ?? undefined;
    return { text: `${by ?? "An agent"} finished this again.`, by, next: requestRowId(p, next.id) };
  }
  const { text, by } = changedBy(p, item.id, read);
  return { text: by ? text : "This is no longer waiting for you.", by };
}

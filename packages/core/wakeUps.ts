import type { Project } from "../contracts";
import { type ClaimWait, folded, type Item, type WakeWait } from "../contracts/work";
import type { WorkSession } from "../contracts/workSession";
import { leaseMs, timeEnds, timeGate } from "./assignments";
import { heard, levelOf, type Standard } from "./levels";
import { agentTasks, ownerOf, setAside } from "./tiers";
import { type Away, awayOf, type There } from "./trail";

/*
 * What work waits for, as the agent that had it says (B182, ADR 0089). Either it keeps the work
 * while a long test or the like runs, or it lets go of it and someone has to wake an agent once
 * that is over. Hub wakes nobody itself. Pure, and every time is passed in.
 */

const laterOf = (...times: number[]) => new Date(Math.max(...times)).toISOString();
const live = ({ lease }: Item, now: number) => !!lease && Date.parse(lease.until) > now;

/** What whoever has some work waits for, for as long as they said. Only their claim keeps it. */
export const claimWait = (item: Item, now: number): ClaimWait | undefined =>
  item.wait?.kind === "claim" && live(item, now) && Date.parse(item.wait.until) > now
    ? item.wait
    : undefined;

/**
 * What released work waits for, until someone takes it or it leaves Doing. Once that is over it has
 * `over`, and waits for someone to go on with it.
 */
export const wakeWait = (item: Item, now: number): WakeWait | undefined =>
  item.wait?.kind === "wake" && item.stage === "Doing" && !live(item, now) && !setAside(item)
    ? item.wait
    : undefined;

/** The name an agent gives for the owner. */
export const ownerName = "owner";
export const isOwnerName = (name: string) => [ownerName, `the ${ownerName}`].includes(folded(name));
/** Whether two names are of one agent. Hub gives no two that differ only in case. */
export const sameName = (a: string | undefined, b: string | undefined) =>
  a !== undefined && b !== undefined && folded(a) === folded(b);
/** The name of an agent with access as Hub writes it, whatever case someone wrote it in. */
export const nameIn = (there: There | undefined, name: string) =>
  there?.find((one) => sameName(one.name, name))?.name ?? name;

export type Wakes = {
  /** Who has to wake an agent, by name. Undefined for the owner. */
  agent?: string;
  /** Whose place the owner takes, since that agent isn't there, and why. */
  instead?: { name: string; away?: Away };
};
/**
 * Whether an agent hears that it has to wake another in a project: also one whose access is to that
 * one alone, as long as it may write there. Its queue has nothing for it otherwise.
 */
const hears = (p: Project, there: There | undefined, name: string) =>
  !there ||
  heard(there, name) ||
  there.some((one) => one.name === name && "writes" in one && one.writes === p.id);
/** Whoever has to wake an agent for some work, whether they are there or not. Undefined for the owner. */
export function wakerOf(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
): string | undefined {
  if (item.wait?.kind !== "wake") return undefined;
  const { by } = item.wait;
  if (by) return by.kind === "Agent" ? by.name : undefined;
  return levelOf(p, item, items, standard).coordinator;
}
/**
 * Who has to wake an agent for some work as things stand: the one it names, or else the coordinator
 * the owner chose, or else the owner. It is the owner's too for as long as that agent isn't there.
 * `there` is undefined while nobody knows who is, when nobody is called away.
 */
export function wakes(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
  there: There | undefined,
): Wakes {
  const named = wakerOf(p, item, items, standard);
  if (named === undefined) return {};
  const name = nameIn(there, named);
  if (hears(p, there, name)) return { agent: name };
  const away = awayOf(there, name);
  return { instead: { name, ...(away ? { away } : {}) } };
}
/** How a wait came out, to go on from "The wait", or undefined where nobody said that (B186). */
export const outcomeWords = ({ outcome }: Pick<NonNullable<WakeWait["over"]>, "outcome">) =>
  outcome && (outcome === "result" ? "ended with a result" : "ended without a result");
/** Whether it is time to look, though nobody has said yet that the wait is over. */
export const lookDue = ({ look, over }: WakeWait, now: number) =>
  !over && !!look && Date.parse(look) <= now;

/**
 * Some work whose wait no longer holds up its claim as it did, or undefined where nothing changes.
 * A hold on it, or on what an agent's step is part of, and time that is over or paused end the wait
 * at once: what is left is what any other claim has since the last word of whoever has it. Time that
 * ends sooner now ends the wait with it. `sessions` are the work sessions where they are about to
 * change.
 */
export function waitCut(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  now: Date,
  sessions?: Map<string, WorkSession>,
): Item | undefined {
  const { wait, lease } = item;
  if (wait?.kind !== "claim" || !lease || !live(item, now.getTime())) return undefined;
  const over = ownerOf(item, items, agentTasks(p));
  const barred = !!item.hold || !!over.hold || !!timeGate(p, over, now, sessions);
  if (barred) return cutWait(item, now);
  const ends = timeEnds(p, over, sessions);
  if (ends === null || ends >= Date.parse(wait.until)) return undefined;
  const until = new Date(ends).toISOString();
  return {
    ...item,
    wait: { ...wait, until },
    lease: { ...lease, until: laterOf(ends, Date.parse(wait.at) + leaseMs) },
  };
}
/** Work whose wait is over before its time. The claim is left what any other has since its last word. */
export function cutWait({ wait, ...item }: Item, now: Date): Item {
  const { lease } = item;
  if (wait?.kind !== "claim" || !lease) return item;
  const usual = Math.min(Date.parse(wait.at) + leaseMs, Date.parse(lease.until));
  return { ...item, lease: { ...lease, until: laterOf(now.getTime(), usual) } };
}
/** The entry that says so, for a wait that ends without a word from whoever has the work. */
export const waitEnded = (item: Item, revision: number) => ({
  type: "endWait" as const,
  item: { ...item, revision },
});
/** The same work without a wait that no longer fits it: someone has it, or it isn't in Doing. */
export function settled(item: Item, now: number): Item {
  if (!item.wait || claimWait(item, now) || wakeWait(item, now)) return item;
  const { wait: _over, ...rest } = item;
  return rest;
}

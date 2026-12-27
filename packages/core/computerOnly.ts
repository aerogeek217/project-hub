import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { lastHolder, ownEntries } from "./assignments";
import { isNamed, withKey } from "./index";
import { itemKeys } from "./keys";
import { agentMade, setAside, taskAmong } from "./tiers";
import type { There } from "./trail";

/*
 * Work that is only for the owner's computer (B191, PH-123, ADR 0097), because it needs something
 * the cloud doesn't have, such as a Mac, a device or a folder. The mark counts for everything in
 * the work that has it. An agent that came with a key isn't offered such work, can't start it in
 * any way, and doesn't take the mark off. What it holds when the mark comes it finishes, and what is
 * finished it may review. Once it has let go of that, or it comes back from review, the work is free
 * for the agents on a computer, for which nothing changes.
 */

export const computerWords = {
  closed: (key: string) =>
    `${key} is only for agents on the owner's computer, because it needs something there. You're in the cloud, so leave it to them. If you know something about it, say it with discuss.`,
  to: (name: string) =>
    `${name} works in the cloud, and this is only for agents on the owner's computer. Give it to one of them, or to nobody.`,
  given: (key: string, name: string) =>
    `${key} is assigned to ${name}, which works in the cloud. Give it to an agent on the owner's computer or to nobody first, then mark this.`,
  into: (key: string, into: string) =>
    `${key} is only for agents on the owner's computer, and ${into} isn't, so merging would open it to the cloud. Mark ${into} too, then merge.`,
  part: (key: string, under: string) =>
    `${key} is only for agents on the owner's computer, and an agent in the cloud has ${under}, so what is under that is open to it. Leave ${key} where it is.`,
  off: "This is only for agents on the owner's computer. Nobody in the cloud changes that, only the owner or an agent that coordinates on their computer.",
  kind: "Only an issue or a subtask can be only for the owner's computer. In an epic, mark each issue that needs it.",
  step: "An agent's step goes with the issue it belongs to, so mark that one.",
  /** Of what waits, or waited, for something, to an agent in the cloud that can't go on with it. */
  wait: "Only an agent on the owner's computer can continue this. If you know that what it waits for is over, say so with endWait.",
  over: (ended: string) =>
    `The wait ${ended}. Only an agent on the owner's computer can continue this, so leave it to them.`,
  /** For `next`, about what it leaves out. */
  left: (n: number) =>
    `${n} more ${n === 1 ? "is" : "are"} only for agents on the owner's computer.`,
} as const;

type Items = ReadonlyMap<string, Item>;
type Look = Pick<Items, "get">;
/** An item and everything above it, nearest first. An issue can be under another one. */
export function* upFrom(item: Item, items: Look) {
  const seen = new Set<string>();
  for (let at: Item | undefined = item; at && !seen.has(at.id); ) {
    yield at;
    seen.add(at.id);
    at = at.parent ? items.get(at.parent) : undefined;
  }
}
/** The work whose mark counts for this one: itself, or something above it. */
export function markedAt(item: Item, items: Look): Item | undefined {
  for (const one of upFrom(item, items)) if (one.computerOnly) return one;
  return undefined;
}
const holds = ({ lease }: Item, now: number) => !!lease && Date.parse(lease.until) > now;
/**
 * Whether an agent holds a part of what is marked, which this is or is under. It can only have
 * claimed that before the mark came.
 */
function hasPart(client: string, item: Item, items: Items, now: number) {
  for (const one of upFrom(item, items)) {
    if (one.lease?.client === client && holds(one, now)) return true;
    if (one.computerOnly) return false;
  }
  return false;
}

/** Whether whoever asks is in the cloud and this isn't for them. */
export const markedTo = (client: string | undefined, item: Item, items: Items, now: number) =>
  client !== undefined &&
  withKey(client) &&
  !!markedAt(item, items) &&
  !hasPart(client, item, items, now);
const keyOf = (p: Project, item: Item) => itemKeys(p).get(item.id) ?? "This";

/** Whether all that Hub knows by that name are agents in the cloud. */
function inCloud(there: There | undefined, name: string) {
  const all = (there ?? []).filter((one) => isNamed(name, { agent: one.name, grant: one.key }));
  return all.length > 0 && all.every(({ key }) => key !== undefined);
}
/** Whether it's for the owner's computer and assigned to an agent that is only in the cloud. */
export const givenAway = (item: Item, items: Items, there: There | undefined) =>
  item.assignee?.kind === "Agent" && !!markedAt(item, items) && inCloud(there, item.assignee.name);
type Whom = Item["assignee"] | undefined;
const same = (a: Whom, b: Whom) => a?.kind === b?.kind && a?.name === b?.name;
/** Whether the agent that wrote on some work last with a claim or a review came with a key. */
function keyHad(p: Project, { id }: Item) {
  for (const { work } of [...ownEntries(p, id)].reverse()) {
    const holder = work.item.lease?.client ?? (work.type === "review" && work.raise?.grant);
    if (holder) return withKey(holder);
  }
  return false;
}
/**
 * Marked work as it is once an agent in the cloud has it no longer, or it came back from review or
 * from Done: nobody has it, since that agent can't go on with it. However it let go of it: with a
 * release, by giving it to its own name, or as somebody put it back to To do.
 */
export function freed(
  p: Project,
  { type, item: is }: { type: string; item: Item },
  was: Item | undefined,
  items: Items,
): Item {
  const back = !!was && was.stage !== "Doing" && was.stage !== "To do";
  const open = is.stage === "Doing" || is.stage === "To do";
  const put = is.stage === "To do" && was?.stage === "Doing";
  const left = open && !is.lease && (back || put || type === "release" || type === "handoff");
  const { worker, assignee } = is;
  const had = was?.worker ?? worker;
  if (!left || had?.kind !== "Agent" || !markedAt(is, items) || !keyHad(p, is)) return is;
  // Whoever it was given to has it now.
  if ((worker && !same(worker, had)) || (assignee && !same(assignee, had))) return is;
  // After a release it still says who had it last.
  return { ...is, assignee: null, ...(type === "release" ? {} : { worker: null }) };
}
/** Whether marked work is still assigned to an agent in the cloud whose claim on it ran out. */
export const leftBehind = (p: Project, item: Item, items: Items, now: number) =>
  item.assignee?.kind === "Agent" &&
  item.assignee.name === item.worker?.name &&
  !holds(item, now) &&
  !!markedAt(item, items) &&
  withKey(lastHolder(p, item) ?? "");
/** Whether an item loses its mark because of what it became. An epic has none. */
export const losesMark = (item: Item, was: Item | undefined) =>
  !!was?.computerOnly && !!item.computerOnly && !canHave(item);
const canHave = ({ kind }: Item) => kind === "Issue" || kind === "Subtask";

type Writer = { agent?: string | undefined; client: string; there?: There; now: number };
type Change = { was: Item | undefined; is: Item; byHand: boolean; assigns: boolean };
type States = { before: Items; after: Items };
/**
 * Why a write that makes `is` out of `was` can't be, or undefined. `was` is nothing for what is
 * new. Without an `agent` it's the owner who writes. `byHand` is a write that names a status
 * itself, so that it could begin or end work without a claim. `assigns` is one that only says who
 * has it and for how long, which can be the same agent once more.
 */
export function markWrong(
  p: Project,
  { was, is, byHand, assigns }: Change,
  { before, after }: States,
  { agent, client, there, now }: Writer,
): { reason: "invalid" | "forbidden"; why: string } | undefined {
  const invalid = (why: string) => ({ reason: "invalid" as const, why });
  const forbidden = (why: string) => ({ reason: "forbidden" as const, why });
  const marks = !!is.computerOnly && !was?.computerOnly;
  // A subtask that has it keeps it when it becomes a step.
  if (marks) {
    if (!canHave(is)) return invalid(computerWords.kind);
    // As it is after the write, which can put it under an issue or make it.
    const made = agentMade(p);
    const mine = !was && agent !== undefined ? new Set([...made, is.id]) : made;
    if (taskAmong(is, after, mine)) return invalid(computerWords.step);
  }
  if (agent === undefined) return undefined;
  const at = markedAt(is, after);
  if (withKey(client)) {
    const had = was && markedAt(was, before);
    if (was && (was.computerOnly ? !is.computerOnly : had && !at))
      return forbidden(computerWords.off);
    // Nor does anybody in the cloud put it under what another agent there, or itself, holds.
    if (had && was.parent !== is.parent)
      for (const one of upFrom(is, after)) {
        if (one !== is && one.lease && withKey(one.lease.client) && holds(one, now))
          return forbidden(computerWords.part(keyOf(p, is), keyOf(p, one)));
        if (one.computerOnly) break;
      }
    const into = is.into?.type === "item" && !was?.into ? after.get(is.into.id) : undefined;
    if (at && into && !markedAt(into, after))
      return forbidden(computerWords.into(keyOf(p, is), keyOf(p, into)));
    // What is in review may be closed here. Everything else is work, also if it ends at once.
    const works = is.stage !== "To do" && is.stage !== was?.stage;
    if (byHand && works && !(was?.stage === "Review" && is.stage === "Done")) {
      if (markedTo(client, is, after, now)) return forbidden(computerWords.closed(keyOf(p, is)));
    }
  }
  if (!at) return undefined;
  // Whoever had it before stands on it as its worker, which says nothing of who goes on with it.
  // An agent on a computer can give itself what it does, whatever else has its name.
  for (const [to, from] of [
    [is.assignee, was?.assignee],
    [is.worker, was?.worker],
  ] as const)
    if (
      to?.kind === "Agent" &&
      (!same(to, from) || (assigns && !holds(is, now))) &&
      !(to.name === agent && (!withKey(client) || hasPart(client, is, after, now))) &&
      inCloud(there, to.name)
    )
      return forbidden(computerWords.to(to.name));
  // What the mark now counts for can have been given to the cloud before, here or further down.
  if (was && markedAt(was, before)) return undefined;
  for (const one of after.values()) {
    const { assignee } = one;
    if (assignee?.kind !== "Agent" || !(one.stage === "To do" || one.stage === "Doing")) continue;
    if (setAside(one) || holds(one, now) || !inCloud(there, assignee.name)) continue;
    if (![...upFrom(one, after)].some(({ id }) => id === is.id)) continue;
    const { name } = assignee;
    return forbidden(marks ? computerWords.given(keyOf(p, one), name) : computerWords.to(name));
  }
  return undefined;
}

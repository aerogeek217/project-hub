import type { Project } from "../contracts";
import type { WaitOutcome } from "../contracts/news";
import type { Item, WakeWait } from "../contracts/work";
import { timeGate } from "./assignments";
import { computerWords } from "./computerOnly";
import { fromCloudWords } from "./fromCloud";
import { author } from "./index";
import type { Standard } from "./levels";
import { closedTo } from "./reach";
import type { There } from "./trail";
import {
  claimWait,
  isOwnerName,
  lookDue,
  outcomeWords,
  ownerName,
  sameName,
  type Wakes,
  wakes,
  wakeWait,
} from "./wakeUps";
import { blockedBy } from "./work";

/*
 * What work waits for, in the words of `queue`, `list`, `inspect` and the replies (B182). What the
 * owner reads is in wakePage.ts.
 */

export type WaitRow = {
  /** What it waits for, as the agent that had it wrote. */
  for: string;
  since: string;
  /** Until when whoever has the work keeps it without a word. */
  until?: string;
  /** Who let go of it, with its session, since many can have one name (B187). */
  from?: string;
  /** Who has to wake an agent, by name or "owner". */
  by?: string;
  /** When to look at the latest. */
  look?: string;
  over?: { by: string; at: string; note?: string; outcome?: WaitOutcome };
  says: string;
};
/** Who let go of some work, as replies name whoever wrote something. */
export const letGoBy = ({ from }: WakeWait) =>
  author({ actor: "Agent", agent: from.name, ...(from.session ? { session: from.session } : {}) });
const overBy = ({ over }: WakeWait) =>
  over && {
    // An agent can have that name too, and its word isn't the owner's.
    by:
      over.by.kind !== "Agent"
        ? ownerName
        : isOwnerName(over.by.name)
          ? `an agent named ${over.by.name}`
          : over.by.name,
    at: over.at,
    ...(over.note ? { note: over.note } : {}),
    ...(over.outcome ? { outcome: over.outcome } : {}),
  };
/** Why nobody can go on with some work, whatever it waits for: Hub would refuse the claim. */
function stopsIt(p: Project, item: Item, items: ReadonlyMap<string, Item>, now: number) {
  if (item.hold) return "it's on hold";
  const gate = timeGate(p, item, new Date(now));
  if (gate) return gate.reason === "over" ? "its time is over" : "its work session is paused";
  return blockedBy(item, items).length ? "it waits for other work that isn't done" : undefined;
}
/** What some work waits for, for an agent of this name that reads it. Undefined when it doesn't. */
export function waitRow(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
  there: There | undefined,
  me: string,
  client?: string,
): WaitRow | undefined {
  const { now } = standard;
  const keeps = claimWait(item, now);
  if (keeps)
    return {
      ...{ for: keeps.for, since: keeps.at, until: keeps.until },
      says: "Whoever has this keeps it until then without a word. Nobody else can take it.",
    };
  const wait = wakeWait(item, now);
  if (!wait) return undefined;
  const { agent } = wakes(p, item, items, standard, there);
  const over = overBy(wait);
  const how = ended(wait.over);
  const mine = sameName(agent, me);
  const stops = stopsIt(p, item, items, now);
  // An agent in the cloud isn't told to claim what is only for the owner's computer (B191), nor one
  // on a computer what was handed out in the cloud (B106).
  const closed = !stops && closedTo(p, client, item, items, now);
  const words = closed === "cloud" ? fromCloudWords : computerWords;
  const says = closed
    ? over
      ? words.over(how)
      : words.wait
    : stops
      ? over
        ? `The wait ${how}, but ${stops}, so nobody can continue this yet.`
        : `Nobody can continue this yet, because ${stops}. If you know that what it waits for is over, say so with endWait.`
      : over
        ? `The wait ${how} and nobody is working on this. ${mine ? "Start an agent on it, or claim it yourself." : "Claim it to continue it."}`
        : mine
          ? lookDue(wait, now)
            ? "Look now whether that is over. If it is, say so with endWait, and start an agent on this or claim it yourself."
            : "You have to wake an agent for this when that is over. Say so with endWait, and start an agent on this or claim it yourself."
          : "Don't start on this before that is over. If you know that it is, say so with endWait.";
  return {
    ...{ for: wait.for, since: wait.at, from: letGoBy(wait), by: agent ?? ownerName },
    ...(wait.look && !over ? { look: wait.look } : {}),
    ...(over ? { over } : {}),
    says,
  };
}
/** How a wait came out, for whoever would go on. */
const ended = (over: WakeWait["over"]) => (over && outcomeWords(over)) ?? "is over";
/** Why the agent that should wake another can't hear it. */
export function whyNot({ name, away }: NonNullable<Wakes["instead"]>) {
  if (!away) return `No agent named ${name} is connected`;
  return "limited" in away
    ? `${name} can't change anything in this project`
    : `Hub hasn't heard from ${name} lately`;
}
/**
 * What the agent hears that has just let go of some work which waits, or that said it is over. A
 * program that said it has no name here, and hears only who sees that (B186).
 */
export function wakeReply(
  p: Project,
  item: Item | undefined,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
  there: There | undefined,
  me: string | undefined,
  client?: string,
): { says: string } | undefined {
  const wait = item && wakeWait(item, standard.now);
  if (!wait) return undefined;
  const { agent, instead } = wakes(p, item, items, standard, there);
  const mine = sameName(agent, me);
  const from = sameName(agent, wait.from.name) ? "" : `, and so does ${letGoBy(wait)}`;
  const stops = stopsIt(p, item, items, standard.now);
  const closed = closedTo(p, client, item, items, standard.now);
  if (wait.over && stops)
    return { says: `Nobody is working on this now, and nobody can yet, because ${stops}.` };
  if (wait.over && closed === "cloud") return { says: fromCloudWords.over(ended(wait.over)) };
  if (wait.over && closed)
    return {
      says: `Nobody is working on this now, and only an agent on the owner's computer can continue it.${agent && !mine ? ` ${agent} sees that it can continue${from}.` : ""}`,
    };
  if (wait.over)
    return {
      says: mine
        ? "Nobody is working on this now. Start an agent on it, or claim it yourself."
        : `Nobody is working on this now. ${agent ?? "The owner"} sees that it can continue${from}.${me === undefined ? "" : " You can also claim it yourself."}`,
    };
  // The owner isn't asked for anything on hold, so it isn't in the Inbox.
  if (item.hold)
    return {
      says: `This is on hold. Once the owner takes it off hold, ${mine ? "an agent of your name" : (agent ?? "the owner")} has to wake an agent for it. Hub wakes nobody itself.`,
    };
  const hears = agent
    ? `${mine ? "An agent of your name" : agent} has to wake an agent for this, and has it at the top of its queue.`
    : instead
      ? `${whyNot(instead)}, so the owner has to wake an agent for this and has it in the Inbox. It goes to ${instead.name} once that can hear it.`
      : "The owner has to wake an agent for this and has it in the Inbox.";
  return { says: `${hears} Hub wakes nobody itself.` };
}

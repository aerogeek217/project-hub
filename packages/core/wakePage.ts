import type { Project } from "../contracts";
import { type Item, type WakeWait, waitLimits } from "../contracts/work";
import { givenSince, idleWords } from "./assignments";
import { atTime, lately } from "./dates";
import { sessionMark } from "./index";
import type { Standard } from "./levels";
import { agentName, quoted } from "./requests";
import { facts } from "./rollup";
import type { There } from "./trail";
import { whyNot } from "./waitSays";
import { claimWait, lookDue, outcomeWords, wakes, wakeWait } from "./wakeUps";
import { type Told, told } from "./whatNext";
import { blockedBy, workspace } from "./work";

/*
 * Work that waits for something, in the words the owner reads (B182, W31, ADR 0089). What agents
 * read is in waitSays.ts. Pure.
 */

export const wakeWords = "Waiting for a wake-up";
export const readyWords = "Ready to continue";
/** That nobody goes on with it, behind that. */
const readyIdle = (item: Item) => `${readyWords}, ${idleWords(item).toLowerCase()}`;
/** What says who has to wake an agent: how much the owner checks, and who is there. */
export type WaitsNow = { standard: Standard; there: There | undefined };
/** All of what it waits for, on one line. */
const whole = (text: string) => quoted(text, waitLimits.text);

/** Work for which the owner has to wake an agent. */
export type WakeRow = {
  id: string;
  project: Project;
  item: Item;
  key?: string;
  wait: WakeWait;
  /** When it came to them, or when they were told that it can go on. */
  since: string;
  /** It can go on by now, or it is time to look whether it can. */
  due: boolean;
};
/** Whether what comes before it isn't done, so that it can't go on, whatever its wait says. */
const blocked = (p: Project, item: Item) => blockedBy(item, workspace(p).items).length > 0;
/**
 * The work for which the owner has to wake an agent, for the Inbox: also in the place of an agent
 * that isn't there. Once they said themselves that it can go on, or gave it to someone, it asks them
 * for nothing more, and the list, the board and its page say that nobody is working on it.
 */
export function wakeRows(projects: readonly Project[], { standard, there }: WaitsNow): WakeRow[] {
  return projects.flatMap((p) => {
    const { items, keys } = facts(p);
    return [...items.values()].flatMap((item): WakeRow[] => {
      const wait = wakeWait(item, standard.now);
      if (!wait || item.hold || wakes(p, item, items, standard, there).agent) return [];
      const { over } = wait;
      if (over && (over.by.kind === "Owner" || givenSince(p, item) || blocked(p, item))) return [];
      const key = keys.get(item.id);
      return [
        {
          ...{ id: `wake:${p.id}:${item.id}`, project: p, item, wait },
          ...(key ? { key } : {}),
          since: over?.at ?? wait.at,
          due: !!over || lookDue(wait, standard.now),
        },
      ];
    });
  });
}

/** What some work waits for that someone has, and until when, in one line. */
export function keepsNote(item: Item, now: number) {
  const wait = claimWait(item, now);
  return wait && `Waiting until ${lately(wait.until, { now })} for ${quoted(wait.for, 80)}`;
}
/** What is said in passing of work in Doing that nobody has, where it is known without asking who. */
export function restWords(item: Item, now: number) {
  const wait = wakeWait(item, now);
  return wait && (wait.over ? readyIdle(item) : wakeWords);
}
/** What the list and the board say of work that waits, in one line. `wait` is for the owner to act on. */
export function waitNote(
  p: Project,
  item: Item,
  { standard, there }: WaitsNow,
): { text: string; wait?: true; ready?: true } | undefined {
  const { now } = standard;
  const keeps = keepsNote(item, now);
  if (keeps) return { text: keeps };
  const wait = wakeWait(item, now);
  if (!wait) return undefined;
  const { agent } = wakes(p, item, facts(p).items, standard, there);
  if (wait.over) {
    if (blocked(p, item)) return undefined;
    const given = givenSince(p, item);
    const says = given ? readyWords : readyIdle(item);
    const asks = !agent && wait.over.by.kind === "Agent" && !given;
    return { text: says, ready: true, ...(asks ? { wait: true } : {}) };
  }
  const by = agent ? agentName(agent) : "you";
  return {
    text: `${wakeWords} by ${by} since ${lately(wait.at, { now })}: ${quoted(wait.for, 80)}`,
    ...(agent ? {} : { wait: true }),
  };
}

/** Whose turn it is with released work that waits, and what they have to do. */
export type WakeStands = {
  /** The agent that has to act, or undefined for the owner. */
  agent?: string;
  over: boolean;
  says: Told;
  more: Told;
};
/** Where released work stands that waits, for its page. Undefined when it doesn't, or can't go on. */
export function wakeSays(
  p: Project,
  item: Item,
  { standard, there }: WaitsNow,
): WakeStands | undefined {
  const { now } = standard;
  const wait = wakeWait(item, now);
  // Someone has it by now, so what they have to do is said of them.
  if (!wait || (wait.over && (givenSince(p, item) || blocked(p, item)))) return undefined;
  const { agent: name, instead } = wakes(p, item, workspace(p).items, standard, there);
  const agent = name === undefined ? undefined : agentName(name);
  const from = agentName(wait.from.name);
  // Many sessions can have one name, and it is one of them that has to be woken (B187).
  const which = `${from}${wait.from.session ? ` (session ${sessionMark(wait.from.session)})` : ""}`;
  const { over } = wait;
  const whose = agent ? { agent } : {};
  if (over) {
    const by = over.by.kind === "Agent" ? agentName(over.by.name) : undefined;
    const ended = outcomeWords(over);
    return {
      ...{ ...whose, over: true },
      says: agent
        ? told(`Nobody is working on this, and ${agent} has to start an agent on it.`, agent)
        : told("Nobody is working on this, and you have to start an agent on it."),
      more: told(
        `${which} stopped working on this ${atTime(wait.at, { now })}. ${by ?? "You"} said ${atTime(over.at, { now })} that ${ended ? `the wait ${ended}` : "it can continue"}${over.note ? `: ${over.note}` : "."}`,
        from,
        by,
      ),
    };
  }
  const due = lookDue(wait, now);
  const look = wait.look && !due ? ` Check ${atTime(wait.look, { now })} at the latest.` : "";
  const away = instead && agentName(instead.name);
  const says = agent
    ? due
      ? told(
          `It's time for ${agent} to check whether this can continue, so there's nothing for you to do.`,
          agent,
        )
      : told(
          `${agent} has to wake an agent once this can continue, so there's nothing for you to do.`,
          agent,
        )
    : due
      ? told("It's time to check whether this can continue, and to wake an agent if it can.")
      : told(
          instead && away
            ? `${whyNot({ ...instead, name: away })}, so you have to wake an agent once this can continue.`
            : "You have to wake an agent once this can continue.",
          away,
        );
  return {
    ...{ ...whose, over: false, says },
    more: told(
      `${which} stopped ${atTime(wait.at, { now })} to wait for ${whole(wait.for)}.${look}`,
      from,
    ),
  };
}
/** What someone that has the work waits for, and until when, for its page. */
export function keepsSays(who: string, item: Item, now: number) {
  const wait = claimWait(item, now);
  return (
    wait && {
      says: told(
        `${who} is waiting until ${lately(wait.until, { now })}, so there's nothing for you to do.`,
        who,
      ),
      more: told(`Waiting for ${whole(wait.for)}`),
    }
  );
}

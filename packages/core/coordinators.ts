import type { Project } from "../contracts";
import type { Concern } from "../contracts/requests";
import type { Item } from "../contracts/work";
import { timeGate } from "./assignments";
import { blockedBy } from "./blockers";
import { author, withKey } from "./index";
import { itemKeys } from "./keys";
import {
  asksFirst,
  awaySays,
  heard,
  type Judged,
  levelSays,
  levelsIn,
  type Standard,
  whoAt,
} from "./levels";
import { chosenChecker } from "./naming";
import { closedSays as closedHere, closedTo } from "./reach";
import {
  agentMayClose,
  agentsFirst,
  closesHere,
  concernsOf,
  concernText,
  deliveredNow,
  forCoordinator,
  helperCounts,
  helperNameWrong,
  isAgent,
  isCheck,
  isSpot,
  ledItself,
  listed,
  looksFirst,
  mayReview,
  openedBy,
  openOn,
  ownersToClose,
  ownWork,
  problemsBefore,
  type Request,
  reportedOn,
  requests,
  reviewerOf,
  reviewersIn,
  reviewsItself,
  sentIt,
  sentWithKey,
  sessionsCount,
  stillTheirs,
  unanswered,
  type Who,
  withTheOwner,
  workedAs,
} from "./requests";
import { lastPieceIn, requirementKey } from "./requirements";
import { wholeOf } from "./rounds";
import { agentTasks, takenIn } from "./tiers";
import { awayOf, type Present, presentIn, type There, withAsker } from "./trail";
import { mergedKeys, triageFirst } from "./triageSays";
import {
  keptSince,
  namedOnly,
  namesOn,
  readyWhole,
  reviewSince,
  type WaitsOn,
  waitsWhere,
} from "./waits";
import { openSession, projectSessions } from "./workSession";

/*
 * What waits for a coordinator (B63): any agent with full access that didn't do the work, or only
 * the one that the owner chose (B138). Agents find it in `queue`, where each row says what to do. How the owner's
 * screens word it is in coordinatorPage.ts.
 */

/**
 * Whether the approval of an agent that was asked to look first passes the work on to the one the
 * owner chose (B138), and not to them: where that one checks what others finish, and could close
 * this. `who` is the agent that approves.
 */
export function passesOn(p: Project, item: Item, who: Who, there: There | undefined) {
  const { closer } = who;
  if (closer === undefined || !heard(there, closer) || !looksFirst(item, who)) return false;
  if (ownersToClose(p, item) || stillTheirs(p, item, { ...who, closer })) return false;
  return !ledItself(p, item, closer);
}
/**
 * Whether the check an agent's review asks for waits for any coordinator, and not for the
 * owner. That is so in Delegated, and at Checkpoints where they chose who coordinates (B155), for
 * the owner's issues and subtasks, when someone could settle it: an agent with full access is
 * connected, and once this review is in it isn't only the owner who closes the work. Nor when the
 * owner still owes an answer on it: what is with them stays with them. Where they chose one agent (B138), it is that one that has to be
 * there, and what it did itself is the owner's, never another agent's. What was with the owner only
 * because that agent was away, or for a problem that was sent back to be fixed, goes to it as well.
 * The caller looks at who the work names to check it. `item` is as the review leaves it, with what
 * that links, and `connected` and `there` are `coordinator` and `there` of `Judged`.
 */
export function goesToCoordinator(
  p: Project,
  item: Item,
  who: Who,
  {
    concerns,
    connected,
    there,
  }: { concerns: Concern[] | undefined; connected: Judged["coordinator"]; there: Judged["there"] },
) {
  const { closer } = who;
  const anyone = closer === undefined ? connected : heard(there, closer);
  if (!anyone || !looksFirst(item, who) || item.ownerCheck) return false;
  if (who.kept) return false;
  if (
    closer === undefined ? unanswered(p, item.id).length : stillTheirs(p, item, { ...who, closer })
  )
    return false;
  if (concerns?.length || reportedOn(p, item.id).tasks.length) return false;
  if (closer !== undefined && (closer === who.agent || ledItself(p, item, closer))) return false;
  return !lastOnceSent(p, item, who).length;
}
/** The user requirements some work may be the last piece of, once its review is in, by their keys. */
export function lastOnceSent(p: Project, item: Item, who: Pick<Who, "agent">) {
  const last = p.history.at(-1);
  if (!last) return [];
  const work = { type: "review" as const, item };
  const entry = { ...last, actor: "Agent" as const, agent: who.agent, work };
  const next = { ...p, history: [...p.history, { ...entry, revision: item.revision }] };
  return lastPieceIn(next, item.id).map((view) => requirementKey(next, view));
}

/**
 * Whom an agent's review asks for a check: the agent the work names, unless that one did it (B60),
 * else a coordinator where `goesToCoordinator` says so, and undefined for the owner. A reviewer named
 * in a way no agent can be named goes to the owner. Where they chose who closes the work, one that
 * nobody hears from isn't waited for (B138). `was` is the work before the review, and `is` as that
 * leaves it.
 */
export function asksFor(
  p: Project,
  { was, is }: Record<"was" | "is", Item>,
  who: Who,
  rest: Parameters<typeof goesToCoordinator>[3],
) {
  const known = reviewerOf(was);
  const did =
    known !== undefined &&
    (known === who.agent || known === was.worker?.name || reviewsItself(p, was, known, who));
  if (known !== undefined && !did && asksFirst(p, is, who, { name: known, there: rest.there }))
    return { kind: "Agent" as const, name: known };
  const nobody = !was.reviewer || known !== undefined;
  return nobody && goesToCoordinator(p, is, who, rest)
    ? { kind: "Coordinator" as const }
    : undefined;
}
/** An agent that is there, once for each of its sessions, as the rules on some work see it. */
const eachOf = (
  { name: agent, sessions, key = "" }: Present,
  ...where: [Project, Item, ReadonlyMap<string, Item>, Standard]
) =>
  (sessions.length ? sessions.map((session) => `/${session}`) : [key]).map((client) =>
    whoAt(...where, { agent, client }),
  );
/**
 * Whether an agent settles a Review in the place of the one it names, where the owner chose no one
 * to close the work (B89): that one no longer has access or Hub hasn't heard from it for hours,
 * and in Delegated this one may close the work and didn't ask for the Review itself. Nobody does
 * while it isn't known who is there. `item` is the work, and `who` the agent as `whoAt` has it.
 */
export function standsIn(
  p: Project,
  r: Request,
  item: Item,
  who: Who,
  there: There | undefined,
): boolean {
  if (!there || r.kind !== "review" || r.for?.kind !== "Agent") return false;
  if (who.closer !== undefined || who.level !== "delegated") return false;
  if (r.for.name === who.agent || heard(there, r.for.name)) return false;
  if (isAgent(item, { ...r.by, grant: r.raise.grant }, who)) return false;
  return agentMayClose(p, item, who, { claimed: false }).ok;
}
/**
 * Who goes on with work that waits for an agent by name (`namesOn`), where the owner chose no one to
 * close it: that agent, while Hub hears from it, or else, where agents check each other's work, any
 * other that may close it. Undefined where only the owner is left. One that nobody asked, and that
 * did the work, isn't waited for either. While nobody knows who is there, it is the one that is named.
 */
export function namedGoes(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
  there: There | undefined,
): "named" | "others" | undefined {
  if (!there) return "named";
  const asked = openOn(p, item).filter(isCheck);
  // One that works on it by now, such as after a handoff, can't settle its own review (B155).
  const can = (name: string) =>
    heard(there, name) && !workedAs(p, item, name, { closer: undefined });
  if (reviewersIn(asked).some(can)) return "named";
  const named = namedOnly(p, item);
  const all = presentIn(there).flatMap((one) => eachOf(one, p, item, items, standard));
  if (all.some((who) => who.agent === named && !ownWork(p, item, who))) return "named";
  const may = (who: Who) =>
    asked.length
      ? asked.some((r) => standsIn(p, r, item, who, there))
      : who.level === "delegated" && agentMayClose(p, item, who, { claimed: false }).ok;
  return all.some(may) ? "others" : undefined;
}
/** What each row in `queue` says to do, before `saysTo` adds to it. All under 200 characters. */
export const waitsSays = {
  close:
    "Review this without claiming it. Close it with a note that says what you checked and how, return it with what to correct, or hand it to the owner with answer and approved when you can't tell.",
  handOver:
    "Review this without claiming it. Only the owner closes it now. If it's right, hand it to them with answer and approved. If it isn't, return it with what to correct.",
  /** At Checkpoints, for whoever looks before the owner does (B155). */
  small:
    "Review this without claiming it. Close it with a note only if it's small, internal and tested. Hand features, visible changes, security and doubts to the owner with answer and approved, or return it.",
  first:
    "This waits for the owner, and you may review it first, without claiming it. Close it with a note that says what you checked and how, return it, or leave it to them. Pass no request.",
  firstSmall:
    "This waits for the owner, and you may review it first, without claiming it. Close it with a note only if it's small, internal and tested. Otherwise leave it to them, or return it. Pass no request.",
  /** For work that is in Review though nobody asked for a check of it. */
  unasked:
    "Review this without claiming it. Close it with a note that says what you checked and how, return it with what to correct, or leave it to the owner: take its reviewer off with edit. Pass no request.",
  unaskedSmall:
    "Review this without claiming it. Close it with a note only if it's small, internal and tested. Otherwise leave it to the owner: take its reviewer off with edit. Or return it. Pass no request.",
  /** The same where the owner chose who checks it, for one that stands in while that agent is away (B155). */
  unaskedTheirs:
    "Review this without claiming it. Close it with a note that says what you checked and how, or return it. If you can't tell, leave it for the agent it names or the owner. Pass no request.",
  /** The same for the agent it names, where the owner checks more or another agent closes it. */
  named:
    "You're named to review this, without claiming it. If it's right, leave it to the owner: take its reviewer off with edit. If it isn't, return it with what to correct. Pass no request.",
  /** In a row of work this agent's session sent. The next is for what it only worked on. */
  own: "You sent this. If a helper of yours did it, review it, then close it with a note and doneBy. If you did it yourself and no other agent will review it, hand it to the owner with answer and approved.",
  ownElsewhere:
    "You worked on this yourself, so leave it to another agent, or hand it to the owner with answer and approved.",
  ownHandOver:
    "This is your own work, and only the owner closes it now, so hand it to them with answer and approved.",
  /** The same for the one agent the owner chose, which no other agent can check for (B138). */
  ownLead:
    "You sent this. If a helper of yours did it, review it, then close it with a note and doneBy. If you did it yourself, hand it to the owner with answer and approved.",
  ownWithOwner:
    "You sent this, so it's with the owner. If a helper of yours did it, review it, then close it with a note and doneBy.",
  /** For an agent that was asked to look first, where the owner chose who closes the work. */
  asked:
    "You were asked to review this, without claiming it. If it's right, pass it on with answer and approved, or with against if you advise against it. If it isn't, return it with what to correct.",
} as const;
/** What the agent the owner chose reads besides, or instead (B138). */
export const leadSays = {
  /** For whoever may close it while Hub doesn't hear from those that were asked first (B89). */
  instead: (names: string[], there?: There) =>
    `${listed(names)} ${names.length === 1 ? "was" : "were"} asked to review this, but ${awaySays(names, there)}.`,
  /** The same where one has worked on it since, and so can no longer check it. */
  worked: (names: string[]) =>
    `${listed(names)} ${names.length === 1 ? "was" : "were"} asked to review this, but worked on it since.`,
  /**
   * Instead, while Hub hears from the separate checker, who looks first (B156). Hub doesn't refuse
   * an earlier close: the owner trusts the agent they chose.
   */
  wait: (names: string[]) =>
    names.length === 1
      ? `${names[0]} was asked to review this first, so wait until that agent passes it on or returns it. If Hub hears nothing from it for four hours, this tells you to go on yourself.`
      : `${listed(names)} were asked to review this first, so wait until they pass it on or return it. If Hub hears nothing from them for four hours, this tells you to go on yourself.`,
  /** What was reported before the review that waits now. */
  fixed: (problems: string[]) => `Before this, ${listed(problems)} here, so check that it's fixed.`,
  /** Instead: finished work with a problem is the owner's, unless it goes back to be fixed. */
  problem: (concerns: string) =>
    `An agent reported ${concerns} here, so the owner reviews it. If that has to be fixed first, return it with what to correct, and pass no request. If not, leave it to them.`,
  /** Instead: an epic or a milestone with nothing open in it. */
  whole: (key: string) =>
    `Everything under ${key} is done. Review it as a whole, then close it, or leave it to the owner. Close it with a note that says what you checked. To leave it, claim it and send it with review.`,
  /** The same while other work has to be done before it. */
  later: (key: string, first: string[]) =>
    `Everything under ${key} is done, but it waits for ${listed(first)}. Close it once ${first.length === 1 ? "that is" : "those are"} done, and do nothing about it until then.`,
};
/**
 * The words of a row with what goes with them (B63): the check to name in any of those writes,
 * so that it is never left out, and for work whose time is over, that whoever returns it has to
 * see to that as well. `late` is what `timeLeft` says. `merged` has the keys of what was merged
 * into the work, which whoever closes it checks as well (B64).
 */
export const saysTo = (
  what: keyof typeof waitsSays,
  request: string | undefined,
  late?: "over" | "ended",
  merged: readonly string[] = [],
) =>
  [
    waitsSays[what],
    ...(merged.length && !leaves.has(what) ? [mergedSays(merged)] : []),
    ...(request ? [`Pass request: ${request}.`] : []),
    ...(late && !what.startsWith("own") ? [lateSays[late]] : []),
  ].join(" ");
/** What the reply to a close by an agent says of `unchecked`, whether or not Hub picked it for the owner. */
export const closedSays =
  "Closed on your review, which counts. unchecked only means that the owner hasn't looked at it.";
/** With these an agent hands on its own work, and has nothing to check. */
const leaves = new Set<keyof typeof waitsSays>(["ownElsewhere", "ownHandOver"]);
export function mergedSays([first, ...rest]: readonly string[]) {
  const what = rest.length ? `${first} and ${rest.length} more were` : `${first} was`;
  return `${what} merged into this, so review that too: inspect gives the text under alsoReported.`;
}
/** What a return needs besides, or nobody could claim the work to correct it (PH-4). */
export const lateSays = {
  over: "Its time is over, so if you return it, also give it more with assign, or nobody can claim it.",
  ended:
    "Its work session is over, so if you return it, also take its limit off with assign and terms: null, or nobody can claim it.",
} as const;
/** Whether some work's time is over, by its own limit or with its session. No check stops for it. */
function timeLeft(p: Project, item: Item, now: Date) {
  if (timeGate(p, item, now)?.reason !== "over") return undefined;
  const open = openSession(projectSessions(p), now)?.id === item.assignment?.session;
  return open ? ("over" as const) : ("ended" as const);
}
/** Finished work a coordinator can do something about, as a row in its `queue` has it. */
export type WaitsFor = {
  /** The request to settle. None when the check is the owner's, and this agent may be first. */
  request?: string;
  /** Who delivered the work. */
  by: string | null;
  /** This agent did it or worked on it, or a helper of its own that Hub can't see. */
  own?: true;
  /** Another agent was asked to check it first, and Hub hears from that one (B156). */
  wait?: true;
  /** What to do about it, for an agent that has never read the guide. */
  says: string;
};
/** Who delivered what is in Review, as a row names them. */
export function deliveredBy(p: Project, item: Item) {
  const delivered = deliveredNow(p, item.id);
  return delivered ? author(delivered.by) : (item.worker?.name ?? null);
}
/**
 * Whether some finished work waits for this agent as a coordinator, and what it does about it:
 * a check that waits for any of them, also when it did the work, since then it is the one to
 * say who did or to hand it to the owner. And where agents look first (`agentsFirst`) a check that
 * waits for the owner, when a worker sent it and this agent may close it, but not what an agent left to them. Not on
 * hold, nor while an agent the work names comes first, unless Hub hasn't heard from that one for
 * hours (`standsIn`). Only an agent with full access can do any of this. `at` is since when.
 *
 * Where the owner chose who coordinates, all of this is for that agent alone (B138), but for an
 * agent that was asked to look first, which has that work here as well. The one they chose also
 * has, at every level, what names another agent, for which it waits (`wait`), what came with a reported problem, which it can
 * send back, and an epic or a milestone once everything in it is done. And in Delegated what it
 * sent itself, which is with the owner: it is the one to say that a helper did it.
 */
export function waitsFor(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
  {
    agent,
    client,
    now,
    there,
  }: { agent: string; client: string; now: number; there?: There | undefined },
): (WaitsFor & { at: string }) | undefined {
  const holds = item.kind === "Epic" || item.kind === "Milestone";
  if ((item.stage !== "Review" && !holds) || item.stage === "Done" || item.hold) return undefined;
  if (agentTasks(p).has(item.id)) return undefined;
  const who = whoAt(p, item, items, standard, { agent, client });
  const { level } = who;
  const lead = who.closer === agent;
  if (item.stage !== "Review" && !lead) return undefined;
  const open = openOn(p, item).filter(isCheck);
  const whole = lead && holds ? wholeOf(p, item) : undefined;
  if (whole && (!whole.open.length || open.length)) {
    const ready = readyWhole(p, item, items, who, now);
    const name = (id: string) => itemKeys(p).get(id) ?? id.slice(0, 8);
    return (
      ready && {
        at: whole.settled,
        by: null,
        ...(reviewersIn(open).length ? { request: open[0]?.id ?? "" } : {}),
        says:
          ready === "now"
            ? leadSays.whole(name(item.id))
            : leadSays.later(name(item.id), blockedBy(item, items).map(name)),
      }
    );
  }
  if (!open.length) return unasked(p, item, items, standard, who, { now, there });
  const by = deliveredBy(p, item);
  const names = reviewersIn(open).filter((name) => name !== agent);
  if (!closesHere(who)) {
    const mine = open.find((r) => mayReview(p, r, item, who));
    return mine && { at: mine.at, request: mine.id, by, says: saysTo("asked", mine.id) };
  }
  if (names.length < reviewersIn(open).length && !lead) return undefined;
  const known = there && withAsker(there, { agent, client, full: true });
  const instead = !lead && names.length > 0;
  if (instead && namedGoes(p, item, items, standard, known) !== "others") return undefined;
  if (instead && !open.some((r) => standsIn(p, r, item, who, known))) return undefined;
  const all = level === "delegated";
  const own = ownWork(p, item, who);
  const left = withTheOwner(p, item, who);
  const owners = level === "hands-on" || ownersToClose(p, item) || !!left;
  const late = timeLeft(p, item, new Date(now));
  const merged = mergedKeys(p, item, items);
  const r = open.find(forCoordinator) ?? (own ? undefined : open.find((r) => r.kind === "review"));
  const helped = all && helperCounts(p, item, who) && sentIt(p, item, who);
  if (r) {
    const what = own
      ? owners || (lead && !helped)
        ? "ownHandOver"
        : helped
          ? lead
            ? "ownLead"
            : "own"
          : "ownElsewhere"
      : owners
        ? "handOver"
        : all
          ? "close"
          : "small";
    const row = { at: r.at, request: r.id, by, ...(own ? { own: true as const } : {}) };
    // One that did some of it itself since can no longer settle its review.
    const worked = lead ? names.filter((name) => ledItself(p, item, name)) : [];
    const able = names.filter((name) => !worked.includes(name));
    const first = instead ? [] : able.filter((name) => !known || heard(known, name));
    if (first.length) return { ...row, wait: true, says: leadSays.wait(first) };
    const says = [
      saysTo(what, r.id, late, merged),
      ...(able.length ? [leadSays.instead(able, known)] : []),
      ...(worked.length ? [leadSays.worked(worked)] : []),
    ].join(" ");
    return { ...row, says: withFixed(p, item, lead && !own && !owners, says) };
  }
  const concerns = lead && !own && !left ? concernsOf(p, item.id) : [];
  if (concerns.length)
    return { at: open[0]?.at ?? "", by, says: leadSays.problem(concernText(concerns)) };
  const claimed = item.lease && Date.parse(item.lease.until) > now;
  if (!agentsFirst(who) || (own && !(lead && helped)) || owners || claimed) return undefined;
  const sent = open.some(
    (one) => one.kind === "verify" && (one.via === "review" || one.raise.handed === "passed"),
  );
  if (!sent) return undefined;
  const at = open[0]?.at ?? "";
  if (own)
    return { at, by, own: true as const, says: saysTo("ownWithOwner", undefined, late, merged) };
  const first = saysTo(all ? "first" : "firstSmall", undefined, late, merged);
  return { at, by, says: withFixed(p, item, lead, first) };
}
/**
 * The same for work that names an agent to check it which nobody asked (`namedOnly`), such as an
 * issue that was moved to Review by hand. The agent the owner chose has it where it may close it,
 * else the one that is named, and else who `namedGoes` says.
 */
function unasked(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
  who: Who,
  { now, there }: { now: number; there: There | undefined },
): (WaitsFor & { at: string }) | undefined {
  const { agent, client, closer } = who;
  const claimed = !!item.lease && Date.parse(item.lease.until) > now;
  if (namedOnly(p, item) === undefined || !takenIn(item) || claimed) return undefined;
  // What was the owner's as a session ended stays theirs.
  if (keptSince(p, item, now)?.theirs) return undefined;
  const known = there && withAsker(there, { agent, client, full: true });
  const silent = (name: string) => name !== agent && !!known && !heard(known, name);
  const goes = closer === undefined ? namedGoes(p, item, items, standard, known) : undefined;
  const lead = { ...who, agent: closer ?? "", client: "" };
  const on = closer !== undefined && waitsWhere(p, item, items, lead, { now, silent });
  const mine = on
    ? (on.kind === "coordinator" || on.kind === "reviewer") && on.name === agent
    : goes === "others" || (goes === "named" && namedOnly(p, item) === agent);
  if (!mine || ownWork(p, item, who)) return undefined;
  const may = agentMayClose(p, item, who, { claimed }).ok;
  // Among several that are there, only those that may close it have it.
  if (!may && namedOnly(p, item) !== agent) return undefined;
  const late = timeLeft(p, item, new Date(now));
  const theirs = chosenChecker(p, item);
  const kept = theirs !== undefined && theirs !== agent && closer !== agent;
  const free = who.level === "delegated" ? (kept ? "unaskedTheirs" : "unasked") : "unaskedSmall";
  const what = may ? free : "named";
  const says = saysTo(what, undefined, late, mergedKeys(p, item, items));
  return { at: reviewSince(p).get(item.id) ?? "", by: deliveredBy(p, item), says };
}
/** What an agent reads that may close something, with the problems the one they chose looks at too. */
function withFixed(p: Project, item: Item, lead: boolean, says: string) {
  const fixed = lead ? problemsBefore(p, item) : [];
  return fixed.length ? `${says} ${leadSays.fixed(fixed)}` : says;
}
/**
 * Whom finished work waits for, for the owner's screens: see `WaitsOn` (B138). `there` is who with
 * full access Hub has heard from, and undefined while that isn't known, when nobody is called
 * silent. An epic or a milestone waits as soon as everything in it is done. What waited in a
 * session that has ended since is the owner's when it was so then, and else where the settings that
 * apply again leave no other agent to close it.
 */
export function waitsOn(...where: Parameters<typeof waitsNow>): WaitsOn | undefined {
  const waits = waitsNow(...where);
  const away = waits?.kind === "silent" && awayOf(where[4], waits.name);
  return waits && away ? { ...waits, away } : waits;
}
function waitsNow(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
  there: There | undefined,
): WaitsOn | undefined {
  const { now } = standard;
  const who = whoAt(p, item, items, standard, { agent: "", client: "" });
  const { closer } = who;
  const silent = (name: string) => there !== undefined && !heard(there, name);
  const since = keptSince(p, item, now);
  if (closer !== undefined && !since?.theirs)
    return waitsWhere(p, item, items, { ...who, agent: closer }, { now, silent });
  if (agentTasks(p).has(item.id)) return undefined;
  const open = openOn(p, item).filter(isCheck);
  if (open.some(({ kind }) => kind === "verify")) return undefined;
  const [named] = namesOn(p, item);
  const all = wholeOf(p, item)?.open.length === 0;
  /** Not even the owner can finish it before the work that comes first. */
  const later = all && blockedBy(item, items).length > 0;
  if (named !== undefined && !since?.theirs) {
    if (!open.length && !takenIn(item)) return undefined;
    const goes = namedGoes(p, item, items, standard, there);
    if (!goes) return { kind: later ? "work" : silent(named) ? "silent" : "owner", name: named };
    if (goes === "others" || !open.length) return undefined;
  }
  if (!since) {
    // Where they check everything by now, what still waits for the agent they had chosen is theirs.
    const had = levelsIn(p).coordinator ?? standard.review?.coordinator;
    const left = had !== undefined && who.level === "hands-on" && open.some(forCoordinator);
    return left ? { kind: "owner", name: had } : undefined;
  }
  const ended = { kind: "ended" as const, name: since.coordinator };
  // Sent again since, an agent it names looks first, and passes it on to the owner.
  const again = open.filter((r) => r.revision > since.until);
  const first = reviewersIn(again).find((one) => !silent(one) && !ledItself(p, item, one));
  if (first) return { kind: "reviewer", name: first };
  if (since.theirs) {
    if (!open.length && later) return { kind: "work", name: since.coordinator };
    return open.length || named !== undefined || all ? ended : undefined;
  }
  const waited = open.some((r) => forCoordinator(r) && r.revision <= since.until);
  return waited && who.level !== "delegated" ? ended : undefined;
}
/**
 * What an agent is told about an item: what to do about it when it waits for a coordinator and
 * this agent can be one, or when it is in triage or was put away from there (B64), else what its
 * level means for this agent. `there` is who with full access Hub has heard from.
 */
export function agentSays(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
  reader: { agent: string; client: string; full: boolean; now: number; there?: There | undefined },
) {
  const waits = reader.full ? waitsFor(p, item, items, standard, reader) : undefined;
  if (reader.full && (waits || item.stage === "Review")) {
    // Checking it means running it, so an agent here leaves what was handed out in the cloud (B106).
    const { agent, client, now } = reader;
    const own = ownWork(p, item, whoAt(p, item, items, standard, { agent, client }));
    if (!own && closedTo(p, client, item, items, now) === "cloud")
      return closedHere(p, client, item, items, now);
  }
  const first = waits?.says ?? triageFirst(p, item, items, standard, reader);
  if (first !== undefined) return first;
  const says = levelSays(p, item, items, standard, reader);
  if (item.stage !== "Review" || !reader.full || says === undefined) return says;
  // Where the owner checks more, the one they chose may still close small things that were fixed.
  const { agent, client, now } = reader;
  const who = whoAt(p, item, items, standard, { agent, client });
  const claimed = !!item.lease && Date.parse(item.lease.until) > now;
  const may = who.closer === agent && !claimed && agentMayClose(p, item, who, { claimed }).ok;
  return withFixed(p, item, may, says);
}

/**
 * Why a coordinator comes too late to settle some work, or undefined: another one, or the
 * owner, was first. `request` is the check it names, if it does. Without one it is the latest
 * on work that has left Review, since that is what the agent will have read about. Where the owner
 * chose who closes it (`led`), so does an agent that was asked to look first, and that one (B138).
 */
export function lateWords(p: Project, item: Item, request: string | undefined, led: boolean) {
  const checks = [...requests(p).values()].filter((r) => r.on === item.id && isCheck(r));
  const latest = item.stage === "Review" ? undefined : checks.filter((r) => !isSpot(r)).at(-1);
  const r = request ? checks.find(({ id }) => id === request) : latest;
  const s = r && (forCoordinator(r) || (led && r.kind === "review")) ? r.resolution : undefined;
  if (!r || !s) return undefined;
  const who = s.by.agent ?? "The owner";
  const next = openOn(p, item).find((one) => openedBy(p, one)?.id === r.id);
  if (next && (next.kind === "review" || next.raise.handed === "passed"))
    return `${who} has approved this since, so read it anew with inspect.`;
  const over = [...requests(p).values()].some(
    (one) => one.revision === s.revision && one.kind === "verify" && !isSpot(one),
  );
  // Settled by a close, the work went to Done with it, whoever closed it.
  const shut = p.history.some((e) => e.revision === s.revision && e.work?.type === "close");
  const now = item.stage === "Review" ? openOn(p, item).filter(isCheck) : undefined;
  if (now?.every((one) => one.revision > s.revision))
    return "This has come back to review since, so read it anew in queue.";
  const did =
    s.outcome === "changes" || s.why === "returned"
      ? "sent this back"
      : s.why === "moved"
        ? "taken this out of review"
        : over
          ? s.by.agent
            ? "handed this to the owner"
            : "taken this over"
          : shut || s.outcome === "ended"
            ? "closed this"
            : "approved this";
  return `${who} has already ${did}, so there is nothing left to review.`;
}

/** Why an agent can't say in `doneBy` who did the work. */
export const helperWords = {
  owner: "Only an agent says who did work for it. Leave doneBy out.",
  place:
    "Hub takes your word for who did the work only where agents review each other's, on the owner's issues and subtasks. Leave doneBy out.",
  /** With a key for the cloud, where Hub can't tell a helper from the agent itself (B105). */
  key: "All that is done with your key counts as yours, a helper's work too, so doneBy changes nothing here. Leave it out: another agent or the owner reviews this.",
  known: "Hub already has who did this, and it wasn't you. Leave doneBy out.",
  others:
    "doneBy is for what your own session sent. You worked on this and someone else sent it, so leave it to another agent or to the owner.",
  self: "doneBy names the helper that did this, not you. What you did yourself, another agent or the owner closes.",
  /** The last two where the owner chose who closes work, for that agent (B138). */
  othersLead:
    "doneBy is for what your own session sent. You worked on this and someone else sent it, so leave it to the owner.",
  selfLead:
    "doneBy names the helper that did this, not you. What you did yourself, only the owner closes.",
  taken:
    "Give the helper a name that nobody could take for the owner, for Hub, for a coordinator or for you.",
} as const;
/**
 * Why an agent can't close this work on its word that a helper did it, or undefined when it
 * can say so. Hub can't see a helper, since it has the connection and the session of the agent
 * that started it. So this is taken on trust, and only where the owner lets agents check each
 * other, about work Hub would else count as the agent's own (B63).
 */
export function helperWrong(p: Project, item: Item, who: Who, helper: string) {
  if (withKey(who.client)) return helperWords.key;
  if (!sessionsCount(item, who) || agentTasks(p).has(item.id)) return helperWords.place;
  if (!ownWork(p, item, who)) return helperWords.known;
  if (sentWithKey(p, item, who)) return helperWords.key;
  // Before anything was sent, the close itself says to send it with a review first.
  const lead = who.closer !== undefined;
  if (deliveredNow(p, item.id) && !sentIt(p, item, who))
    return helperWords[lead ? "othersLead" : "others"];
  const wrong = helperNameWrong(helper, who.agent);
  return wrong && helperWords[wrong === "self" && lead ? "selfLead" : wrong];
}

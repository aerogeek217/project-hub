import type { Project } from "../contracts";
import type { Concern } from "../contracts/requests";
import type { Item } from "../contracts/work";
import { timeGate } from "./assignments";
import { blockedBy } from "./blockers";
import { author } from "./index";
import { itemKeys } from "./keys";
import { heard, type Judged, levelOf, levelSays, partDelegated, type Standard } from "./levels";
import {
  agentMayClose,
  closesHere,
  concernsOf,
  concernText,
  deliveredNow,
  forCoordinator,
  helperNameWrong,
  isCheck,
  isSpot,
  ledItself,
  listed,
  mayReview,
  openedBy,
  openOn,
  ownersToClose,
  ownWork,
  problemsBefore,
  reportedOn,
  requests,
  reviewersIn,
  sentIt,
  sessionsCount,
  stillTheirs,
  unanswered,
  type Who,
  withTheOwner,
} from "./requests";
import { lastPieceIn } from "./requirements";
import { wholeOf } from "./rounds";
import { agentTasks, takenIn } from "./tiers";
import type { There } from "./trail";
import { mergedKeys, triageFirst } from "./triageSays";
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
  if (closer === undefined || !heard(there, closer) || !sessionsCount(item, who)) return false;
  return !ownersToClose(p, item) && !stillTheirs(p, item, closer) && !ledItself(p, item, closer);
}
/**
 * Whether the check an agent's review asks for waits for any coordinator, and not for the
 * owner. That is so in Delegated, for the owner's issues and subtasks, when somebody could
 * settle it: an agent with full access is connected, and once this review is in it isn't
 * only the owner who closes the work. Nor when the owner still owes an answer on it: what is
 * with them stays with them. Where they chose one agent (B138), it is that one that has to be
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
  if (!anyone || !sessionsCount(item, who) || item.ownerCheck) return false;
  if (closer === undefined ? unanswered(p, item.id).length : stillTheirs(p, item, closer))
    return false;
  if (concerns?.length || reportedOn(p, item.id).tasks.length) return false;
  if (closer !== undefined && (closer === who.agent || ledItself(p, item, closer))) return false;
  const last = p.history.at(-1);
  if (!last) return false;
  const work = { type: "review" as const, item };
  const entry = { ...last, actor: "Agent" as const, agent: who.agent, work };
  const next = { ...p, history: [...p.history, { ...entry, revision: item.revision }] };
  return !lastPieceIn(next, item.id).length;
}

/** What each row in `queue` says to do, before `saysTo` adds to it. All under 200 characters. */
export const waitsSays = {
  close:
    "Check this without claiming it. Close it with a note that says what you checked and how, return it with what to correct, or hand it to the owner with answer and approved when you can't tell.",
  handOver:
    "Check this without claiming it. Only the owner closes it now. If it's right, hand it to them with answer and approved. If it isn't, return it with what to correct.",
  small:
    "The owner checks finished work here now. Close this only if it's a small, low-risk fix with passing tests, with a note. Otherwise hand it to them with answer and approved, or return it.",
  first:
    "This waits for the owner, and you may check it first, without claiming it. Close it with a note that says what you checked and how, return it, or leave it to them. Pass no request.",
  /** In a row of work this agent's session sent. The next is for what it only worked on. */
  own: "You sent this. If a helper of yours did it, check it, then close it with a note and doneBy. If you did it yourself and no other agent will check it, hand it to the owner with answer and approved.",
  ownElsewhere:
    "You worked on this yourself, so leave it to another agent, or hand it to the owner with answer and approved.",
  ownHandOver:
    "This is your own work, and only the owner closes it now, so hand it to them with answer and approved.",
  /** The same for the one agent the owner chose, which no other agent can check for (B138). */
  ownLead:
    "You sent this. If a helper of yours did it, check it, then close it with a note and doneBy. If you did it yourself, hand it to the owner with answer and approved.",
  ownWithOwner:
    "You sent this, so it's with the owner. If a helper of yours did it, check it, then close it with a note and doneBy.",
  /** For an agent that was asked to look first, where the owner chose who closes the work. */
  asked:
    "You were asked to check this, without claiming it. If it's right, use answer with approved, which passes it on: you can't close it. If it isn't, return it with what to correct.",
} as const;
/** What the agent the owner chose reads besides, or instead (B138). */
export const leadSays = {
  /** Others were asked to look at this, and it may come before them. */
  asked: (names: string[]) =>
    `${listed(names)} ${names.length === 1 ? "was" : "were"} asked to check this too, and you needn't wait for that.`,
  /** What was reported before the review that waits now. */
  fixed: (problems: string[]) => `Before this, ${listed(problems)} here, so check that it's fixed.`,
  /** Instead: finished work with a problem is the owner's, unless it goes back to be fixed. */
  problem: (concerns: string) =>
    `An agent reported ${concerns} here, so the owner checks it. If that has to be fixed first, return it with what to correct, and pass no request. If not, leave it to them.`,
  /** Instead: an epic or a milestone with nothing open in it. */
  whole: (key: string) =>
    `Everything under ${key} is done. Check it as a whole, then close it, or leave it to the owner. Close it with a note that says what you checked. To leave it, claim it and send it with review.`,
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
  "Closed on your check, which counts. unchecked only means that the owner hasn't looked at it.";
/** With these an agent hands on its own work, and has nothing to check. */
const leaves = new Set<keyof typeof waitsSays>(["ownElsewhere", "ownHandOver"]);
export function mergedSays([first, ...rest]: readonly string[]) {
  const what = rest.length ? `${first} and ${rest.length} more were` : `${first} was`;
  return `${what} merged into this, so check that too: inspect gives the text under alsoReported.`;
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
 * say who did or to hand it to the owner. And in Delegated a check that waits for the owner,
 * when a worker sent it and this agent may close it, but not what an agent left to them. Not on
 * hold, nor while an agent the work names comes first. Only an agent with full access can do any
 * of this. `at` is since when.
 *
 * Where the owner chose who coordinates, all of this is for that agent alone (B138), but for an
 * agent that was asked to look first, which has that work here as well. The one they chose also
 * has, at every level, what names another agent, what came with a reported problem, which it can
 * send back, and an epic or a milestone once everything in it is done. And in Delegated what it
 * sent itself, which is with the owner: it is the one to say that a helper did it.
 */
export function waitsFor(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
  { agent, client, now }: { agent: string; client: string; now: number },
): (WaitsFor & { at: string }) | undefined {
  const holds = item.kind === "Epic" || item.kind === "Milestone";
  if ((item.stage !== "Review" && !holds) || item.stage === "Done" || item.hold) return undefined;
  if (agentTasks(p).has(item.id)) return undefined;
  const { level, coordinator: closer } = levelOf(p, item, items, standard);
  const lead = closer === agent;
  if (item.stage !== "Review" && !lead) return undefined;
  const who = { agent, client, level, shared: partDelegated(p, standard), closer };
  const open = openOn(p, item).filter(isCheck);
  if (lead && holds && wholeOf(p, item))
    return readyWhole(p, item, items, who, now)
      ? {
          at: wholeOf(p, item)?.settled ?? "",
          by: null,
          ...(reviewersIn(open).length ? { request: open[0]?.id ?? "" } : {}),
          says: leadSays.whole(itemKeys(p).get(item.id) ?? item.id.slice(0, 8)),
        }
      : undefined;
  if (!open.length) return undefined;
  const by = deliveredBy(p, item);
  const names = reviewersIn(open).filter((name) => name !== agent);
  if (!closesHere(who)) {
    const mine = open.find((r) => mayReview(p, r, item, who));
    return mine && { at: mine.at, request: mine.id, by, says: saysTo("asked", mine.id) };
  }
  if (reviewersIn(open).length && !lead) return undefined;
  const agents = level === "delegated";
  const own = ownWork(p, item, who);
  const left = withTheOwner(p, item, who);
  const owners = level === "hands-on" || ownersToClose(p, item) || !!left;
  const late = timeLeft(p, item, new Date(now));
  const merged = mergedKeys(p, item, items);
  const r = open.find(forCoordinator) ?? (own ? undefined : open.find((r) => r.kind === "review"));
  const helped = agents && sentIt(p, item, who);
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
        : agents
          ? "close"
          : "small";
    const asked = names.length ? ` ${leadSays.asked(names)}` : "";
    const checks = lead && !own && !owners;
    const says = withFixed(p, item, checks, `${saysTo(what, r.id, late, merged)}${asked}`);
    return { at: r.at, request: r.id, by, ...(own ? { own: true as const } : {}), says };
  }
  const concerns = lead && !own && !left ? concernsOf(p, item.id) : [];
  if (concerns.length)
    return { at: open[0]?.at ?? "", by, says: leadSays.problem(concernText(concerns)) };
  const claimed = item.lease && Date.parse(item.lease.until) > now;
  if (!agents || (own && !(lead && helped)) || owners || claimed) return undefined;
  const sent = open.some(
    (one) => one.kind === "verify" && (one.via === "review" || one.raise.handed === "passed"),
  );
  if (!sent) return undefined;
  const at = open[0]?.at ?? "";
  if (own)
    return { at, by, own: true as const, says: saysTo("ownWithOwner", undefined, late, merged) };
  return { at, by, says: withFixed(p, item, lead, saysTo("first", undefined, late, merged)) };
}
/** What an agent reads that may close something, with the problems the one they chose looks at too. */
function withFixed(p: Project, item: Item, lead: boolean, says: string) {
  const fixed = lead ? problemsBefore(p, item) : [];
  return fixed.length ? `${says} ${leadSays.fixed(fixed)}` : says;
}
/** Whether an epic or a milestone is done but for a last look, and this agent may close it (B138). */
function readyWhole(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  who: Who,
  now: number,
) {
  if (!takenIn(item) || item.hold || wholeOf(p, item)?.back) return false;
  const claimed = !!item.lease && Date.parse(item.lease.until) > now;
  if (claimed && item.lease?.client !== who.client) return false;
  return !blockedBy(item, items).length && agentMayClose(p, item, who, { claimed }).ok;
}
/**
 * Whom finished work waits for where the owner chose who closes it, as a kind, for their screens
 * (B138). Undefined where they chose nobody, and for what is with them as a check of their own.
 */
export type WaitsOn = {
  kind: /** The agent they chose. */
    | "coordinator"
    /** An agent that was asked to look first. What the coordinator didn't do itself it may settle too. */
    | "reviewer"
    /** One of those two, which Hub hasn't heard from for hours. It is the owner's until that changes. */
    | "silent"
    /** Nobody but the owner: the coordinator did it, or it is theirs to close anyway. */
    | "owner";
  /** The agent it is about: who it waits for, or for the last of these the coordinator. */
  name: string;
};
/** Whether the owner has to act on it, so that it counts as what waits for them. */
export const onOwner = ({ kind }: WaitsOn) => kind === "silent" || kind === "owner";
/**
 * `there` is who with full access Hub has heard from, and undefined while that isn't known, when
 * nobody is called silent. An epic or a milestone waits as soon as everything in it is done.
 */
export function waitsOn(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
  there: There | undefined,
): WaitsOn | undefined {
  if (item.stage === "Done" || agentTasks(p).has(item.id)) return undefined;
  const { level, coordinator: closer } = levelOf(p, item, items, standard);
  if (closer === undefined) return undefined;
  const who = {
    agent: closer,
    client: "",
    level,
    shared: partDelegated(p, standard),
    closer,
  };
  const silent = (name: string) => there !== undefined && !heard(there, name);
  const open = openOn(p, item).filter(isCheck);
  if (open.some(({ kind }) => kind === "verify")) return undefined;
  // One that did some of it itself since can't settle its review any more.
  const names = reviewersIn(open).filter((one) => one !== closer && !ledItself(p, item, one));
  const first = names.find((name) => !silent(name));
  if (first) return { kind: "reviewer", name: first };
  const whole = wholeOf(p, item);
  if (whole) {
    const claimed = !!item.lease && Date.parse(item.lease.until) > standard.now;
    if (whole.open.length || whole.back || claimed || item.hold || !takenIn(item)) return undefined;
    if (!readyWhole(p, item, items, who, standard.now)) return { kind: "owner", name: closer };
  } else {
    if (!open.length) return undefined;
    const own = ledItself(p, item, closer);
    const [other] = names;
    if (own && other) return { kind: "silent", name: other };
    if (own || ownersToClose(p, item) || withTheOwner(p, item, who))
      return { kind: "owner", name: closer };
  }
  return { kind: silent(closer) ? "silent" : "coordinator", name: closer };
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
  const first = waits?.says ?? triageFirst(p, item, items, standard, reader);
  if (first !== undefined) return first;
  const says = levelSays(p, item, items, standard, reader);
  if (item.stage !== "Review" || !reader.full || says === undefined) return says;
  // Where the owner checks more, the one they chose may still close small things that were fixed.
  const { agent, client, now } = reader;
  const { level, coordinator: closer } = levelOf(p, item, items, standard);
  const who = { agent, client, level, shared: partDelegated(p, standard), closer };
  const claimed = !!item.lease && Date.parse(item.lease.until) > now;
  const may = closer === agent && !claimed && agentMayClose(p, item, who, { claimed }).ok;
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
  return `${who} has already ${did}, so there is nothing left to check.`;
}

/** Why an agent can't say in `doneBy` who did the work. */
export const helperWords = {
  owner: "Only an agent says who did work for it. Leave doneBy out.",
  place:
    "Hub takes your word for who did the work only where agents check each other's, on the owner's issues and subtasks. Leave doneBy out.",
  known: "Hub already has who did this, and it wasn't you. Leave doneBy out.",
  others:
    "doneBy is for what your own session sent. You worked on this and somebody else sent it, so leave it to another agent or to the owner.",
  self: "doneBy names the helper that did this, not you. What you did yourself, another agent or the owner closes.",
  /** The last two where the owner chose who closes work, for that agent (B138). */
  othersLead:
    "doneBy is for what your own session sent. You worked on this and somebody else sent it, so leave it to the owner.",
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
  if (!sessionsCount(item, who) || agentTasks(p).has(item.id)) return helperWords.place;
  if (!ownWork(p, item, who)) return helperWords.known;
  // Before anything was sent, the close itself says to send it with a review first.
  const lead = who.closer !== undefined;
  if (deliveredNow(p, item.id) && !sentIt(p, item, who))
    return helperWords[lead ? "othersLead" : "others"];
  const wrong = helperNameWrong(helper, who.agent);
  return wrong && helperWords[wrong === "self" && lead ? "selfLead" : wrong];
}

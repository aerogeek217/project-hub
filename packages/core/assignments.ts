import type { Project } from "../contracts";
import type { Assignment, AssignmentTerms } from "../contracts/assignment";
import type { Item, Participant, WorkEvent } from "../contracts/work";
import type { WorkSession } from "../contracts/workSession";
import { leftBehind } from "./computerOnly";
import { agoWords } from "./dates";
import { author } from "./index";
import { agentName } from "./requests";
import { ownerOf, perProject, takenIn } from "./tiers";
import { workspace } from "./work";
import { openSession, projectSessions, sessionClock } from "./workSession";

/**
 * The rules of timed assignments (PH-3, ADR 0054): what an `assign` leaves on
 * the item, how it stands at a given time, and whether its time lets work start
 * or go on (PH-4, ADR 0055). Every time is passed in.
 */

const minute = 60_000;
/** How long a claim stands after the last word of whoever has the work. */
export const leaseMs = 30 * minute;
type Refusal =
  /** The item, the follow-up or the numbers do not fit. */
  | "invalid"
  /** The session named is not the open one. */
  | "over"
  /** The time allowed is not the one the caller read. */
  | "mismatch"
  /** It has started, so it can't be taken away. */
  | "started"
  /** Whoever does the work asked for more time for it. */
  | "forbidden";
export class AssignmentError extends Error {
  constructor(public reason: Refusal) {
    super(reason);
  }
}
/** Why an assignment was refused, in plain words. */
export const assignmentWords: Record<Refusal, string> = {
  invalid:
    "That assignment doesn't fit. It needs an accepted issue or subtask that isn't in review or done yet, nor an agent's own task, a follow-up that is another such item, and a checkpoint no longer than the time allowed.",
  over: "That work session isn't open. Assign work in the session that list gives as workSession.",
  mismatch: "The time allowed has changed since you read it. Read the item again first.",
  started:
    "This assignment has started, so it can't be taken away while its session is open. Assign it again with other terms.",
  forbidden:
    "You have worked on this assignment, so you can't add to your own time or take its limit away. Ask the coordinator or the owner.",
};

/**
 * Why an item's time does not let work start or go on: it is over, or the owner
 * has paused the session (`paused` alone means that every agent is). `cutoff` is
 * when the time ends or ended, and `cutoffBy` what sets it.
 */
export type TimeGate = {
  reason: "over" | "sessionPaused";
  cutoff: string;
  cutoffBy: "assignment" | "session";
};
/** When an assignment's time and its session's end. Without a start it has no limit of its own. */
function limits(a: Assignment, s: WorkSession) {
  const started = a.started ? Date.parse(a.started) : null;
  return {
    started,
    limit: started === null ? null : started + a.minutes * minute,
    sessionEnd: Date.parse(s.finished ?? s.end),
  };
}
/**
 * The gate on an item with an assignment, or null while its time is running.
 * Work without one is untimed. An agent's task has no assignment: ask for the
 * owner's work it belongs to (PH-4).
 * `sessions` are the project's work sessions, where one of them is about to change.
 */
export function timeGate(
  p: Project,
  item: Item,
  now: Date,
  sessions = projectSessions(p),
): TimeGate | null {
  const a = item.assignment;
  const s = a && sessions.get(a.session);
  if (!a || !s) return null;
  const { limit, sessionEnd } = limits(a, s);
  const { phase } = sessionClock(s, now);
  const cutoff = limit === null ? sessionEnd : Math.min(limit, sessionEnd);
  const over = phase === "finished" || phase === "over" || now.getTime() >= cutoff;
  if (!over && phase !== "paused") return null;
  return {
    reason: over ? "over" : "sessionPaused",
    cutoff: new Date(cutoff).toISOString(),
    cutoffBy: cutoff === limit ? "assignment" : "session",
  };
}
/** When the time for some work ends, in milliseconds, or null where nothing limits it. */
export function timeEnds(p: Project, item: Item, sessions = projectSessions(p)) {
  const a = item.assignment;
  const s = a && sessions.get(a.session);
  if (!a || !s) return null;
  const { limit, sessionEnd } = limits(a, s);
  return limit === null ? sessionEnd : Math.min(limit, sessionEnd);
}
/** Why the gate refused, for the agent that met it. */
export function gateWords({ reason, cutoff }: TimeGate) {
  const last =
    "If you were working on it, you can still write a last progress note, a review, a handoff or a release. None of them gives more time.";
  return reason === "over"
    ? `The time for this work ended at ${cutoff}. Don't start it or go on with it. ${last} Only the coordinator or the owner can give more.`
    : `The owner has paused this work's session. Don't start it or go on with it until they resume it. ${last}`;
}
/**
 * The client whose claim on work in Doing ran out, when nobody has claimed,
 * released, handed over, sent back or moved it since, or given it to another
 * worker. It may still say where the work stands once the gate is closed (PH-4).
 */
export function lastHolder(p: Project, item: Item) {
  for (const { work } of [...ownEntries(p, item.id)].reverse()) {
    const { lease, stage, worker, assignee } = work.item;
    if (stage !== "Doing" || worker?.name !== item.worker?.name) return null;
    if (work.type === "assign" && assignee && assignee.name !== worker?.name) return null;
    if (lease) return lease.client;
    if (work.type === "release" || work.type === "handoff") return null;
  }
  return null;
}
/** Whose live claim the owner ended, while nobody has claimed the work since (B151). */
export function takenFrom(p: Project, item: Item) {
  let took = false;
  for (const { actor, work } of [...ownEntries(p, item.id)].reverse()) {
    if (work.item.lease) return took ? work.item.lease.client : null;
    if (work.type === "release" || work.type === "handoff") took = actor === "Owner";
  }
  return null;
}

type ItemWork = Extract<WorkEvent, { item: Item }>;
export type ItemEntry = Project["history"][number] & { work: ItemWork };
/**
 * The entries that tell of each item, oldest first: its own, and those of the work
 * under it at the time. Kept per project, so asking for one item does not read
 * all of history.
 */
export const entriesOf = perProject((p): ReadonlyMap<string, readonly ItemEntry[]> => {
  const out = new Map<string, ItemEntry[]>();
  const parents = new Map<string, string | null>();
  const seen = new Set<string>();
  for (const entry of p.history) {
    const { work } = entry;
    if (!work || !("item" in work)) continue;
    parents.set(work.item.id, work.item.parent);
    // Two that changed places are above each other where only the history of one of them is read.
    seen.clear();
    for (let up: string | null = work.item.id; up && !seen.has(up); up = parents.get(up) ?? null) {
      seen.add(up);
      const entries = out.get(up);
      if (entries) entries.push(entry as ItemEntry);
      else out.set(up, [entry as ItemEntry]);
    }
  }
  return out;
});
/** The entries of one item, without those of the work under it. */
export const ownEntries = (p: Project, id: string) =>
  (entriesOf(p).get(id) ?? []).filter(({ work }) => work.item.id === id);
/**
 * Whether the owner's change of the status put it in Review, and nobody handed it in. Back from Done
 * it is as it was before that.
 */
export function ownersReview(p: Project, item: Item) {
  let came: ItemEntry | undefined;
  for (const entry of [...ownEntries(p, item.id)].reverse()) {
    const { stage } = entry.work.item;
    if (stage === "Review") came = entry;
    else if (stage !== "Done") break;
  }
  return came?.actor === "Owner" && (came.work.type === "edit" || came.work.type === "create");
}
/** The writes that report on held work, or start or end a claim. */
const reports = new Set(["claim", "progress", "review", "release", "handoff"]);

/** One worker's hold on an item, from its claim to how it ended. */
export type Stint = {
  worker: Participant | null;
  session: string | null;
  from: string;
  /** The last report while it held the item, on the item or on a task under it. */
  last: { at: string; type: string; by: string };
  ended: {
    /** `lapsed`: the claim ran out and nobody said why. The others are deliberate. */
    how: "lapsed" | "released" | "handedOff" | "reviewed" | "returned" | "ended";
    at: string;
    /** Who it was handed to. */
    to?: string;
    /** The entry that ended it, which has its note. */
    revision?: number;
    /** Whom it was given to by then, as `givenAs` has it. */
    given?: string;
  } | null;
};
/** Whom some work is given to, and with what time, to tell one giving from the next. */
const givenAs = ({ assignee, assignment }: Item) =>
  assignee ? JSON.stringify([assignee.kind, assignee.name, assignment ?? null]) : "";
/** Everyone who has held an item, oldest first, and how each hold ended. */
export function stints(p: Project, id: string, now: Date): Stint[] {
  const out: Stint[] = [];
  type Open = Stint & { until: number; agent?: string; delivered?: boolean };
  let open: Open | undefined;
  /** The one whose claim ran out last, while nobody has claimed since. */
  let gone: Open | undefined;
  const lapse = (at: number) => {
    if (!open || open.until > at) return;
    // A claim that runs out after its review was not abandoned.
    const how = open.delivered ? "reviewed" : "lapsed";
    open.ended = { how, at: new Date(open.until).toISOString() };
    gone = open;
    open = undefined;
  };
  for (const entry of entriesOf(p).get(id) ?? []) {
    const { work, at, revision } = entry;
    const { item, type } = work;
    lapse(Date.parse(at));
    const session = entry.session ?? null;
    const last = { at, type, by: author(entry) };
    if (item.id !== id) {
      // A report on a step of the work, by the session that holds it or held it last.
      const by = open ?? gone;
      if (by && reports.has(type) && by.session === session && by.agent === entry.agent)
        by.last = last;
      continue;
    }
    // The owner ended a claim that wasn't theirs, which is no report by whoever had it (B151).
    const took = entry.actor === "Owner" && open?.worker?.kind === "Agent" && !item.lease;
    if (type === "claim" && item.lease) {
      const until = Date.parse(item.lease.until);
      open = { worker: item.worker, session, from: at, last, ended: null, until };
      if (entry.agent) open.agent = entry.agent;
      gone = undefined;
      out.push(open);
      continue;
    }
    // Once time is up the last holder can still report without a claim (PH-4).
    const late = !open && reports.has(type) ? gone : undefined;
    if (late) {
      late.last = last;
      if (type === "progress") continue;
      open = late;
    }
    if (!open) continue;
    if (reports.has(type) && !took) open.last = last;
    open.delivered = item.stage === "Review";
    if (item.lease) {
      open.until = Date.parse(item.lease.until);
      continue;
    }
    const how =
      type === "release" && !open.delivered
        ? took
          ? "ended"
          : "released"
        : type === "handoff"
          ? "handedOff"
          : type === "review" || type === "release"
            ? "reviewed"
            : type === "return"
              ? "returned"
              : "ended";
    open.ended = {
      how,
      at,
      revision,
      given: givenAs(item),
      ...(how === "handedOff" && item.worker ? { to: item.worker.name } : {}),
    };
    open = undefined;
  }
  lapse(now.getTime());
  return out;
}

/** By then every claim has run out, so it says how each hold ends if nobody writes any more. */
const inTheEnd = new Date(8.64e15);
const lastHolds = perProject(() => new Map<string, Stint | undefined>());
/** The last hold on some work, worked out once for as long as the project stays as it is. */
function lastHold(p: Project, { id }: Item) {
  const holds = lastHolds(p);
  if (!holds.has(id)) holds.set(id, stints(p, id, inTheEnd).at(-1));
  return holds.get(id);
}
/** Who had some work in hand last, also once they have sent it off. */
export const workedLast = (p: Project, item: Item) => lastHold(p, item)?.worker ?? undefined;
const theirs = (hold: Stint, { worker }: Item) =>
  hold.worker?.kind === worker?.kind && hold.worker?.name === worker?.name;
/**
 * When a claim runs out, how long its worker had it, in which session, and when its worker was last
 * `heard` from on that work, which is what the owner wants to know of one that stopped.
 */
export type RanOut = { at: number; from: number; heard: number; session: string | null };
/**
 * When an agent last wrote anything on some work or on a step of it, also after its claim ran out.
 * 0 when it never did.
 */
export function heardOn(p: Project, id: string, agent: string, session: string | null) {
  const entries = entriesOf(p).get(id) ?? [];
  for (let i = entries.length - 1; i >= 0; i--) {
    const { at, ...by } = entries[i] as ItemEntry;
    if (by.agent === agent && (by.session ?? null) === session) return Date.parse(at);
  }
  return 0;
}
/**
 * When the claim on work in Doing runs out with nobody saying why, or when it did. It goes by how
 * the last hold ends and not by what the work says of its claim, since the next write by anybody
 * takes that off. So a comment of the owner's makes nobody less silent, and work that was put back,
 * handed over or given to someone else has no claim that ran out.
 */
export function runsOut(p: Project, item: Item): RanOut | undefined {
  if (item.stage !== "Doing" || !item.worker) return undefined;
  const hold = lastHold(p, item);
  if (hold?.ended?.how !== "lapsed" || !theirs(hold, item)) return undefined;
  const { session, last, from, ended } = hold;
  const wrote = item.worker.kind === "Agent" ? heardOn(p, item.id, item.worker.name, session) : 0;
  const heard = Math.max(Date.parse(last.at), wrote);
  return { at: Date.parse(ended.at), from: Date.parse(from), heard, session };
}
/** The same once it has. */
export function ranOut(p: Project, item: Item, now: number) {
  const claim = runsOut(p, item);
  return claim && claim.at <= now ? claim : undefined;
}
/** That the agent which has it went quiet, in a few words for a row (PH-118). The page says the same. */
export function quietWords(p: Project, item: Item, now: number) {
  const stopped = item.worker?.kind === "Agent" ? ranOut(p, item, now) : undefined;
  return (
    stopped && `${agentName(item.worker?.name ?? "")} went quiet ${agoWords(now - stopped.heard)}`
  );
}
/**
 * Whether whoever began some work has let go of it, or their claim ran out. What the owner gave them,
 * or they handed on, is still someone's, claimed or not, as in `next` (B161). It isn't when they are
 * in the cloud and it is only for the owner's computer by now, since they can't go on with it (B191).
 */
export function letGo(p: Project, item: Item, now: number) {
  if (item.stage !== "Doing" || !item.worker) return false;
  if (item.assignee && !leftBehind(p, item, workspace(p).items, now)) return false;
  return !!ranOut(p, item, now) || putBack(p, item);
}
/** The last hold on some work in Doing, where whoever had it put it back. */
function released(p: Project, item: Item) {
  if (item.stage !== "Doing" || !item.worker) return undefined;
  const hold = lastHold(p, item);
  return hold?.ended?.how === "released" && theirs(hold, item) ? hold : undefined;
}
/**
 * Whether some work was given to someone after whoever had it put it back. Whom it was given to
 * before that hasn't been told anything new, and nobody works on it (B182). To take it away and give
 * it to the same one again is new.
 */
export function givenSince(p: Project, item: Item) {
  if (!item.assignee) return false;
  const end = released(p, item)?.ended;
  if (!end) return true;
  const since = ownEntries(p, item.id).filter(({ revision }) => revision > (end.revision ?? 0));
  return since.some(({ work }) => givenAs(work.item) !== end.given);
}
/**
 * Whether whoever began some work put it back, so that nobody works on it, whatever the time is now.
 * What the owner has given to someone since is theirs (B182).
 */
export const putBack = (p: Project, item: Item) => !!released(p, item) && !givenSince(p, item);
/** What is said of begun work that nobody has. Someone it is still given to has let go of it. */
export const idleWords = ({ assignee }: Item) => (assignee ? "Not being worked on" : "Unassigned");
/**
 * Whose some work is now. Whoever put it back has it no more, but whom it is given to still has it
 * to do.
 */
export const hasNow = (p: Project, item: Item) =>
  released(p, item) ? item.assignee : (item.worker ?? item.assignee);
/**
 * Whether a step was left by whoever put back the work above it, so that its claim says nothing any
 * more. It does again once they write anything on it, or someone claims it. Another session of that
 * agent has its own steps, and goes on with them.
 */
export function stepLeft(p: Project, step: Item, above: Item) {
  const had = released(p, above);
  const hold = had && lastHold(p, step);
  return (
    !!hold &&
    theirs(hold, above) &&
    hold.session === had.session &&
    Date.parse(hold.last.at) <= Date.parse(had.ended?.at ?? "")
  );
}
/** Work that can be assigned, or follow: accepted, and neither an agent's step nor finished. */
function assignable(item: Item | undefined, tasks: ReadonlySet<string>) {
  return (
    !!item &&
    (item.kind === "Issue" || item.kind === "Subtask") &&
    (item.stage === "To do" || item.stage === "Doing") &&
    takenIn(item) &&
    !tasks.has(item.id)
  );
}
/**
 * The assignment an `assign` leaves on an item, or null when it takes one away.
 * `held` says whether someone has a live claim on it or on a step of it. Whether
 * the caller has worked on it goes by session, as workers share names.
 */
export function nextAssignment(
  p: Project,
  current: Item,
  a: { was: number | null; terms: AssignmentTerms | null },
  write: {
    id: string;
    now: Date;
    items: ReadonlyMap<string, Item>;
    tasks: ReadonlySet<string>;
    held: boolean;
    client?: string;
  },
): Assignment | null {
  const { now, items, tasks } = write;
  const { terms } = a;
  const before = current.assignment;
  if (!assignable(current, tasks)) throw new AssignmentError("invalid");
  if ((before?.minutes ?? null) !== a.was) throw new AssignmentError("mismatch");
  if (!terms) {
    if (!before) throw new AssignmentError("invalid");
    if (before.started) {
      // Once its session is over it can't start afresh, so the item may go back to
      // ordinary work. Not by whoever it limited (PH-4).
      if (openSession(projectSessions(p), now)?.id === before.session)
        throw new AssignmentError("started");
      if (write.client !== undefined && heldBy(p, current.id, write.client, before.started))
        throw new AssignmentError("forbidden");
    }
    return null;
  }
  if (openSession(projectSessions(p), now)?.id !== terms.session) throw new AssignmentError("over");
  if (
    (terms.checkpoint ?? 0) > terms.minutes ||
    (terms.followUp &&
      (terms.followUp === current.id || !assignable(items.get(terms.followUp), tasks)))
  )
    throw new AssignmentError("invalid");
  const assigned = now.toISOString();
  // The same session's time goes on. Another session is a new assignment.
  const same = before?.session === terms.session ? before : undefined;
  if (same?.started && terms.minutes > same.minutes && write.client !== undefined)
    if (heldBy(p, current.id, write.client, same.started)) throw new AssignmentError("forbidden");
  return {
    ...terms,
    id: same?.id ?? write.id,
    assigned,
    started: same?.started ?? (write.held ? assigned : null),
  };
}
/** Whether a client has held an item at any time since an instant. */
function heldBy(p: Project, id: string, client: string, since: string) {
  return ownEntries(p, id).some(({ work }, i, all) => {
    const { lease } = work.item;
    if (lease?.client !== client) return false;
    // A claim counts for as long as it stood: the next entry says how it went on.
    const next = all[i + 1];
    const until = Math.min(
      Date.parse(lease.until),
      next ? Date.parse(next.at) : Number.POSITIVE_INFINITY,
    );
    return until > Date.parse(since);
  });
}
/**
 * The work above an agent's step whose time has not started: the step can't start
 * before it, or that time would never run (PH-4).
 */
export function unstarted(
  item: Item,
  items: ReadonlyMap<string, Item>,
  tasks: ReadonlySet<string>,
) {
  const above = ownerOf(item, items, tasks);
  return above.assignment && !above.assignment.started ? above : null;
}
/** The first claim starts the assignment's time. The gate has let it through, so its session is open. */
export const startAssignment = (a: Assignment, now: Date): Assignment =>
  a.started ? a : { ...a, started: now.toISOString() };

type State =
  /** Assigned, and nobody has claimed it since. */
  | "scheduled"
  | "working"
  | "lapsed"
  | "released"
  | "handedOff"
  | "returned"
  | "review"
  | "done"
  /** Nobody holds it, for another reason, such as a move by hand. */
  | "stopped";
/** Where an item stands after its last hold. `started` is whether its time has begun. */
export const stateOf = (item: Item, started: boolean, last: Stint | undefined): State => {
  if (item.stage === "Done") return "done";
  if (item.stage === "Review") return "review";
  if (!started || !last) return "scheduled";
  if (!last.ended) return "working";
  const { how } = last.ended;
  // A review that is no longer in Review was sent back.
  if (how === "reviewed") return "returned";
  return how === "ended" ? "stopped" : how;
};
/** How an item's assignment stands at a given time, or undefined when it has none. */
export function assignmentClock(p: Project, item: Item, now: Date) {
  const a = item.assignment;
  const s = a && projectSessions(p).get(a.session);
  if (!a || !s) return undefined;
  const at = now.getTime();
  const left = (until: number) => Math.max(0, Math.floor((until - at) / minute));
  const held = stints(p, item.id, now);
  const last = held.at(-1);
  const { started, limit, sessionEnd } = limits(a, s);
  // Work that has not started has no cutoff until its session is over.
  const cutoff =
    limit !== null ? Math.min(limit, sessionEnd) : at >= sessionEnd ? sessionEnd : null;
  const state = stateOf(item, started !== null, last);
  // Only work in someone's hands owes a report, also when their claim ran out.
  const reported = last ? Date.parse(last.last.at) : 0;
  const owes =
    started !== null &&
    (state === "working" || state === "lapsed") &&
    // A report at the cutoff or later is the final one, and a pause asks for none (PH-4).
    !(cutoff !== null && reported >= cutoff) &&
    timeGate(p, item, now)?.reason !== "sessionPaused";
  // Whoever said what they wait for owes nothing until that is due (B182).
  const waits = item.wait?.kind === "claim" && item.lease ? Date.parse(item.wait.until) : 0;
  const due = started === null ? 0 : Math.max(reported, started) + (a.checkpoint ?? 0) * minute;
  const next =
    a.checkpoint && owes && cutoff !== null ? Math.min(Math.max(due, waits), cutoff) : null;
  const again = a.reassess && started !== null ? Date.parse(a.assigned) : null;
  const reassess =
    again === null || started === null || !a.reassess
      ? null
      : Math.max(again, started) + a.reassess * minute;
  const iso = (time: number | null) => (time === null ? null : new Date(time).toISOString());
  return {
    state,
    started: a.started,
    cutoff: iso(cutoff),
    cutoffBy:
      cutoff === null ? null : cutoff === limit ? ("assignment" as const) : ("session" as const),
    /** Three times that run apart. A renewed claim moves only its own. */
    minutesLeft: {
      session: Math.floor(sessionClock(s, now).left / minute),
      assignment: limit === null ? a.minutes : left(limit),
      claim: item.lease ? left(Date.parse(item.lease.until)) : null,
    },
    checkpoint: a.checkpoint
      ? {
          every: a.checkpoint,
          last: started !== null && last ? last.last : null,
          next: iso(next),
          overdue: next !== null && at >= next,
        }
      : null,
    reassess: a.reassess
      ? {
          every: a.reassess,
          at: iso(reassess),
          due: reassess !== null && at >= reassess && state !== "review" && state !== "done",
        }
      : null,
    /** Who stopped, when and how, while nobody works on it. */
    stopped: started !== null && state !== "scheduled" ? (last ?? null) : null,
    workers: held,
  };
}
export type AssignmentClock = NonNullable<ReturnType<typeof assignmentClock>>;
/** Whether an entry assigned the item to someone who has yet to claim it. */
export const waitsForWorker = (work: ItemWork) =>
  work.type === "assign" && !!work.item.assignment && !!work.item.assignee && !work.item.lease;

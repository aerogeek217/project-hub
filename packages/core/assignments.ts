import type { Project } from "../contracts";
import type { Assignment, AssignmentTerms } from "../contracts/assignment";
import type { Item, Participant, WorkEvent } from "../contracts/work";
import { author } from "./index";
import { openSession, projectSessions, sessionClock } from "./workSession";

/**
 * The rules of timed assignments (PH-3, ADR 0054): what an `assign` leaves on
 * the item, and how it stands at a given time. Nothing here refuses work for
 * time. Every time is passed in.
 */

const minute = 60_000;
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
    "That assignment doesn't fit. It needs an accepted issue or subtask in To do or Doing that isn't an agent's own task, a follow-up that is another such item, and a checkpoint no longer than the time allowed.",
  over: "That work session isn't open. Assign work in the session that list gives as workSession.",
  mismatch: "The time allowed has changed since you read it. Read the item again first.",
  started:
    "This assignment has started, so it can't be taken away. Assign it again with other terms.",
  forbidden:
    "You have worked on this assignment, so you can't add to your own time. Ask the coordinator or the owner.",
};

type ItemWork = Extract<WorkEvent, { item: Item }>;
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
  } | null;
};
/** Everyone who has held an item, oldest first, and how each hold ended. */
export function stints(p: Project, id: string, now: Date): Stint[] {
  const out: Stint[] = [];
  const parents = new Map<string, string | null>();
  let open: (Stint & { until: number; agent?: string; delivered?: boolean }) | undefined;
  const lapse = (at: number) => {
    if (!open || open.until > at) return;
    // A claim that runs out after its review was not abandoned.
    const how = open.delivered ? "reviewed" : "lapsed";
    open.ended = { how, at: new Date(open.until).toISOString() };
    open = undefined;
  };
  const under = (item: Item) => {
    for (let up = item.parent; up; up = parents.get(up) ?? null) if (up === id) return true;
    return false;
  };
  for (const entry of p.history) {
    const { work, at, revision } = entry;
    if (!work || !("item" in work)) continue;
    const { item, type } = work;
    parents.set(item.id, item.parent);
    lapse(Date.parse(at));
    const session = entry.session ?? null;
    const last = { at, type, by: author(entry) };
    if (item.id !== id) {
      // A report on a step of the held work, by the session that holds it.
      if (open && reports.has(type) && open.session === session && open.agent === entry.agent)
        if (under(item)) open.last = last;
      continue;
    }
    if (type === "claim" && item.lease) {
      const until = Date.parse(item.lease.until);
      open = { worker: item.worker, session, from: at, last, ended: null, until };
      if (entry.agent) open.agent = entry.agent;
      out.push(open);
      continue;
    }
    if (!open) continue;
    if (reports.has(type)) open.last = last;
    open.delivered = item.stage === "Review";
    if (item.lease) {
      open.until = Date.parse(item.lease.until);
      continue;
    }
    const how =
      type === "release" && !open.delivered
        ? "released"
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
      ...(how === "handedOff" && item.worker ? { to: item.worker.name } : {}),
    };
    open = undefined;
  }
  lapse(now.getTime());
  return out;
}

/** Work that can be assigned, or follow: accepted, and neither an agent's step nor finished. */
function assignable(item: Item | undefined, tasks: ReadonlySet<string>) {
  return (
    !!item &&
    (item.kind === "Issue" || item.kind === "Subtask") &&
    (item.stage === "To do" || item.stage === "Doing") &&
    (item.suggestion === undefined || item.suggestion === "accepted") &&
    !tasks.has(item.id)
  );
}
/**
 * The assignment an `assign` leaves on an item, or null when it takes one away.
 * `held` says whether somebody has a live claim, and `did` whether the caller's
 * own session has held the item: it goes by session, as workers share names.
 */
export function nextAssignment(
  p: Project,
  current: Item,
  a: { was: number | null; terms: AssignmentTerms | null },
  write: {
    id: string;
    now: Date;
    items: Map<string, Item>;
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
    if (before.started) throw new AssignmentError("started");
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
  if (same?.started && terms.minutes > same.minutes && write.client !== undefined) {
    const since = Date.parse(same.started);
    if (heldBy(p, current.id, write.client, since)) throw new AssignmentError("forbidden");
  }
  return {
    ...terms,
    id: same?.id ?? write.id,
    assigned,
    started: same?.started ?? (write.held ? assigned : null),
  };
}
/** Whether a client has held an item at any time since an instant. */
function heldBy(p: Project, id: string, client: string, since: number) {
  return p.history.some(({ work }) => {
    if (!work || !("item" in work) || work.item.id !== id) return false;
    const { lease } = work.item;
    return lease?.client === client && Date.parse(lease.until) > since;
  });
}
/** A claim starts the assignment's time, once, while its session is open. */
export function startAssignment(p: Project, item: Item, now: Date): Assignment | undefined {
  const a = item.assignment;
  if (!a || a.started || openSession(projectSessions(p), now)?.id !== a.session) return a;
  return { ...a, started: now.toISOString() };
}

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
const stateOf = (item: Item, started: boolean, last: Stint | undefined): State => {
  if (item.stage === "Done") return "done";
  if (item.stage === "Review") return "review";
  // Without a start only a claim made after the session ended is new.
  if (!last || (!started && last.ended)) return "scheduled";
  if (!last.ended) return "working";
  const { how } = last.ended;
  // A review that is not in Review any more was sent back.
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
  const sessionEnd = Date.parse(s.finished ?? s.end);
  const started = a.started ? Date.parse(a.started) : null;
  const limit = started === null ? null : started + a.minutes * minute;
  // Work that has not started has no cutoff until its session is over.
  const cutoff =
    limit !== null ? Math.min(limit, sessionEnd) : at >= sessionEnd ? sessionEnd : null;
  const state = stateOf(item, started !== null, last);
  // Only work in someone's hands owes a report, also when their claim ran out.
  const owes = started !== null && last && (state === "working" || state === "lapsed");
  const next =
    a.checkpoint && owes && cutoff !== null
      ? Math.min(Math.max(Date.parse(last.last.at), started) + a.checkpoint * minute, cutoff)
      : null;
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
    cutoffBy: cutoff === null ? null : cutoff === limit ? "assignment" : "session",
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

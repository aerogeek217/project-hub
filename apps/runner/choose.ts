import type { Look, NextRow, QueueRow } from "./hub";
import type { Service } from "./settings";

/**
 * What to start and what to stop (B122, B123). Pure: it knows what Hub said and what runs, and
 * nothing else. It ranks nothing itself. The order is Hub's, and finishing comes before starting.
 */
/** Something the runner began or tried, and has not finished. Kept over a restart. */
export type Again = {
  projectId: string;
  id: string;
  key: string;
  role: "worker" | "reviewer";
  /** How many tries have failed. */
  tries: number;
  /** Not before this time. */
  after: number;
  /** The name it was claimed under, as Hub gave it. */
  name?: string;
  /** The same run goes on after the runner itself was interrupted, with the claim it has. */
  run?: string;
  /** The session whose claim still has to be released, since Hub couldn't be asked. */
  owes?: string;
  /** All tries failed, and the owner still has to be told. */
  tell?: boolean;
  /** All tries failed. Left alone until something about it changes after this revision. */
  left?: number;
};
export type Why = "returned" | "again" | "check" | "answered" | "assigned" | "next";
export type Candidate = {
  role: "worker" | "reviewer";
  service: Service;
  projectId: string;
  id: string;
  key: string;
  why: Why;
  /** The check to settle, or the question that was answered. */
  request?: string;
};
export type Refusal = { key: string; why: string };
/** An item's key. Strict, because it becomes a folder, a branch and part of an instruction. */
export const keyPattern = /^[A-Za-z][A-Za-z0-9]{1,5}-[1-9][0-9]{0,5}$/;

export type View = {
  now: number;
  projects: ReadonlySet<string>;
  /** Those that can't be used now. */
  leftOut?: ReadonlySet<string>;
  worker: Service;
  reviewer?: Service;
  /** Items that a run is on now, or that a run has just left. */
  busy: ReadonlySet<string>;
  again: readonly Again[];
  queue: readonly QueueRow[];
  checks: readonly QueueRow[];
  next: readonly NextRow[];
};
const live = (until: string | null | undefined, now: number) => !!until && Date.parse(until) > now;
const barWords: Record<string, string> = {
  cloud: "it was handed out in the cloud, and you haven't allowed agents here to take it",
  inactive: "its project is paused or finished",
  held: "it is on hold",
  over: "its time is over",
  sessionPaused: "its work session is paused",
  plan: "it needs a plan that you have approved",
  unscoped: "it doesn't say what it writes",
  claimed: "someone is working on it",
  assigned: "it is assigned to someone else",
};
/** What keeps a row of `next` from starting, with keys and never with names. */
function barred({ bars = [] }: NextRow) {
  const [first] = bars;
  if (!first) return "it isn't ready";
  const keys = (first.by ?? []).filter((key) => keyPattern.test(key)).join(", ");
  if (first.reason === "blocked") return `it is blocked by ${keys || "other work"}`;
  if (first.reason === "reserved") return `${keys || "other work"} writes the same files`;
  return Object.hasOwn(barWords, first.reason) ? (barWords[first.reason] ?? "") : "it isn't ready";
}
/** What keeps a row of the worker's `queue` from starting. */
function rowBarred(row: QueueRow, now: number) {
  if (row.triage) return "it is new, and nobody has decided on it yet";
  if (row.stage !== "To do" && row.stage !== "Doing")
    return "it is finished and waits for a review";
  if (row.hold) return "it is on hold";
  if (row.blocked) return "it is blocked by other work";
  if (row.timeGate) return "its time is over or paused";
  if (row.later) return "it belongs to an epic whose turn hasn't come";
  if (row.plan && row.plan !== "approved") return barWords.plan;
  if (live(row.claimedUntil, now)) return "someone is working on it";
  if (waits(row)) return "what it waits for isn't over yet";
  return undefined;
}
/**
 * Whether it was released to wait for something that isn't over (B182). The runner can't look at
 * that, so it starts nothing on it until someone has said that it can go on.
 */
const waits = ({ wait }: Pick<QueueRow, "wait">) => !!wait?.from && !wait.over;

/**
 * Everything that could start now, in the order to start it, and why the rest can't: work in
 * hand and work sent back, then checks, then what is assigned to the worker, then what is next.
 */
export function candidates(v: View): { can: Candidate[]; not: Refusal[] } {
  const can: Candidate[] = [];
  const not: Refusal[] = [];
  const seen = new Set<string>();
  const known = new Map(v.again.map((a) => [`${a.role}:${a.id}`, a]));
  /** Takes each item once, and says no to what is not the runner's or has to wait. */
  function consider(
    row: { projectId: string; id: string; key: string },
    role: Candidate["role"],
    why: Why,
    bar?: string,
    request?: string,
  ) {
    if (seen.has(row.id)) return;
    seen.add(row.id);
    const service = role === "worker" ? v.worker : v.reviewer;
    const before = known.get(`${role}:${row.id}`);
    // Without a key it can't be named, not even here.
    if (!keyPattern.test(row.key)) return;
    const refuse = (reason: string) => not.push({ key: row.key, why: reason });
    if (v.leftOut?.has(row.projectId)) return refuse("its project is left out for now");
    if (!v.projects.has(row.projectId)) return refuse("its project isn't in your settings");
    if (v.busy.has(row.id)) return refuse("a run is on it already");
    if (before?.left !== undefined || before?.tell)
      return refuse("every try failed. It is left alone until something about it changes");
    if (before?.owes) return refuse("its last claim still has to be released");
    if (bar) return refuse(bar);
    if (before && before.after > v.now)
      return refuse(`it is tried again in ${Math.ceil((before.after - v.now) / 1000)} seconds`);
    if (service)
      can.push({
        role,
        service,
        projectId: row.projectId,
        id: row.id,
        key: row.key,
        why,
        ...(request ? { request } : {}),
      });
  }
  // An answer on finished work is only there to be read (B144).
  const mine = v.queue.filter((row) => !row.review && row.stage !== "Done");
  for (const row of mine.filter((r) => r.returned))
    consider(row, "worker", "returned", rowBarred(row, v.now));
  // Work in hand mostly stands in no list of Hub's: it is in Doing, and nobody holds it. Where
  // it does, the list says that it is still the runner's.
  for (const a of v.again) {
    if (a.role !== "worker") continue;
    const row = mine.find((r) => r.id === a.id);
    const ready = v.next.some((r) => r.id === a.id && r.ready);
    const answered = row?.answered?.[0]?.request;
    const why = ready ? "next" : answered ? "answered" : row ? "assigned" : "again";
    consider(a, "worker", why, undefined, answered);
  }
  for (const row of v.checks) {
    if (!row.review || !v.reviewer) continue;
    const own = "the reviewer's name did this work itself. Give the reviewer a grant of its own";
    const first = row.review.wait ? "another agent was asked to review it first" : undefined;
    const bar = row.review.own ? own : row.hold ? "it is on hold" : first;
    consider(row, "reviewer", "check", bar, row.review.request);
  }
  for (const row of mine) {
    const answered = row.answered?.[0]?.request;
    consider(row, "worker", answered ? "answered" : "assigned", rowBarred(row, v.now), answered);
  }
  for (const row of v.next) consider(row, "worker", "next", row.ready ? undefined : barred(row));
  return { can, not };
}

export type Verdict =
  /** It can start. */
  | "go"
  /** Not now, and maybe later. */
  | "wait"
  /** It is finished, gone or someone else's. The runner has no more to do with it. */
  | "drop";
/**
 * The last look at an item before a start. `look` is as the new run's session sees it. `openHere` is
 * whether agents on this computer may take what was handed out in the cloud, and counts only there.
 */
export function mayStart(
  role: Candidate["role"],
  look: Look | undefined,
  why: Why,
  openHere = false,
): Verdict {
  if (!look || look.triage) return "drop";
  if (look.readOnly) return "wait";
  // A run that was interrupted may still have it, and finishes what it was given. The owner may still
  // allow the rest, so that waits. A review waits as well, since to review something is to run it.
  const shut = look.fromCloud && !look.mine && !openHere;
  if (role === "reviewer")
    return look.stage !== "Review" ? "drop" : look.hold || shut ? "wait" : "go";
  if (look.stage !== "To do" && look.stage !== "Doing") return "drop";
  if (look.taken) return "drop";
  // What was handed to someone isn't ready for anybody else. `next` knows its own name.
  if (look.handedTo && why !== "next") return "drop";
  if (look.hold || look.blockedBy || look.reservedBy || look.timeGate || look.later) return "wait";
  if (shut || waits(look)) return "wait";
  return look.plan && look.plan !== "approved" ? "wait" : "go";
}

export type Stop = "taken" | "held" | "closed";
/** Why a run on an item has to stop now, or nothing. */
export function mustStop(role: Candidate["role"], look: Look | undefined): Stop | undefined {
  if (!look || look.triage) return "closed";
  if (role === "worker") {
    if (look.stage === "Done") return "closed";
    if (look.taken && look.stage !== "Review") return "taken";
  }
  // Its own question holds it: the run has asked, and ends by itself.
  return look.hold && !look.asked ? "held" : undefined;
}

/** How long to wait after a failed try: 10 seconds, doubling up to 5 minutes. */
export const pauseAfter = (tries: number) =>
  Math.min(10_000 * 2 ** Math.max(0, tries - 1), 300_000);

/** Whether a coordinator run is worth it (B123). */
export function wantsCoordinator(o: {
  now: number;
  everyMinutes: number;
  below: number;
  ready: number;
  waits: boolean;
  /** When the last one ended, and the revision of each project then. */
  last?: { at: number; revisions: Record<string, number> };
  revisions: Record<string, number>;
}) {
  if (o.last && o.now - o.last.at < o.everyMinutes * 60_000) return false;
  const { last } = o;
  const changed =
    !last || Object.entries(o.revisions).some(([id, revision]) => last.revisions[id] !== revision);
  return changed && (o.ready < o.below || o.waits);
}

import type { Project } from "../contracts";
import type { Assignment } from "../contracts/assignment";
import type { Concern } from "../contracts/requests";
import type { Item, WorkEvent } from "../contracts/work";
import type { WorkSession } from "../contracts/workSession";
import { assignmentClock, entriesOf, type Stint, stints } from "./assignments";
import { author, clip } from "./index";
import { uncut } from "./notes";
import { isSpot, type Request, requests } from "./requests";
import { agentTasks, takenIn, waitsInTriage } from "./tiers";
import { recheck, workspace } from "./work";
import { projectSessions, sessionClock } from "./workSession";

/**
 * The closing handoff of a work session (PH-9, ADR 0057): what came of its
 * work, what is open and where to go on. Worked out from history for a given
 * time and never stored, so reading it again cannot leave a second one.
 */

export const outcomes = [
  /** The owner closed it. */
  "accepted",
  /** An agent closed it, without the owner's check. */
  "closed",
  /** It waits to be checked. */
  "delivered",
  /** Sent back for corrections. */
  "returned",
  "released",
  "handedOff",
  /** Taken out of the worker's hands, by the owner or an edit. */
  "stopped",
  /** Nobody said that work stopped: its claim is live, or ran out. */
  "unconfirmed",
  "notStarted",
] as const;
export type Outcome = (typeof outcomes)[number];
/** An entry the handoff counts. `late` came after the session's end. */
export type Entry = {
  event: number;
  at: string;
  by: string;
  type: WorkEvent["type"];
  late: boolean;
  /** Written in the cloud (B106). */
  cloud?: true;
};
/** What a review said of itself. A long text is cut: `inspect` has the whole note. */
type Reported = { evidence?: string; checks?: string; remaining?: string };
export type Closing = {
  /** The item as this session left it, with what came late. */
  item: Item;
  /** Its assignment in this session, or null for untimed work. */
  assignment: Assignment | null;
  outcome: Outcome;
  /** The last one to hold it during the session, or since. */
  worker: Stint | null;
  /** When the next report was due, from a worker who never said they stopped. */
  owed: string | null;
  /** The last delivery, also when it was sent back since. */
  delivered:
    | (Entry & {
        candidate: string | null;
        concerns: Concern[];
      } & Reported)
    | null;
  accepted: Entry | null;
  /** The helper that did the work, on the word of the agent that closed it (B63). */
  doneBy: string | null;
  /** The worker's words when they let go of it, or the reason it was sent back. */
  note: string | null;
  /** Those words were written in the cloud (B106). */
  noteCloud?: boolean;
  /** Questions and checks that still wait. */
  waits: Request[];
  /** Retests that passed on another candidate than was delivered. */
  recheck: ReturnType<typeof recheck>;
  late: Entry[];
  /** The entry that took the work up again after the session. */
  movedOn: Entry | null;
};
export type Handoff = {
  session: WorkSession;
  phase: "finished" | "over";
  /** When it ended: the finish, or the deadline. */
  ended: string;
  rows: Closing[];
  counts: Record<Outcome, number>;
  /** Findings filed during the session that still wait for the owner's triage. */
  triage: Item[];
  /** Unfinished work and follow-ups, as they are now. */
  next: Item[];
  /** The last entry it counts. */
  updated: Entry | null;
};

const reports = new Set(["claim", "progress", "review", "release", "handoff"]);
/** The sessions of a project that have ended, latest first. */
export function endedSessions(p: Project, now: Date) {
  return [...projectSessions(p).values()]
    .filter(
      (s) => sessionClock(s, now).phase === "finished" || sessionClock(s, now).phase === "over",
    )
    .reverse();
}

/** The handoff of one session, or null while it is open or when there is none. */
export function closingHandoff(p: Project, id: string, now: Date): Handoff | null {
  const session = projectSessions(p).get(id);
  if (!session) return null;
  const { phase } = sessionClock(session, now);
  if (phase !== "finished" && phase !== "over") return null;
  const ended = session.finished ?? session.end;
  const [start, end] = [Date.parse(session.start), Date.parse(ended)];
  const tasks = agentTasks(p);
  const asked = [...requests(p).values()];
  const spots = new Set(asked.filter(isSpot).map((r) => r.id));
  type Seen = {
    item: Item;
    assignment: Assignment | null;
    /** Someone held it when the session began, or worked on it since. */
    worked: boolean;
    delivered: Closing["delivered"];
    accepted: Entry | null;
    doneBy: string | null;
    /** An agent closed it, or nobody checked it. */
    unchecked: boolean;
    note: string | null;
    noteCloud?: boolean;
    late: Entry[];
    last: Entry | null;
    movedOn: Entry | null;
  };
  const seen = new Map<string, Seen>();
  const filed = new Set<string>();
  for (const entry of p.history) {
    const { work, revision, at } = entry;
    if (!work || !("item" in work)) continue;
    const { item, type } = work;
    if (tasks.has(item.id)) continue;
    const time = Date.parse(at);
    // A finish is an entry, so what follows it is late whatever the clock says.
    const late = session.finished ? revision > session.revision : time >= end;
    const during = time >= start && !late;
    if (during && type === "create") filed.add(item.id);
    const row = seen.get(item.id);
    const before = row?.item;
    const cloud = entry.key ? { cloud: true as const } : {};
    const mark: Entry = { event: revision, at, by: author(entry), type, late, ...cloud };
    if (row?.movedOn) continue;
    if (row && late && takenUp(work, before)) {
      row.movedOn = mark;
      continue;
    }
    const now: Seen = row ?? {
      item,
      assignment: null,
      worked: false,
      delivered: null,
      accepted: null,
      doneBy: null,
      unchecked: false,
      note: null,
      late: [],
      last: null,
      movedOn: null,
    };
    seen.set(item.id, now);
    now.item = item;
    now.assignment = item.assignment?.session === id ? item.assignment : null;
    if (during && reports.has(type)) now.worked = true;
    else if (time < start) now.worked = !!item.lease && Date.parse(item.lease.until) > start;
    now.last = mark;
    if (late) now.late.push(mark);
    if (type === "review" || (item.stage === "Review" && before?.stage !== "Review")) {
      now.delivered = {
        ...mark,
        candidate: item.candidate ?? null,
        concerns: work.concerns ?? [],
        ...reported(work),
      };
    }
    const looked = entry.actor === "Owner" && work.resolve?.some((r) => spots.has(r.id));
    if (item.stage !== "Done") {
      now.accepted = null;
      now.doneBy = null;
    }
    // The owner looked at what an agent closed, and it is right (B63).
    else if (before?.stage !== "Done" || looked) {
      now.accepted = mark;
      now.doneBy = work.doneBy ?? null;
      now.unchecked = entry.actor === "Agent" || !!work.unchecked;
    }
    // The words that go with where it now stands, not with a routine note.
    if (type === "release" || type === "handoff" || type === "return") {
      now.note = work.note ? masked(work.note) : null;
      now.noteCloud = !!entry.key;
    } else if (type === "claim" || type === "review") now.note = null;
  }
  const rows: Closing[] = [];
  const last: Entry[] = [];
  const { items } = workspace(p);
  const times = p.history.filter((e) => e.work?.type === "session");
  for (const { item, assignment, worked, unchecked, last: counted, ...row } of seen.values()) {
    if (!assignment && !worked) continue;
    const cut = row.movedOn?.event ?? Number.POSITIVE_INFINITY;
    // Only what tells of this item, and nothing from after it was taken up again.
    // Its own ID, because what is kept per project goes by that.
    const then = {
      ...p,
      id: `${p.id}/${item.id}`,
      history: [...times, ...(entriesOf(p).get(item.id) ?? [])].filter((e) => e.revision < cut),
    };
    const untouched = assignment && !assignment.started;
    const worker = untouched ? null : (stints(then, item.id, now).at(-1) ?? null);
    const outcome = outcomeOf(item, worker, unchecked);
    const clock =
      outcome === "unconfirmed" && assignment ? assignmentClock(then, item, now) : undefined;
    if (counted) last.push(counted);
    rows.push({
      item,
      assignment,
      outcome,
      worker,
      owed: clock ? owedBy(clock, worker) : null,
      ...row,
      // A check on held work waits for the hold, not for whoever checks. A spot check
      // waits on nobody (B63).
      waits: asked.filter(
        (r) =>
          r.on === item.id &&
          !r.resolution &&
          !isSpot(r) &&
          r.revision < cut &&
          (r.kind === "decide" || !items.get(item.id)?.hold),
      ),
      recheck: recheck(item, items),
    });
  }
  const counts = Object.fromEntries(outcomes.map((o) => [o, 0])) as Record<Outcome, number>;
  for (const { outcome } of rows) counts[outcome]++;
  return {
    session,
    phase,
    ended,
    rows,
    counts,
    triage: [...filed].flatMap((one) => {
      const item = items.get(one);
      return item && waitsInTriage(item) ? [item] : [];
    }),
    next: nextSteps(rows, items),
    updated: last.sort((a, b) => a.event - b.event).at(-1) ?? null,
  };
}

const textLimit = 1000;
/** The evidence, checks and remainder of a review: from its check, or from the note `review` writes. */
function reported(work: Extract<WorkEvent, { item: Item }>): Reported {
  const given = work.raise?.verify ?? inNote(uncut(work.note) ?? "");
  return Object.fromEntries(
    (["evidence", "checks", "remaining"] as const).flatMap((part) => {
      const text = given[part];
      return text ? [[part, clip(masked(text), textLimit)]] : [];
    }),
  );
}
function inNote(note: string): Reported {
  const parts: string[] = [];
  let rest = note;
  // One search each, so a long note with the words in it many times costs no more.
  for (const word of ["\nEvidence · ", "\nVerification · ", "\nRemaining · "]) {
    const at = rest.indexOf(word);
    if (at < 0) return {};
    parts.push(rest.slice(0, at));
    rest = rest.slice(at + word.length);
  }
  const [, evidence, checks] = parts;
  return { evidence, checks, remaining: rest };
}
/** Whether an entry after the session takes its work up again, so that it is no longer the session's. */
function takenUp(work: Extract<WorkEvent, { item: Item }>, before: Item | undefined) {
  const { item, type } = work;
  return (
    type === "claim" ||
    // Only an open session takes assignments, so this one is for another, or removed.
    type === "assign" ||
    (before?.stage === "Done" && item.stage !== "Done") ||
    (before?.stage === "To do" && item.stage === "Doing")
  );
}
function outcomeOf(item: Item, worker: Stint | null, unchecked: boolean): Outcome {
  if (item.stage === "Done") return unchecked ? "closed" : "accepted";
  if (item.stage === "Review") return "delivered";
  if (!worker) return "notStarted";
  switch (worker.ended?.how) {
    case undefined:
    case "lapsed":
      return "unconfirmed";
    case "released":
      return "released";
    case "handedOff":
      return "handedOff";
    case "ended":
      return "stopped";
    // Delivered, and no longer in Review.
    default:
      return "returned";
  }
}
/** The report that never came: the next one due, or else the last word at the cutoff. */
function owedBy(clock: NonNullable<ReturnType<typeof assignmentClock>>, worker: Stint | null) {
  if (clock.checkpoint) return clock.checkpoint.next;
  const { cutoff } = clock;
  return cutoff && worker && Date.parse(worker.last.at) < Date.parse(cutoff) ? cutoff : null;
}
/**
 * What to go on with: unfinished work nobody has taken up since, then what was to follow. What
 * waits in triage is listed apart, since nobody may start on it (B64).
 */
function nextSteps(rows: Closing[], items: ReadonlyMap<string, Item>) {
  const ids = new Set(rows.flatMap((r) => (r.movedOn ? [] : [r.item.id])));
  for (const { assignment } of rows) if (assignment?.followUp) ids.add(assignment.followUp);
  return [...ids].flatMap((id) => {
    const item = items.get(id);
    const open = item?.stage === "To do" || item?.stage === "Doing";
    return item && open && takenIn(item) ? [item] : [];
  });
}

const hidden = "[hidden]";
/** Shapes of common keys and tokens, and of a value given for a password. */
const credentials: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, hidden],
  [/\b(?:sk|rk|pk)[-_][A-Za-z0-9_-]{16,}/g, hidden],
  [/\b(?:gh[pousr]_|github_pat_|glpat-|xox[abprs]-|npm_)[A-Za-z0-9_-]{16,}/g, hidden],
  [/\bAKIA[0-9A-Z]{16}\b/g, hidden],
  [/\bAIza[A-Za-z0-9_-]{30,}/g, hidden],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/g, hidden],
  [/\b(Bearer|Basic)\s+[A-Za-z0-9+/_.=-]{12,}/gi, `$1 ${hidden}`],
  [/(:\/\/[^\s/:@]+:)[^\s/@]+@/g, `$1${hidden}@`],
  [
    /\b(pass(?:word|wd|phrase)|secret|token|api[ _-]?key)(\s*[:=]\s*)(?!\[hidden\])["']?[^\s"',;]{4,}["']?/gi,
    `$1$2${hidden}`,
  ],
];
/** A text without what looks like a credential. A net for slips, not a promise. */
export function masked(text: string) {
  return credentials.reduce((t, [shape, by]) => t.replace(shape, by), text);
}

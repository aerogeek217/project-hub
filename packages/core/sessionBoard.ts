import type { Project } from "../contracts";
import type { Item, ReviewSetting } from "../contracts/work";
import type { WorkSession } from "../contracts/workSession";
import { alertsOf } from "./alerts";
import {
  type AssignmentClock,
  assignmentClock,
  ownEntries,
  type Stint,
  stateOf,
  stints,
  timeGate,
} from "./assignments";
import { holdWords, onHold, reviewText, waiting } from "./focus";
import { planWaits } from "./levels";
import type { PlanState } from "./plans";
import { openOn } from "./requests";
import { agentTasks } from "./tiers";
import { blockedBy, gateOf, reservedBy, sharing, workspace } from "./work";
import { openSession, projectSessions, sessionClock } from "./workSession";

/**
 * How an open work session stands, for the owner (PH-5, ADR 0061). It is worked
 * out from history for a given time and never stored. The session's panel and an
 * item's detail both read it here, so they say the same.
 */

const minute = 60_000;
/** Where a piece of work stands in the session, in the order the panel lists it. */
export const boardGroups = [
  /** The claim ran out, and nobody said why. */
  "lapsed",
  "working",
  /** Assigned, and nobody has claimed it. */
  "waiting",
  /** It was let go, handed over or sent back, and nobody has it now. */
  "free",
  "review",
  "done",
] as const;
export type BoardGroup = (typeof boardGroups)[number];
export type BoardRow = {
  item: Item;
  group: BoardGroup;
  /** Its time in this session, or null for work without a limit. */
  clock: AssignmentClock | null;
  /** Everyone who has held it, oldest first. */
  holds: Stint[];
  /** What it needs from the owner. */
  owner: "answer" | "check" | null;
  /** When the last thing that kept it from starting went away, while nobody has claimed it. */
  freed: string | null;
  /** Where its plan stands, while that keeps an agent from starting it (B63). */
  plan: PlanState | null;
};
export type Board = {
  session: WorkSession;
  phase: "running" | "paused";
  rows: BoardRow[];
  counts: Record<BoardGroup, number>;
  /** What all workers have spent in it together, in milliseconds. Not the time that has passed. */
  effort: number;
  /** The next report that is due, and when the plan is to be looked at again. */
  checkpoint: { at: string; id: string; due: boolean } | null;
  reassess: { at: string; id: string; due: boolean } | null;
};

const groupOf: Record<ReturnType<typeof stateOf>, BoardGroup> = {
  lapsed: "lapsed",
  working: "working",
  scheduled: "waiting",
  released: "free",
  handedOff: "free",
  returned: "free",
  stopped: "free",
  review: "review",
  done: "done",
};
const reports = new Set(["claim", "progress", "review", "release", "handoff"]);
/** The session's work: what was assigned in it, held when it began or since, or is held now. */
function members(p: Project, session: WorkSession, now: Date) {
  const { items } = workspace(p);
  const tasks = agentTasks(p);
  const ids = new Set<string>();
  /** The last claim on each item from before the session. */
  const claims = new Map<string, string | undefined>();
  for (const { work, at } of p.history) {
    if (!work || !("item" in work)) continue;
    const { id, lease } = work.item;
    if (at < session.start) claims.set(id, lease?.until);
    else if (reports.has(work.type)) ids.add(id);
  }
  for (const [id, until] of claims)
    if (until && Date.parse(until) > Date.parse(session.start)) ids.add(id);
  return [...items.values()].filter(
    (i) =>
      !tasks.has(i.id) &&
      i.suggestion !== "dismissed" &&
      (i.assignment?.session === session.id ||
        ids.has(i.id) ||
        (!!i.lease && Date.parse(i.lease.until) > now.getTime())),
  );
}
/** One item as it stands in the session. */
function rowOf(
  p: Project,
  session: WorkSession,
  item: Item,
  now: Date,
  standard: ReviewSetting | undefined,
  freed: ReadonlyMap<string, string>,
): BoardRow {
  const timed = item.assignment?.session === session.id;
  const clock = (timed && assignmentClock(p, item, now)) || null;
  const holds = clock?.workers ?? stints(p, item.id, now);
  return {
    item,
    group: groupOf[clock?.state ?? stateOf(item, true, holds.at(-1))],
    clock,
    holds,
    // As Now counts it.
    owner: openOn(p, item).some((r) => r.kind === "decide")
      ? "answer"
      : waiting(item)
        ? "check"
        : null,
    freed: freed.get(item.id) ?? null,
    plan: planWaits(p, item, workspace(p).items, standard) ?? null,
  };
}
/** When the last thing in the way of an item went, for those that can start now. */
const freedAt = (p: Project, now: Date, standard: ReviewSetting | undefined) =>
  new Map(
    alertsOf(p, now, standard).flatMap((a) => (a.kind === "ready" ? [[a.id, a.at] as const] : [])),
  );
/**
 * One item in the open session, for its detail, or null when it has no part in one. `standard`
 * is how much the owner checks by default.
 */
export function sessionRow(p: Project, id: string, now: Date, standard: ReviewSetting | undefined) {
  const session = openSession(projectSessions(p), now);
  const item = session && members(p, session, now).find((i) => i.id === id);
  return session && item
    ? { session, row: rowOf(p, session, item, now, standard, freedAt(p, now, standard)) }
    : null;
}
/** The open session as it stands, or null when none is open. */
export function sessionBoard(
  p: Project,
  now: Date,
  standard: ReviewSetting | undefined,
): Board | null {
  const session = openSession(projectSessions(p), now);
  if (!session) return null;
  const freed = freedAt(p, now, standard);
  const rows = members(p, session, now).map((item) =>
    rowOf(p, session, item, now, standard, freed),
  );
  const order = (r: BoardRow) => boardGroups.indexOf(r.group);
  rows.sort((a, b) => order(a) - order(b));
  const counts = Object.fromEntries(boardGroups.map((g) => [g, 0])) as Board["counts"];
  for (const { group } of rows) counts[group]++;
  const from = Date.parse(session.start);
  const effort = rows
    .flatMap((r) => r.holds)
    .reduce((sum, hold) => {
      const until = hold.ended ? Date.parse(hold.ended.at) : now.getTime();
      return sum + Math.max(0, until - Math.max(from, Date.parse(hold.from)));
    }, 0);
  const first = (times: { at: string | null | undefined; id: string; due: boolean }[]) =>
    times
      .flatMap(({ at, ...rest }) => (at ? [{ at, ...rest }] : []))
      .sort((a, b) => a.at.localeCompare(b.at))[0] ?? null;
  return {
    session,
    phase: sessionClock(session, now).phase === "paused" ? "paused" : "running",
    rows,
    counts,
    effort,
    checkpoint: first(
      rows.map(({ item, clock }) => ({
        at: clock?.checkpoint?.next,
        id: item.id,
        due: !!clock?.checkpoint?.overdue,
      })),
    ),
    // Work that is delivered has no plan left to look at.
    reassess: first(
      rows
        .filter((r) => r.group !== "review" && r.group !== "done")
        .map(({ item, clock }) => ({
          at: clock?.reassess?.at,
          id: item.id,
          due: !!clock?.reassess?.due,
        })),
    ),
  };
}

/** A length of time in words, in whole minutes. */
export function span(ms: number) {
  const minutes = Math.floor(ms / minute);
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return [h ? `${h} h` : "", m || !h ? `${m} min` : ""].filter(Boolean).join(" ");
}
/** The same with seconds once little is left, for a countdown. */
export function countdown(ms: number) {
  if (ms >= 10 * minute) return span(ms);
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** `open` is something nobody has answered for, `wait` waits on the owner. */
export type BoardLine = { text: string; tone?: "open" | "wait" };
type Names = {
  /** An instant on the session's own clock. */
  time: (instant: string) => string;
  /** An item by its key. */
  key: (id: string) => string;
};
const planLines: Record<Exclude<PlanState, "approved">, string> = {
  needed: "Needs a plan you've approved",
  waiting: "Its plan waits for your answer",
  "turned-down": "Needs a new plan, as you turned down the last one",
};
/** Whether an agent could start an item now, or the first thing in its way. */
export function startWords(
  p: Project,
  item: Item,
  now: Date,
  key: Names["key"],
  plan: PlanState | null | undefined,
) {
  const { items } = workspace(p);
  const names = (ids: string[]) => ids.map(key).join(", ");
  if (item.lease && Date.parse(item.lease.until) > now.getTime())
    return `Claimed by ${item.worker?.name}`;
  if (item.hold) return `${holdWords}: ${item.hold}`;
  const unmet = blockedBy(item, items);
  if (unmet.length) return `Waits for ${names(unmet)}`;
  const taken = reservedBy(item, items, sharing(p, now.getTime()));
  if (taken.length) return `Its files are in use by ${names([...new Set(taken.map((t) => t.id))])}`;
  const gate = gateOf(p, item, items, now);
  if (gate?.reason === "sessionPaused") return "Its work session is paused";
  if (gate) return "Needs a new work session and a new assignment";
  if (plan && plan !== "approved") return planLines[plan];
  return "Can start";
}
/** What a row says of its work, below the title. */
export function boardLines(p: Project, row: BoardRow, now: Date, names: Names): BoardLine[] {
  const { item, clock, group } = row;
  const { time, key } = names;
  const last = row.holds.at(-1);
  const who = last?.worker?.name ?? "Its worker";
  const out: BoardLine[] = [];
  /** When it was last delivered, or last left Review for corrections. */
  const changed = (to: "Review" | "Doing") =>
    ownEntries(p, item.id).reduce<string | null>((when, { work, at }, i, all) => {
      const before = all[i - 1]?.work.item.stage;
      const { stage } = work.item;
      const did =
        to === "Review"
          ? stage === "Review" && (before !== "Review" || work.type === "review")
          : before === "Review" && stage !== "Review";
      return did ? at : when;
    }, null);
  const allowed = item.assignment && clock ? span(item.assignment.minutes * minute) : "";
  if (group === "waiting") {
    const to = item.assignee?.name;
    const since = item.assignment ? ` ${time(item.assignment.assigned)}` : "";
    out.push({
      text: `${to ? `Given to ${to}${since}, not claimed yet` : "For anyone, not claimed yet"}${allowed && ` · ${allowed} once started`}`,
    });
  } else if (last && group === "free") {
    const how = last.ended?.how;
    const back = how === "reviewed" || how === "returned" ? changed("Doing") : null;
    const at = time(back ?? last.ended?.at ?? last.last.at);
    out.push({
      text:
        how === "released"
          ? `Released by ${who} ${at}`
          : how === "handedOff"
            ? `Handed over ${at} to ${last.ended?.to ?? "anyone"}, not claimed yet`
            : how === "reviewed" || how === "returned"
              ? `Sent back ${at} for corrections`
              : `Taken out of work ${at}`,
      ...(how === "ended" ? { tone: "open" as const } : {}),
    });
  } else if (last && group === "lapsed")
    out.push({
      text: `The claim of ${who} ran out ${time(last.ended?.at ?? last.last.at)}, no word since ${time(last.last.at)}`,
      tone: "open",
    });
  else if (last && group === "working") {
    const over = timeGate(p, item, now)?.reason === "over";
    const left = clock?.cutoff ? Date.parse(clock.cutoff) - now.getTime() : 0;
    const by = clock?.cutoffBy === "session" ? ", until the session ends" : "";
    out.push(
      over
        ? {
            // Without a clock here, the limit is that of a session that has ended.
            text: `${who} still holds it. Its time ended ${clock?.cutoff ? time(clock.cutoff) : "with an earlier work session"}`,
            tone: "open",
          }
        : {
            text: clock?.cutoff
              ? `${who} · ${span(left)} left of ${allowed}${by}`
              : `${who} · no time limit`,
          },
    );
  } else if (last && group === "review")
    out.push({ text: `Delivered ${time(changed("Review") ?? last.last.at)} by ${who}` });
  if (group === "waiting" || group === "free") {
    const start = startWords(p, item, now, key, row.plan);
    // It was freed only when nothing at all stands in its way (ADR 0056).
    const text = row.freed ? `Free to start since ${time(row.freed)}` : start;
    out.push({ text, ...(text === planLines.waiting ? { tone: "wait" as const } : {}) });
  }
  if (group === "working" || group === "lapsed") {
    const { checkpoint, reassess } = clock ?? {};
    if (group === "working" && last && last.last.type !== "claim")
      out.push({ text: `Last report ${time(last.last.at)}` });
    if (checkpoint?.next)
      out.push(
        checkpoint.overdue
          ? { text: `Report due since ${time(checkpoint.next)}`, tone: "open" }
          : { text: `Next report ${time(checkpoint.next)}` },
      );
    if (reassess?.at)
      out.push(
        reassess.due
          ? { text: `Plan to be looked at since ${time(reassess.at)}`, tone: "open" }
          : { text: `Look at the plan again ${time(reassess.at)}` },
      );
  }
  // Once is enough where the plan's own line has said it.
  const asked = out.some((l) => l.text === planLines.waiting);
  if (row.owner === "answer" && !asked) out.push({ text: "Waits for your answer", tone: "wait" });
  else if (group === "review" && !onHold(item))
    out.push({ text: reviewText(item), ...(row.owner ? { tone: "wait" as const } : {}) });
  if (onHold(item) && group !== "waiting" && group !== "free")
    out.push({ text: `${holdWords}: ${item.hold}` });
  return out;
}

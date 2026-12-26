import type { Project } from "../contracts";
import {
  type SessionAction,
  type SessionEvent,
  sessionLimits,
  type WorkSession,
} from "../contracts/workSession";
import { Conflict } from "./index";
import { perProject } from "./tiers";

/** The rules of a project's work sessions (PH-2, ADR 0051). Every time is passed in. */

type Refusal =
  /** Not a change this session can take, or a time or zone that is wrong. */
  | "invalid"
  /** Another session is still open. */
  | "open"
  /** The session was finished or its deadline has passed. */
  | "over"
  /** The deadline is not the one the caller read. */
  | "mismatch"
  /** Only the owner sets a session's time. */
  | "owner";
export class SessionError extends Error {
  constructor(public reason: Refusal) {
    super(reason);
  }
}
/** Why a session's change was refused, in plain words. */
export const sessionWords: Record<Refusal, string> = {
  invalid:
    "That change doesn't fit this work session as it is now. The end also has to be later than now, and at most seven days away.",
  open: "This project has a work session already. Finish it before you start another one.",
  over: "This work session has ended. Start a new one.",
  mismatch:
    "The end of this session has changed since you read it. Look at the new time before you extend it.",
  owner: "Only the owner starts, pauses, resumes, extends or finishes a work session.",
};
/** Each session as it now stands, oldest first. */
export function workSessions(events: Iterable<SessionEvent>) {
  const sessions = new Map<string, WorkSession>();
  for (const { session } of events) sessions.set(session.id, session);
  return sessions;
}
/**
 * The work sessions in a project's history. Many ask for them again and again, so they are worked
 * out once, and without a list for each entry (B190).
 */
export const projectSessions = perProject((p): ReadonlyMap<string, WorkSession> => {
  const events: SessionEvent[] = [];
  for (const { work } of p.history) if (work?.type === "session") events.push(work);
  return workSessions(events);
});
export type SessionClock = {
  /** `over` once the deadline passes, paused or not, unless it was finished first. */
  phase: "running" | "paused" | "finished" | "over";
  /** Milliseconds of wall time since the start. A pause does not stop it. */
  elapsed: number;
  /** Milliseconds of wall time to the deadline. However many work, it runs once. */
  left: number;
};
export function sessionClock(s: WorkSession, now: Date): SessionClock {
  const start = Date.parse(s.start);
  const end = Date.parse(s.end);
  // A computer's clock can be set back: that gives no time beyond the window.
  const at = Math.max(start, now.getTime());
  if (s.finished !== null)
    return { phase: "finished", elapsed: Math.max(0, Date.parse(s.finished) - start), left: 0 };
  if (at >= end) return { phase: "over", elapsed: end - start, left: 0 };
  const phase = s.state === "paused" ? "paused" : "running";
  return { phase, elapsed: at - start, left: end - at };
}
const ended = (s: WorkSession, now: Date) => {
  const { phase } = sessionClock(s, now);
  return phase === "finished" || phase === "over";
};
/** The session that is running or paused. A project has at most one. */
export function openSession(sessions: ReadonlyMap<string, WorkSession>, now: Date) {
  for (const s of sessions.values()) if (!ended(s, now)) return s;
  return null;
}
/**
 * The session that was started last, and the latest time Hub has written since. Only that one can
 * have a package that holds: an earlier one was over when it began, whatever the clock says now.
 */
const started = perProject((p) => {
  let session: WorkSession | null = null;
  let last = 0;
  for (const { work, at } of p.history) {
    if (work?.type === "session" && (work.act === "start" || work.session.id === session?.id)) {
      if (work.act === "start") last = 0;
      session = work.session;
    }
    if (session) last = Math.max(last, Date.parse(at));
  }
  return { session, last };
});
/**
 * The package of work whose level and coordinator the open session sets, or undefined (B138): from
 * its start to its end, also while it is paused. `now` is in milliseconds. A computer's clock that
 * is set back opens none again that Hub has written past, and one set forward ends it early: then
 * the project's own settings hold, which the owner chose for longer.
 */
export function openPackage(p: Project, now: number) {
  const { session, last } = started(p);
  const { package: work, coordinator } = session ?? {};
  if (!session || !work || !coordinator) return undefined;
  if (ended(session, new Date(Math.max(now, last)))) return undefined;
  return { ...work, coordinator: coordinator.name, session: session.id };
}
/** The deadline must lie ahead, by no more than the longest session. */
function checkEnd(end: number, now: Date) {
  const ahead = end - now.getTime();
  if (ahead <= 0 || ahead > sessionLimits.minutes * 60_000) throw new SessionError("invalid");
}
/**
 * What an extension would do, to show before the owner confirms it. It refuses
 * whatever the write would, and `was` and `end` are what the write then takes.
 */
export function extension(s: WorkSession, end: string, now: Date) {
  if (ended(s, now)) throw new SessionError("over");
  const added = Date.parse(end) - Date.parse(s.end);
  if (added <= 0) throw new SessionError("invalid");
  checkEnd(Date.parse(end), now);
  const { left } = sessionClock(s, now);
  return {
    was: s.end,
    end: new Date(end).toISOString(),
    added,
    left: { before: left, after: left + added },
  };
}
/**
 * The entry an action writes, or why it is refused. `id` is the request's, which
 * becomes a new session's, and `revision` the one the entry will have.
 */
export function nextSession(
  sessions: ReadonlyMap<string, WorkSession>,
  a: SessionAction,
  write: { id: string; revision: number; now: Date; owner: boolean },
): SessionEvent {
  const { id, revision, now } = write;
  if (!write.owner) throw new SessionError("owner");
  if (a.type === "start") {
    if (sessions.has(id)) throw new Conflict("replayed");
    if (openSession(sessions, now)) throw new SessionError("open");
    if (!format(a.timeZone)) throw new SessionError("invalid");
    const end =
      a.length.type === "until"
        ? Date.parse(a.length.at)
        : now.getTime() + a.length.minutes * 60_000;
    checkEnd(end, now);
    const deadline = new Date(end).toISOString();
    const session: WorkSession = {
      id,
      revision,
      objectives: a.objectives,
      coordinator: a.coordinator,
      timeZone: a.timeZone,
      start: now.toISOString(),
      end: deadline,
      original: { chosen: a.length.type, end: deadline },
      state: "running",
      finished: null,
      ...(a.package ? { package: a.package } : {}),
    };
    return { type: "session", act: "start", session };
  }
  const current = sessions.get(a.id);
  if (!current) throw new Conflict("unknown");
  if (ended(current, now)) throw new SessionError("over");
  const session = { ...current, revision };
  switch (a.type) {
    case "pause":
      if (current.state !== "running") throw new SessionError("invalid");
      session.state = "paused";
      break;
    case "resume":
      if (current.state !== "paused") throw new SessionError("invalid");
      session.state = "running";
      break;
    case "extend":
      if (Date.parse(a.was) !== Date.parse(current.end)) throw new SessionError("mismatch");
      session.end = extension(current, a.end, now).end;
      break;
    case "finish":
      session.state = "finished";
      session.finished = now.toISOString();
      break;
  }
  return { type: "session", act: a.type, session, ...(a.note ? { note: a.note } : {}) };
}
/** A formatter for a zone, or null when this runtime does not know it. */
function format(timeZone: string) {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return null;
  }
}
/**
 * The instant at which a clock on the wall in a zone shows a time, written as
 * `2026-12-21T13:00` (PH-5). A time that comes twice, when clocks go back, is the
 * first of the two. One that never comes, when they go forward, is null.
 */
export function instantAt(local: string, timeZone: string) {
  const wanted = Date.parse(`${local}Z`);
  if (Number.isNaN(wanted)) return null;
  const shown = (at: number) => {
    const { date, time } = localTime(new Date(at).toISOString(), timeZone);
    return Date.parse(`${date}T${time}Z`);
  };
  // The zone's offset a day before and a day after covers any change between them.
  const found = [-1, 1]
    .map((days) => wanted + days * 24 * 60 * 60_000)
    .map((near) => wanted - (shown(near) - near))
    .filter((at) => shown(at) === wanted);
  return found.length ? new Date(Math.min(...found)).toISOString() : null;
}
/**
 * An instant as a clock on the wall in a zone shows it, whatever zone this
 * computer is in. A zone it does not know reads in UTC, and `zone` says so.
 */
export function localTime(instant: string, timeZone: string) {
  const known = format(timeZone);
  const parts = new Map(
    (known ?? (format("UTC") as Intl.DateTimeFormat))
      .formatToParts(new Date(instant))
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`,
    time: `${parts.get("hour")}:${parts.get("minute")}`,
    zone: known ? timeZone : "UTC",
  };
}

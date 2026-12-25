import type { Project } from "../contracts";
import type { Item, ReviewSetting, WorkEvent } from "../contracts/work";
import type { WorkSession } from "../contracts/workSession";
import { onHold } from "./focus";
import { epicOf, type Inactive } from "./later";
import { levelOf, openWork } from "./levels";
import { agentMade, perProject, setAside, takenIn, taskAmong } from "./tiers";
import { inWork } from "./waits";
import { workAbove, workspace } from "./work";
import { projectSessions, sessionClock } from "./workSession";

/**
 * Work that has stopped (B163, ADR 0056): some of an epic is done or begun, some is still open, and
 * nobody has worked on it for half an hour. The same goes for issues picked for a work session.
 * Worked out from the history for a given time, and never stored. What each open issue waits for is
 * in stopWaits.ts.
 */

/** How long nobody works on something before it counts as stopped. */
export const stopMs = 30 * 60_000;

export type Stop = {
  /** `stopped@` and the entry with which work last went on, so it is the same until work does. */
  event: string;
  /** The epic, or the work session whose picked issues have stopped. */
  id: string;
  /** When work last went on. */
  at: string;
  /** The agent that coordinates it, or nobody. */
  to: string | null;
  /** The IDs of what is open, the oldest first. */
  open: readonly string[];
};

/** An entry, and when it was written. */
type Mark = { event: number; at: string };
type Log = {
  /** The entry with which work on each epic, and in each session's issues, last went on. */
  last: ReadonlyMap<string, Mark>;
  /** The same for only what somebody did: a session that starts or goes on is no work yet. */
  went: ReadonlyMap<string, number>;
  /** The entry with which each item, or something it is in, last came where it is. */
  placed: ReadonlyMap<string, number>;
  /** The epics with something in them that somebody has worked on. */
  begun: ReadonlySet<string>;
  /** What is open in each epic, without what is in an epic of its own in there. */
  open: ReadonlyMap<string, ReadonlySet<string>>;
  /** What somebody has claimed, until when, and the epics that it is in. */
  claims: readonly { item: Item; until: number; epics: ReadonlySet<string> }[];
  /** Each time the project got another status. */
  turned: readonly (Mark & { from: string; to: string })[];
  /** The session that was started last, as it is now. */
  session: WorkSession | undefined;
  /** The epics that an item is in now. */
  epics: (item: Item) => ReadonlySet<string>;
};

/** Entries that are work on an item by themselves. Any other is when it changes an issue's status. */
const working = new Set<WorkEvent["type"]>([
  "claim",
  "progress",
  "review",
  "handoff",
  "release",
  "return",
  "close",
]);
/** A question and its answer keep going what has begun, and begin nothing. */
const talk = new Set<WorkEvent["type"]>(["ask", "answer"]);
const add = (to: Map<string, Set<string>>, key: string, value: string) => {
  const had = to.get(key);
  if (had) had.add(value);
  else to.set(key, new Set([value]));
};
const isWork = ({ kind }: Item) => kind === "Issue" || kind === "Subtask";

/**
 * What the history says of when work went on, with every item where it was at the time. So nothing
 * that is moved, renamed or linked later changes what a stop is called. Besides work itself these
 * count, since the epic hadn't stopped until then: it comes back from Later, from a hold or from
 * being done, the owner starts or resumes a session with it, and work somebody has comes into it.
 */
const log = perProject((p): Log => {
  const items = new Map<string, Item>();
  const made = agentMade(p);
  const under = new Map<string, Set<string>>();
  /** The epic of each accepted requirement, as it was then. */
  const asked = new Map<string, string>();
  /** The epic that each issue and step is in, and those of them that are open and the owner's. */
  const within = new Map<string, string>();
  const openIn = new Map<string, string>();
  const open = new Map<string, Set<string>>();
  const worked = new Set<string>();
  const last = new Map<string, Mark>();
  const went = new Map<string, number>();
  const placed = new Map<string, number>();
  const turned: Log["turned"][number][] = [];
  let session: WorkSession | undefined;

  const above = ({ parent }: Item) => (parent ? items.get(parent) : undefined);
  /** The epic something is in, and those that is a part of. */
  const epicsOf = (item: Item) => {
    const all = new Set<string>();
    let at = epicOf(p, item, items, asked);
    while (at && !all.has(at.id)) {
      all.add(at.id);
      const over = above(at);
      at = over && epicOf(p, over, items, asked);
    }
    return all;
  };
  /** The epic something counts as open in: not what was put away, nor what is in there. */
  const openAt = (item: Item) => {
    if (!isWork(item) || item.stage === "Done" || taskAmong(item, items, made)) return undefined;
    const seen = new Set<string>();
    for (let at: Item | undefined = item; at && !seen.has(at.id); at = above(at)) {
      if (setAside(at)) return undefined;
      seen.add(at.id);
    }
    return epicOf(p, item, items, asked)?.id;
  };
  const put = (map: Map<string, string>, id: string, value: string | undefined) => {
    if (value === undefined) map.delete(id);
    else map.set(id, value);
  };
  /** Puts these where they belong by now. `moved` is whether that can be elsewhere. */
  const settle = (ids: Iterable<string>, mark: Mark, moved: boolean) => {
    /** Whether each epic had anything open before. */
    const had = new Map<string, boolean>();
    for (const id of ids) {
      const item = items.get(id);
      if (!item) continue;
      if (moved) placed.set(id, mark.event);
      const [was, is] = [openIn.get(id), openAt(item)];
      if (was !== is) {
        for (const epic of [was, is])
          if (epic && !had.has(epic)) had.set(epic, !!open.get(epic)?.size);
        if (was) open.get(was)?.delete(id);
        if (is) add(open, is, id);
        put(openIn, id, is);
      }
      const epic = isWork(item) ? epicOf(p, item, items, asked)?.id : undefined;
      if (epic === within.get(id)) continue;
      put(within, id, epic);
      // Work that comes into an epic has begun that, and goes on there while somebody has it.
      const live = !!item.lease && Date.parse(item.lease.until) > Date.parse(mark.at);
      for (const one of epicsOf(item)) {
        if (live || (worked.has(id) && !last.has(one))) last.set(one, mark);
        if (live) went.set(one, mark.event);
      }
    }
    for (const [epic, some] of had)
      if (!some && open.get(epic)?.size && last.has(epic)) last.set(epic, mark);
  };
  const withUnder = (id: string) => {
    const all = new Set([id]);
    for (const one of all) for (const part of under.get(one) ?? []) all.add(part);
    return all;
  };

  for (const { work, revision: event, at, before, after } of p.history) {
    const mark = { event, at };
    if (before && before.status !== after.status)
      turned.push({ ...mark, from: before.status, to: after.status });
    if (!work) continue;
    if (work.type === "requirement") {
      const { id, state, capability } = work.requirement;
      const epic = state === "accepted" ? (capability ?? undefined) : undefined;
      if (asked.get(id) === epic) continue;
      put(asked, id, epic);
      const linked = [...items.values()].filter((i) => i.cites?.includes(id));
      settle(new Set(linked.flatMap((i) => [...withUnder(i.id)])), mark, true);
    } else if (work.type === "session") {
      session = work.session;
      if (work.act !== "start" && work.act !== "resume") continue;
      const picked = (session.package?.items ?? []).flatMap((id) => items.get(id) ?? []);
      if (last.has(session.id) || picked.some(({ id }) => worked.has(id) || last.has(id)))
        last.set(session.id, mark);
      for (const item of picked)
        for (const epic of epicsOf(item)) if (last.has(epic)) last.set(epic, mark);
    } else if ("item" in work) {
      const { item, type } = work;
      const was = items.get(item.id);
      items.set(item.id, item);
      if (was?.parent !== item.parent) {
        if (was?.parent) under.get(was.parent)?.delete(item.id);
        if (item.parent) add(under, item.parent, item.id);
      }
      // An epic that is only moved itself has begun nothing.
      const begins = working.has(type) || (isWork(item) && (was?.stage ?? "To do") !== item.stage);
      if (begins) for (const one of [item, ...workAbove(item, items)]) worked.add(one.id);
      const moved =
        was?.kind !== item.kind ||
        was.parent !== item.parent ||
        was.suggestion !== item.suggestion ||
        was.cites?.join() !== item.cites?.join();
      settle(moved ? withUnder(item.id) : [item.id], mark, moved);
      if (begins || talk.has(type)) {
        const on = [...epicsOf(item)];
        if (session && inWork(item, items, session.package?.items ?? [])) on.push(session.id);
        for (const one of on)
          if (begins || last.has(one)) {
            last.set(one, mark);
            went.set(one, event);
          }
      }
      const later = (i: Item) => i.lane === "Later" || i.stage === "Done" || onHold(i);
      if (was && last.has(item.id) && later(was) && !later(item)) last.set(item.id, mark);
    }
  }
  const begun = new Set<string>();
  for (const id of worked) for (const epic of epicsOf(items.get(id) as Item)) begun.add(epic);
  const claims = [...items.values()].flatMap((item) =>
    item.lease ? [{ item, until: Date.parse(item.lease.until), epics: epicsOf(item) }] : [],
  );
  return { last, went, placed, begun, open, claims, turned, session, epics: epicsOf };
});

/**
 * Everything in a project that has stopped at `now`, in milliseconds, the last one first. `review`
 * is how much the owner checks by default, and who coordinates there. `up` is since when agents
 * could work: a time when Hub was closed, the computer slept or agents were paused doesn't count,
 * since nobody could work then. An epic under Later, on hold or in a paused session or project hasn't stopped.
 */
export function stopsOf(
  p: Project,
  { review, now }: { review: ReviewSetting | undefined; now: number },
  { inactive, up = 0 }: { inactive?: Inactive | undefined; up?: number },
): Stop[] {
  const { last, begun, open, claims, turned, session } = log(p);
  if (!last.size || inactive?.has(p.status)) return [];
  const { items } = workspace(p);
  const back = turned.filter(({ from, to }) => inactive?.has(from) && !inactive.has(to)).at(-1);
  /** The entry with which it last went on, once that is long enough ago. */
  const since = (id: string) => {
    const mark = last.get(id);
    const at = mark && back && back.event > mark.event ? back : mark;
    return at && now - Math.max(Date.parse(at.at), up) >= stopMs ? at : undefined;
  };
  const live = claims.filter(({ until }) => until > now);
  const phase = session && sessionClock(session, new Date(now)).phase;
  const goes = phase === "running" || phase === "paused" ? session : undefined;
  const picked = goes?.package?.items ?? [];
  const lead = goes?.coordinator?.kind === "Agent" ? goes.coordinator.name : undefined;
  const stops: Stop[] = [];
  const stop = ({ event, at }: Mark, rest: Omit<Stop, "event" | "at">) =>
    stops.push({ event: `stopped@${event}`, at, ...rest });
  for (const id of begun) {
    const epic = items.get(id);
    const left = open.get(id);
    if (epic?.kind !== "Epic" || !takenIn(epic) || epic.stage === "Done" || !left?.size) continue;
    if (epic.lane === "Later" || onHold(epic)) continue;
    const mark = since(id);
    if (!mark || live.some(({ epics }) => epics.has(id))) continue;
    if (phase === "paused" && inWork(epic, items, picked)) continue;
    const { coordinator = lead } = levelOf(p, epic, items, { review, now });
    stop(mark, { id, to: coordinator ?? null, open: [...left] });
  }
  const mark = goes && phase === "running" ? since(goes.id) : undefined;
  if (goes && mark && !live.some(({ item }) => inWork(item, items, picked))) {
    const to = lead ?? null;
    // Whoever hears that the epic has stopped isn't told of the same issues again.
    const told = new Set(stops.flatMap((one) => (one.to === to ? one.open : [])));
    const held = (item: Item) => {
      const epic = epicOf(p, item, items);
      return !!epic && onHold(epic);
    };
    const left = openWork(p, picked, items).filter((item) => !told.has(item.id) && !held(item));
    if (left.length) stop(mark, { id: goes.id, to, open: left.map(({ id }) => id) });
  }
  return stops.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}
/** With which entry somebody last worked on an epic, or in the session's issues, and what is open. */
export function standing(p: Project, id: string) {
  const { went, open, session } = log(p);
  const picked = session?.id === id ? (session.package?.items ?? []) : undefined;
  const left = picked && openWork(p, picked, workspace(p).items).map((item) => item.id);
  return { went: went.get(id) ?? 0, open: left ?? [...(open.get(id) ?? [])] };
}

/** What an agent dealt with, by the name of the alert. */
export type Dealt = Pick<Stop, "id" | "event">;
/** The entry in the name of a stop, or nothing for another alert. */
export function stoppedAt(event: string) {
  const [, revision] = /^stopped@(\d+)$/.exec(event) ?? [];
  return revision === undefined ? undefined : Number(revision);
}
/**
 * Whether an agent has heard of some work with a stop that it dealt with: that was about an epic or a
 * session which the work was in by then, and nobody has worked on it since, whatever else goes on
 * there. `last` is the entry with which work on it last went on, or when that was.
 */
export function toldOf(p: Project, dealt: readonly Dealt[]) {
  const stops = dealt.flatMap(({ id, event }) => {
    const at = stoppedAt(event);
    return at === undefined ? [] : [{ id, event: at }];
  });
  if (!stops.length) return () => false;
  const { items } = workspace(p);
  const { epics, placed } = log(p);
  const sessions = projectSessions(p);
  const names = new Set(stops.map(({ event }) => event));
  const times = new Map(
    p.history.flatMap(({ revision, at }) =>
      names.has(revision) ? [[revision, Date.parse(at)] as const] : [],
    ),
  );
  return (id: string, last: { event: number } | { at: string }) => {
    const item = items.get(id);
    if (!item) return false;
    const over = epics(item);
    return stops.some((stop) => {
      const picked = sessions.get(stop.id)?.package?.items;
      return (
        (picked
          ? inWork(item, items, picked)
          : over.has(stop.id) && (placed.get(id) ?? 0) <= stop.event) &&
        ("at" in last
          ? Date.parse(last.at) <= (times.get(stop.event) ?? 0)
          : last.event <= stop.event)
      );
    });
  };
}

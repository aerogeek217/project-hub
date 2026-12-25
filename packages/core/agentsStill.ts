import type { Project } from "../contracts";
import { type Definition, display } from "../contracts/preferences";
import type { Run } from "../contracts/runs";
import type { Item } from "../contracts/work";
import {
  type AgentAccess,
  type AgentOrder,
  type AgentsView,
  type AgentWork,
  closedUnchecked,
  finishedToday,
  nextUp,
  workerName,
} from "./agentsPage";
import type { Choice } from "./choice";
import { type Ready, readyToDispatch, restingWork } from "./control";
import { type CrewInput, silentRuns } from "./crew";
import { onHold } from "./focus";
import { claimed } from "./issuePanel";
import { goneWords } from "./issuesPage";
import type { Inactive } from "./later";
import { runsSince } from "./runs";
import { type Stop, standing, stoppedAt, stopsOf } from "./stops";
import {
  hears,
  type StoppedRow,
  type StopsBy,
  stoppedRow,
  stoppedRows,
  stoppedStill,
} from "./stopWaits";
import { setAside } from "./tiers";
import { type DecidedRow, decidedRows } from "./triagePage";
import { workspace } from "./work";
import { openSession, projectSessions } from "./workSession";

/*
 * What Agents shows about all of them, and when what is new there waits until the owner has left
 * (W21, B131, H27). Pure. The page itself is held by `useStill`.
 */
const dayMs = 86_400_000;
/** Rows of a list before "Show all 9". */
export const rowsShown = 5;

/** What the list and the Overview are drawn from, at one moment. */
export type AgentsFrom = {
  view: AgentsView;
  crew: CrewInput;
  /** The projects that are chosen. */
  chosen: readonly Project[];
  choice: Choice;
  order: AgentOrder;
  access: AgentAccess | undefined;
  rank: (priority: string) => number;
  /** The statuses of projects that agents leave alone. */
  inactive: Inactive;
  paused: boolean;
  now: number;
  /**
   * What says which work has stopped: how much the owner checks, who is there, and since when agents
   * could work. Left out in the demo, where nobody works, and while agents are paused.
   */
  stops?: Pick<StopsBy, "review" | "there" | "up"> | undefined;
  /** What is about all of them, worked out once it is asked for. */
  about: () => AgentsAbout;
};
export type AgentsAbout = {
  next: AgentWork[];
  finished: AgentWork[];
  /** `left` says why one isn't in this list any more, while it still stands where it was. */
  closed: (ReturnType<typeof closedUnchecked>[number] & { left?: string })[];
  /** Those that go, those that went silent, and those that ended since yesterday. */
  runs: { all: Run[]; going: Run[]; silent: Run[]; ended: Run[] };
  /** The projects with a work session that is open. */
  sessions: readonly string[];
  /** What has stopped and no agent coordinates. `left` is as for `closed`. */
  stopped: (StoppedRow & { left?: string })[];
  /** What could be given to an agent, and which projects that leaves out. */
  ready: () => Ready[];
  resting: () => string | undefined;
};
export function agentsFrom(from: Omit<AgentsFrom, "about">): AgentsFrom {
  let kept: AgentsAbout | undefined;
  return {
    ...from,
    about: () => {
      kept ??= aboutAll(from);
      return kept;
    },
  };
}
function aboutAll(from: Omit<AgentsFrom, "about">): AgentsAbout {
  const { view, crew, chosen, access, rank, inactive, now } = from;
  let ready: Ready[] | undefined;
  const rows = view.groups.flatMap((group) => group.rows);
  const all = (crew.runs ?? []).filter((run) => chosen.some((p) => p.id === run.projectId));
  return {
    next: nextUp(rows, access),
    finished: finishedToday(rows),
    closed: closedUnchecked(chosen, now),
    runs: { all, ...runsSince(all, new Set(silentRuns(crew)), now - dayMs, now) },
    sessions: chosen
      .filter((p) => openSession(projectSessions(p), new Date(now)))
      .map(({ id }) => id),
    stopped: from.stops ? stoppedRows(chosen, { ...from.stops, inactive, now }) : [],
    ready: () => {
      ready ??= readyToDispatch(chosen, rank, now, inactive);
      return ready;
    },
    resting: () => restingWork(chosen, rank, now, inactive),
  };
}
/** Whether what is new shows at once, since the owner did it or asked for something else. */
export function showsAtOnce(had: AgentsFrom, now: AgentsFrom) {
  const asked = ({ choice, order, paused }: AgentsFrom) =>
    [order, paused, ...[...choice].sort()].join();
  if (asked(had) !== asked(now)) return true;
  const before = new Map(had.crew.projects.map((p) => [p.id, p]));
  return now.crew.projects.some((p) => {
    const was = before.get(p.id);
    if (!was || was.revision >= p.revision) return false;
    return p.history.slice(was.history.length).some((entry) => entry.actor === "Owner");
  });
}
/** Some work of a list as it is now, and why it left that list, if it did. */
function workNow(
  row: AgentWork,
  now: readonly AgentWork[],
  projects: readonly Project[],
  why: (item: Item) => string | undefined,
): AgentWork {
  const { item, project } = row;
  const same = now.find((one) => one.item.id === item.id);
  if (same) return same;
  const p = projects.find(({ id }) => id === project.id);
  const is = p && workspace(p).items.get(item.id);
  if (!is) return { ...row, gone: true, left: goneWords };
  const left = why(is);
  return { ...row, project: p, item: is, ...(left ? { left } : {}) };
}
/** Why a line isn't among what has stopped, or nothing while nobody has worked on it. */
function stoppedLeft(
  p: Project,
  { stop: was, away }: StoppedRow,
  item: Item | undefined,
  stop: Stop | undefined,
  now: number,
) {
  if (stop?.to)
    return `${stop.to} ${away?.name === stop.to ? "is connected again" : "coordinates this now"}`;
  if (item && onHold(item)) return "On hold now";
  if (item?.lane === "Later") return "Under Later now";
  if (item && setAside(item)) return "No longer planned";
  if (!item && openSession(projectSessions(p), new Date(now))?.id !== was.id)
    return "The work session is over";
  const { went, open } = standing(p, was.id);
  if (went > (stoppedAt(was.event) ?? 0)) return "No longer stopped";
  return open.length ? undefined : "Nothing in it is open any more";
}
/** Everything about all of them where it stood, with what each says as it is now (B141). */
export function aboutNow(
  had: AgentsAbout,
  {
    about,
    now,
    stages,
    projects,
    stops,
    inactive,
  }: AgentsFrom & { stages: readonly Definition[]; projects: readonly Project[] },
): AgentsAbout {
  const is = about();
  if (is === had) return had;
  const moved = (item: Item) => `Moved to ${display([...stages], item.stageId ?? item.stage)}`;
  const run = (one: Run) => is.runs.all.find((other) => other.run === one.run) ?? one;
  return {
    next: had.next.map((row) =>
      workNow(row, is.next, projects, (item) => {
        const { worker, stage } = item;
        if (worker && claimed(item, now)) return `${workerName(worker)} has started on it`;
        return stage === "To do" ? "No agent has this next any more" : moved(item);
      }),
    ),
    finished: had.finished.map((row) =>
      workNow(row, is.finished, projects, (item) =>
        item.stage === "Done" ? undefined : moved(item),
      ),
    ),
    closed: had.closed.map((row) => {
      const p = projects.find(({ id }) => id === row.project.id);
      const item = p && row.item && workspace(p).items.get(row.item.id);
      const same = is.closed.find((one) => one.item?.id === row.item?.id);
      if (same) return same;
      if (!p || !item) return { ...row, left: goneWords };
      const left = item.stage === "Done" ? undefined : moved(item);
      return { ...row, project: p, item, ...(left ? { left } : {}) };
    }),
    runs: {
      all: is.runs.all,
      going: had.runs.going.map(run),
      silent: had.runs.silent.map(run),
      ended: had.runs.ended.map(run),
    },
    sessions: had.sessions,
    stopped: had.stopped.map((row) => {
      const p = projects.find(({ id }) => id === row.project.id);
      const item = row.item && p && workspace(p).items.get(row.item.id);
      if (!p || (row.item && !item)) return { ...row, left: goneWords };
      // While agents are paused none is there, and the owner has only just paused them.
      if (!stops) return row;
      // Hub that started, or a computer that woke, takes a line from the list for a while. It
      // stays here, since nobody has worked on it for that.
      const by = { ...stops, inactive, now, up: 0 };
      const stop = stopsOf(p, by, by).find(({ id }) => id === row.stop.id);
      const still = (one: Stop) => stoppedStill(row, stoppedRow(p, one, by));
      if (stop && !hears(stop, stops.there)) return still(stop);
      const left = item?.stage === "Done" ? moved(item) : stoppedLeft(p, row, item, stop, now);
      if (left) return { ...row, project: p, ...(item ? { item } : {}), left };
      // Such as after the work session went on: nobody has worked, so it stands as it was.
      const { open } = standing(p, row.stop.id);
      const at = new Date(row.since).toISOString();
      return still({ ...row.stop, at, to: row.away?.name ?? null, open });
    }),
    ready: had.ready,
    resting: had.resting,
  };
}
/** The same of what agents decided. What was decided again since can't go back from here. */
export function decidedNow(
  had: readonly DecidedRow[],
  now: readonly DecidedRow[],
  projects: readonly Project[],
): DecidedRow[] {
  return had.map((row) => {
    const same = now.find(({ id }) => id === row.id);
    if (same) return same;
    const { undo: _undo, leaves: _leaves, ...stays } = row;
    const p = projects.find(({ id }) => id === row.project.id);
    const is = !!p && workspace(p).items.has(row.item.id);
    return { ...stays, why: is ? "Somebody has changed that since." : `${goneWords}.` };
  });
}
/** Which parts of the page show now, and how much of each. */
export type AgentsShown = {
  list: boolean;
  /** The Overview, or undefined while another page is open. */
  overview?: {
    /** How many rows of a list show before its button for the rest. */
    most: (list: "stopped" | "next" | "finished" | "closed") => number;
    /** Whether a line that opens in place is open. */
    open: (fold: "decided" | "closed" | "runs") => boolean;
    /** Whether the owner is giving out work. */
    giving: boolean;
  };
};
/**
 * All that has a place in what shows, so that two with everything in the same place give the same
 * text. What any of it says isn't in it: that changes where it is, and moves nothing.
 */
export function seenOf(from: AgentsFrom, { list, overview }: AgentsShown) {
  const { view, chosen, now } = from;
  const seen: unknown[] = [];
  if (list)
    seen.push(
      view.groups.map(({ id, rows }) => [id, rows.map((row) => row.id)]),
      !!view.left,
    );
  if (overview) {
    const { next, finished, closed, runs, sessions, stopped, ready } = from.about();
    const { most, open, giving } = overview;
    /** Those that show, and whether there are more. */
    const part = <T>(rows: readonly T[], of: (row: T) => unknown, shown: number) =>
      seen.push(rows.slice(0, shown).map(of), rows.length > rowsShown);
    const work = ({ item }: AgentWork) => item.id;
    /** A line that opens, with its rows only while it is open. */
    const fold = <T>(rows: readonly T[], of: (row: T) => unknown, on: boolean) =>
      seen.push(rows.length > 0, on && rows.map(of));
    seen.push(sessions, giving && ready().map(({ item }) => item.id));
    // The links in a line have places too.
    const links = ({ id, groups }: StoppedRow) => [id, groups.map(({ one, ids }) => [one, ids])];
    part(stopped, links, most("stopped"));
    part(next, work, most("next"));
    part(finished, work, most("finished"));
    fold(decidedRows(chosen, new Date(now)), ({ id }) => id, open("decided"));
    const picks = open("closed") ? closed.slice(0, most("closed")) : [];
    seen.push(closed.length > 0, open("closed") && closed.length > rowsShown);
    seen.push(picks.map((row) => row.item?.id));
    const all = [...runs.going, ...runs.silent, ...runs.ended];
    fold(all, ({ run }) => run, open("runs"));
  }
  return JSON.stringify(seen);
}

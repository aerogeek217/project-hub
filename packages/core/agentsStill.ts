import type { Project } from "../contracts";
import type { Run } from "../contracts/runs";
import {
  type AgentAccess,
  type AgentOrder,
  type AgentsView,
  type AgentWork,
  closedUnchecked,
  finishedToday,
  nextUp,
  onLine,
} from "./agentsPage";
import type { Choice } from "./choice";
import { type Ready, readyToDispatch } from "./control";
import { type CrewInput, silentRuns } from "./crew";
import { runsSince } from "./runs";
import { decidedRows } from "./triagePage";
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
  paused: boolean;
  now: number;
  /** What is about all of them, worked out once it is asked for. */
  about: () => AgentsAbout;
};
export type AgentsAbout = {
  next: AgentWork[];
  finished: AgentWork[];
  closed: ReturnType<typeof closedUnchecked>;
  /** Those that go, those that went silent, and those that ended since yesterday. */
  runs: { all: Run[]; going: Run[]; silent: Run[]; ended: Run[] };
  /** The projects with a work session that is open. */
  sessions: readonly string[];
  /** What could be given to an agent. */
  ready: () => Ready[];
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
  const { view, crew, chosen, access, rank, now } = from;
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
    ready: () => {
      ready ??= readyToDispatch([...chosen], rank, now);
      return ready;
    },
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
/** Which parts of the page show now, and how much of each. */
export type AgentsShown = {
  list: boolean;
  /** The Overview, or undefined while another page is open. */
  overview?: {
    /** How many rows of a list show before its button for the rest. */
    most: (list: "next" | "finished" | "closed") => number;
    /** Whether a line that opens in place is open. */
    open: (fold: "decided" | "closed" | "runs") => boolean;
    /** Whether the owner is giving out work. */
    giving: boolean;
  };
};
/**
 * All that has a place in what shows, so that two that look alike give the same text. How each agent
 * stands isn't in it, nor any count: those change where they are, and move nothing.
 */
export function seenOf(from: AgentsFrom, { list, overview }: AgentsShown) {
  const { view, chosen, now } = from;
  const seen: unknown[] = [];
  if (list)
    seen.push(
      view.groups.map(({ id, rows }) => [id, rows.map((row) => [row.id, onLine(row)])]),
      !!view.left,
    );
  if (overview) {
    const { next, finished, closed, runs, sessions, ready } = from.about();
    const { most, open, giving } = overview;
    /** Those that show, and whether there are more. */
    const part = <T>(rows: readonly T[], of: (row: T) => unknown, shown: number) =>
      seen.push(rows.slice(0, shown).map(of), rows.length > rowsShown);
    const work = ({ item, agent, back, noAccess }: AgentWork) => [
      ...[item.id, item.title, agent, !!back, !!noAccess],
    ];
    /** A line that opens, with its rows only while it is open. */
    const fold = <T>(rows: readonly T[], of: (row: T) => unknown, on: boolean) =>
      seen.push(rows.length > 0, on && rows.map(of));
    seen.push(sessions, giving && ready().map(({ item }) => item.id));
    part(next, work, most("next"));
    part(finished, work, most("finished"));
    fold(
      decidedRows(chosen, new Date(now)),
      ({ id, said, undo }) => [id, said.words, undo],
      open("decided"),
    );
    const picks = open("closed") ? closed.slice(0, most("closed")) : [];
    seen.push(closed.length > 0, open("closed") && closed.length > rowsShown);
    seen.push(picks.map((row) => [row.item?.id, row.spot]));
    const all = [...runs.going, ...runs.silent, ...runs.ended];
    fold(all, ({ run }) => run, open("runs"));
  }
  return JSON.stringify(seen);
}

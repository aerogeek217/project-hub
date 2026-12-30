import type { Project } from "../contracts";
import type { CommitsResult } from "../contracts/commits";
import type { Item, ReviewSetting } from "../contracts/work";
import { closingHandoff, endedSessions } from "./closing";
import { moment } from "./dates";
import type { Focus } from "./focus";
import { rowKind } from "./merged";
import type { NeedRow } from "./now";
import {
  mapsRequirements,
  type RequirementChip,
  type RequirementRow,
  requirementNotes,
  requirementRows,
} from "./requirementPage";
import { requirements } from "./requirements";
import { sessionBoard } from "./sessionBoard";
import { sessionResult } from "./sessionWork";
import { putAway } from "./undo";
import { workspace } from "./work";
import { projectSessions, sessionClock } from "./workSession";

/*
 * What the owner sees in the Details of a project (B134). All of it says what is so now, and while
 * they are in the page each thing stays where it was put, so that nothing moves under their hands
 * (B141). This says where things are, and what is to be said of them there by now. Pure.
 */

/** Everything the page is drawn from. */
export type DetailsFrom = {
  project: Project;
  data: Focus;
  /** How much in it waits for the owner, as the Inbox counts it. */
  waits: number;
  /** What waits for them in every project, for what came of the last work session (B138). */
  needs: readonly NeedRow[];
  /** What Hub last read of its commits, while that list is open (B164). */
  commits?: CommitsResult | undefined;
  /** The time it is of: a claim runs out and a session ends by the clock alone. */
  now: number;
};
/** What of it is open. A part that is folded away shows only its line. */
export type DetailsOpen = {
  view: "edit" | "docs" | "history" | "release" | undefined;
  requirements: boolean;
  sessions: boolean;
  commits?: boolean;
};

/** The requirements that agents suggested and the owner hasn't answered. */
export const suggested = (p: Project) =>
  [...requirements(p).values()].flatMap(({ record }) =>
    record.state === "proposed" ? record.id : [],
  );
/** What the closed fold says where none are wanted yet. */
export function noneWanted(p: Project) {
  const waiting = suggested(p).length;
  if (waiting) return `${waiting} suggested, waiting in your Inbox`;
  const aside = [...requirements(p).keys()].filter((id) => !putAway(p).has(id)).length;
  return aside ? `${aside} dropped or kept for later` : "none yet";
}
/** How the last work session stands. */
export function sessionNote(p: Project, now: Date) {
  const last = [...projectSessions(p).values()].at(-1);
  if (!last) return "none yet";
  const { phase } = sessionClock(last, now);
  if (phase !== "finished" && phase !== "over") return "one is open";
  return `the last ended ${moment(last.finished ?? last.end)}`;
}
/** Sessions of other programs with no open issue of this project to show them on. */
export function looseSessions({ project, data }: DetailsFrom) {
  const { items } = workspace(project);
  return data.sessions.filter((h) => {
    const held = h.itemId ? items.get(h.itemId) : undefined;
    return !held || held.stage === "Done";
  });
}

/** Each of those that were there as it is now, in the order they had. */
export const asPlaced = <T extends { id: string }>(had: readonly T[], now: readonly T[]) => {
  const newest = new Map(now.map((one) => [one.id, one]));
  return had.map((one) => newest.get(one.id) ?? one);
};
const nothing = { verified: 0, total: 0, waiting: 0, unchecked: 0, inWork: 0 };
/** The rows of requirements where they were put, each with what it says now. */
export function rowsNow(had: RequirementRow[], now: RequirementRow[]): RequirementRow[] {
  const rows = new Map(now.map((row) => [row.id, row]));
  const chips = new Map(
    now.flatMap((row) => [...row.open, ...row.folded]).map((one) => [one.view.record.id, one]),
  );
  const chip = (one: RequirementChip) => chips.get(one.view.record.id) ?? one;
  return had.map((row) => ({
    ...(rows.get(row.id) ?? { ...row, loose: 0, counts: nothing }),
    ...{ open: row.open.map(chip), folded: row.folded.map(chip) },
  }));
}
/** What was put in a group, with how many are in it now. A row says its own group by now. */
export type Placed<Row, Group> = {
  group: Group;
  count: number;
  /** None once it is in no group any more. */
  rows: { id: string; row: Row | undefined; moved: boolean }[];
};
/** Rows by the group they were put in, each as it is now. */
export function placedIn<Row extends { item: Item }, Group extends string>(
  groups: readonly Group[],
  groupOf: (row: Row) => Group,
  had: readonly Row[],
  now: readonly Row[],
): Placed<Row, Group>[] {
  const newest = new Map(now.map((row) => [row.item.id, row]));
  return groups.flatMap((group) => {
    const rows = had
      .filter((row) => groupOf(row) === group)
      .map(({ item: { id } }) => {
        const row = newest.get(id);
        return { id, row, moved: !row || groupOf(row) !== group };
      });
    const count = now.filter((row) => groupOf(row) === group).length;
    return rows.length ? [{ group, count, rows }] : [];
  });
}

/** Where everything on the page is, so that what only says something else is the same text. */
export function detailsPlaces(
  from: DetailsFrom,
  open: DetailsOpen,
  standard: ReviewSetting | undefined,
): string {
  const { project: p, data, needs } = from;
  const now = new Date(from.now);
  const { documents } = workspace(p);
  const links = mapsRequirements(p);
  const parts: Record<NonNullable<DetailsOpen["view"]>, () => unknown> = {
    // Each of its fields has its place, whatever is in it (B235).
    edit: () => "",
    // Each change to the project is a line there.
    history: () => p.revision,
    docs: () => [...documents.keys()],
    // It is made anew from the newest state all the time.
    release: () => "",
  };
  if (open.view) return JSON.stringify([links, parts[open.view]()]);
  const last = open.sessions && endedSessions(p, now)[0];
  const ended = last && closingHandoff(p, last.id, now);
  const board = open.sessions && sessionBoard(p, now, standard);
  const came = open.sessions && sessionResult(p, needs, now);
  const { rows = [], why, alone } = (open.commits && from.commits) || {};
  const ids = (chips: RequirementChip[]) => chips.map(({ view }) => view.record.id);
  return JSON.stringify([
    links,
    open.requirements && [
      // A line of its own above the rows or below them.
      ...[suggested(p).length > 0, requirementNotes(p).length > 0],
      mapsRequirements(p) &&
        requirementRows(p, data.areas).map((row) => [row.id, ids(row.open), ids(row.folded)]),
    ],
    open.sessions && [
      board && [board.session.id, board.rows.map(({ item, group }) => [item.id, group])],
      ended && [
        ended.session.id,
        ended.rows.map(({ item, outcome }) => [item.id, outcome]),
        [ended.triage, ended.next].map((items) => items.map(({ id }) => id)),
      ],
      came && [came.waits, came.held, came.finished].map((all) => all.map(({ id }) => id)),
      looseSessions(from).map(({ id }) => id),
    ],
    [why, alone, ...rows.map((row) => [row.item, rowKind(row), row.why])],
  ]);
}

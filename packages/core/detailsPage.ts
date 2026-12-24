import type { Project } from "../contracts";
import type { ReviewSetting } from "../contracts/work";
import { closingHandoff, endedSessions } from "./closing";
import { moment } from "./dates";
import type { Focus } from "./focus";
import { details } from "./index";
import { openCount } from "./issuesPage";
import { areaLine } from "./levelPage";
import type { NeedRow } from "./now";
import {
  madeFrom,
  mapsRequirements,
  type RequirementChip,
  requirementCounts,
  requirementNotes,
  requirementRows,
} from "./requirementPage";
import { requirementKey, requirements } from "./requirements";
import { sessionBoard } from "./sessionBoard";
import { resultWords, sessionResult, stillWords, waitsAs } from "./sessionWork";
import { workspace } from "./work";
import { projectSessions, sessionClock } from "./workSession";

/*
 * What the owner sees in the Details of a project (B134). While they are in the page it is drawn
 * from one state of the project, so that nothing in it moves, and this says whether a newer one
 * would look any different. Pure.
 */

/** Everything the page is drawn from. */
export type DetailsFrom = {
  project: Project;
  data: Focus;
  /** How much in it waits for the owner, as the Inbox counts it. */
  waits: number;
  /** What waits for them in every project, for what came of the last work session (B138). */
  needs: readonly NeedRow[];
};
/** What of it is open. A part that is folded away shows only its line. */
export type DetailsOpen = {
  view: "docs" | "history" | "release" | undefined;
  requirements: boolean;
  sessions: boolean;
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
  const aside = requirements(p).size;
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

const chipSeen = ({ view, key, standing }: RequirementChip) => [
  view.record.id,
  key,
  view.record.title,
  standing.text,
];
/** All that can be seen of the page, so that two that look the same are the same text. */
export function detailsSeen(
  from: DetailsFrom,
  open: DetailsOpen,
  now: Date,
  standard: ReviewSetting | undefined,
): string {
  const { project: p, data, waits, needs } = from;
  const { documents } = workspace(p);
  const links = [openCount(p), documents.size, mapsRequirements(p)];
  const parts: Record<NonNullable<DetailsOpen["view"]>, () => unknown> = {
    // Each change to the project is a line there.
    history: () => p.revision,
    docs: () =>
      [...documents.values()].map((d) => [
        ...[d.id, d.revision],
        madeFrom(p, d.id).map((view) => [requirementKey(p, view), view.record.title]),
      ]),
    // It is made anew from the newest state all the time.
    release: () => "",
  };
  if (open.view) return JSON.stringify([links, parts[open.view]()]);
  const last = open.sessions && endedSessions(p, now)[0];
  const came = open.sessions && sessionResult(p, needs, now);
  return JSON.stringify([
    links,
    details(p),
    requirementCounts(p),
    noneWanted(p),
    sessionNote(p, now),
    open.requirements && [
      suggested(p).length,
      requirementNotes(p).map(({ id }) => id),
      mapsRequirements(p) &&
        requirementRows(p, data.areas).map((row) => [
          ...[row.id, row.title, row.loose, areaLine(p, row.id), row.counts],
          ...[row.open.map(chipSeen), row.folded.map(chipSeen)],
        ]),
    ],
    open.sessions && [
      waits,
      sessionBoard(p, now, standard),
      last && closingHandoff(p, last.id, now),
      came && [
        ...[resultWords(came), stillWords(came), came.finished.map(({ id }) => id)],
        came.waits.map(({ id, key, title, kind }) => [id, key, title, waitsAs[kind]]),
        came.held.map(({ id, title, hold }) => [id, title, hold]),
      ],
      looseSessions(from).map((one) => [one.id, one.needsYou]),
    ],
  ]);
}

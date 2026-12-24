import type { Project } from "../contracts";
import type { Definition, Preferences } from "../contracts/preferences";
import type { Item } from "../contracts/work";
import type { Made } from "./becomes";
import { fieldsOf, refusalText } from "./control";
import { waiting } from "./focus";
import {
  boardType,
  type IssueRow,
  type IssuesInput,
  issueRows,
  type Let,
  letThrough,
} from "./issuesPage";
import { byPriority, plannedWork, rankBy } from "./next";
import { stageFields } from "./preferences";
import { facts } from "./rollup";
import type { Sends } from "./sends";
import { isAgentTask, takenIn } from "./tiers";
import { nameOf } from "./triagePage";

/*
 * The board (W21, B133): a column for each status, and what it does when the owner puts a card in
 * another one. That is the write the status in the panel makes, but nothing is approved by it. Pure.
 */

/** How long something that is done stays on the board. */
export const doneDays = 7;
export type BoardColumn = {
  id: string;
  name: string;
  done: boolean;
  cards: IssueRow[];
  /** How many were done before that. */
  older: number;
};
export type Board = Omit<Let, "rows"> & {
  columns: BoardColumn[];
  count: number;
  steps: number;
  /** New bugs nobody has sorted yet, which have no column. */
  fresh: number;
};
export type BoardInput = IssuesInput & {
  now: number;
  /** Where the owner has just put a card, while Hub saves it, by the ID of its row. */
  doing: ReadonlyMap<string, string>;
};
export function issueBoard(input: BoardInput): Board {
  const { projects, stages, priorities, doing, now, shown, filters, choice } = input;
  const { rows, ...rest } = letThrough(input, true);
  const rank = rankBy(priorities);
  // What agents take first stands first, as in the backlog.
  const next = new Map(
    byPriority(projects, rank)
      .flatMap((p) => plannedWork(p, rank).map((item) => issueRows(p).get(item.id)?.id))
      .map((id, at) => [id, at]),
  );
  const newest = (a: IssueRow, b: IssueRow) =>
    a.changed < b.changed ? 1 : a.changed > b.changed ? -1 : a.number - b.number;
  const since = now - doneDays * 86_400_000;
  const known = new Set(stages.map(({ id }) => id));
  const at = new Map<string, IssueRow[]>();
  for (const row of rows) {
    const id = doing.get(row.id) ?? (known.has(row.stage) ? row.stage : row.item.stage);
    const had = at.get(id);
    if (had) had.push(row);
    else at.set(id, [row]);
  }
  const columns = stages.map(({ id, name, semantic }): BoardColumn => {
    const all = at.get(id) ?? [];
    const done = semantic === "Done";
    const recent = done
      ? all.filter(
          (row) =>
            row.id === shown ||
            doing.has(row.id) ||
            (row.closed ?? Date.parse(row.changed)) >= since,
        )
      : all;
    const last = next.size;
    const order =
      semantic === "To do"
        ? (a: IssueRow, b: IssueRow) =>
            (next.get(a.id) ?? last) - (next.get(b.id) ?? last) || newest(a, b)
        : done
          ? (a: IssueRow, b: IssueRow) => (b.closed ?? now) - (a.closed ?? now) || newest(a, b)
          : newest;
    return { id, name, done, cards: recent.sort(order), older: all.length - recent.length };
  });
  const type = boardType(filters.type);
  const fresh =
    type === "work" || type === "bug"
      ? projects
          .filter((p) => !choice.size || choice.has(p.id))
          .flatMap((p) => [...issueRows(p).values()])
          .filter((row) => row.sign === "bug" && row.item.suggestion === "open").length
      : 0;
  return {
    ...rest,
    columns,
    count: columns.reduce((sum, { cards }) => sum + cards.length, 0),
    steps: columns.reduce((sum, { cards }) => sum + cards.filter((row) => row.under).length, 0),
    fresh,
  };
}
export const olderWords = (n: number) =>
  `${n} more ${n === 1 ? "was" : "were"} done over ${doneDays} days ago`;
export const freshWords = (n: number) =>
  `${n} new ${n === 1 ? "bug isn't" : "bugs aren't"} sorted yet`;

/** Whether somebody's finished work waits for the owner's check, which no move answers. */
export const waitsForCheck = (p: Project, item: Item) =>
  item.stage === "Review" && !item.hold && waiting(item) && !isAgentTask(p, item);

type Stages = Pick<Preferences, "stages">;
const stageOf = (item: Item) => item.stageId ?? item.stage;
/** Whether the move changed the status and nothing else, so that moving it back leaves it as it was. */
function onlyStatus(was: Item, now: Item) {
  const rest = ({ stage: _s, stageId: _i, revision: _r, ...more }: Item) =>
    JSON.stringify(
      Object.entries(more)
        .filter(([, value]) => value !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  return rest(was) === rest(now);
}
/**
 * Puts an issue under another status, by the write and the rules of the status in the panel. One
 * that was moved since the owner looked stays where it is. `undo` is the status to put it back to,
 * where that leaves everything as it was.
 */
export async function moveIssue(
  sends: Sends,
  project: Project,
  id: string,
  to: Definition,
  prefs: Stages,
  { from, back = false }: { from: string; back?: boolean },
): Promise<Made & { undo?: string; check?: true }> {
  const itemIn = (p: Project) => facts(p).items.get(id);
  const nameAt = (item: Item) =>
    prefs.stages.find((one) => one.id === stageOf(item))?.name ?? item.stage;
  const done = to.semantic === "Done";
  const stands = (p: Project) => {
    const item = itemIn(p);
    return (
      !!item &&
      takenIn(item) &&
      (stageOf(item) === from || stageOf(item) === to.id) &&
      !(done && waitsForCheck(p, item))
    );
  };
  const refused = (p: Project, text: string, reason?: string): Made & { check?: true } => {
    const item = itemIn(p);
    if (item && done && waitsForCheck(p, item))
      return {
        ok: false,
        project: p,
        text: `${nameOf(p, id)} is waiting for your check.`,
        check: true,
      };
    if (item && stageOf(item) !== from)
      return {
        ok: false,
        project: p,
        text: `Somebody has moved ${nameOf(p, id)} to ${nameAt(item)} since, so it stays there.`,
      };
    return { ok: false, project: p, text: (reason && refusalText(p, id, reason)) || text };
  };
  if (!stands(project)) return refused(project, "");
  let was: Item | undefined;
  /** What this window has by now can be newer than what the owner looked at. */
  let gone = false;
  const sent = await sends.send((p) => {
    const item = itemIn(p);
    gone = !stands(p);
    if (!item || gone || stageOf(item) === to.id) return undefined;
    was = item;
    const fields = { ...fieldsOf(item), ...stageFields(prefs as Preferences, to.id) };
    return { action: { type: "edit", id, fields } };
  }, stands);
  if (!sent.ok) return refused(sent.project, sent.text, sent.reason);
  if (gone) return refused(sent.project, "");
  const { project: now } = sent;
  const item = itemIn(now);
  const undo = !back && was && item && stageOf(item) === to.id && onlyStatus(was, item);
  return {
    ok: true,
    project: now,
    text: `Moved ${nameOf(now, id)} ${back ? "back " : ""}to ${to.name}.`,
    ...(undo ? { undo: from } : {}),
  };
}

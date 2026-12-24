import type { Project } from "../contracts";
import type { Definition, Preferences } from "../contracts/preferences";
import type { Item } from "../contracts/work";
import type { Made } from "./becomes";
import { requestRowId, rowOf } from "./checks";
import { fieldsOf, refusalText } from "./control";
import { inAgentReview } from "./focus";
import { type IdeasIn, ideasId } from "./ideasColumn";
import {
  boardType,
  type Filters,
  type IssueRow,
  type IssuesInput,
  issueRows,
  type Let,
  type Listed,
  letThrough,
  noteOf,
  stageOf,
} from "./issuesPage";
import { byPriority, plannedWork, rankBy } from "./next";
import { stageFields } from "./preferences";
import { isCheck, listed, openOn, quoted, requests } from "./requests";
import { requirements } from "./requirements";
import { facts } from "./rollup";
import type { Sends } from "./sends";
import { isAgentTask, takenIn } from "./tiers";
import { nameOf } from "./triagePage";

/*
 * The board (W21, B133): a column for each status, and what it does when the owner puts a card in
 * another one. That is the write the status in the panel makes, but no check is answered by it. Pure.
 */

/** How long something that is done stays on the board. */
export const doneDays = 7;
export type BoardColumn = {
  id: string;
  name: string;
  done: boolean;
  cards: Listed[];
  /** How many belong here now, which a card that still stands where it was doesn't. */
  count: number;
  /** How many were done before that. */
  older: number;
};
export type Board = Omit<Let, "rows"> & {
  columns: BoardColumn[];
  count: number;
  steps: number;
  /** New bugs nobody has sorted yet, which have no column. The line about them is there with any. */
  fresh?: number | undefined;
};
export type BoardInput = IssuesInput & {
  now: number;
  /** Where the owner has just put a card, while Hub saves it, by the ID of its row. */
  doing: ReadonlyMap<string, string>;
};
/** What the list is narrowed down to for the bugs nobody has sorted, among what the owner looks for. */
export const freshFilters = (filters: Filters): Filters => ({
  ...filters,
  type: "bug",
  status: "triage",
});
export function issueBoard(input: BoardInput): Board {
  const { projects, stages, priorities, doing, now, shown, filters } = input;
  const { rows, ...rest } = letThrough(input, true);
  const rank = rankBy(priorities);
  // What agents take first stands first, as in the backlog.
  const next = new Map(
    byPriority(projects, rank)
      .flatMap((p) => plannedWork(p, rank, now).map((item) => issueRows(p).get(item.id)?.id))
      .map((id, at) => [id, at]),
  );
  const newest = (a: IssueRow, b: IssueRow) =>
    a.changed < b.changed ? 1 : a.changed > b.changed ? -1 : a.number - b.number;
  const since = now - doneDays * 86_400_000;
  const at = new Map<string, IssueRow[]>();
  for (const row of rows) {
    const id = doing.get(row.id) ?? stageOf(row, stages);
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
    const cards = recent.sort(order);
    return { id, name, done, cards, count: cards.length, older: all.length - cards.length };
  });
  const bugs = ["work", "bug"].includes(boardType(filters.type));
  const fresh = bugs
    ? letThrough({ ...input, shown: undefined, filters: freshFilters(filters) }).rows.length
    : 0;
  return {
    ...rest,
    columns,
    count: columns.reduce((sum, { cards }) => sum + cards.length, 0),
    steps: columns.reduce((sum, { cards }) => sum + cards.filter((row) => row.under).length, 0),
    ...(fresh ? { fresh } : {}),
  };
}
/**
 * The status a board with room for only one opens on: the first where something waits for the
 * owner, or else the first with anything in it. The ideas come after the statuses in both, since
 * work that waits holds somebody up. Undefined on an empty board. `asks` is what the sessions of
 * agents ask, by row.
 */
export const opensOn = (
  { columns }: Board,
  asks: ReadonlyMap<string, string>,
  { ideas }: Pick<IdeasIn, "ideas"> = { ideas: [] },
) =>
  columns.find(({ cards }) => cards.some((row) => noteOf(row)?.wait || asks.has(row.id)))?.id ??
  (ideas.some(({ waits }) => waits) ? ideasId : undefined) ??
  columns.find(({ cards }) => cards.length)?.id ??
  (ideas.length ? ideasId : undefined);
export const olderWords = (n: number) =>
  `${n} more ${n === 1 ? "was" : "were"} done over ${doneDays} days ago`;
export const freshWords = (n: number) =>
  n ? `${n} new ${n === 1 ? "bug isn't" : "bugs aren't"} sorted yet` : "Every new bug is sorted";

/**
 * Whether an agent's finished work waits for a check: one it asked for, whoever that is up to, or
 * else since an agent was the last to put it in Review. No move answers that, and none ends it.
 * Nobody waits on what the owner put there themselves, so that moves like anything else.
 */
export const waitsForCheck = (p: Project, item: Item) =>
  item.stage === "Review" &&
  (openOn(p, item).some(isCheck) || (facts(p).sent.has(item.id) && !isAgentTask(p, item)));
/**
 * The row of the Inbox with the check that some work waits for. Undefined for what is only in the
 * owner's list, and for what isn't in the Inbox at all, as an agent's own issue or one on hold.
 */
export function checkRow(p: Project, item: Item) {
  if (item.hold || isAgentTask(p, item)) return undefined;
  const open = openOn(p, item).filter(isCheck);
  const check = open.find((r) => r.kind === "verify") ?? open[0];
  if (check) return rowOf(p, check.id);
  return inAgentReview(item) ? requestRowId(p, item.id) : undefined;
}
/**
 * What the owner loses for good when something that is done goes back to work, as a question.
 * Undefined where moving it back again leaves everything as it was.
 */
export function reopenAsks(p: Project, id: string) {
  const close = facts(p).closed.get(id);
  if (facts(p).items.get(id)?.stage !== "Done" || !close) return undefined;
  const agent = close.actor === "Agent" ? (close.agent ?? "An agent") : undefined;
  const checked = [...requirements(p).values()].filter(
    (view) => view.checked && view.work.includes(id),
  );
  const names = checked.map(({ record }) => quoted(record.title, 60));
  const answered = [...requests(p).values()].some(
    ({ on, resolution: r }) =>
      on === id && r?.revision === close.revision && r.outcome !== "ended" && !r.by.agent,
  );
  const gone = "and that won't count any more";
  const lost = names.length
    ? `You checked ${names.length > 2 ? `${names.length} requirements` : listed(names)} with this done, ${gone}`
    : close.checked
      ? `You checked this after ${agent} closed it, ${gone}`
      : close.unchecked
        ? `${agent} closed this, and you haven't looked at it yet`
        : answered
          ? `You approved this, ${gone}`
          : agent && `${agent} finished this`;
  return lost && `${lost}. Open it again?`;
}

type Stages = Pick<Preferences, "stages">;
const statusOf = (item: Item) => item.stageId ?? item.stage;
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
/** What became of one that left the plan while the owner had it before them. */
export function leftWords(p: Project, id: string) {
  const item = facts(p).items.get(id);
  if (!item || takenIn(item)) return undefined;
  const name = nameOf(p, id);
  if (item.suggestion === "open") return `${name} isn't sorted yet, so it can't be moved.`;
  if (item.suggestion === "parked") return `${name} was kept for later a moment ago.`;
  if (item.into?.type === "item")
    return `${name} was merged into ${nameOf(p, item.into.id)} a moment ago.`;
  return item.into
    ? `${name} became a requirement a moment ago.`
    : `It was just decided that ${name} won't be done.`;
}
export type Moved = Made & {
  /** The status to put it back to, where that leaves everything as it was. */
  undo?: string;
  /** It waits for a check, which has to be opened instead. */
  check?: true;
  /** What the owner has to say yes to first. */
  asks?: string;
};
/**
 * Puts an issue under another status, by the write and the rules of the status in the panel. One
 * that was moved since the owner looked stays where it is. `sure` is the question they said yes to.
 */
export async function moveIssue(
  sends: Sends,
  project: Project,
  id: string,
  to: Definition,
  prefs: Stages,
  { from, back = false, sure }: { from: string; back?: boolean; sure?: string | undefined },
): Promise<Moved> {
  const itemIn = (p: Project) => facts(p).items.get(id);
  const nameAt = (item: Item) =>
    prefs.stages.find((one) => one.id === statusOf(item))?.name ?? item.stage;
  const checks = (p: Project, item: Item) => to.semantic !== "Review" && waitsForCheck(p, item);
  const asks = (p: Project) => (to.semantic === "Done" ? undefined : reopenAsks(p, id));
  const stands = (p: Project) => {
    const item = itemIn(p);
    if (!item || !takenIn(item)) return false;
    // It is there already, whoever put it there.
    if (statusOf(item) === to.id) return true;
    return statusOf(item) === from && !checks(p, item) && asks(p) === sure;
  };
  const refused = (p: Project, text: string, reason?: string): Moved => {
    const item = itemIn(p);
    const no = (text: string) => ({ ok: false as const, project: p, text });
    const name = nameOf(p, id);
    const left = leftWords(p, id);
    if (left) return no(left);
    if (item && checks(p, item))
      return {
        ...no(`${name} is waiting for a check, so it stays in ${nameAt(item)}.`),
        ...(back ? {} : { check: true }),
      };
    if (item && statusOf(item) !== from)
      return no(`Somebody has moved ${name} to ${nameAt(item)} since, so it stays there.`);
    const question = asks(p);
    if (question && question !== sure) return { ...no(question), asks: question };
    const why = reason && refusalText(p, id, reason);
    return no(why || text || `${name} has changed, so Hub didn't move it.`);
  };
  if (!stands(project)) return refused(project, "");
  let was: Item | undefined;
  /** What this window has by now can be newer than what the owner looked at. */
  let gone = false;
  const sent = await sends.send((p) => {
    const item = itemIn(p);
    gone = !stands(p);
    if (!item || gone || statusOf(item) === to.id) return undefined;
    was = item;
    const fields = { ...fieldsOf(item), ...stageFields(prefs as Preferences, to.id) };
    return { action: { type: "edit", id, fields } };
  }, stands);
  if (!sent.ok) return refused(sent.project, sent.text, sent.reason);
  if (gone) return refused(sent.project, "");
  const { project: now } = sent;
  const item = itemIn(now);
  const undo = !back && !sure && was && item && statusOf(item) === to.id && onlyStatus(was, item);
  return {
    ok: true,
    project: now,
    text: `Moved ${nameOf(now, id)} ${back ? "back " : ""}to ${to.name}.`,
    ...(undo ? { undo: from } : {}),
  };
}

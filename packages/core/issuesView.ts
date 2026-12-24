import type { Preferences } from "../contracts/preferences";
import { type Backlog, type BacklogInput, backlogOf } from "./backlog";
import { nothingLeft } from "./choice";
import type { SessionHold } from "./harness";
import { type Board, type BoardInput, issueBoard } from "./issuesBoard";
import {
  type Filters,
  type IssueList,
  type IssueRow,
  issueList,
  type Listed,
  noteOf,
  type Sort,
  settled,
  whoWords,
} from "./issuesPage";
import { pictureId } from "./picture";
import { ownerWrote, sameChoice } from "./pictureView";

/*
 * What the owner sees of the list, the board or the backlog (B133). While they are in the page it is
 * drawn from one state of everything, so that nothing in it moves. This says when a newer one takes
 * its place at once, and whether that would look any different. Pure.
 */
export type IssuesTab = "list" | "board" | "backlog";
export type IssuesFrom = Omit<BoardInput, "stages" | "priorities"> &
  Pick<BacklogInput, "most"> & {
    tab: IssuesTab;
    sort: Sort;
    /** Orders of the backlog that Hub is still saving, by project. */
    placing: ReadonlyMap<string, readonly string[]>;
    prefs: Pick<Preferences, "stages" | "priorities" | "statuses">;
    /** What an agent's session asks of the owner about an issue, by row. */
    asks: ReadonlyMap<string, string>;
  };
export type IssuesView =
  | { tab: "list"; list: IssueList }
  | { tab: "board"; board: Board }
  | { tab: "backlog"; backlog: Backlog };

/** What the linked sessions wait for the owner with, by the row each belongs to (B29). */
export const asksOf = (holds: ReadonlyMap<string, readonly SessionHold[]>) =>
  [...holds].flatMap(([project, sessions]) =>
    sessions.flatMap(({ needsYou, itemId, text }): [string, string][] =>
      needsYou && itemId ? [[pictureId({ id: project }, itemId), text]] : [],
    ),
  );

export function issuesView(from: IssuesFrom): IssuesView {
  const { tab, prefs, placing, sort } = from;
  if (tab === "backlog") return { tab, backlog: backlogOf({ ...from, ...prefs, doing: placing }) };
  if (tab === "board") return { tab, board: issueBoard({ ...from, ...prefs }) };
  return { tab, list: issueList({ ...from, ...prefs }, sort) };
}
export const leftOf = (view: IssuesView) =>
  view.tab === "list"
    ? view.list.left
    : view.tab === "board"
      ? view.board.left
      : { ...nothingLeft, others: view.backlog.others };

export const sameFilters = (a: Filters, b: Filters) =>
  a.type === b.type && a.status === b.status && a.who === b.who && a.words === b.words;
/** Whether both are what the owner asked to see in the same way: the same view, filters and order. */
export const sameAsk = (a: IssuesFrom, b: IssuesFrom) =>
  a.tab === b.tab &&
  sameFilters(a.filters, b.filters) &&
  a.sort.by === b.sort.by &&
  a.sort.down === b.sort.down &&
  a.steps === b.steps &&
  a.shown === b.shown &&
  a.most === b.most &&
  sameChoice(a.choice, b.choice);
/** Settings are read anew whenever an agent writes, so what they say counts. */
const samePrefs = (a: IssuesFrom["prefs"], b: IssuesFrom["prefs"]) => {
  const said = ({ stages, priorities, statuses }: IssuesFrom["prefs"]) =>
    JSON.stringify([stages, priorities, statuses]);
  return a === b || said(a) === said(b);
};
/** Whether what is new shows at once, also while the owner reads. What an agent did waits. */
export const issuesAtOnce = (had: IssuesFrom, now: IssuesFrom) =>
  !sameAsk(had, now) ||
  had.doing !== now.doing ||
  had.placing !== now.placing ||
  !samePrefs(had.prefs, now.prefs) ||
  ownerWrote(had.projects, now.projects);

export type Drawn = {
  from: IssuesFrom;
  view: IssuesView;
  /** The rows of the list, in the order the owner has before them. */
  rows: readonly Listed[];
  /** Something else would show if the list was sorted anew. */
  more: boolean;
};
/**
 * The list as it is drawn next. While the owner reads, what they did themselves is in there and
 * every row keeps its place. It is sorted anew once they leave, ask for something else or say so.
 */
export function drawnNext(
  had: Drawn | undefined,
  now: Pick<Drawn, "from" | "view">,
  { reads, anew }: { reads: boolean; anew: boolean },
): Drawn {
  const { from, view } = now;
  const fresh = view.tab === "list" ? view.list.rows : [];
  if (!had || anew || !reads || view.tab !== "list" || !sameAsk(had.from, from))
    return { from, view, rows: fresh, more: false };
  if (had.from === from) return had;
  return { from, view, ...settled(had.rows, fresh, from.projects) };
}

const rowSeen = (row: IssueRow) => [
  row.id,
  row.key,
  row.item.title,
  row.sign,
  row.kind,
  row.away ?? row.stage,
  row.priority,
  whoWords(row.who),
  noteOf(row)?.text,
  row.inText,
  row.item.due,
];
/** All that can be seen of a view, so that two that look the same are the same text. */
export function seenOfIssues(
  view: IssuesView,
  {
    rows,
    words,
    asks,
  }: {
    rows: number;
    words?: (row: IssueRow) => string | undefined;
    asks?: IssuesFrom["asks"];
  },
) {
  const seen = (row: IssueRow) => [...rowSeen(row), asks?.get(row.id)];
  const { others, none } = leftOf(view);
  if (view.tab === "list") {
    const { list } = view;
    const shown = list.rows.slice(0, rows);
    return JSON.stringify([
      [others, none, list.count, list.steps, list.asked?.text, list.hidden?.text],
      shown.map((row) => [...seen(row), row.changed]),
    ]);
  }
  if (view.tab === "board")
    return JSON.stringify([
      [others, none, view.board.fresh, view.board.asked?.text, view.board.hidden?.text],
      view.board.columns.map(({ id, cards, older }) => [
        id,
        older,
        cards.length,
        cards.slice(0, rows).map(seen),
      ]),
    ]);
  return JSON.stringify([
    others,
    view.backlog.groups.map((group) => [
      ...[group.project.id, group.project.title, group.still, group.ids.length],
      group.rows.map((row) => [...rowSeen(row), words?.(row)]),
      group.later.map(rowSeen),
    ]),
  ]);
}

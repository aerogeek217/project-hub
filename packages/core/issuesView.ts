import { type Definition, display, type Preferences } from "../contracts/preferences";
import { type Backlog, type BacklogGroup, type BacklogInput, backlogOf } from "./backlog";
import { nothingLeft } from "./choice";
import type { SessionHold } from "./harness";
import { type IdeasIn, type IdeasInput, ideasIn, ideasNow, placesOfIdeas } from "./ideasColumn";
import { type Board, type BoardInput, issueBoard } from "./issuesBoard";
import {
  asNow,
  type Filters,
  type IssueList,
  issueList,
  type Let,
  type Listed,
  newestOf,
  type Sort,
  settled,
  stageOf,
} from "./issuesPage";
import { heldByEpic } from "./later";
import { namesOf } from "./names";
import { pictureId } from "./picture";
import { ownerNoted, ownerWrote, sameChoice } from "./pictureView";
import { facts } from "./rollup";

/*
 * What the owner sees of the list, the board or the backlog (B133). What a row or a card says is
 * always so now. While they are in the page each keeps its place, so that nothing moves under their
 * hands (B141). This says where everything stands, and when it is put in its place anew. Pure.
 */
export type IssuesTab = "list" | "board" | "backlog";
export type IssuesFrom = Omit<BoardInput, "stages" | "priorities"> &
  Pick<BacklogInput, "most"> & {
    tab: IssuesTab;
    sort: Sort;
    /** Orders of the backlog that Hub is still saving, by project. */
    placing: ReadonlyMap<string, readonly string[]>;
    prefs: Pick<Preferences, "stages" | "priorities" | "statuses"> &
      Partial<Pick<Preferences, "lanes" | "kinds">>;
    /** What an agent's session asks of the owner about an issue, by row. */
    asks: ReadonlyMap<string, string>;
    /** What the column of ideas is drawn from, which only the board has. */
    ideas?: IdeasInput | undefined;
  };
export type IssuesView =
  | { tab: "list"; list: IssueList }
  | { tab: "board"; board: Board; ideas?: IdeasIn }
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
  if (tab === "board") {
    const { ideas, projects, choice, filters } = from;
    const board = issueBoard({ ...from, ...prefs });
    if (!ideas) return { tab, board };
    return {
      tab,
      board,
      ideas: ideasIn({ projects, choice, words: filters.words, now: from.now }, ideas),
    };
  }
  return { tab, list: issueList({ ...from, ...prefs }, sort) };
}
export function leftOf(view: IssuesView) {
  if (view.tab === "list") return view.list.left;
  if (view.tab === "backlog") return { ...nothingLeft, others: view.backlog.others };
  const { left } = view.board;
  const { others, none } = view.ideas?.left ?? nothingLeft;
  return { others: left.others + others, none: left.none + none };
}

export const sameFilters = (a: Filters, b: Filters) =>
  a.type === b.type &&
  a.status === b.status &&
  a.who === b.who &&
  a.epic === b.epic &&
  a.words === b.words;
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
  const said = ({ stages, priorities, statuses, lanes, kinds }: IssuesFrom["prefs"]) =>
    JSON.stringify([stages, priorities, statuses, lanes, kinds]);
  return a === b || said(a) === said(b);
};
/** Whether everything is put in its place at once, also while the owner reads. For an agent it waits. */
export const issuesAtOnce = (had: IssuesFrom, now: IssuesFrom) =>
  !sameAsk(had, now) ||
  had.doing !== now.doing ||
  had.placing !== now.placing ||
  had.ideas?.making !== now.ideas?.making ||
  had.ideas?.kept !== now.ideas?.kept ||
  ownerNoted(had.ideas?.entries, now.ideas?.entries) ||
  !samePrefs(had.prefs, now.prefs) ||
  ownerWrote(had.projects, now.projects);

/** Where something stands by now, in a few words, when that isn't where its row or card is. */
const movedTo = (row: Listed, stages: readonly Definition[]) =>
  row.away ?? `Moved to ${display([...stages], stageOf(row, stages))}`;
/** The same for one that isn't in the backlog any more. */
const leftFor = (row: Listed, { prefs, now }: Pick<IssuesFrom, "prefs" | "now">) => {
  if (row.away || row.item.stage !== "To do") return movedTo(row, prefs.stages);
  const { project: p, item } = row;
  return heldByEpic(p, item, facts(p).items, { now })
    ? `Its epic is under ${namesOf(prefs).Later} now`
    : undefined;
};
const says = (row: Listed, moved: string | undefined): Listed =>
  moved && !row.gone ? { ...row, moved } : row;

/**
 * The lines above the rows. They come and go with the rows, since they move them, and what one says
 * is so now.
 */
function linesNow(
  had: Partial<Let>,
  now: Partial<Let>,
  words: string,
): Pick<Let, "asked" | "hidden"> {
  const { asked, hidden } = had;
  const key = asked?.row?.key ?? words.trim().toUpperCase();
  return {
    ...(asked ? { asked: now.asked ?? { text: `${key} fits your filters now.` } } : {}),
    ...(hidden
      ? { hidden: now.hidden ?? { text: "The filters leave out nothing more.", one: false } }
      : {}),
  };
}
/** Everything where it stood, and each row, card, line and count as it is now (B141). */
export function liveView(
  had: IssuesView,
  { from, view }: Pick<Drawn, "from" | "view">,
): IssuesView {
  const { stages } = from.prefs;
  const newest = newestOf(from.projects);
  const { words } = from.filters;
  if (had.tab === "list" && view.tab === "list") {
    const { asked: _a, hidden: _h, ...list } = view.list;
    const fresh = new Map(list.rows.map((row) => [row.id, row]));
    const rows = had.list.rows.map((row) => asNow(row, newest, fresh));
    return { tab: "list", list: { ...list, ...linesNow(had.list, view.list, words), rows } };
  }
  if (had.tab === "board" && view.tab === "board") {
    const { asked: _a, hidden: _h, ...board } = view.board;
    const is = new Map(board.columns.map((column) => [column.id, column]));
    const fresh = new Map(board.columns.flatMap(({ cards }) => cards).map((row) => [row.id, row]));
    const columns = had.board.columns.map(({ cards, ...column }) => ({
      ...(is.get(column.id) ?? column),
      cards: cards.map((card) => {
        const row = asNow(card, newest, fresh);
        const stays = !row.away && stageOf(row, stages) === column.id;
        return says(row, stays ? undefined : movedTo(row, stages));
      }),
    }));
    const bugs = had.board.fresh === undefined ? undefined : (board.fresh ?? 0);
    // The page of ideas says what became of one with no project. Here it isn't waiting any more.
    const by = { lanes: from.ideas?.lanes ?? [], ended: () => true };
    return {
      tab: "board",
      ...(had.ideas && view.ideas ? { ideas: ideasNow(had.ideas, view.ideas, newest, by) } : {}),
      board: { ...board, ...linesNow(had.board, view.board, words), columns, fresh: bugs },
    };
  }
  if (had.tab === "backlog" && view.tab === "backlog") {
    const is = new Map(view.backlog.groups.map((group) => [group.project.id, group]));
    const groups = had.backlog.groups.map((group): BacklogGroup => {
      const now = is.get(group.project.id);
      const next = new Set(now?.ids);
      const later = new Map(now?.later.map((row) => [row.item.id, row]));
      return {
        ...group,
        project: newest.get(group.project.id) ?? group.project,
        count: next.size,
        now: group.ids.filter((id) => next.has(id)),
        rows: group.rows.map((had) => {
          const row = asNow(had, newest);
          return says(row, next.has(row.item.id) ? undefined : leftFor(row, from));
        }),
        later: group.later.map((had) => {
          const still = later.get(had.item.id);
          if (still) return still;
          const row = asNow(had, newest);
          const there = next.has(row.item.id);
          return {
            ...says(row, there ? "In the backlog now" : leftFor(row, from)),
            epic: had.epic,
          };
        }),
        ...(group.still ? { still: now?.still ?? "Agents take work from here again." } : {}),
      };
    });
    return {
      tab: "backlog",
      backlog: { ...view.backlog, fromLater: had.backlog.fromLater, groups },
    };
  }
  return view;
}

export type Drawn = {
  from: IssuesFrom;
  view: IssuesView;
  /** The rows of the list, in the order the owner has before them. */
  rows: readonly Listed[];
  /** Something else would show if the list was sorted anew. */
  more: boolean;
  /** How often everything was put in its place anew. */
  turn: number;
};
/**
 * What is drawn next. What each row says is always so now. While the owner reads, every one keeps
 * its place: what they did themselves is in there, and what an agent did waits when it would move
 * something (`held` is the state all of it was put in its place by). It is put in its place anew
 * once they leave, ask for something else or say so.
 */
export function drawnNext(
  had: Drawn | undefined,
  held: Pick<Drawn, "from" | "view">,
  now: Pick<Drawn, "from" | "view">,
  { reads, anew }: { reads: boolean; anew: boolean },
): Drawn {
  const { from, view } = now;
  const turn = had?.turn ?? 0;
  const waits = held.from !== from;
  const list = view.tab === "list" ? view.list.rows : [];
  if (!had || anew || !reads || !sameAsk(had.from, from))
    return { from, view, rows: list, more: false, turn: turn + 1 };
  if (had.from === from) return had;
  const drawn = waits ? liveView(held.view, now) : view;
  if (view.tab !== "list") return { from, view: drawn, rows: [], more: false, turn };
  if (!waits) return { from, view, turn, ...settled(had.rows, list, from.projects) };
  const newest = newestOf(from.projects);
  const fresh = new Map(list.map((row) => [row.id, row]));
  const rows = had.rows.map((row) => asNow(row, newest, fresh));
  return { from, view: drawn, rows, more: had.more, turn };
}

const ids = (rows: readonly Listed[], most: number) => [
  rows.slice(0, most).map(({ id }) => id),
  rows.length > most,
];
/**
 * What moves something when it changes: which rows there are, where they stand, and the lines above
 * them. `most` is how many are drawn, and `theirs` whether the ideas of agents show. What a row says
 * isn't in it, since that is always so now.
 */
export function placesOfIssues(view: IssuesView, most: number, theirs = false) {
  if (view.tab === "backlog")
    return JSON.stringify(
      view.backlog.groups.map(({ project, still, ids: all, rows, later }) => [
        ...[project.id, !!still, all.length > rows.length],
        ...[ids(rows, rows.length), ids(later, later.length)],
      ]),
    );
  const { asked, hidden } = view.tab === "list" ? view.list : view.board;
  return JSON.stringify([
    ...[!!asked, !!hidden],
    view.tab === "list"
      ? ids(view.list.rows, most)
      : [
          !!view.board.fresh,
          view.board.columns.map(({ id, cards }) => [id, ...ids(cards, most)]),
          view.ideas && placesOfIdeas(view.ideas, theirs),
        ],
  ]);
}

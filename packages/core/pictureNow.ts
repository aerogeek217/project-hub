import type { Project } from "../contracts";
import { display } from "../contracts/preferences";
import type { Item } from "../contracts/work";
import { goneWords, issueRows } from "./issuesPage";
import type { AskedRow, Card, IdeaCard, LooseRow } from "./picture";
import { columnsOf } from "./picture";
import type { PictureFolds, PictureFrom, PictureView } from "./pictureView";
import { requirementKey, requirements } from "./requirements";
import { takenIn } from "./tiers";
import { workspace } from "./work";

/*
 * The big picture while the owner is in it (B141, W21): every card, idea and row stands where it
 * was, and says what is so now. One that belongs elsewhere by now says where. Pure.
 */

/** How something stands that isn't what its place says any more. */
export type Stands = {
  /** There is nothing left to open. */
  gone?: true;
  /** Where it is by now, or what became of it. */
  moved?: string;
};
export type EpicIssue = { item: Item } & Stands;
export type CardNow = Card &
  Stands & {
    /** The lane it is in, which can be another than that of the column it stands in. */
    lane?: string;
    /** Its issues in the order they stood. */
    rows?: EpicIssue[];
  };
type Now<Row> = Row & Stands;
export type PictureNow = Omit<
  PictureView,
  "cards" | "over" | "ideas" | "theirs" | "loose" | "without"
> & {
  cards: CardNow[];
  over: CardNow[];
  ideas: Now<IdeaCard>[];
  theirs: Now<IdeaCard>[];
  loose: Now<LooseRow>[];
  without: Now<AskedRow>[];
};
/** How many of each there are now, whatever still stands there. */
export type PictureCounts = {
  columns: ReadonlyMap<string, number>;
  cards: number;
  ideas: number;
} & Record<"over" | "loose" | "without" | "ended", number>;

export const countsOf = (view: PictureView, theirs: boolean): PictureCounts => {
  const columns = new Map<string, number>();
  for (const { column } of view.cards) columns.set(column, (columns.get(column) ?? 0) + 1);
  return {
    columns,
    cards: view.cards.length,
    ideas: view.ideas.length + (theirs ? view.theirs.length : 0),
    over: view.over.length,
    loose: view.loose.length,
    without: view.without.length,
    ended: view.ended.length,
  };
};

const byId = <Row extends { id: string }>(...lists: (readonly Row[])[]) =>
  new Map(lists.flat().map((row) => [row.id, row]));

export function pictureNow(
  had: PictureView,
  view: PictureView,
  { projects, lanes }: Pick<PictureFrom, "projects" | "lanes">,
): PictureNow {
  if (had === view) return view;
  const newest = new Map(projects.map((p) => [p.id, p]));
  const at = (p: Project, id: string) => {
    const project = newest.get(p.id);
    const item = project && workspace(project).items.get(id);
    return project && item && { project, item };
  };
  const lane = (id: string) => display([...lanes], id);
  const gone = <Row extends object>(row: Row, moved = goneWords) => ({
    ...row,
    gone: true as const,
    moved,
  });
  const put = <Row extends object>(row: Row, moved: string | undefined) =>
    moved ? { ...row, moved } : row;

  const cards = byId(view.cards);
  const over = byId(view.over);
  const card = (was: Card): CardNow => {
    const is = cards.get(was.id) ?? over.get(was.id);
    const now = at(was.project, was.item.id);
    if (!now) return gone(was);
    const epic = is ?? { ...was, ...now, title: now.item.title };
    const issues = new Map(epic.issues.map((item) => [item.id, item]));
    const rows = was.issues.map((item): EpicIssue => {
      const same = issues.get(item.id);
      if (same) return { item: same };
      const other = at(now.project, item.id);
      return other ? { item: other.item, moved: "Not in this epic any more" } : gone({ item });
    });
    return { ...epic, column: was.column, lane: epic.column, rows };
  };
  const inLane = (was: Card): CardNow => {
    const is = card(was);
    if (is.gone) return is;
    if (over.has(was.id)) return put(is, "Done now");
    if (!cards.has(was.id))
      return put(is, issueRows(is.project).get(is.item.id)?.away ?? "Not an epic any more");
    return put(is, is.lane === was.column ? undefined : `Under ${lane(is.lane ?? "")} now`);
  };

  const ideas = byId(view.ideas, view.theirs);
  const ended = byId(view.ended);
  const idea = (was: IdeaCard): Now<IdeaCard> => {
    const is = ideas.get(was.id);
    if (is) return is;
    const left = "This idea isn't in Hub any more";
    // One without a project is told below, with what became of it.
    if (!was.project || !was.item)
      return ended.has(was.of) ? put(was, "Not waiting here any more") : gone(was, left);
    const now = at(was.project, was.of);
    if (!now) return gone(was, left);
    const { item, project } = now;
    const { waits: _waits, theirs: _theirs, ...stays } = was;
    const became =
      issueRows(project).get(item.id)?.away ??
      (takenIn(item)
        ? item.kind === "Epic"
          ? `An epic under ${lane(item.lane)} now`
          : "An issue now"
        : "Not an idea any more");
    return { ...stays, project, item, title: item.title, moved: became };
  };

  const loose = byId(view.loose);
  const issue = (was: LooseRow): Now<LooseRow> => {
    const is = loose.get(was.id);
    if (is) return is;
    const now = at(was.project, was.item.id);
    if (!now) return gone(was);
    const inEpic = view.cards.some(
      (one) => one.project.id === was.project.id && one.issues.some((i) => i.id === was.item.id),
    );
    const away = issueRows(now.project).get(was.item.id)?.away;
    const row = { ...was, ...now, title: now.item.title, waits: 0 };
    // How it stands is said beside it already, also that it is done.
    return put(row, inEpic ? "In an epic now" : away);
  };

  const without = byId(view.without);
  const asked = (was: AskedRow): Now<AskedRow> => {
    const is = without.get(was.id);
    if (is) return is;
    const project = newest.get(was.project.id);
    const now = project && requirements(project).get(was.view.record.id);
    if (!now) return gone(was, "This requirement isn't in Hub any more");
    const { title, capability, state } = now.record;
    const row = { ...was, project, view: now, key: requirementKey(project, now), title };
    return put(
      { ...row, waits: 0 },
      state === "accepted" && capability ? "Has an epic now" : "Not one you agreed to any more",
    );
  };
  const last = byId(view.ended);
  return {
    ...view,
    // What is above the columns comes and goes with everything else, since it moves them.
    left: had.left === undefined ? undefined : (view.left ?? had.left),
    sorted: had.sorted && (view.sorted ?? had.sorted),
    several: had.several,
    cards: had.cards.map(inLane),
    over: had.over.map((was) => {
      const is = card(was);
      const open = !is.gone && !over.has(was.id);
      return open ? put(is, `Open again, under ${lane(is.lane ?? "")}`) : is;
    }),
    ideas: had.ideas.map(idea),
    theirs: had.theirs.map(idea),
    loose: had.loose.map(issue),
    without: had.without.map(asked),
    ended: had.ended.map((was) => last.get(was.id) ?? was),
  };
}

/** The name of the cards of a column, among the lists that are drawn in parts. */
export const laneList = (column: string) => `lane:${column}`;
/**
 * What moves something when it changes: which cards and rows there are, as they are folded, and
 * where they stand. What any of them says isn't in it, since that is always so now.
 */
export function placesOfPicture(
  view: PictureView,
  { cards, lists, most, theirs, told }: PictureFolds,
  { lanes }: Pick<PictureFrom, "lanes">,
) {
  const ids = (rows: readonly { id: string }[]) => rows.map(({ id }) => id);
  const first = (rows: readonly { id: string }[], shows: number) => [
    ...[rows.length > 0, rows.length > shows],
    ids(rows.slice(0, shows)),
  ];
  const list = (name: string, rows: readonly { id: string }[]) => first(rows, lists.get(name) ?? 0);
  const ideas = theirs ? [...view.ideas, ...view.theirs] : view.ideas;
  return JSON.stringify([
    ...[view.left !== undefined, !told && !!view.sorted, view.several],
    columnsOf(view.cards, lanes).map(({ id, cards: all }) => {
      const shows = most(laneList(id), all);
      const open = all.slice(0, shows).filter((card) => cards.has(card.id));
      return [id, first(all, shows), open.map((card) => ids(card.issues))];
    }),
    first(ideas, most("ideas", ideas)),
    view.theirs.length > 0,
    list("over", view.over),
    list("without", view.without),
    list("ended", view.ended),
    list("loose", view.loose),
  ]);
}

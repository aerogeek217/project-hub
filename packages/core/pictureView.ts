import type { Project } from "../contracts";
import { type Definition, display } from "../contracts/preferences";
import type { Item } from "../contracts/work";
import type { Choice } from "./choice";
import { becameWords, sortedWords } from "./ideaPage";
import { ideaList } from "./ideas";
import {
  ahead,
  columnsOf,
  type Doing,
  goalOf,
  ideaWords,
  leftOutHere,
  type PictureInput,
  pictureOf,
  plannedLater,
  sizeWords,
  theirsWords,
} from "./picture";
import { stageText } from "./project";
import { workspace } from "./work";

/*
 * What the owner sees of the big picture (B132). While they are in the page it is drawn from one
 * state of everything, so that nothing in it moves, and this says when a newer one takes its place
 * at once, and whether that would look any different. Pure.
 */

/** Everything the page is drawn from. */
export type PictureFrom = Omit<PictureInput, "lanes"> & {
  lanes: Definition[];
  choice: Choice;
  /** What the owner has just done, by `pictureId`, while Hub saves it. */
  doing: ReadonlyMap<string, Doing>;
};
/** What the owner has folded open, by card and by list, and how many rows of a list show. */
export type PictureFolds = {
  cards: ReadonlySet<string>;
  lists: ReadonlyMap<string, number>;
  /** The ideas of agents that nobody has put to them. */
  theirs: boolean;
  /** They closed what Hub says about sorting Later. */
  told: boolean;
};

/** What is drawn from it. */
export function pictureView(from: PictureFrom) {
  const { projects, choice, entries, doing, lanes, ...rows } = from;
  const chosen = projects.filter((p) => !choice.size || choice.has(p.id));
  const [one, ...others] = chosen;
  const goal = one && !others.length ? goalOf(one) : undefined;
  const alone = goal
    ? `What it's for: ${goal}`
    : "Nothing here yet about what this project is for. You can write that in its Details.";
  const picture = pictureOf({
    ...rows,
    lanes,
    projects: chosen,
    entries: choice.size ? undefined : entries,
  });
  const rest = projects.filter((p) => !choice.has(p.id));
  const later = chosen.reduce((sum, p) => sum + plannedLater(p), 0);
  return {
    ...ahead(picture, doing),
    projects: chosen,
    several: chosen.length > 1,
    hint:
      one && !others.length
        ? alone
        : "What each project is heading for. Pick one at the top to see it alone.",
    left: choice.size
      ? leftOutHere(pictureOf({ ...rows, lanes, projects: rest, entries }))
      : undefined,
    /** What became of the ideas that were in no project. */
    ended: choice.size || !entries ? [] : ideaList([], entries).ended,
    sorted: sortedWords(chosen, later, display(lanes, "Later")),
  };
}
export type PictureView = ReturnType<typeof pictureView>;

/** Whether the owner wrote to one of these projects since, in this window or another. */
export function ownerWrote(had: readonly Project[], now: readonly Project[]) {
  const before = new Map(had.map((p) => [p.id, p]));
  return now.some((p) => {
    const was = before.get(p.id);
    if (!was || was.revision >= p.revision) return false;
    return p.history.some((e) => e.revision > was.revision && e.actor === "Owner");
  });
}
/** Whether both choose the same projects. The set is made anew whenever a project changes. */
export const sameChoice = (a: Choice, b: Choice) =>
  a.size === b.size && [...a].every((id) => b.has(id));

/**
 * Whether what is new shows at once, also while the owner reads: they did it themselves, in this
 * window or another, or they chose other projects. What an agent did waits.
 */
export function showsAtOnce(had: PictureFrom, now: PictureFrom) {
  if (!sameChoice(had.choice, now.choice)) return true;
  if (had.doing !== now.doing || !had.entries !== !now.entries) return true;
  if (ownerWrote(had.projects, now.projects)) return true;
  const read = new Set(had.entries?.map(({ requestId }) => requestId));
  return !!now.entries?.some((e) => e.by?.actor === "Owner" && !read.has(e.requestId));
}

const itemSeen = (p: Project, item: Item) => [
  item.id,
  item.title,
  stageText(item, workspace(p).items),
];
/** All that can be seen of a view, folded as it is, so that two that look the same are the same text. */
export function seenOf(
  view: PictureView,
  { cards, lists, theirs, told }: PictureFolds,
  { lanes, projects }: Pick<PictureFrom, "lanes" | "projects">,
) {
  const { several } = view;
  const shown = theirs ? [...view.ideas, ...view.theirs] : view.ideas;
  const list = <Row>(name: string, rows: readonly Row[], seen: (row: Row) => unknown) => [
    rows.length,
    rows.slice(0, lists.get(name) ?? 0).map(seen),
  ];
  const whose = (p: Project | undefined) => several && p?.title;
  return JSON.stringify([
    view.hint,
    view.left,
    sizeWords({ cards: view.cards, ideas: shown }),
    !told && view.sorted,
    columnsOf(view.cards, lanes).map((column) => [
      column.name,
      column.cards.map((card) => [
        ...[card.id, card.key, card.title, whose(card.project), card.part, card.met],
        ...[card.done, card.issues.length, card.waits, card.agents],
        cards.has(card.id) && card.issues.map((i) => itemSeen(card.project, i)),
      ]),
    ]),
    shown.map((one) => [one.id, one.title, ideaWords(one), one.waits, whose(one.project)]),
    theirsWords(view.theirs),
    list("over", view.over, (row) => [itemSeen(row.project, row.item), whose(row.project)]),
    list("without", view.without, (row) => [row.id, row.title, row.met, whose(row.project)]),
    list("ended", view.ended, (row) => [row.id, row.title, becameWords(row.ended, projects).short]),
    list("loose", view.loose, (row) => [itemSeen(row.project, row.item), whose(row.project)]),
  ]);
}

import type { Project } from "../contracts";
import { type Definition, display } from "../contracts/preferences";
import type { Choice } from "./choice";
import { sortedWords } from "./ideaPage";
import { ideaList } from "./ideas";
import {
  ahead,
  type Doing,
  goalOf,
  leftOutHere,
  type PictureInput,
  pictureOf,
  plannedLater,
} from "./picture";

/*
 * What the owner sees of the big picture (B132), and when all of it is put in its place anew. While
 * they are in the page everything stands where it was (`pictureNow.ts`). Pure.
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
  /** How many cards of a column, or how many ideas, are drawn at first. */
  most: (list: string, cards: readonly { id: string }[]) => number;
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
/** The same for the ideas that belong to no project. */
export function ownerNoted(had: PictureFrom["entries"], now: PictureFrom["entries"]) {
  if (had === now) return false;
  const read = new Set(had?.map(({ requestId }) => requestId));
  return !!now?.some((e) => e.by?.actor === "Owner" && !read.has(e.requestId));
}
/** Whether both choose the same projects. The set is made anew whenever a project changes. */
export const sameChoice = (a: Choice, b: Choice) =>
  a.size === b.size && [...a].every((id) => b.has(id));

/**
 * Whether everything is put in its place at once, also while the owner reads: they did something
 * themselves, in this window or another, or they chose other projects. For an agent it waits.
 */
export function showsAtOnce(had: PictureFrom, now: PictureFrom) {
  if (!sameChoice(had.choice, now.choice)) return true;
  if (had.doing !== now.doing || !had.entries !== !now.entries) return true;
  return ownerWrote(had.projects, now.projects) || ownerNoted(had.entries, now.entries);
}

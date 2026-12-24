import type { Project } from "../contracts";
import { type Definition, display } from "../contracts/preferences";
import type { Choice } from "./choice";
import { sortedWords } from "./ideaPage";
import { ideaList } from "./ideas";
import {
  ahead,
  type Doing,
  leftOutHere,
  type PictureInput,
  pictureOf,
  plannedLater,
} from "./picture";

/*
 * What the owner sees of the epics (B132), and when all of it is put in its place anew. While
 * they are in the page everything stands where it was (`pictureNow.ts`). Pure.
 */

/** Everything the page is drawn from. */
export type PictureFrom = Omit<PictureInput, "lanes"> & {
  lanes: Definition[];
  stages: Definition[];
  choice: Choice;
  /** What the owner has just done, by `pictureId`, while Hub saves it. */
  doing: ReadonlyMap<string, Doing>;
};
/** What the owner has folded open by list, and how many rows of it show. */
export type PictureFolds = {
  lists: ReadonlyMap<string, number>;
  /** How many cards of a column, or how many ideas, are drawn at first. */
  most: (list: string, cards: readonly { id: string; closed?: number }[]) => number;
  /** The ideas of agents that nobody has put to them. */
  theirs: boolean;
  /** They closed what Hub says about sorting Later. */
  told: boolean;
};

/** What is drawn from it. */
export function pictureView(from: PictureFrom) {
  const { projects, choice, entries, doing, lanes, stages: _stages, ...rows } = from;
  const chosen = projects.filter((p) => !choice.size || choice.has(p.id));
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
 * Whether everything is put in its place at once, also while the owner reads: they did something
 * themselves, in this window or another, or they chose other projects. For an agent it waits.
 */
export function showsAtOnce(had: PictureFrom, now: PictureFrom) {
  if (!sameChoice(had.choice, now.choice)) return true;
  if (had.doing !== now.doing || !had.entries !== !now.entries) return true;
  if (ownerWrote(had.projects, now.projects)) return true;
  const read = new Set(had.entries?.map(({ requestId }) => requestId));
  return !!now.entries?.some((e) => e.by?.actor === "Owner" && !read.has(e.requestId));
}

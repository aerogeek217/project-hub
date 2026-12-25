import type { Project } from "../contracts";
import { type Definition, display } from "../contracts/preferences";
import { type Choice, chosenOnly, type LeftOut } from "./choice";
import { finder, issueRows } from "./issuesPage";
import { parseKey } from "./keys";
import { knownKeys } from "./keyText";
import { type KeptHere, oldIdeas } from "./oldIdeas";
import { type Doing, type IdeaCard, ideasOf, type PictureInput } from "./picture";
import type { Stands } from "./pictureNow";
import { agentName } from "./requests";
import { facts } from "./rollup";
import { takenIn } from "./tiers";
import { originOf } from "./trail";
import { whoseWords } from "./triagePage";
import { workspace } from "./work";

/*
 * The column of ideas (B153, ADR 0077): the owner's and those passed on to them, as cards that
 * stand first on the board, and can stand first on any other page with columns. What agents had and
 * nobody has put to the owner is one line below. Which ideas there are is worked out in picture.ts.
 * Pure.
 */

/** Its place among the columns. No status of the owner's own can have this name. */
export const ideasId = ":ideas";
export type IdeasInput = Pick<PictureInput, "entries" | "needs" | "triage"> & {
  /** What the owner has just done with an idea, by its `pictureId`, while Hub saves it. */
  making: ReadonlyMap<string, Doing>;
  lanes: readonly Definition[];
  /** Which of those with no project the owner has kept since, on this computer. */
  kept?: KeptHere;
};
export type IdeaNow = IdeaCard & Stands;
export type IdeasIn = {
  /** Those that wait for the owner first, then the newest. */
  ideas: IdeaNow[];
  /** Those of agents that nobody has put to them. */
  theirs: IdeaNow[];
  /**
   * Those of the owner's that nobody has touched for a month, by ID, the longest first. The line
   * that offers them moves the cards, so it stands for as long as they do, also with none left.
   */
  old: string[] | undefined;
  /** What the choice of projects leaves out, of the owner's own. */
  left: LeftOut;
};

/** Which ideas have what the owner typed: a key, a number or words. */
function finds(projects: readonly Project[], typed: string) {
  const text = typed.trim();
  if (!text) return () => true;
  if (parseKey(text)) {
    const to = knownKeys(projects)(text);
    return ({ project, of }: IdeaCard) => !!to && project?.id === to.project && of === to.item;
  }
  const { find, inTitle } = finder(projects, text);
  return ({ project, of, title }: IdeaCard) => {
    const row = project && issueRows(project).get(of);
    return row ? !!find(row) : inTitle(title);
  };
}
export function ideasIn(
  {
    projects,
    choice,
    words,
    now,
  }: { projects: readonly Project[]; choice: Choice; words: string; now: number },
  { making, lanes: _lanes, kept = {}, ...from }: IdeasInput,
): IdeasIn {
  const { ideas, theirs } = ideasOf({ ...from, projects });
  const fits = finds(projects, words);
  const chosen = (cards: readonly IdeaCard[]) =>
    chosenOnly(
      cards.filter((card) => !making.has(card.id) && fits(card)),
      choice,
      ({ project }) => project?.id,
    );
  const { rows, left } = chosen(ideas);
  const old = oldIdeas(rows, { entries: from.entries, kept, now }).map(({ id }) => id);
  return { ideas: rows, theirs: chosen(theirs).rows, old: old.length ? old : undefined, left };
}

/**
 * An idea as it is by now, for a card that still stands where it was (B141). `now` has the ideas
 * there are, and `ended` says of one with no project whether that is what became of it.
 */
export function ideaNow(
  was: IdeaCard,
  now: ReadonlyMap<string, IdeaCard>,
  projects: ReadonlyMap<string, Project>,
  { lanes, ended }: { lanes: readonly Definition[]; ended: (id: string) => boolean },
): IdeaNow {
  const is = now.get(was.id);
  if (is) return is;
  const gone = { ...was, gone: true as const, moved: "This idea isn't in Hub any more" };
  // One without a project is told of where it ended.
  if (!was.project || !was.item)
    return ended(was.of) ? { ...was, moved: "Not waiting here any more" } : gone;
  const project = projects.get(was.project.id);
  const item = project && workspace(project).items.get(was.of);
  if (!project || !item) return gone;
  const { waits: _waits, theirs: _theirs, ...stays } = was;
  const moved =
    issueRows(project).get(item.id)?.away ??
    (takenIn(item)
      ? item.kind === "Epic"
        ? `An epic under ${display([...lanes], item.lane)} now`
        : "An issue now"
      : "Not an idea any more");
  return { ...stays, project, item, title: item.title, moved };
}
/** The whole column where it stood, and each card as it is now. What it counts is so now. */
export function ideasNow(
  had: IdeasIn,
  now: IdeasIn,
  projects: ReadonlyMap<string, Project>,
  by: Parameters<typeof ideaNow>[3],
): IdeasIn {
  const is = new Map([...now.ideas, ...now.theirs].map((card) => [card.id, card]));
  const card = (was: IdeaCard) => ideaNow(was, is, projects, by);
  return {
    ideas: had.ideas.map(card),
    theirs: had.theirs.map(card),
    old: had.old && (now.old ?? []),
    left: now.left,
  };
}
/** What moves something in the column when it changes. `unfolded` is whether those of agents show. */
export const placesOfIdeas = (
  { ideas, theirs, old }: Pick<IdeasIn, "theirs" | "old"> & { ideas: readonly IdeaCard[] },
  unfolded: boolean,
) => [!!old, ideas.map(({ id }) => id), theirs.length > 0, unfolded && theirs.map(({ id }) => id)];

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
/** "4 ideas", for the head of a page. */
export const ideasWords = (n: number) => many(n, "idea", "ideas");
/** "2 more from agents aren't sorted yet", which shows them. `more` is whether others stand above. */
export function theirsLine(rows: readonly IdeaCard[], more: boolean) {
  if (!rows.length) return "None from agents any more";
  const kept = rows.filter(({ theirs }) => theirs === "kept").length;
  const from = `${rows.length} ${more ? "more " : ""}from agents`;
  if (!kept) return `${from} ${rows.length === 1 ? "isn't" : "aren't"} sorted yet`;
  if (kept === rows.length) return `${from} ${kept === 1 ? "was" : "were"} kept for later`;
  return `${from} aren't sorted yet or were kept for later`;
}
/** Whose idea a card is and since when: the words, the agent that is named in them, and the time. */
export function ideaFrom({ project, item, of, from, at }: IdeaCard) {
  const mine = from === "you";
  const who = mine || from === "an agent" ? undefined : from;
  const words = from
    ? whoseWords({ mine, origin: item ? originOf(item) : "idea", ...(who ? { who } : {}) })
    : "An idea";
  const since = (project && facts(project).created.get(of)?.at) ?? at;
  return { words, since, ...(who ? { who: agentName(who) } : {}) };
}

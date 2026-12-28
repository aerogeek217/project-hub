import type { Project } from "../contracts";
import type { PlanningEntry } from "../contracts/planning";
import { dayOf } from "./dates";
import { drawnAsIdea, type IdeaCard } from "./picture";
import { byIdea, conversation } from "./planning";
import { listed } from "./requests";
import { lastTouched } from "./tiers";
import { workspace } from "./work";

/*
 * The owner's ideas that nobody has touched for a month (B153, ADR 0077). The column of ideas and
 * the Inbox bring them up again, one by one, and nothing counts them. "Keep for later" gives one
 * another month. Pure.
 */

const day = 86_400_000;
export const untouchedDays = 30;
/**
 * When the owner last kept an idea that belongs to no project, by its ID. The journal of those has
 * no word for it, so only this computer knows.
 */
export type KeptHere = Readonly<Record<string, string>>;
/** An idea to look at again, with when anything last happened to it. */
export type OldIdea = IdeaCard & { touched: string };

const later = (a: string | undefined, b: string | undefined) => (!a || (b && b > a) ? b : a);
/** When anything last happened to one that belongs to no project. */
export function touchedFree(entries: readonly PlanningEntry[], id: string, kept: KeptHere) {
  let last = kept[id];
  for (const { requestId, action, at } of entries)
    if (requestId === id || ("ideaId" in action && action.ideaId === id)) last = later(last, at);
  return last;
}
/** Whether that is a month ago. */
export const isOld = (touched: string | undefined, now: number) =>
  !!touched && now - Date.parse(touched) >= untouchedDays * day;
/** Those among the owner's ideas, the one that lies longest first. What waits for them asks already. */
export function oldIdeas(
  ideas: readonly IdeaCard[],
  {
    entries = [],
    kept = {},
    now,
  }: { entries?: readonly PlanningEntry[] | undefined; kept?: KeptHere; now: number },
): OldIdea[] {
  const free = byIdea(entries);
  return ideas
    .flatMap((idea) => {
      const { project, item, of, waits, theirs } = idea;
      if (waits || theirs) return [];
      const touched =
        project && item ? lastTouched(project, item) : touchedFree(free.get(of) ?? [], of, kept);
      return touched && isOld(touched, now) ? [{ ...idea, touched }] : [];
    })
    .sort((a, b) => (a.touched < b.touched ? -1 : a.touched > b.touched ? 1 : 0));
}

/** One the owner goes through, wherever it is. */
export type IdeaAt = { project?: string; of: string };
export const ideaAt = ({ project, of }: IdeaCard): IdeaAt => ({
  ...(project ? { project: project.id } : {}),
  of,
});
/** The next of those that is still an idea, and what comes after it. */
export function nextIdea(
  rest: readonly IdeaAt[],
  projects: readonly Project[],
  entries: PlanningEntry[],
): { next: IdeaAt; rest: IdeaAt[] } | undefined {
  const at = rest.findIndex(({ project, of }) => {
    if (project === undefined)
      return entries.some((e) => e.requestId === of) && !conversation(entries, of).ended;
    const p = projects.find(({ id }) => id === project);
    const item = p && workspace(p).items.get(of);
    return !!item && drawnAsIdea(item);
  });
  const next = rest[at];
  return next && { next, rest: rest.slice(at + 1) };
}

/** "3 untouched for a month", for the top of the column, which says already that these are ideas. */
export const oldWords = (n: number) => `${n || "None"} untouched for a month${n ? "" : " now"}`;
/** The same for a row of the Inbox. */
export const oldTitle = (n: number) => `${n} ${n === 1 ? "idea" : "ideas"} untouched for a month`;
/** Above the answers to one of them. `left` is how many more the owner has asked to go through. */
export const untouchedWords = (touched: string, now: number, left = 0) =>
  `Nobody has touched this since ${dayOf(touched, { now })}. If you keep it for later, Hub will bring it up again in a month.${
    left ? ` ${left} more after this one.` : ""
  }`;
/** What is said once one was kept. */
export const keptOn = (name: string) =>
  `You kept ${name} for later. Hub will bring it up again in a month.`;
/** Where these are, in a few words: "Synth and Radio", or "4 projects". */
export function whereWords(ideas: readonly IdeaCard[]) {
  const titles = new Map(
    ideas.flatMap(({ project }) => (project ? [[project.id, project.title]] : [])),
  );
  const names = [...titles.values()];
  if (names.length > 2) return `${names.length} projects`;
  const free = ideas.some(({ project }) => !project);
  return names.length ? listed([...names, ...(free ? ["no project"] : [])]) : undefined;
}

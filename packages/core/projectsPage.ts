import type { Project } from "../contracts";
import type { Availability } from "../contracts/locations";
import type { PlanningEntry } from "../contracts/planning";
import { type Definition, display } from "../contracts/preferences";
import { afterThat, placed } from "./backlog";
import { type Choice, chosenOnly } from "./choice";
import { openCount } from "./issuesPage";
import { type MovingRow, type NeedRow, needsByProject } from "./now";
import {
  type Card,
  columnsOf,
  goalOf,
  type IdeaCard,
  isLaneHere,
  type Picture,
  pictureOf,
} from "./picture";
import { listed } from "./requests";
import { lastTouched } from "./tiers";
import type { TriageRow } from "./triagePage";

/*
 * The page Projects (W21, B134): a card for each project with what it is heading for and what
 * waits, and the ideas that belong to none. Pure. A card counts as the page it leads to does.
 */

/** All of them, in place of one status. No status can have this name. */
export const everyStatus = "All";
/** What the cards can be sorted by. The first is what the owner starts with. */
export const orders = {
  waits: "Waiting for you first",
  name: "By name",
  changed: "Last changed first",
  /** In groups, each under its status (B235). */
  status: "By status",
  /** The way the owner put them. */
  own: "My own order",
} as const;
export type Order = keyof typeof orders;

export type ProjectCard = {
  project: Project;
  /** The status it stands under, while the cards are in groups. */
  group: string | undefined;
  /** The first line of the brief that says something. */
  goal?: string;
  /** The epic in Now, and how many of its issues are done. */
  now?: { title: string; done: number; total: number };
  /** What else is planned: "2 next, 1 later, 3 ideas". Empty when nothing is. */
  ahead: string;
  waits: number;
  /** Those at work in it. */
  agents: number;
  open: number;
};
export type ShelfFrom = {
  projects: readonly Project[];
  choice: Choice;
  /** Those with the words and the labels the owner looks for. Undefined when they look for none. */
  found?: ReadonlySet<string> | undefined;
  /** One the owner has just made, which shows also when it isn't chosen. */
  made?: string | undefined;
  /** The status the owner wants to see. Undefined until they say. */
  status?: string | undefined;
  order: Order;
  /** The projects as the owner put them, by their IDs. One that isn't among them comes last. */
  own?: readonly string[];
  statuses: readonly Definition[];
  lanes: readonly Definition[];
  entries: PlanningEntry[] | undefined;
  needs: readonly NeedRow[];
  triage: readonly TriageRow[];
  /** How many agents are at work in each project, by `agentsByProject`. */
  agents: ReadonlyMap<string, number>;
};
export type Shelf = {
  cards: ProjectCard[];
  /** The status that shows. */
  status: string;
  /** What else was found, by status, in the owner's order, and how much there waits for them. */
  hidden: { name: string; count: number }[];
  hiddenWaits: number;
  /** What the choice of projects leaves out, in words. Undefined while none is chosen. */
  left?: string;
  /** Ideas that belong to no project: the owner's, and those of agents. */
  ideas: IdeaCard[];
  theirs: IdeaCard[];
};

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** The epic a card names: the first in Now that has something open, or else the first. */
const current = (cards: readonly Card[]) =>
  cards.find(({ done, total }) => done < total) ?? cards[0];
/** What a project is heading for after that, in as few words as there are. */
function aheadWords(cards: readonly Card[], ideas: number, lanes: readonly Definition[]) {
  const parts = columnsOf(cards, { lanes, stages: [] }).flatMap(({ id, is, name, cards: here }) => {
    if (is === "done") return [];
    const n = here.length - Number(id === "Now" && here.length > 0);
    if (!n) return [];
    if (id === "Now") return [`${n} more now`];
    return [isLaneHere(id) ? `${n} ${name.toLowerCase()}` : `${n} in ${name}`];
  });
  if (ideas) parts.push(many(ideas, "idea"));
  return parts.join(", ");
}

const byName = (a: ProjectCard, b: ProjectCard) =>
  a.project.title.localeCompare(b.project.title) || a.project.id.localeCompare(b.project.id);
const byWaits = (a: ProjectCard, b: ProjectCard) => b.waits - a.waits || byName(a, b);
/** Where each of them stands in a list. What isn't in it comes after everything that is. */
function placeIn(ids: readonly string[]) {
  const at = new Map(ids.map((id, i) => [id, i]));
  return (id: string) => at.get(id) ?? at.size;
}
function sortOf({ order, own = [], statuses }: ShelfFrom) {
  const mine = placeIn(own);
  const group = placeIn(statuses.map(({ id }) => id));
  const sorts: Record<Order, (a: ProjectCard, b: ProjectCard) => number> = {
    name: byName,
    waits: byWaits,
    changed: (a, b) =>
      (lastTouched(b.project) ?? "").localeCompare(lastTouched(a.project) ?? "") || byName(a, b),
    status: (a, b) =>
      group(a.project.status) - group(b.project.status) ||
      a.project.status.localeCompare(b.project.status) ||
      byWaits(a, b),
    own: (a, b) => mine(a.project.id) - mine(b.project.id) || byName(a, b),
  };
  return sorts[order];
}

/** The one an owner starts with: those they are at, while there are some. In groups all of them show. */
function shownStatus(rows: readonly Project[], { status, statuses, order }: ShelfFrom) {
  if (status === everyStatus) return everyStatus;
  if (status && statuses.some(({ id }) => id === status)) return status;
  if (order === "status") return everyStatus;
  return rows.some((p) => p.status === "Active") ? "Active" : everyStatus;
}

function cardsOf(rows: readonly Project[], picture: Picture, from: ShelfFrom): ProjectCard[] {
  const waits = needsByProject([...from.needs]);
  const epics = new Map<string, Card[]>();
  for (const card of picture.cards)
    epics.set(card.project.id, [...(epics.get(card.project.id) ?? []), card]);
  const ideas = new Map<string, number>();
  for (const { project } of picture.ideas)
    if (project) ideas.set(project.id, (ideas.get(project.id) ?? 0) + 1);
  return rows.map((project) => {
    const { id } = project;
    const own = epics.get(id) ?? [];
    const now = current(own.filter(({ column }) => column === "Now"));
    const goal = goalOf(project);
    return {
      project,
      group: from.order === "status" ? project.status : undefined,
      ...(goal ? { goal } : {}),
      ...(now ? { now: { title: now.title, done: now.done, total: now.total } } : {}),
      ahead: aheadWords(own, ideas.get(id) ?? 0, from.lanes),
      waits: waits.get(id) ?? 0,
      agents: from.agents.get(id) ?? 0,
      open: openCount(project),
    };
  });
}

/** "2 other projects aren't shown. 3 things there are waiting for you." */
function leftWords(out: readonly Project[], ideas: number, needs: readonly NeedRow[]) {
  if (!out.length && !ideas) return "These are all your projects.";
  const parts = [
    ...(out.length ? [many(out.length, "other project")] : []),
    ...(ideas ? [`${many(ideas, "idea")} without a project`] : []),
  ];
  const one = out.length + ideas === 1;
  const waits = needsByProject([...needs]);
  const wait = out.reduce((n, { id }) => n + (waits.get(id) ?? 0), 0);
  return [
    `${listed(parts)} ${one ? "isn't" : "aren't"} shown.`,
    ...(wait ? [thereWaits(wait)] : []),
  ].join(" ");
}
/** What waits for the owner among cards that don't show yet, or nothing. */
export const waitsThere = (cards: readonly ProjectCard[]) => {
  const n = cards.reduce((sum, { waits }) => sum + waits, 0);
  return n ? thereWaits(n) : undefined;
};
const thereWaits = (n: number) =>
  `${many(n, "thing")} ${n === 1 ? "is" : "are"} waiting for you there.`;

export function shelfOf(from: ShelfFrom): Shelf {
  const { found, needs, triage, lanes, made } = from;
  const choice = made && from.choice.size ? new Set([...from.choice, made]) : from.choice;
  const wanted = from.projects.filter(({ id }) => !found || found.has(id));
  const { rows } = chosenOnly(wanted, choice, ({ id }) => id);
  const status = shownStatus(rows, from);
  const shown = rows.filter((p) => status === everyStatus || p.status === status);
  const moves: MovingRow[] = [];
  const picture = pictureOf({
    ...{ projects: shown, entries: from.entries, needs, triage, moves, lanes },
  });
  const free = (rows: readonly IdeaCard[]) => rows.filter(({ project }) => !project);
  const ideas = free(picture.ideas);
  const theirs = free(picture.theirs);
  const others = from.projects.filter(({ id }) => !choice.has(id));
  const away = needsByProject([...needs]);
  return {
    cards: cardsOf(shown, picture, from).sort(sortOf(from)),
    status,
    hidden: status === everyStatus ? [] : hiddenOf(rows, status, from.statuses),
    hiddenWaits: rows.reduce((n, p) => n + (shown.includes(p) ? 0 : (away.get(p.id) ?? 0)), 0),
    ...(choice.size
      ? { left: leftWords(others, ideas.length, needs), ideas: [], theirs: [] }
      : { ideas, theirs }),
  };
}
function hiddenOf(rows: readonly Project[], shown: string, statuses: readonly Definition[]) {
  const counts = new Map<string, number>();
  for (const { status } of rows)
    if (status !== shown) counts.set(status, (counts.get(status) ?? 0) + 1);
  const at = (id: string) => statuses.findIndex((one) => one.id === id);
  return [...counts]
    .sort(([a], [b]) => at(a) - at(b))
    .map(([id, count]) => ({ name: display([...statuses], id), count }));
}

/** What stands above the cards when some have another status: "Not shown: 2 Paused and 1 Planned." */
export const hiddenWords = ({ hidden, hiddenWaits }: Pick<Shelf, "hidden" | "hiddenWaits">) =>
  hidden.length
    ? [
        `Not shown: ${listed(hidden.map(({ name, count }) => `${count} ${name}`))}.`,
        ...(hiddenWaits ? [thereWaits(hiddenWaits)] : []),
      ].join(" ")
    : undefined;

/** Says when Hub can't find a project's folders, once it has looked at all of them. */
export function placesWords(
  { locations }: Pick<Project, "locations">,
  health: Readonly<Record<string, Availability>>,
) {
  if (!locations.length || !locations.every(({ id }) => health[id])) return undefined;
  const gone = locations.filter(({ id }) => health[id] !== "available").length;
  if (!gone) return undefined;
  if (locations.length === 1) return "Hub can't find its folder.";
  if (gone === locations.length) return "Hub can't find any of its folders.";
  return `Hub can't find ${gone} of its ${locations.length} folders.`;
}
/** The same for all of them: "2 projects have a folder that Hub can't find." */
export const lostWords = (n: number) =>
  `${n === 1 ? "1 project has" : `${n} projects have`} a folder that Hub can't find.`;

/** What moves something when it changes: which cards there are, and in which order (B141). */
export const placesOf = (shelf: Shelf) =>
  JSON.stringify([
    shelf.cards.map(({ project, group }) => [project.id, group]),
    [...shelf.ideas, ...shelf.theirs].map(({ id }) => id),
    [!!shelf.left, !!shelf.hidden.length],
  ]);
/** A card where it was put, as its project is now. */
export type CardThere = ProjectCard & {
  /** Its project is no longer in Hub, so the card opens nothing. */
  gone?: true;
};
/** The cards where they were put, also those of projects that are on the shelf no more. */
export function cardsNow(had: readonly ProjectCard[], shelf: Shelf, from: ShelfFrom): CardThere[] {
  const here = new Map(shelf.cards.map((card) => [card.project.id, card]));
  const left = had.some(({ project }) => !here.has(project.id));
  if (left)
    for (const card of everyCard(from))
      if (!here.has(card.project.id)) here.set(card.project.id, card);
  return had.map((card) => {
    const now = here.get(card.project.id);
    return now ? { ...now, group: card.group } : { ...card, gone: true };
  });
}
/** All of them, whatever the owner chose or looks for. */
const everyCard = (from: ShelfFrom) =>
  shelfOf({ ...from, choice: new Set(), made: undefined, found: undefined, status: everyStatus })
    .cards;

/** The cards under what they were put under, in the order they have. Without groups they are one. */
export function groupsOf<T extends Pick<ProjectCard, "group">>(cards: readonly T[]) {
  const groups: { id: string | undefined; cards: T[] }[] = [];
  for (const card of cards) {
    const last = groups.at(-1);
    if (last && last.id === card.group) last.cards.push(card);
    else groups.push({ id: card.group, cards: [card] });
  }
  return groups;
}
/** Every project as it is sorted now, which is what the owner's own order starts from (B235). */
export const orderNow = (from: ShelfFrom) => everyCard(from).map(({ project }) => project.id);
/**
 * The owner's own order with one project right before or after another that shows. Those that don't
 * show keep their place, and so does one that is out of Hub, for when it is back.
 */
export function movedTo(from: ShelfFrom, id: string, to: { before: string } | { after: string }) {
  const { own = [] } = from;
  const had = new Set(own);
  const all = [...own, ...orderNow({ ...from, order: "own" }).filter((one) => !had.has(one))];
  return placed(all, id, "before" in to ? to.before : afterThat(all, id, to.after));
}

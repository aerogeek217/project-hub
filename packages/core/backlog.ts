import type { Project } from "../contracts";
import { type Definition, display } from "../contracts/preferences";
import { type Item, orderMost, type ReviewSetting } from "../contracts/work";
import type { Made } from "./becomes";
import type { Choice } from "./choice";
import { fieldsOf } from "./control";
import { awaitingDecision, bucket, counted } from "./focus";
import { groomedRows, orderWith } from "./groom";
import { owner } from "./issuePanel";
import { leftWords } from "./issuesBoard";
import {
  type Filters,
  type IssueRow,
  issueRows,
  type Listed,
  ofEpic,
  waitsForText,
} from "./issuesPage";
import { planWaits } from "./levels";
import { type Bar, barsOn, byPriority, inactiveStatuses, plannedWork, rankBy } from "./next";
import { listed } from "./requests";
import { facts } from "./rollup";
import type { Sends } from "./sends";
import { planLines } from "./sessionBoard";
import { takenIn } from "./tiers";
import { waitsAbove } from "./trail";
import { nameOf } from "./triagePage";

/*
 * The backlog (W21, B133): what can be taken next in each project, in the order agents take it,
 * why something can't be yet, and moving it. The order is the one Hub has kept all along. Pure.
 */

export type BacklogGroup = {
  project: Project;
  /** The first of them, and the IDs of all, in the order agents take them. */
  rows: Listed[];
  ids: readonly string[];
  /** The number each has in the backlog of the project, while only those of one epic show. */
  at?: ReadonlyMap<string, number>;
  /**
   * How many there are now, the project as it was when all this was put in its place, and which of
   * those above are still in the backlog, once that isn't all of them.
   */
  count: number;
  drawn: Project;
  now?: readonly string[];
  /** What the owner planned for later, which no agent takes, and what each of it waits for. */
  later: (Listed & { waits?: string })[];
  /** Why agents take nothing from this project. */
  still?: string;
};
export type BacklogInput = {
  projects: readonly Project[];
  choice: Choice;
  priorities: readonly Definition[];
  statuses: readonly Definition[];
  /** Of the filters of the list only the epic holds here. */
  filters?: Pick<Filters, "epic">;
  /** What the owner has just moved, by project, while Hub saves it. */
  doing: ReadonlyMap<string, readonly string[]>;
  /** How many rows of a project show, where the owner asked for more. */
  most: (project: string, several: boolean) => number;
  now: number;
};
export type Backlog = { groups: BacklogGroup[]; count: number; others: number };

const rowsOf = (p: Project, ids: readonly string[]) =>
  ids.flatMap((id) => issueRows(p).get(id) ?? []);
/** The IDs of what can be taken next, the first first, with what the owner has just moved in its new place. */
export function backlogIds(
  p: Project,
  priorities: readonly Definition[],
  doing?: readonly string[],
) {
  const ids = plannedWork(p, rankBy(priorities)).map(({ id }) => id);
  if (!doing) return ids;
  const known = new Set(ids);
  const first = doing.filter((id) => known.has(id));
  const placed = new Set(first);
  return [...first, ...ids.filter((id) => !placed.has(id))];
}
export function backlogOf(input: BacklogInput): Backlog {
  const { projects, choice, priorities, statuses, filters, doing, most, now } = input;
  const epic = filters?.epic ?? "any";
  const fits = (p: Project, id: string) => {
    const row = epic === "any" ? undefined : issueRows(p).get(id);
    return !row || ofEpic(row, epic);
  };
  const rank = rankBy(priorities);
  const chosen = byPriority(projects, rank).filter((p) => !choice.size || choice.has(p.id));
  const inactive = inactiveStatuses(statuses);
  let others = 0;
  if (choice.size)
    for (const p of projects)
      if (!choice.has(p.id)) others += plannedWork(p, rank).filter(({ id }) => fits(p, id)).length;
  const groups = chosen.flatMap((project): BacklogGroup[] => {
    const order = backlogIds(project, priorities, doing.get(project.id));
    const ids = order.filter((id) => fits(project, id));
    const { items, agent } = facts(project);
    const later = [...items.values()].filter(
      (i) =>
        counted(i) &&
        takenIn(i) &&
        !agent.has(i.id) &&
        bucket(i) === "planned" &&
        i.lane !== "Now" &&
        i.lane !== "Next" &&
        fits(project, i.id),
    );
    // One project says that it has nothing, and among several one shows for what an agent changed.
    const empty = !ids.length && !later.length;
    if (empty && epic !== "any") return [];
    if (empty && chosen.length > 1 && !groomedRows(project, now).length) return [];
    const still = inactive.has(project.status)
      ? `Agents don't take anything from here while the project is ${display([...statuses], project.status).toLowerCase()}.`
      : undefined;
    return [
      {
        ...{ project, drawn: project, count: ids.length },
        rows: rowsOf(project, ids.slice(0, most(project.id, chosen.length > 1))),
        ids,
        ...(epic === "any" ? {} : { at: new Map(order.map((id, i) => [id, i + 1])) }),
        later: rowsOf(
          project,
          later.map(({ id }) => id),
        )
          .sort((a, b) => rank(a.priority) - rank(b.priority) || a.number - b.number)
          .map((row) => {
            const waits = waitsWords(project, row.item);
            return waits ? { ...row, waits } : row;
          }),
        ...(still ? { still } : {}),
      },
    ];
  });
  return { groups, others, count: groups.reduce((sum, { ids }) => sum + ids.length, 0) };
}

/**
 * Why an issue wouldn't come into the backlog, whenever it was planned for: what it belongs to is
 * kept for later, won't be done, or isn't sorted yet.
 */
function waitsWords(p: Project, item: Item) {
  const above = waitsAbove(p, item, facts(p).items);
  if (!above || above === item) return undefined;
  const put = above.into ? "was merged into something else" : "won't be done";
  const is =
    above.suggestion === "parked"
      ? "is kept for later"
      : above.suggestion === "dismissed"
        ? put
        : "isn't sorted yet";
  return `Belongs to ${nameOf(p, above.id)}, which ${is}`;
}

/**
 * Why one of them can't be taken yet, in a few words, or undefined when it can. When it waits for
 * the owner nothing else is said, since nobody goes on before they answered. Without `who` nothing is
 * said of whose it is, where the row has a place for that.
 */
export function barWords(
  row: IssueRow,
  {
    standard,
    now,
    who = true,
  }: { standard: ReviewSetting | undefined; now: number; who?: boolean },
): { text: string; wait?: true } | undefined {
  const { project: p, item } = row;
  const { items } = facts(p);
  const say = ({ reason, by = [] }: Bar): { text: string; wait?: true } => {
    const names = listed(by.map((name) => (name === owner.name ? "you" : name)));
    switch (reason) {
      case "claimed":
        return { text: `${names || "Somebody"} ${names === "you" ? "are" : "is"} working on this` };
      case "assigned":
        return { text: `For ${names}` };
      case "held":
        return awaitingDecision(item)
          ? { text: "Waiting for your answer", wait: true }
          : { text: "On hold" };
      case "over":
        return { text: "Ran out of time" };
      case "sessionPaused":
        return { text: "The work session is paused" };
      case "blocked":
        return { text: waitsForText(by) ?? "Waiting for something else" };
      case "reserved":
        return { text: `Changes the same files as ${names}` };
      default: {
        const plan = planWaits(p, item, items, { review: standard, now }) ?? "needed";
        return { text: planLines[plan], ...(plan === "waiting" ? { wait: true } : {}) };
      }
    }
  };
  const bars = barsOn(p, item, { now, ...(standard ? { standard } : {}) })
    .filter(({ reason }) => who || (reason !== "claimed" && reason !== "assigned"))
    .map(say);
  const [first, ...more] = bars;
  if (!first) return undefined;
  const asks = bars.find(({ wait }) => wait);
  if (asks) return asks;
  const rest = more.map(({ text }) =>
    /^[A-Z][a-z]/.test(text) ? text[0]?.toLowerCase() + text.slice(1) : text,
  );
  return { text: [first.text, ...rest].join(", ") };
}

/** The order with one of them put before another, or at the end. */
export const placed = (ids: readonly string[], id: string, before: string | undefined) => {
  const others = ids.filter((one) => one !== id);
  const at = before === undefined ? others.length : others.indexOf(before);
  return at < 0 ? [...ids] : [...others.slice(0, at), id, ...others.slice(at)];
};
/** The one that something comes to stand before when it is put right after another. */
export function afterThat(ids: readonly string[], id: string, after: string) {
  const others = ids.filter((one) => one !== id);
  const at = others.indexOf(after);
  return at < 0 ? undefined : others[at + 1];
}
export const farWords = `Hub keeps the order you set for ${orderMost} issues in each project. Move it further up, or give it a higher priority.`;
/**
 * Puts one of them at another place, counted among all that can be taken next. All else keeps its
 * place, also when an agent has begun one or added one since the owner looked.
 */
export async function placeIssue(
  sends: Sends,
  project: Project,
  id: string,
  priorities: readonly Definition[],
  /** The one it comes to stand before, or undefined for the end. */
  before: string | undefined,
): Promise<Made> {
  const next = (p: Project) => {
    const shown = backlogIds(p, priorities);
    const others = shown.filter((one) => one !== id);
    const at = before === undefined ? others.length : others.indexOf(before);
    if (!shown.includes(id) || at < 0) return undefined;
    return { shown, at };
  };
  const changed = (p: Project): Made => ({
    ok: false,
    project: p,
    text:
      leftWords(p, id) ?? `The backlog has changed, so ${nameOf(p, id)} wasn't moved. Try again.`,
  });
  const place = next(project);
  if (!place) return changed(project);
  if (place.at >= orderMost) return { ok: false, project, text: farWords };
  let gone = false;
  const sent = await sends.send(
    (p) => {
      const here = next(p);
      gone = !here || here.at >= orderMost;
      if (!here || gone || here.shown.indexOf(id) === here.at) return undefined;
      return { action: { type: "order", ids: orderWith(p, here.shown, id, here.at) } };
    },
    (p) => !!next(p),
  );
  if (!sent.ok) return { ok: false, project: sent.project, text: sent.text };
  if (gone) return changed(sent.project);
  const at = backlogIds(sent.project, priorities).indexOf(id) + 1;
  return {
    ok: true,
    project: sent.project,
    text: at ? `${nameOf(sent.project, id)} is number ${at} in the backlog now.` : "",
  };
}

/** Puts something that is planned for later in the backlog, or back. */
export async function planFor(
  sends: Sends,
  project: Project,
  id: string,
  lane: string,
  from: string,
): Promise<Made> {
  const itemIn = (p: Project): Item | undefined => facts(p).items.get(id);
  const stands = (p: Project) => {
    const item = itemIn(p);
    const planned = !!item && takenIn(item) && item.stage === "To do" && item.lane === from;
    return planned && (lane === "Later" || !waitsWords(p, item));
  };
  const changed = (p: Project): Made => ({
    ok: false,
    project: p,
    text: leftWords(p, id) ?? `${nameOf(p, id)} has changed, so Hub didn't move it.`,
  });
  if (!stands(project)) return changed(project);
  let gone = false;
  const sent = await sends.send((p) => {
    const item = itemIn(p);
    gone = !stands(p);
    if (!item || gone) return undefined;
    return { action: { type: "edit", id, fields: { ...fieldsOf(item), lane } } };
  }, stands);
  if (!sent.ok) return { ok: false, project: sent.project, text: sent.text };
  if (gone) return changed(sent.project);
  const name = nameOf(sent.project, id);
  return {
    ok: true,
    project: sent.project,
    text:
      lane === "Later" ? `${name} is planned for later again.` : `${name} is in the backlog now.`,
  };
}
export const laterWords = (n: number, any: boolean) =>
  `${n}${any ? " more" : ""} planned for later`;

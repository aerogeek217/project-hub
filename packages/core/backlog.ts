import type { Project } from "../contracts";
import type { Definition } from "../contracts/preferences";
import { orderMost, type ReviewSetting } from "../contracts/work";
import type { Made } from "./becomes";
import type { Choice } from "./choice";
import { awaitingDecision } from "./focus";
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
import { hubNames, type Names } from "./names";
import {
  type Bar,
  barsOn,
  byPriority,
  inactiveStatuses,
  nextWork,
  plannedWork,
  rankBy,
} from "./next";
import { listed } from "./requests";
import { facts } from "./rollup";
import type { Sends } from "./sends";
import { planLines } from "./sessionBoard";
import { nameOf } from "./triagePage";

/*
 * The backlog (W21, B133, B153): what can be taken next in each project, in the order agents take
 * it, why something can't be yet, and moving it. The order itself is in next.ts. Pure.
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
  /** What no agent takes while its epic is under Later, in the same order. */
  later: Listed[];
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
export type Backlog = {
  groups: BacklogGroup[];
  count: number;
  others: number;
  /** How many of them the owner once put under Later, when an issue still had a lane (B153). */
  fromLater: number;
};

const rowsOf = (p: Project, ids: readonly string[]) =>
  ids.flatMap((id) => issueRows(p).get(id) ?? []);
/** The IDs of what can be taken next, the first first, with what the owner has just moved in its new place. */
export function backlogIds(
  p: Project,
  priorities: readonly Definition[],
  doing?: readonly string[],
  now = Date.now(),
) {
  const ids = plannedWork(p, rankBy(priorities), now).map(({ id }) => id);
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
  let fromLater = 0;
  if (choice.size)
    for (const p of projects)
      if (!choice.has(p.id))
        others += plannedWork(p, rank, now).filter(({ id }) => fits(p, id)).length;
  const groups = chosen.flatMap((project): BacklogGroup[] => {
    const order = backlogIds(project, priorities, doing.get(project.id), now);
    const ids = order.filter((id) => fits(project, id));
    const later = nextWork(project, rank, now).waits.filter(({ item }) => fits(project, item.id));
    const { items } = facts(project);
    fromLater += ids.filter((id) => items.get(id)?.lane === "Later").length;
    // One project says that it has nothing, and among several one shows for what an agent changed.
    const empty = !ids.length && !later.length;
    if (empty && epic !== "any") return [];
    if (empty && chosen.length > 1 && !groomedRows(project, now).length) return [];
    const rests = inactive.get(project.status);
    const still =
      rests && `Agents don't take anything from here while the project is ${rests.toLowerCase()}.`;
    return [
      {
        ...{ project, drawn: project, count: ids.length },
        rows: rowsOf(project, ids.slice(0, most(project.id, chosen.length > 1))),
        ids,
        ...(epic === "any" ? {} : { at: new Map(order.map((id, i) => [id, i + 1])) }),
        later: rowsOf(
          project,
          later.map(({ item }) => item.id),
        ),
        ...(still ? { still } : {}),
      },
    ];
  });
  return {
    ...{ groups, others, fromLater },
    count: groups.reduce((sum, { ids }) => sum + ids.length, 0),
  };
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
        return { text: `${names || "Someone"} ${names === "you" ? "are" : "is"} working on this` };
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
        return { text: waitsForText(by) ?? "Blocked by something else" };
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

/** What the owner is told once, since the update put more in the backlog than they had there. */
export const orderChanged = (n: number, { Later }: Names = hubNames) =>
  `The backlog goes by priority now, and ${
    n === 1 ? `the issue you had under ${Later} is` : `the ${n} issues you had under ${Later} are`
  } in it too. To keep one for later, open it, go to Details and choose “Convert to idea”.`;
/** The line that folds away what waits, and the epic each of it waits for. */
export const laterWords = (n: number, { Later }: Names = hubNames) =>
  n === 1 ? `1 waits for an epic under ${Later}` : `${n} wait for epics under ${Later}`;

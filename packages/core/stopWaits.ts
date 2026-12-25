import type { Project } from "../contracts";
import type { Item, ReviewSetting } from "../contracts/work";
import { handedOver } from "./attention";
import { waitsOn } from "./coordinators";
import { awaitingDecision, onHold, reviewersOf, waiting } from "./focus";
import { owner } from "./issuePanel";
import { itemKeys } from "./keys";
import type { Inactive } from "./later";
import { awaySays, heard, planWaits, type Standard } from "./levels";
import { barsOn } from "./next";
import { isPlan } from "./plans";
import { listed, openOn, quoted } from "./requests";
import { facts, tasksOf } from "./rollup";
import { type Stop, stopsOf } from "./stops";
import { type There, waitsAbove } from "./trail";
import { decides, type WaitsFor } from "./triage";
import { onOwner } from "./waits";
import { workspace } from "./work";

/**
 * What each open issue waits for in work that has stopped (B163), in a few words, for whoever
 * coordinates it or for the owner. Every answer is one that Hub gives elsewhere too: triage in
 * triage.ts, a check in coordinators.ts, and what keeps an issue from starting in next.ts. Pure.
 */
type Why =
  | { is: "sort"; by: WaitsFor }
  | { is: "answer" | "read" | "plan" | "over" | "paused" | "correct" | "goOn" | "take" }
  | { is: "hold"; because: string }
  /** Without `by` any agent that coordinates can check it. */
  | { is: "check"; by?: string; owner?: true }
  | { is: "work" | "files"; keys: readonly string[] }
  /** `handed` is that somebody gave it to them, so that the owner has it in the Inbox. */
  | { is: "has"; name: string; handed: boolean }
  | { is: "start"; name: string };
type Now = { standard: Standard; there: There | undefined };

function whyOn(p: Project, item: Item, { standard, there }: Now): Why {
  const { items, returned } = facts(p);
  const above = waitsAbove(p, item, items);
  if (above) return { is: "sort", by: decides(p, above, items, standard, there) ?? "nobody" };
  if (awaitingDecision(item)) return { is: "answer" };
  if (openOn(p, item).some(isPlan)) return { is: "read" };
  if (onHold(item)) return { is: "hold", because: item.hold ?? "" };
  if (item.stage === "Review") {
    const waits = waitsOn(p, item, items, standard, there);
    if (waits ? onOwner(waits) : waiting(item)) return { is: "check", owner: true };
    const by = waits?.name ?? listed(reviewersOf(item));
    return { is: "check", ...(by ? { by } : {}) };
  }
  const { review, now } = standard;
  const bars = barsOn(p, item, { now, ...(review ? { standard: review } : {}) });
  for (const { reason, by = [] } of bars) {
    if (reason === "blocked") return { is: "work", keys: by };
    if (reason === "reserved") return { is: "files", keys: by };
    if (reason === "over") return { is: "over" };
    if (reason === "sessionPaused") return { is: "paused" };
    if (reason === "plan")
      return { is: planWaits(p, item, items, standard) === "waiting" ? "read" : "plan" };
  }
  // A step of it can wait for an answer while the issue itself doesn't say so.
  if (tasksOf(p, item).some(awaitingDecision)) return { is: "answer" };
  const who = item.worker ?? item.assignee;
  const handed = handedOver(p, item);
  if (who?.kind === "Human") return { is: "has", name: who.name, handed };
  if (returned.has(item.id)) return { is: "correct" };
  if (item.stage === "Doing" && !handed) return { is: "goOn" };
  return who ? { is: "start", name: who.name } : { is: "take" };
}
/** Whether it is the owner's turn, who has that in the Inbox. */
const owners = (why: Why) =>
  why.is === "answer" ||
  why.is === "read" ||
  (why.is === "check" && !!why.owner) ||
  (why.is === "has" && why.handed && why.name === owner.name) ||
  (why.is === "sort" && why.by === "owner");

/** The longest a reason for a hold is here. */
const holdMost = 80;
/** What comes after "waits for". `you` is for the owner, and `many` when it is about more issues. */
function wordsOf(why: Why, you: boolean, many: boolean): string {
  const it = many ? "them" : "it";
  const plan = many ? "their plans" : "its plan";
  switch (why.is) {
    case "sort": {
      const by = { owner: you ? "you" : "the owner", coordinator: "a coordinator", nobody: "" };
      return `${by[why.by] || "somebody"} to sort ${it}`;
    }
    case "answer":
      return you ? "your answer" : "the owner's answer";
    case "read":
      return `${you ? "you" : "the owner"} to read ${plan}`;
    case "plan":
      return `a plan that ${you ? "you approve" : "the owner approves"}`;
    case "over":
      return "more time";
    case "paused":
      return "the work session to go on";
    case "hold":
      return `a hold to end: ${quoted(why.because.trim().replace(/\.$/, ""), holdMost)}`;
    case "check":
      if (why.owner) return you ? "your check" : "the owner's check";
      return `a check by ${why.by ?? "a coordinator"}`;
    case "work":
    case "files": {
      const [first = "", ...more] = why.keys;
      const names = listed(more.length > 1 ? [first, `${more.length} more`] : [...why.keys]);
      const change = more.length ? "which change" : "which changes";
      return why.is === "work" ? names : `${names}, ${change} the same files`;
    }
    case "has":
      if (why.name !== owner.name) return `${why.name}, who has ${it}`;
      return you ? `you, since you have ${it}` : `the owner, who has ${it}`;
    case "start":
      return `${why.name} to start on ${it}`;
    case "correct":
      return `somebody to correct ${it}`;
    case "goOn":
      return `somebody to go on with ${it}`;
    case "take":
      return `somebody to take ${it}`;
  }
}

/** The name that stands in those words, if one does. */
function nameIn(why: Why) {
  const name = why.is === "check" ? why.by : "name" in why ? why.name : undefined;
  return name === undefined || name === owner.name ? {} : { name };
}

/** The words about one issue, and about more of them. */
type Words = { one: string; many: string; name?: string };
/** Issues that wait for the same, by key and by ID. `name` is who stands in the words by name. */
export type StopGroup = Words & { issues: string[]; ids: string[]; more: number };
export type StopWaits = {
  /** How many issues are open. */
  open: number;
  /** Whether all of them wait for the owner, who has them in the Inbox. */
  owners: boolean;
  /** First those that whoever reads this can do something about. */
  groups: StopGroup[];
  /** Issues that aren't in any of these. */
  rest: number;
  /** What each of them waits for, by ID. */
  each: ReadonlyMap<string, Words>;
};
/**
 * What is open in stopped work and what it waits for, `most` groups of it with up to `few` keys.
 * `you` is whether the owner reads it.
 */
export function stopWaits(
  p: Project,
  { id, open }: Pick<Stop, "id" | "open">,
  now: Now,
  { you = false, most = 6, few = 5 }: { you?: boolean; most?: number; few?: number } = {},
): StopWaits {
  const { items } = workspace(p);
  const keys = itemKeys(p);
  const epic = items.get(id);
  // A question on the epic itself holds up all of it.
  const ids = epic && awaitingDecision(epic) ? [id, ...open] : open;
  const groups = new Map<string, { why: Why; words: Words; ids: string[] }>();
  const each = new Map<string, Words>();
  for (const one of ids) {
    const item = items.get(one);
    if (!item) continue;
    const why = whyOn(p, item, now);
    const by = wordsOf(why, you, false);
    const had = groups.get(by);
    const words = had?.words ?? { one: by, many: wordsOf(why, you, true), ...nameIn(why) };
    if (had) had.ids.push(one);
    else groups.set(by, { why, words, ids: [one] });
    each.set(one, words);
  }
  const all = [...groups.values()];
  const first = ({ why }: { why: Why }) => (owners(why) === you ? 0 : 1);
  const shown = [...all].sort((a, b) => first(a) - first(b));
  return {
    open: open.length,
    owners: all.every(({ why }) => owners(why)),
    groups: shown.slice(0, most).map(({ words, ids }) => ({
      ...words,
      ids: ids.slice(0, few),
      issues: ids.slice(0, few).map((one) => keys.get(one) ?? one.slice(0, 8)),
      more: Math.max(0, ids.length - few),
    })),
    rest: shown.slice(most).reduce((sum, { ids }) => sum + ids.length, 0),
    each,
  };
}

/** The same for the agent that coordinates it, in the feed. Every word it needs is in here. */
export function stoppedSays(p: Project, stop: Pick<Stop, "id" | "open">, now: Now) {
  const { open, owners, groups, rest } = stopWaits(p, stop, now);
  const where = workspace(p).items.has(stop.id)
    ? "this epic"
    : "the issues picked for this work session";
  const left = open === 1 ? "1 issue is" : `${open} issues are`;
  const says = [
    `Nobody has worked on ${where} for 30 minutes or more, and ${left} still open.`,
    owners
      ? "All of it waits for the owner, who has it in the Inbox. Go on elsewhere until they answer."
      : "See that the work goes on. `waits` says what each issue waits for.",
    ...(rest ? [`${rest} more ${rest === 1 ? "is" : "are"} in \`list\`.`] : []),
  ];
  return {
    open,
    waits: groups.map(({ one, many, issues, more }) => ({
      ...{ for: issues.length > 1 ? many : one, issues },
      ...(more ? { more } : {}),
    })),
    says: says.join(" "),
  };
}

/** One line on Agents, for work that has stopped and that no agent there coordinates. */
export type StoppedRow = {
  id: string;
  /** The epic, or the work session, and the name of the stop. */
  stop: Pick<Stop, "id" | "event">;
  project: Project;
  /** The epic. Left out for the issues picked for a work session. */
  item?: Item;
  key?: string;
  /** When somebody last worked on it, in milliseconds. */
  since: number;
  /** What a few of the open issues wait for. */
  groups: readonly StopGroup[];
  /** Those of them that are gone, or that wait for something else by now, by ID. */
  gone?: ReadonlySet<string>;
  other?: ReadonlySet<string>;
  /** What is so with those by now, in sentences. */
  says?: readonly { text: string; name?: string }[];
  /** How many more are open. */
  more: number;
  waits: StopWaits;
  /** The agent that coordinates it, and that it isn't there. */
  away?: { name: string; says: string };
};
/** What says which work has stopped, as `stopsOf` and `stopWaits` take it. */
export type StopsBy = {
  review: ReviewSetting | undefined;
  now: number;
  there: There | undefined;
  inactive: Inactive;
  up: number;
};
/** Whether an agent that Hub hears from is told of it, so that it isn't the owner's to see. */
export const hears = ({ to }: Stop, there: There | undefined) =>
  to !== null && (!there || heard(there, to));

export function stoppedRow(project: Project, stop: Stop, { review, now, there }: StopsBy) {
  const { id, event, to, at, open } = stop;
  const item = workspace(project).items.get(id);
  const key = itemKeys(project).get(id);
  const away = to !== null && {
    name: to,
    says: `${to} coordinates this, but ${awaySays([to], there)}.`,
  };
  const waits = stopWaits(
    project,
    stop,
    { standard: { review, now }, there },
    { you: true, most: 3, few: 3 },
  );
  const { groups } = waits;
  const row: StoppedRow = {
    ...{ id: `${project.id}:${id}`, stop: { id, event }, project, since: Date.parse(at) },
    ...(item ? { item } : {}),
    ...(key ? { key } : {}),
    ...(away ? { away } : {}),
    ...{ groups, waits, more: unnamed(open, groups) },
  };
  return row;
}
/** How many of what is open isn't named. */
function unnamed(open: Iterable<string>, groups: readonly StopGroup[]) {
  const named = new Set(groups.flatMap(({ ids }) => ids));
  return [...open].filter((id) => !named.has(id)).length;
}
/**
 * What has stopped in these projects and is the owner's to see: nobody coordinates it, or the agent
 * that does isn't there. `there` is undefined while that isn't known, when nobody is called away.
 * What stopped last comes first, so that what stood still long ago hides nothing.
 */
export const stoppedRows = (projects: readonly Project[], by: StopsBy): StoppedRow[] =>
  projects
    .flatMap((project) =>
      stopsOf(project, by, by)
        .filter((stop) => !hears(stop, by.there))
        .map((stop) => stoppedRow(project, stop, by)),
    )
    .sort((a, b) => b.since - a.since);

/**
 * A line as it stood, for as long as the owner is in the page, with what it says by now (B141). No
 * link in it moves: an issue that is gone or that waits for something else keeps its place and its
 * words there, and what is so by now comes after all of them.
 */
export function stoppedStill(had: StoppedRow, is: StoppedRow): StoppedRow {
  const { items } = workspace(is.project);
  const [gone, other] = [new Set<string>(), new Set<string>()];
  const now = new Map<string, { words: Words | undefined; keys: string[]; done: boolean }>();
  for (const { one, ids, issues } of had.groups)
    for (const [i, id] of ids.entries()) {
      const words = is.waits.each.get(id);
      if (words?.one === one) continue;
      (words ? other : gone).add(id);
      const done = !words && items.get(id)?.stage === "Done";
      const by = words?.one ?? `${done}`;
      const same = now.get(by);
      const key = issues[i] ?? "";
      if (same) same.keys.push(key);
      else now.set(by, { words, keys: [key], done });
    }
  return {
    ...is,
    ...{ groups: had.groups, gone, other },
    more: unnamed(is.waits.each.keys(), had.groups),
    says: [...now.values()].map(({ words, keys, done }) => {
      const many = keys.length > 1;
      const who = listed(keys);
      if (!words)
        return {
          text: `${who} ${many ? "are" : "is"}${done ? " done" : "n't part of this any more"}.`,
        };
      const { one, many: all, ...name } = words;
      return { text: `${who} ${many ? "wait" : "waits"} for ${many ? all : one} now.`, ...name };
    }),
  };
}

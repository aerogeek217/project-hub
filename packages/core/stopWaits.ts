import type { Project } from "../contracts";
import type { Item, ReviewSetting } from "../contracts/work";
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
  | { is: "has" | "start"; name: string };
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
  if (who?.kind === "Human") return { is: "has", name: who.name };
  if (returned.has(item.id)) return { is: "correct" };
  if (item.stage === "Doing") return { is: "goOn" };
  return who ? { is: "start", name: who.name } : { is: "take" };
}
/** Whether it is the owner's turn, who has that in the Inbox. */
const owners = (why: Why) =>
  why.is === "answer" ||
  why.is === "read" ||
  (why.is === "check" && !!why.owner) ||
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

export type StopWaits = {
  /** How many issues are open. */
  open: number;
  /** Whether all of them wait for the owner, who has them in the Inbox. */
  owners: boolean;
  /**
   * Issues that wait for the same, by key: first what whoever reads this can do something about.
   * `name` is who stands in `for` by name.
   */
  groups: { for: string; issues: string[]; more: number; name?: string }[];
  /** Issues that aren't in any of these. */
  rest: number;
};
/**
 * What is open in stopped work and what it waits for, `most` groups of it with up to `each` keys.
 * `you` is whether the owner reads it.
 */
export function stopWaits(
  p: Project,
  { id, open }: Pick<Stop, "id" | "open">,
  now: Now,
  { you = false, most = 6, each = 5 }: { you?: boolean; most?: number; each?: number } = {},
): StopWaits {
  const { items } = workspace(p);
  const keys = itemKeys(p);
  const epic = items.get(id);
  // A question on the epic itself holds up all of it.
  const ids = epic && awaitingDecision(epic) ? [id, ...open] : open;
  const groups = new Map<string, { why: Why; issues: string[] }>();
  for (const one of ids) {
    const item = items.get(one);
    if (!item) continue;
    const why = whyOn(p, item, now);
    const by = wordsOf(why, you, false);
    const key = keys.get(one) ?? one.slice(0, 8);
    const had = groups.get(by);
    if (had) had.issues.push(key);
    else groups.set(by, { why, issues: [key] });
  }
  const all = [...groups.values()];
  const first = ({ why }: { why: Why }) => (owners(why) === you ? 0 : 1);
  const shown = [...all].sort((a, b) => first(a) - first(b));
  return {
    open: open.length,
    owners: all.every(({ why }) => owners(why)),
    groups: shown.slice(0, most).map(({ why, issues }) => ({
      for: wordsOf(why, you, issues.length > 1),
      issues: issues.slice(0, each),
      more: Math.max(0, issues.length - each),
      ...nameIn(why),
    })),
    rest: shown.slice(most).reduce((sum, { issues }) => sum + issues.length, 0),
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
    waits: groups.map(({ for: what, issues, more }) => ({
      ...{ for: what, issues },
      ...(more ? { more } : {}),
    })),
    says: says.join(" "),
  };
}

/** One line on Agents, for work that has stopped and that no agent there coordinates. */
export type StoppedRow = {
  id: string;
  project: Project;
  /** The epic. Left out for the issues picked for a work session. */
  item?: Item;
  key?: string;
  /** When somebody last worked on it, in milliseconds. */
  since: number;
  waits: StopWaits;
  /** The agent that coordinates it, and that it isn't there. */
  away?: { name: string; says: string };
};
/**
 * What has stopped in these projects and is the owner's to see: nobody coordinates it, or the agent
 * that does isn't there. `there` is undefined while that isn't known, when nobody is called away.
 * The longest stopped comes first.
 */
export function stoppedRows(
  projects: readonly Project[],
  {
    review,
    now,
    there,
    ...since
  }: {
    review: ReviewSetting | undefined;
    now: number;
    there: There | undefined;
    inactive: Inactive;
    up: number;
  },
): StoppedRow[] {
  const standard = { review, now };
  return projects
    .flatMap((project) =>
      stopsOf(project, standard, since).flatMap((stop): StoppedRow[] => {
        const { id, to, at } = stop;
        if (to !== null && (!there || heard(there, to))) return [];
        const item = workspace(project).items.get(id);
        const key = itemKeys(project).get(id);
        const away = to !== null && {
          name: to,
          says: `${to} coordinates this, but ${awaySays([to], there)}.`,
        };
        return [
          {
            ...{ id: `${project.id}:${id}`, project, since: Date.parse(at) },
            ...(item ? { item } : {}),
            ...(key ? { key } : {}),
            ...(away ? { away } : {}),
            waits: stopWaits(project, stop, { standard, there }, { you: true, most: 3, each: 3 }),
          },
        ];
      }),
    )
    .sort((a, b) => a.since - b.since);
}

import type { Project } from "../contracts";
import type { Item, ReviewLevel, ReviewSetting } from "../contracts/work";
import { sessionLimits } from "../contracts/workSession";
import { itemKeys } from "./keys";
import { levelLine } from "./levelPage";
import { heard, levelNames, levelOf, levelsIn, openWork, type Standard } from "./levels";
import { listed, openOn } from "./requests";
import { lastPieceOf } from "./requirements";
import { agentTasks, takenIn } from "./tiers";
import type { There } from "./trail";
import { inWork } from "./waits";
import { workspace } from "./work";
import { projectSessions } from "./workSession";

/*
 * What the owner reads and picks before a work session starts (B138, W25): some work to leave to
 * one agent, who that is, and what of it still comes to them. The rules are in levels.ts.
 */

/** An epic or an issue the owner can pick, with how many issues are still open in it. */
export type Pickable = { item: Item; key: string; open: number };

/** All there is to pick from: what the owner took in, with something still to do in it. */
export function pickables(p: Project): Pickable[] {
  const { items } = workspace(p);
  const keys = itemKeys(p);
  const steps = agentTasks(p);
  const open = new Map<string, number>();
  for (const item of openWork(p, [...items.keys()], items)) {
    const seen = new Set<string>();
    for (let at: Item | undefined = item; at && !seen.has(at.id); ) {
      seen.add(at.id);
      open.set(at.id, (open.get(at.id) ?? 0) + 1);
      at = at.parent ? items.get(at.parent) : undefined;
    }
  }
  return [...items.values()].flatMap((item) => {
    const n = open.get(item.id);
    const fits = item.kind === "Epic" || item.kind === "Issue";
    if (!n || !fits || !takenIn(item) || steps.has(item.id)) return [];
    return [{ item, key: keys.get(item.id) ?? "", open: n }];
  });
}

/** How many the list shows. More letters find the rest. */
export const pickableShown = 7;
/**
 * What the owner finds by some words of a name, or by a number or its key: epics first, since one
 * is all it takes. With nothing typed these are the epics, or the issues where there are none.
 */
export function findWork(all: readonly Pickable[], query: string, picked: readonly string[]) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const left = all.filter(({ item }) => !picked.includes(item.id));
  const isEpic = ({ item }: Pickable) => item.kind === "Epic";
  const typed = words.length === 1 ? (words[0] ?? "").replace(/^#/, "") : "";
  const rank = (one: Pickable) => {
    const [key, title] = [one.key.toLowerCase(), one.item.title.toLowerCase()];
    if (typed && (key === typed || key.split("-").at(-1) === typed)) return 0;
    const kind = isEpic(one) ? 0 : 1;
    if (words.every((word) => title.includes(word))) return 1 + kind;
    return typed && key.includes(typed) ? 3 + kind : undefined;
  };
  const found = words.length
    ? left
        .flatMap((one) => {
          const at = rank(one);
          return at === undefined ? [] : [{ one, at }];
        })
        .sort((a, b) => a.at - b.at)
        .map(({ one }) => one)
    : left.some(isEpic)
      ? left.filter(isEpic)
      : left;
  return { rows: found.slice(0, pickableShown), more: Math.max(0, found.length - pickableShown) };
}

const issues = (n: number) => `${n} ${n === 1 ? "issue" : "issues"}`;
/** How much is in an epic: "9 open issues". */
export const openWords = (n: number) => `${n} open ${n === 1 ? "issue" : "issues"}`;
/** The work of a session by name: its epic, its one issue, or how many issues there are. */
export function workName(p: Project, picked: readonly string[]) {
  const [first = "", ...rest] = picked;
  return rest.length ? issues(picked.length) : (workspace(p).items.get(first)?.title ?? "1 issue");
}
/** How much the owner reviews in the work of a session, under its name. */
export function checksIn({ level, coordinator }: { level: ReviewLevel; coordinator: string }) {
  if (level === "hands-on") return `${levelLine(level)}.`;
  const says =
    level === "delegated"
      ? "reviews finished work."
      : "looks at finished work first and closes small things. You review the rest.";
  return `${levelNames[level]}: ${coordinator} ${says}`;
}
/** The goals of a session whose owner wrote none: the names of the work they picked. */
export function goalsFrom(p: Project, picked: readonly string[]) {
  const { items } = workspace(p);
  const titles = picked.flatMap((id) => items.get(id)?.title ?? []);
  return titles.length > sessionLimits.objectives
    ? [`Finish these ${issues(titles.length)}`]
    : titles;
}

/**
 * Who most likely coordinates, out of the agents with full access: the one the project goes by,
 * then the one of the last session, then the only one there is, or the only one Hub hears from.
 */
export function usualLead(
  p: Project,
  standard: ReviewSetting | undefined,
  leads: readonly string[],
  there: There | undefined,
) {
  const last = [...projectSessions(p).values()].at(-1)?.coordinator?.name;
  const chosen = levelsIn(p).coordinator ?? standard?.coordinator;
  const known = [chosen, last].find((name) => name !== undefined && leads.includes(name));
  if (known) return known;
  const here = leads.filter((name) => heard(there, name));
  return leads.length === 1 ? leads[0] : here.length === 1 ? here[0] : undefined;
}

/** Named before the rest is counted. */
const named = 3;
const some = (names: string[]) =>
  names.length > named + 1
    ? `${names.slice(0, named).join(", ")} and ${names.length - named} more`
    : listed(names);
export type Before = {
  /** What the session changes about work the owner checks all of now. */
  changes?: string;
  /** What still comes to the owner while it runs, a short line each. */
  yours: string[];
};
/**
 * What the owner reads before they leave some work to an agent: what still comes to them, with
 * their own marks by number, and what this session changes for work they check all of.
 */
export function beforeStart(
  p: Project,
  picked: readonly string[],
  { level, lead }: { level: ReviewLevel; lead: string | undefined },
  standard: Standard,
): Before {
  const { items } = workspace(p);
  const keys = itemKeys(p);
  const who = lead ?? "your coordinator";
  const asks = "Questions from agents, and anything that needs your permission";
  if (level === "hands-on")
    return { yours: ["A plan before an agent starts on an issue", "Everything they finish", asks] };
  const work = openWork(p, picked, items);
  const strict = new Set<string>();
  for (const item of work) {
    const at = levelOf(p, item, items, standard);
    if (at.level !== "hands-on") continue;
    strict.add(at.area ? (items.get(at.area)?.title ?? "an epic") : "this project");
  }
  const marked = [...items.values()].filter(
    (i) => i.ownerCheck && i.stage !== "Done" && takenIn(i) && inWork(i, items, picked),
  );
  const theirs = work.filter((i) => openOn(p, i).some(({ kind }) => kind === "verify")).length;
  const keysOf = (list: Item[]) => some(list.map((i) => keys.get(i.id) ?? i.title));
  const last = work.filter((i) => !i.ownerCheck && lastPieceOf(p, i.id).length);
  return {
    ...(strict.size
      ? {
          changes: `You review everything in ${some([...strict])} now. Until this session ends, ${who} ${
            level === "delegated" ? "reviews finished work" : "looks at finished work first"
          }, and agents start without a plan.`,
        }
      : {}),
    yours: [
      ...(level === "checkpoints"
        ? [`Finished work once ${who} has looked at it, except small things it closes`]
        : []),
      asks,
      `What ${who} did itself${level === "checkpoints" ? "" : " or leaves to you"}`,
      `${level === "checkpoints" ? "All finished work" : "Finished work"}, if Hub hasn't heard from ${who} for 4 hours`,
      "Work with a problem somebody reported, new ideas and new requirements",
      ...(marked.length ? [`${keysOf(marked)}, marked “Require my review”`] : []),
      ...(last.length ? [`${keysOf(last)}, which may be the last for a requirement`] : []),
      ...(theirs ? [`${issues(theirs)} already waiting for your review`] : []),
    ],
  };
}

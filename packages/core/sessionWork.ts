import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { endedSessions } from "./closing";
import { itemKeys } from "./keys";
import { openWork } from "./levels";
import { amount, type NeedKind, type NeedRow } from "./now";
import { openWords, workName } from "./sessionStart";
import { agentTasks, takenIn } from "./tiers";
import { inWork } from "./waits";
import { workspace } from "./work";
import { projectSessions } from "./workSession";

/*
 * What came of the work the owner left to one agent for a session, once that is over (B138): what
 * the agent finished, and what waits for the owner now. The project's Details and the Inbox say the
 * same. Worked out from history, and never stored.
 */

export type SessionResult = {
  project: Project;
  /** The ID of the session. */
  session: string;
  /** What the work goes by. */
  name: string;
  coordinator: string;
  ended: string;
  timeZone: string;
  /** What the agent finished in the session and is still done, in that order. */
  finished: Item[];
  /** What waits for the owner in this work now, as the Inbox has it. */
  waits: NeedRow[];
  /** What else is on hold in it, which nobody goes on with before that is lifted. */
  held: Item[];
  /** How many more of its issues aren't done yet. */
  open: number;
};

/**
 * That of the last session of a project. Undefined while one is open, and for one without work of
 * its own. `needs` is what `needsYou` gives.
 */
export function sessionResult(
  p: Project,
  needs: readonly NeedRow[],
  now: Date,
): SessionResult | undefined {
  const [last] = endedSessions(p, now);
  const newest = [...projectSessions(p).values()].at(-1);
  if (!last?.package || !last.coordinator || newest?.id !== last.id) return undefined;
  const { id, coordinator, package: work, start, timeZone, finished: early } = last;
  const { items } = workspace(p);
  const ended = early ?? last.end;
  const inside = (one: string | undefined) => {
    const item = one && items.get(one);
    return !!item && inWork(item, items, work.items);
  };
  const tasks = agentTasks(p);
  const done = new Set<string>();
  for (const { work: w, at, revision, agent } of p.history) {
    if (!w || !("item" in w)) continue;
    const { item } = w;
    const during =
      Date.parse(at) >= Date.parse(start) &&
      (early ? revision < last.revision : Date.parse(at) < Date.parse(ended));
    if (item.stage !== "Done") done.delete(item.id);
    else if (during && agent === coordinator.name && !done.has(item.id)) done.add(item.id);
  }
  const finished = [...done].flatMap((one) => {
    const item = items.get(one);
    return item && !tasks.has(one) && inside(one) ? [item] : [];
  });
  const waits = needs
    .filter((r) => r.projectId === p.id)
    .flatMap((r) => {
      if (!r.about) return inside(r.itemId) ? [r] : [];
      const some = r.about.filter(inside).length;
      return some ? [{ ...r, ...(r.many ? { many: some } : {}) }] : [];
    });
  // Each of its issues is told of once.
  const told = new Set(waits.flatMap((r) => r.about ?? r.itemId ?? []));
  const held = [...items.values()].filter(
    (i) =>
      i.hold &&
      i.stage !== "Done" &&
      takenIn(i) &&
      !tasks.has(i.id) &&
      !told.has(i.id) &&
      inside(i.id),
  );
  for (const { id: one } of held) told.add(one);
  return {
    project: p,
    session: id,
    name: workName(p, work.items),
    coordinator: coordinator.name,
    ended,
    timeZone,
    finished,
    waits,
    held,
    open: openWork(p, work.items, items).filter((i) => !told.has(i.id)).length,
  };
}

/** One row of what came of it. What isn't in its list any more says how it stands by now. */
export type CameRow = { id: string; key?: string | undefined; title: string; says: string } & (
  | { need: string }
  | { item: string }
);
/**
 * Each list of that as it was put on the page, with what every row says now, so that nothing moves
 * while the owner reads (B141). `had` is of the same session.
 */
export function cameRows(had: SessionResult, now: SessionResult) {
  const { project: p } = now;
  const keys = itemKeys(p);
  const { items } = workspace(p);
  const newest = new Map(now.waits.map((r) => [r.id, r]));
  const waits = had.waits.map((was): CameRow => {
    const { id, key, title, kind, itemId } = newest.get(was.id) ?? was;
    if (newest.has(id) || !itemId) return { id, key, title, need: id, says: waitsAs[kind] };
    return { id, key, title, item: itemId, says: "Doesn't wait for you any more" };
  });
  const rows = (all: readonly Item[], says: (item: Item) => string) =>
    all.map((was): CameRow => {
      const item = items.get(was.id) ?? was;
      return {
        id: was.id,
        key: keys.get(was.id),
        title: item.title,
        item: was.id,
        says: says(item),
      };
    });
  return {
    waits,
    held: rows(had.held, (item) => item.hold || "Not on hold any more"),
    finished: rows(had.finished, (item) => (item.stage === "Done" ? "" : "Open again")),
  };
}

const count = (n: number, one: string) => (n ? [`${n} ${one}${n === 1 ? "" : "s"}`] : []);
/** "6 issues", "1 issue and 1 epic". */
function kindsOf(all: readonly Item[]) {
  const of = (...kinds: Item["kind"][]) => all.filter(({ kind }) => kinds.includes(kind)).length;
  return [
    ...count(of("Issue", "Subtask"), "issue"),
    ...count(of("Epic"), "epic"),
    ...count(of("Milestone"), "milestone"),
  ].join(" and ");
}
/** "Planner finished 6 issues and 1 epic, and 2 things wait for you." What is on hold comes last. */
export function resultWords({ coordinator, finished, waits, held }: SessionResult) {
  const did = finished.length
    ? `${coordinator} finished ${kindsOf(finished)}`
    : `${coordinator} didn't finish anything`;
  const n = amount(waits);
  const holds = held.length && `${kindsOf(held)} ${held.length === 1 ? "is" : "are"} on hold`;
  const left = n === 0 ? "nothing from it waits" : n === 1 ? "1 thing waits" : `${n} things wait`;
  if (!holds) return `${did}, and ${left} for you.`;
  return n ? `${did}, ${left} for you, and ${holds}.` : `${did}, and ${holds}.`;
}
/** What isn't done besides that, under those words. */
export function stillWords({ waits, held, open }: SessionResult) {
  const n = amount(waits) + held.length;
  if (!open) return n ? "Nothing else in it is open." : "Everything in it is done.";
  const besides = n ? ` besides ${n === 1 ? "that" : "those"}` : "";
  return `${openWords(open)} ${open === 1 ? "is" : "are"} left${besides}.`;
}

/** What each of those is, under its title. */
export const waitsAs: Record<NeedKind, string> = {
  approve: "Needs your permission",
  session: "An agent's window is waiting",
  plan: "A plan to agree on",
  decide: "A question",
  discuss: "A message",
  verify: "To review",
  review: "To review",
  triage: "New bugs and ideas",
  handoff: "Handed to you",
  wake: "An agent to wake",
  note: "A note",
  rules: "Your rules for agents",
  revisit: "To look at again",
};

const week = 7 * 86_400_000;
/** The sessions the Inbox still tells of: those that ended in the last week, the latest first. */
export function endedLately(
  projects: readonly Project[],
  needs: readonly NeedRow[],
  now: number,
): SessionResult[] {
  return projects
    .flatMap((p) => sessionResult(p, needs, new Date(now)) ?? [])
    .filter(({ ended }) => now - Date.parse(ended) < week)
    .sort((a, b) => b.ended.localeCompare(a.ended));
}

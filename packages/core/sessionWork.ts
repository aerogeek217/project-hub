import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { endedSessions } from "./closing";
import { openWork } from "./levels";
import { amount, type NeedKind, type NeedRow } from "./now";
import { openWords, workName } from "./sessionStart";
import { agentTasks } from "./tiers";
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
  /** How many of its issues aren't done yet. */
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
  return {
    project: p,
    session: id,
    name: workName(p, work.items),
    coordinator: coordinator.name,
    ended,
    timeZone,
    finished,
    waits,
    open: openWork(p, work.items, items).length,
  };
}

const count = (n: number, one: string) => (n ? [`${n} ${one}${n === 1 ? "" : "s"}`] : []);
/** "Planner finished 6 issues and 1 epic, and 2 things wait for you." */
export function resultWords({ coordinator, finished, waits }: SessionResult) {
  const of = (...kinds: Item["kind"][]) =>
    finished.filter(({ kind }) => kinds.includes(kind)).length;
  const what = [
    ...count(of("Issue", "Subtask"), "issue"),
    ...count(of("Epic"), "epic"),
    ...count(of("Milestone"), "milestone"),
  ];
  const did = what.length
    ? `${coordinator} finished ${what.join(" and ")}`
    : `${coordinator} didn't finish anything`;
  const n = amount(waits);
  const left = n === 0 ? "nothing from it waits" : n === 1 ? "1 thing waits" : `${n} things wait`;
  return `${did}, and ${left} for you.`;
}
/** What isn't done, under those words. */
export const stillWords = ({ open }: SessionResult) =>
  open ? `${openWords(open)} ${open === 1 ? "is" : "are"} left.` : "Everything in it is done.";

/** What each of those is, under its title. */
export const waitsAs: Record<NeedKind, string> = {
  approve: "Needs your permission",
  session: "An agent's window is waiting",
  plan: "A plan to agree on",
  decide: "A question",
  discuss: "A message",
  verify: "To check",
  review: "To check",
  triage: "New bugs and ideas",
  handoff: "Handed to you",
  note: "A note",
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

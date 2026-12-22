import type { Project } from "../contracts";
import { folded, type Item, type ReviewSetting, type WorkEvent } from "../contracts/work";
import { assignmentClock, type Stint, timeGate } from "./assignments";
import { feedEvents } from "./feed";
import { planWaits } from "./levels";
import { agentTasks, perProject } from "./tiers";
import { blockedBy, reserved, workAbove, workspace } from "./work";
import { openSession, projectSessions } from "./workSession";

/**
 * What a coordinator has to act on and no history entry says (PH-8, ADR 0056):
 * time that is running out, and work that has become free. Worked out for a
 * given time and never stored. What entries say is in feed.ts.
 */

const minute = 60_000;
/** Minutes before a cutoff or a deadline at which it is near, unless the reader says otherwise. */
export const usualLead = 15;

type About = {
  /**
   * The alert's name. It stays the same while nothing has changed, and what
   * comes after a change has another: this is how it is shown only once.
   */
  event: string;
  /** The item, or the work session for `deadline`. */
  id: string;
  /** The time it is about: when the report was due, when the time ends, when the work was freed. */
  at: string;
  /** Who it waits on: the worker, the agent it is for, or nobody in particular. */
  to: string | null;
};
export type Alert = About &
  (
    | { kind: "late"; last: Stint["last"] }
    | {
        kind: "cutoff";
        /** Whether the time is up, or only nearly. */
        passed: boolean;
        cutoffBy: "assignment" | "session";
        /** Whether somebody still holds the item, or their claim ran out without a word. */
        work: "working" | "lapsed";
        last: Stint["last"];
      }
    | { kind: "deadline" }
    | { kind: "reassess" }
    | { kind: "ready"; because: { event: number; type: WorkEvent["type"]; id: string } }
  );
type Freed = { at: string; event: number; type: WorkEvent["type"]; id: string };

/**
 * Which items list a path that overlaps another, as `overlap` in work.ts has
 * it: the same path, one above it or one below. Kept as an index, because a
 * replay asks for every start and stop in the project's history.
 */
export class Paths {
  /** Items by each path they list, and by every path above one they list. */
  private at = new Map<string, Set<string>>();
  private below = new Map<string, Set<string>>();
  private lists = new Map<string, string[]>();
  /** The path itself and all those above it. */
  private up(path: string) {
    const segments = folded(path).split("/");
    return segments.map((_, i) => segments.slice(0, i + 1).join("/"));
  }
  set(id: string, paths: string[]) {
    const old = this.lists.get(id) ?? [];
    if (old.join("\n") === paths.join("\n")) return;
    for (const path of old) {
      this.at.get(folded(path))?.delete(id);
      for (const above of this.up(path)) this.below.get(above)?.delete(id);
    }
    const add = (map: Map<string, Set<string>>, path: string) =>
      map.set(path, (map.get(path) ?? new Set()).add(id));
    for (const path of paths) {
      add(this.at, folded(path));
      for (const above of this.up(path)) add(this.below, above);
    }
    this.lists.set(id, paths);
  }
  touching(paths: string[]) {
    const out = new Set<string>();
    for (const path of paths) {
      for (const id of this.below.get(folded(path)) ?? []) out.add(id);
      for (const above of this.up(path)) for (const id of this.at.get(above) ?? []) out.add(id);
    }
    return out;
  }
}
/**
 * The entry that last freed each item that something held back, while nobody
 * has taken it up since. What held it back: a hold, a prerequisite, another
 * item's reservation, the Later lane, or that the owner had not accepted it.
 */
const freed = perProject((p): ReadonlyMap<string, Freed> => {
  const tasks = agentTasks(p);
  // An entry that waits on the same item in the feed tells it already.
  const told = new Set(feedEvents(p).flatMap((e) => (e.state === "info" ? [] : [e.event])));
  const items = new Map<string, Item>();
  /** What each open item writes, and what each item holds now. */
  const writes = new Paths();
  /** Which items have ever named another as a prerequisite. */
  const waiting = new Map<string, Set<string>>();
  const holding = new Paths();
  const barred = new Set<string>();
  const out = new Map<string, Freed>();
  const isOpen = (i: Item) => i.stage === "To do" || i.stage === "Doing";
  const isBarred = (i: Item) =>
    i.suggestion === "open" ||
    i.suggestion === "dismissed" ||
    i.lane === "Later" ||
    !!i.hold ||
    blockedBy(i, items).length > 0 ||
    [...holding.touching(i.resources ?? [])].some((id) => id !== i.id && !isPartOf(id, i));
  /** What an agent's step or a bug from a check holds is part of the work above it (B59, B60). */
  const isPartOf = (id: string, i: Item) => {
    const part = items.get(id);
    return (
      !!part &&
      (tasks.has(id) || part.found !== undefined) &&
      workAbove(part, items).some((above) => above.id === i.id)
    );
  };
  for (const { work, revision, at } of p.history) {
    if (!work || !("item" in work)) continue;
    const { item, type } = work;
    const before = items.get(item.id);
    items.set(item.id, item);
    const [was, holds] = [before ? reserved(before) : [], reserved(item)];
    holding.set(item.id, holds);
    writes.set(item.id, isOpen(item) ? (item.resources ?? []) : []);
    const same = was.join("\n") === holds.join("\n");
    for (const id of item.dependencies)
      waiting.set(id, (waiting.get(id) ?? new Set()).add(item.id));
    // Only these can have changed: the item, what waits for it, and what writes the same files.
    const touched = writes.touching(same ? [] : [...was, ...holds]);
    for (const id of new Set([item.id, ...(waiting.get(item.id) ?? []), ...touched])) {
      const i = items.get(id);
      if (!i) continue;
      const open = isOpen(i);
      if ((i.kind !== "Issue" && i.kind !== "Subtask") || tasks.has(i.id)) continue;
      const held = !!i.lease && Date.parse(i.lease.until) > Date.parse(at);
      const bars = open && isBarred(i);
      if (!open || bars || held) out.delete(i.id);
      else if (barred.has(i.id) && !(i.id === item.id && told.has(revision)))
        out.set(i.id, { at, event: revision, type, id: item.id });
      // Work that closed or went to review starts afresh when it comes back.
      if (bars) barred.add(i.id);
      else barred.delete(i.id);
    }
  }
  return out;
});

/**
 * Every alert that holds at a given time, in the order of the times they are about. `standard`
 * is how much the owner checks by default: in Hands-on, work isn't ready until they have
 * approved a plan for it (B63).
 */
export function alertsOf(
  p: Project,
  now: Date,
  standard: ReviewSetting | undefined,
  lead = usualLead,
): Alert[] {
  const at = now.getTime();
  const near = (time: string) => at >= Date.parse(time) - lead * minute;
  const out: Alert[] = [];
  const session = openSession(projectSessions(p), now);
  if (session && near(session.end))
    out.push({
      event: `deadline@${session.end}`,
      kind: "deadline",
      id: session.id,
      at: session.end,
      to: session.coordinator?.name ?? null,
    });
  const { items } = workspace(p);
  for (const item of items.values()) {
    // Work that is delivered or closed has none.
    if (item.stage !== "To do" && item.stage !== "Doing") continue;
    const { id } = item;
    const gate = timeGate(p, item, now);
    const since = freed(p).get(id);
    if (since && !gate && !planWaits(p, item, items, standard)) {
      const { at, ...because } = since;
      const to = item.assignee?.name ?? null;
      out.push({ event: `ready@${since.event}`, kind: "ready", id, at, to, because });
    }
    const clock = assignmentClock(p, item, now);
    const last = clock?.workers.at(-1);
    if (!clock || !last) continue;
    const to = last.worker?.name ?? null;
    const { state, cutoff, cutoffBy, checkpoint, reassess } = clock;
    if ((state === "working" || state === "lapsed") && cutoff && cutoffBy) {
      const passed = at >= Date.parse(cutoff);
      // Until it passes, an end the session shares is said once, for the session.
      if (passed || (cutoff !== session?.end && near(cutoff)))
        out.push({
          event: `cutoff@${cutoff}`,
          kind: "cutoff",
          id,
          at: cutoff,
          to,
          passed,
          cutoffBy,
          work: state,
          last: last.last,
        });
    }
    // Once time is up or paused no report is owed, and there is no plan to look at.
    if (gate) continue;
    if (checkpoint?.overdue && checkpoint.next)
      out.push({
        event: `late@${checkpoint.next}`,
        kind: "late",
        id,
        at: checkpoint.next,
        to,
        last: last.last,
      });
    if (reassess?.due && reassess.at)
      out.push({
        event: `reassess@${reassess.at}`,
        kind: "reassess",
        id,
        at: reassess.at,
        to: session?.coordinator?.name ?? null,
      });
  }
  return out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

import type { Project } from "../contracts";
import { folded, type Item, type ReviewSetting, type WorkEvent } from "../contracts/work";
import { assignmentClock, type Stint, timeGate } from "./assignments";
import { feedEvents } from "./feed";
import { epicOf, heldByEpic, type Inactive, restsWith } from "./later";
import { planOn, type Standard } from "./levels";
import { type Dealt, type Stop, stopMs, stoppedAt, stopsOf, toldOf } from "./stops";
import { agentTasks, perProject, takenIn } from "./tiers";
import { lookDue, sameName, wakerOf, wakeWait } from "./wakeUps";
import { blockedBy, reserved, workAbove, workspace } from "./work";
import { openSession, projectSessions } from "./workSession";

/**
 * What a coordinator has to act on and no history entry says (PH-8, ADR 0056):
 * time that is running out, work that has become free, and work that has stopped.
 * Worked out for a given time and never stored. What entries say is in feed.ts.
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
  /** The item, or the work session for `deadline`, and for issues of one that have stopped. */
  id: string;
  /**
   * The time it is about: when the report was due, when the time ends, when the work was freed, or
   * when somebody last worked on it.
   */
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
    /** It is time to look whether what released work waits for is over (B182). Only for `to`. */
    | { kind: "look"; for: string }
    | { kind: "ready"; because: { event: number; type: WorkEvent["type"]; id: string } }
    /** Only for the agent in `to`: see `isFor`. */
    | { kind: "stopped"; open: Stop["open"] }
  );
/**
 * Whether an agent finds it in its feed: that work has stopped only the one that coordinates it, and
 * that it is time to look only the one that has to wake an agent for it.
 */
export const isFor = (a: Alert, agent: string) =>
  (a.kind !== "stopped" && a.kind !== "look") || sameName(a.to ?? undefined, agent);
/**
 * Those for an agent, by what it has dealt with. Whoever hears that work has stopped isn't told of a
 * late report in there, nor of the same issues with their work session: not then, and not later while
 * nobody has worked on them, also when the stop itself is away since Hub has only just started. Once
 * the work is assigned anew after that, a late report is told.
 */
export function alertsFor(
  p: Project,
  alerts: readonly Alert[],
  agent: string,
  dealt: readonly Dealt[],
): Alert[] {
  const all = alerts.filter((a) => isFor(a, agent));
  const { items } = workspace(p);
  const now = new Map(
    all.flatMap((a) =>
      a.kind === "stopped" ? a.open.map((id) => [id, Date.parse(a.at)] as const) : [],
    ),
  );
  const told = toldOf(p, dealt);
  return all.flatMap((a): Alert[] => {
    if (a.kind === "late") {
      const { assigned = a.last.at } = items.get(a.id)?.assignment ?? {};
      // Nobody hears of a stop before it is that old, so what was assigned by then was told with it.
      const at = Math.max(Date.parse(a.last.at), Date.parse(assigned) - stopMs);
      return at <= (now.get(a.id) ?? 0) || told(a.id, { at }) ? [] : [a];
    }
    if (a.kind !== "stopped" || items.has(a.id)) return [a];
    const event = stoppedAt(a.event) ?? 0;
    const open = a.open.filter((id) => !told(id, { event }));
    return open.length ? [{ ...a, open }] : [];
  });
}
/**
 * The first `most` of some alerts: what is urgent, then what has stopped, then what can start. What
 * is urgent gets all the places it needs, except one for each of the others that there is. Those two
 * share the rest, and one gets what the other doesn't need.
 */
export function firstAlerts<T extends { a: Alert }>(rows: readonly T[], most: number): T[] {
  const stops = rows.filter(({ a }) => a.kind === "stopped");
  const ready = rows.filter(({ a }) => a.kind === "ready");
  const kept = Math.min(1, stops.length) + Math.min(1, ready.length);
  const urgent = rows
    .filter(({ a }) => a.kind !== "stopped" && a.kind !== "ready")
    .slice(0, most - kept);
  const left = most - urgent.length;
  const stopped = stops.slice(0, Math.max(Math.ceil(left / 2), left - ready.length));
  return [...urgent, ...stopped, ...ready.slice(0, left - stopped.length)];
}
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
type Bars = {
  /**
   * The entry that last freed each item that something held back, while nobody
   * has taken it up since. What held it back: a hold, a prerequisite, another
   * item's reservation, an epic under Later, or that the owner had not accepted it.
   */
  freed: ReadonlyMap<string, Freed>;
  /** What one of those holds back now. */
  barred: ReadonlySet<string>;
  /** The entry with which an item was new, or somebody last had it, or it was last delivered or closed. */
  begun: ReadonlyMap<string, number>;
  /** The entry that last put an item where it is. */
  placed: ReadonlyMap<string, number>;
  /** The entries that wait, or waited, on their own item in the feed. An alert would repeat one. */
  told: ReadonlySet<number>;
};
/**
 * What the history says of each item that can wait for something. How much the owner checks
 * isn't in it, since the default for that changes without a revision.
 */
const bars = perProject((p): Bars => {
  const tasks = agentTasks(p);
  const told = new Set(feedEvents(p).flatMap((e) => (e.state === "info" ? [] : [e.event])));
  const items = new Map<string, Item>();
  /** What each open item writes, and what each item holds now. */
  const writes = new Paths();
  /** Which items have ever named another as a prerequisite. */
  const waiting = new Map<string, Set<string>>();
  const holding = new Paths();
  const barred = new Set<string>();
  const begun = new Map<string, number>();
  const placed = new Map<string, number>();
  const out = new Map<string, Freed>();
  const isOpen = (i: Item) => i.stage === "To do" || i.stage === "Doing";
  const isBarred = (i: Item, at: string) =>
    !takenIn(i) ||
    !!heldByEpic(p, i, items, { now: Date.parse(at) }) ||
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
    if (!before || !isOpen(item) || item.lease) begun.set(item.id, revision);
    if (before?.parent !== item.parent || before.kind !== item.kind) placed.set(item.id, revision);
    const [was, holds] = [before ? reserved(before) : [], reserved(item)];
    holding.set(item.id, holds);
    writes.set(item.id, isOpen(item) ? (item.resources ?? []) : []);
    const same = was.join("\n") === holds.join("\n");
    for (const id of item.dependencies)
      waiting.set(id, (waiting.get(id) ?? new Set()).add(item.id));
    // Only these can have changed: the item, what waits for it, and what writes the same files.
    const touched = writes.touching(same ? [] : [...was, ...holds]);
    // And everything in an epic, when that went under Later or came from there.
    const isLater = (i: Item | undefined) => i?.lane === "Later" && i.stage !== "Done";
    const turned = item.kind === "Epic" && isLater(before) !== isLater(item);
    const inIt = turned
      ? [...items.values()].filter((i) => epicOf(p, i, items)?.id === item.id).map(({ id }) => id)
      : [];
    for (const id of new Set([item.id, ...(waiting.get(item.id) ?? []), ...touched, ...inIt])) {
      const i = items.get(id);
      if (!i) continue;
      const open = isOpen(i);
      if ((i.kind !== "Issue" && i.kind !== "Subtask") || tasks.has(i.id)) continue;
      const held = !!i.lease && Date.parse(i.lease.until) > Date.parse(at);
      const stuck = open && isBarred(i, at);
      if (!open || stuck || held) out.delete(i.id);
      else if (barred.has(i.id)) out.set(i.id, { at, event: revision, type, id: item.id });
      // Work that closed or went to review starts afresh when it comes back.
      if (stuck) barred.add(i.id);
      else barred.delete(i.id);
    }
  }
  return { freed: out, barred, begun, placed, told };
});
/**
 * The entry since which an agent could start some work that had to wait, or undefined when it
 * has to wait still, never had to, or was taken up since. Where the owner approves plans first
 * (B63) that is the later of two: what held the work back going away, and their yes. A yes to a
 * plan for the work above it counts when the item was there to be freed by it. The caller looks
 * at the time of timed work.
 */
export function freeSince(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
): Freed | undefined {
  const { freed, barred, begun, placed } = bars(p);
  const free = freed.get(item.id);
  const plan = planOn(p, item, items, standard);
  if (!plan) return free;
  const { since } = plan;
  if (plan.state !== "approved" || !since || barred.has(item.id)) return undefined;
  if (free && free.event > since.event) return free;
  if (since.event < (begun.get(item.id) ?? 0)) return undefined;
  // Put under the approved work only later, it isn't what the yes let start.
  for (let at: Item | undefined = item; at && at.id !== since.on; ) {
    if (since.event < (placed.get(at.id) ?? 0)) return undefined;
    at = at.parent ? items.get(at.parent) : undefined;
  }
  const entry = p.history.find((e) => e.revision === since.event);
  return entry?.work && { at: entry.at, event: since.event, type: entry.work.type, id: since.on };
}

/**
 * Every alert that holds at a given time, in the order of the times they are about, and then what
 * has stopped, the last one first. `firstAlerts` has the order in the feed. `standard` is how much
 * the owner checks by default: in Hands-on, work isn't ready until they have approved a plan (B63). A yes to that plan is in the feed already, and one to a plan for
 * the work above it frees this item with no entry of its own. `up` is since when agents could work.
 */
export function alertsOf(
  p: Project,
  now: Date,
  standard: ReviewSetting | undefined,
  lead = usualLead,
  inactive?: Inactive,
  up = 0,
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
    const wake = wakeWait(item, at);
    if (wake?.look && !item.hold && lookDue(wake, at)) {
      const to = wakerOf(p, item, items, { review: standard, now: at });
      const { look, for: what } = wake;
      // The owner has it in the Inbox, whatever the time.
      if (to) out.push({ event: `look@${look}`, kind: "look", id, at: look, to, for: what });
    }
    // What the owner gave somebody by name was told to them as that.
    const waits =
      gate ||
      (wake && !wake.over) ||
      heldByEpic(p, item, items, { now: at }) ||
      restsWith(p, item, items, { inactive });
    const since = waits ? undefined : freeSince(p, item, items, { review: standard, now: at });
    // An entry that waits on the same item in the feed tells it already.
    if (since && !(since.id === id && bars(p).told.has(since.event))) {
      const { at, event, type } = since;
      const to = item.assignee?.name ?? null;
      const because = { event, type, id: since.id };
      out.push({ event: `ready@${event}`, kind: "ready", id, at, to, because });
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
    if (checkpoint?.next) {
      const next = Date.parse(checkpoint.next);
      const given = Date.parse(item.assignment?.assigned ?? last.last.at);
      const who = item.assignee?.name ?? null;
      // Once nobody has it any more, work that is given to another agent, or again when its report
      // was late already, owes one from then on.
      const anew =
        !!last.ended && given >= Date.parse(last.ended.at) && (who !== to || given >= next);
      const due = anew ? given + checkpoint.every * minute : next;
      const when = new Date(due).toISOString();
      if (at >= due)
        out.push({
          event: `late@${when}`,
          kind: "late",
          id,
          at: when,
          to: anew ? who : to,
          last: last.last,
        });
    }
    if (reassess?.due && reassess.at)
      out.push({
        event: `reassess@${reassess.at}`,
        kind: "reassess",
        id,
        at: reassess.at,
        to: session?.coordinator?.name ?? null,
      });
  }
  const stops = stopsOf(p, { review: standard, now: at }, { inactive, up });
  return [
    ...out.sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
    ...stops.map((stop) => ({ kind: "stopped" as const, ...stop })),
  ];
}

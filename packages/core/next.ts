import type { Project } from "../contracts";
import { leftAlone, type ProjectStatus } from "../contracts/preferences";
import type { Item, ReviewSetting } from "../contracts/work";
import { markedAt } from "./computerOnly";
import { counted, nextUpCompare } from "./focus";
import { itemKeys } from "./keys";
import { epicOf, heldByEpic, type Inactive, restsWith } from "./later";
import { claimWaits } from "./levels";
import { hubNames, type Names } from "./names";
import { closedTo } from "./reach";
import { agentTasks, perProject, takenIn } from "./tiers";
import { waitsAbove } from "./trail";
import { blockedBy, gateOf, reservedBy, scopeRequired, sharing, workspace } from "./work";

/**
 * What is next (B114, B153, ADR 0065, ADR 0077): the owner's planned work in the order of the
 * backlog, and what keeps each item from starting. The backlog, the board, Ready to dispatch and
 * the `next` tool all ask here, so they can't disagree. Pure, and it writes nothing.
 */
export type Rank = (priority: string) => number;

/** The order of priorities as the owner keeps them in Settings, highest first. */
export function rankBy(priorities: readonly { id: string }[]): Rank {
  const at = new Map(priorities.map((r, i) => [r.id, i]));
  return (priority) => at.get(priority) ?? priorities.length;
}

/** Planned work that nobody has begun, as it was added. */
const unbegun = perProject((p) => {
  const { items } = workspace(p);
  const agent = agentTasks(p);
  const rows = [...items.values()].filter(
    (i) =>
      i.stage === "To do" &&
      counted(i) &&
      !agent.has(i.id) &&
      takenIn(i) &&
      !waitsAbove(p, i, items),
  );
  return { rows, order: new Map(rows.map((i, at) => [i.id, at])) };
});
/**
 * The same in the order of the backlog: what agents take next, and apart from that what waits for
 * an epic under Later. An open work session can bring some of that in, so it depends on the time.
 */
export function nextWork(p: Project, rank: Rank, now = Date.now()) {
  const { rows, order } = unbegun(p);
  const { items } = workspace(p);
  const held = new Map<string, Item>();
  for (const item of rows) {
    const epic = heldByEpic(p, item, items, { now });
    if (epic) held.set(item.id, epic);
  }
  const all = [...rows].sort(nextUpCompare(p, rank, order));
  return {
    planned: all.filter(({ id }) => !held.has(id)),
    waits: all.flatMap((item) => {
      const epic = held.get(item.id);
      return epic ? [{ item, epic }] : [];
    }),
  };
}
/**
 * Where some work would stand in the backlog once an answer has left it as `then`, counted from 1,
 * so that the owner reads it before they answer (W21). Undefined for what wouldn't be there.
 */
export function placeThen(p: Project, then: Item, rank: Rank, now = Date.now()) {
  const { items } = workspace(p);
  const after = new Map(items).set(then.id, then);
  if (then.stage !== "To do" || !counted(then) || agentTasks(p).has(then.id)) return undefined;
  if (!takenIn(then) || waitsAbove(p, then, after)) return undefined;
  if (heldByEpic(p, then, after, { now })) return undefined;
  const { order } = unbegun(p);
  let at = -1;
  for (const { id } of items.values()) {
    if (id === then.id) break;
    at = order.get(id) ?? at;
  }
  const compare = nextUpCompare(p, rank, new Map(order).set(then.id, at + 0.5));
  const before = plannedWork(p, rank, now).filter((i) => i.id !== then.id && compare(i, then) < 0);
  return before.length + 1;
}
/** What agents take next, the first first. */
export const plannedWork = (p: Project, rank: Rank, now = Date.now()): Item[] =>
  nextWork(p, rank, now).planned;

export const barReasons = [
  "computer",
  "cloud",
  "inactive",
  "claimed",
  "assigned",
  "held",
  "over",
  "sessionPaused",
  "blocked",
  "reserved",
  "plan",
] as const;
/** Why an item can't start, with the keys or the name in the way where there are any. */
export type Bar = { reason: (typeof barReasons)[number]; by?: string[] };

/**
 * Everything that keeps one item from starting, for whoever asks. `agent` is the name of an
 * agent: what is assigned to it isn't in its own way. `standard` is the owner's default review
 * level, which decides whether a plan comes first (B63). `client` says whether whoever asks is in
 * the cloud, where work that is only for the owner's computer isn't for them (B191).
 */
export function barsOn(
  p: Project,
  item: Item,
  {
    agent,
    client,
    standard,
    now,
  }: { agent?: string; client?: string; standard?: ReviewSetting; now: number },
): Bar[] {
  const { items } = workspace(p);
  const keys = itemKeys(p);
  const named = (ids: readonly string[]) => ids.map((id) => keys.get(id) ?? id);
  const bars: Bar[] = [];
  const closed = closedTo(p, client, item, items, now);
  if (closed) bars.push({ reason: closed });
  const live = !!item.lease && Date.parse(item.lease.until) > now;
  if (live) bars.push({ reason: "claimed", ...(item.worker ? { by: [item.worker.name] } : {}) });
  // Handed to someone, or given to them: theirs, also before they have claimed it.
  const others = [item.worker, item.assignee].filter(
    (who) => who && !(who.kind === "Agent" && who.name === agent),
  );
  if (!live && others.length)
    bars.push({ reason: "assigned", by: [...new Set(others.flatMap((who) => who?.name ?? []))] });
  if (item.hold) bars.push({ reason: "held" });
  const gate = gateOf(p, item, items, new Date(now));
  if (gate) bars.push({ reason: gate.reason });
  const blocked = blockedBy(item, items);
  if (blocked.length) bars.push({ reason: "blocked", by: named(blocked) });
  const reserved = reservedBy(item, items, sharing(p, now));
  if (reserved.length)
    bars.push({ reason: "reserved", by: named([...new Set(reserved.map((r) => r.id))]) });
  if (claimWaits(p, item, items, { review: standard, now })) bars.push({ reason: "plan" });
  return bars;
}

export type NextRow = {
  projectId: string;
  project: string;
  revision: number;
  id: string;
  key: string;
  title: string;
  /** The epic it belongs to, and the lane the owner has that in. */
  epic?: string;
  lane?: string;
  priority: string;
  /** Whether the caller could claim it now. */
  ready: boolean;
  /** It is assigned to the caller by name. */
  yours?: true;
  bars?: Bar[];
  /** It's only for agents on the owner's computer (B191). */
  computerOnly?: true;
  /** Whoever claims it has to say what it writes, as this project asks (B72). */
  scopeRequired?: true;
};

/**
 * The statuses of projects that the owner has set aside or finished, so nobody is sent there, each
 * with its name.
 */
export const inactiveStatuses = (statuses: readonly ProjectStatus[]): Inactive =>
  new Map(statuses.filter(leftAlone).map(({ id, name = id }) => [id, name]));

/** Every planned item of these projects, in order: by project priority, then as in the backlog. */
export function nextRows(
  projects: readonly Project[],
  rank: Rank,
  o: {
    agent?: string;
    client?: string;
    standard?: ReviewSetting;
    inactive?: Inactive;
    now?: number;
  } = {},
): NextRow[] {
  const now = o.now ?? Date.now();
  return byPriority(projects, rank).flatMap((p) => {
    const keys = itemKeys(p);
    const scoped = scopeRequired(p);
    const { items } = workspace(p);
    return plannedWork(p, rank, now).map((item) => {
      const epic = epicOf(p, item, items);
      const bars = barsOn(p, item, { ...o, now });
      const rests = restsWith(p, item, items, o);
      if (rests) bars.unshift({ reason: "inactive", by: [rests] });
      const mine = item.assignee?.kind === "Agent" && item.assignee.name === o.agent;
      return {
        projectId: p.id,
        project: p.title,
        revision: p.revision,
        id: item.id,
        key: keys.get(item.id) ?? item.id,
        title: item.title,
        ...(epic ? { epic: keys.get(epic.id) ?? epic.id, lane: epic.lane } : {}),
        priority: item.priority ?? p.priority,
        ready: !bars.length,
        ...(mine ? { yours: true as const } : {}),
        ...(bars.length ? { bars } : {}),
        ...(markedAt(item, items) ? { computerOnly: true as const } : {}),
        ...(scoped && item.resources === undefined ? { scopeRequired: true as const } : {}),
      };
    });
  });
}
/** How much planned work of these projects waits for epics under Later, which nobody is offered. */
export const laterCount = (projects: readonly Project[], rank: Rank, now = Date.now()) =>
  projects.reduce((sum, p) => sum + nextWork(p, rank, now).waits.length, 0);
/** The same in words, for the agent that asks what is next. */
export const laterSays = (n: number, names: Names = hubNames) =>
  `${n} more ${n === 1 ? "waits for an epic" : "wait for epics"} that the owner has under ${names.Later}. Leave ${n === 1 ? "it" : "them"} alone, unless the owner gives you one by name or puts it in a work session.`;
export const byPriority = (projects: readonly Project[], rank: Rank) =>
  projects
    .slice()
    .sort((a, b) => rank(a.priority) - rank(b.priority) || a.title.localeCompare(b.title));
/** How many rows `next` gives at a time. */
export const nextPage = 25;

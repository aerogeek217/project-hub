import type { Project } from "../contracts";
import { leftAlone, type ProjectStatus } from "../contracts/preferences";
import type { Item, ReviewSetting } from "../contracts/work";
import { counted, nextUpCompare } from "./focus";
import { itemKeys } from "./keys";
import { claimWaits } from "./levels";
import { agentTasks, perProject, takenIn } from "./tiers";
import { waitsAbove } from "./trail";
import { blockedBy, gateOf, reservedBy, scopeRequired, sharing, workspace } from "./work";

/**
 * What is next (B114, ADR 0065): the owner's planned work in Now and Next, in the order of Up
 * next, and what keeps each item from starting. Ready to dispatch in the app and the `next` tool
 * both ask here, so they can't disagree. Pure, and it writes nothing.
 */
type Rank = (priority: string) => number;

/** The order of priorities as the owner keeps them in Settings, highest first. */
export function rankBy(priorities: readonly { id: string }[]): Rank {
  const at = new Map(priorities.map((r, i) => [r.id, i]));
  return (priority) => at.get(priority) ?? priorities.length;
}

/** Planned work in Now and Next that nobody has begun, as it was added. */
const unbegun = perProject((p) => {
  const { items } = workspace(p);
  const agent = agentTasks(p);
  const rows = [...items.values()].filter(
    (i) =>
      i.stage === "To do" &&
      (i.lane === "Now" || i.lane === "Next") &&
      counted(i) &&
      !agent.has(i.id) &&
      takenIn(i) &&
      !waitsAbove(p, i, items),
  );
  return { rows, order: new Map(rows.map((i, at) => [i.id, at])) };
});
/** The same in the order of Up next. */
export function plannedWork(p: Project, rank: Rank): Item[] {
  const { rows, order } = unbegun(p);
  return [...rows].sort(nextUpCompare(p, rank, order));
}

export const barReasons = [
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
 * level, which decides whether a plan comes first (B63).
 */
export function barsOn(
  p: Project,
  item: Item,
  { agent, standard, now }: { agent?: string; standard?: ReviewSetting; now: number },
): Bar[] {
  const { items } = workspace(p);
  const keys = itemKeys(p);
  const named = (ids: readonly string[]) => ids.map((id) => keys.get(id) ?? id);
  const bars: Bar[] = [];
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
  lane: string;
  priority: string;
  /** Whether the caller could claim it now. */
  ready: boolean;
  /** It is assigned to the caller by name. */
  yours?: true;
  bars?: Bar[];
  /** Whoever claims it has to say what it writes, as this project asks (B72). */
  scopeRequired?: true;
};

/** The statuses of projects that the owner has set aside or finished, so nobody is sent there. */
export const inactiveStatuses = (statuses: readonly ProjectStatus[]) =>
  new Set(statuses.filter(leftAlone).map((s) => s.id));

/** Every planned item of these projects, in order: by project priority, then as in Up next. */
export function nextRows(
  projects: readonly Project[],
  rank: Rank,
  o: {
    agent?: string;
    standard?: ReviewSetting;
    inactive?: ReadonlySet<string>;
    now?: number;
  } = {},
): NextRow[] {
  const now = o.now ?? Date.now();
  return byPriority(projects, rank).flatMap((p) => {
    const keys = itemKeys(p);
    const scoped = scopeRequired(p);
    return plannedWork(p, rank).map((item) => {
      const bars = barsOn(p, item, { ...o, now });
      if (o.inactive?.has(p.status)) bars.unshift({ reason: "inactive", by: [p.status] });
      const mine = item.assignee?.kind === "Agent" && item.assignee.name === o.agent;
      return {
        projectId: p.id,
        project: p.title,
        revision: p.revision,
        id: item.id,
        key: keys.get(item.id) ?? item.id,
        title: item.title,
        lane: item.lane,
        priority: item.priority ?? p.priority,
        ready: !bars.length,
        ...(mine ? { yours: true as const } : {}),
        ...(bars.length ? { bars } : {}),
        ...(scoped && item.resources === undefined ? { scopeRequired: true as const } : {}),
      };
    });
  });
}
export const byPriority = (projects: readonly Project[], rank: Rank) =>
  projects
    .slice()
    .sort((a, b) => rank(a.priority) - rank(b.priority) || a.title.localeCompare(b.title));
/** How many rows `next` gives at a time. */
export const nextPage = 25;

import type { Project } from "../contracts";
import type { Availability } from "../contracts/locations";
import type { Item } from "../contracts/work";
import { awaitingDecision, focus, waiting } from "./focus";
import type { SessionHold } from "./harness";
import { itemKeys } from "./keys";
import { agentTasks, lastTouched, ownerOf, takenIn } from "./tiers";
import { blockedBy, localDay, revisit, workspace } from "./work";

/** Why a project needs the owner, in the order the table names them (ADR 0031). */
export const attentionReasons = {
  waiting: "Waiting for a person",
  session: "A chat is waiting for you",
  blocked: "Blocked work",
  revisit: "Due for another look",
  missing: "Folder missing",
  noNext: "Nothing planned next",
} as const;
export type Attention = keyof typeof attentionReasons;

/** What the table needs from a project alone; cached per project revision. Owner work only (B59). */
type Static = {
  /**
   * `held` marks Next up's first item when only work on hold is left (B70), and
   * `waits` that its hold is a question for you (B60).
   */
  next: { text: string; key?: string; itemId?: string; held?: boolean; waits?: boolean } | null;
  open: number;
  blocked: { key: string; title: string }[];
  waiting: number;
  /** Open owner work an agent holds, itself or through one of its tasks. */
  agents: number;
  touched: string | null;
  decision: string | null;
};
const cache = new WeakMap<Project, Static>();
/** Issues and subtasks that were taken in and aren't done, agent tasks among them. */
const isOpen = (i: Item) =>
  (i.kind === "Issue" || i.kind === "Subtask") && takenIn(i) && i.stage !== "Done";

function project(p: Project, rank: (priority: string) => number): Static {
  const hit = cache.get(p);
  if (hit) return hit;
  const { items } = workspace(p);
  const keys = itemKeys(p);
  const agent = agentTasks(p);
  const all = [...items.values()].filter(isOpen);
  const open = all.filter((i) => !agent.has(i.id));
  const held = new Set(
    all.filter((i) => i.worker?.kind === "Agent").map((i) => ownerOf(i, items, agent).id),
  );
  // Next up's first item by its rules (ADR 0027); the date does not change the order.
  // Held work is skipped, as dispatch skips it, unless nothing else is left (B70).
  const up = focus(p, rank, new Date(0)).nextUp;
  const first = up.find((i) => !i.hold) ?? up[0];
  let decision: string | null = null;
  for (const { work } of p.history)
    if (work?.type === "document" && work.document.kind === "Decision")
      decision = work.document.title;
  const value: Static = {
    next: first
      ? {
          text: first.title,
          key: keys.get(first.id),
          itemId: first.id,
          ...(first.hold ? { held: true } : {}),
          ...(awaitingDecision(first) ? { waits: true } : {}),
        }
      : p.nextAction
        ? { text: p.nextAction }
        : null,
    open: open.length,
    blocked: open
      .filter((i) => blockedBy(i, items).length > 0)
      .map((i) => ({ key: keys.get(i.id) ?? i.id.slice(0, 8), title: i.title })),
    waiting: open.filter(waiting).length,
    agents: open.filter((i) => held.has(i.id)).length,
    touched: lastTouched(p) ?? null,
    decision,
  };
  cache.set(p, value);
  return value;
}

export type PortfolioRow = Static & {
  project: Project;
  /** Linked harness sessions still at work or waiting. */
  sessions: number;
  /** Locations not available at the last check, or null when not checked yet. */
  missing: number | null;
  revisitDue: boolean;
  /** How much waits on the owner, as the Inbox counts it (B88). */
  needs: number;
  attention: Attention[];
};
/** Why a row needs attention, with the number when that is known (B88). */
export const attentionLabel = (row: Pick<PortfolioRow, "needs">, reason: Attention) =>
  reason === "waiting" && row.needs ? `${row.needs} waiting for you` : attentionReasons[reason];
export type RowContext = {
  now: Date;
  rank: (priority: string) => number;
  holds?: SessionHold[];
  health?: Record<string, Availability>;
  needs?: number;
};
export function portfolioRow(p: Project, ctx: RowContext): PortfolioRow {
  const s = project(p, ctx.rank);
  const holds = ctx.holds ?? [];
  const checked = p.locations.length > 0 && p.locations.every((l) => ctx.health?.[l.id]);
  const missing = !p.locations.length
    ? 0
    : checked
      ? p.locations.filter((l) => ctx.health?.[l.id] !== "available").length
      : null;
  const revisitDue = !!p.revisitDate && p.revisitDate <= localDay(ctx.now);
  const attention: Attention[] = [];
  const needs = ctx.needs ?? 0;
  if (s.waiting || needs) attention.push("waiting");
  if (holds.some((h) => h.needsYou)) attention.push("session");
  if (s.blocked.length) attention.push("blocked");
  if (revisitDue) attention.push("revisit");
  if (missing) attention.push("missing");
  if (p.status === "Active" && !s.next) attention.push("noNext");
  return { ...s, project: p, sessions: holds.length, missing, revisitDue, needs, attention };
}

export const builtInViews = [
  { id: "all", label: "All" },
  { id: "attention", label: "Needs attention" },
  { id: "revisit", label: "Due for another look" },
  { id: "agents", label: "Agents at work" },
  { id: "missing", label: "Folder missing" },
  { id: "touched", label: "Changed this week" },
] as const;
export type BuiltInView = (typeof builtInViews)[number]["id"];

/**
 * Rows a built-in view keeps. Missing locations keeps rows not checked yet, so
 * checking the visible rows settles the view without checking everything.
 */
export function viewRows(rows: PortfolioRow[], view: BuiltInView, now: Date) {
  if (view === "all") return rows;
  if (view === "attention") return rows.filter((r) => r.attention.length);
  if (view === "agents") return rows.filter((r) => r.agents || r.sessions);
  if (view === "missing") return rows.filter((r) => r.project.locations.length && r.missing !== 0);
  if (view === "touched") {
    const week = now.getTime() - 7 * 86_400_000;
    return rows.filter((r) => r.touched && Date.parse(r.touched) >= week);
  }
  const queue = revisit(
    rows.map((r) => r.project),
    now,
  ).filter((q) => q.reason === "Overdue" || q.reason === "Today" || q.reason === "Stale");
  const byId = new Map(rows.map((r) => [r.project.id, r]));
  return queue.flatMap((q) => byId.get(q.project.id) ?? []);
}

export const sortKeys = [
  "project",
  "next",
  "open",
  "blocked",
  "work",
  "health",
  "touched",
] as const;
export type SortKey = (typeof sortKeys)[number];
export function sortRows(rows: PortfolioRow[], key: SortKey, descending: boolean) {
  const value = (r: PortfolioRow): string | number =>
    key === "project"
      ? r.project.title.toLowerCase()
      : key === "next"
        ? (r.next?.text.toLowerCase() ?? "\uffff")
        : key === "open"
          ? r.open
          : key === "blocked"
            ? r.blocked.length
            : key === "work"
              ? r.agents + r.sessions
              : key === "health"
                ? (r.missing ?? -1)
                : (r.touched ?? "");
  const sign = descending ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = value(a);
    const y = value(b);
    return (x < y ? -1 : x > y ? 1 : 0) * sign || a.project.title.localeCompare(b.project.title);
  });
}

/** A saved view: filters by definition ID only, stored on this device (ADR 0031). */
export type SavedView = {
  name: string;
  view: BuiltInView;
  query: string;
  status: string;
  category?: string;
  tag?: string;
  priority?: string;
};
type Groups = Record<"statuses" | "categories" | "tags" | "priorities", { id: string }[]>;
/**
 * Apply a saved view against the current definitions. A filter naming a
 * definition that no longer exists is dropped and reported, never guessed.
 */
export function reviveView(saved: SavedView, prefs: Groups) {
  const dropped: { group: keyof Groups; id: string }[] = [];
  const keep = (group: keyof Groups, id: string | undefined) => {
    if (!id) return undefined;
    if (prefs[group].some((r) => r.id === id)) return id;
    dropped.push({ group, id });
    return undefined;
  };
  const status = saved.status === "All" ? "All" : (keep("statuses", saved.status) ?? "All");
  return {
    view: {
      ...saved,
      status,
      ...{
        category: keep("categories", saved.category),
        tag: keep("tags", saved.tag),
        priority: keep("priorities", saved.priority),
      },
    },
    dropped,
  };
}

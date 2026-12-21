import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { type Area, bucket, reviewerName, waiting } from "./focus";
import type { SessionHold } from "./harness";
import { moving, stateWords } from "./now";
import { facts, isTop, tasksOf, topOf } from "./rollup";
import { blockedBy } from "./work";

/**
 * The one-page project view (B58, ADR 0044): the areas map and In work, from
 * data Hub already has. Pure read projections; nothing here writes.
 */

/** A piece of open work's stage in words. Only Waiting is amber. */
export type ChipState = "waiting" | "inWork" | "blocked" | "todo";
const chipOrder: ChipState[] = ["waiting", "inWork", "blocked", "todo"];

/** Waiting on someone first, then blocked, then the stage the work is in. */
export function chipState(item: Item, items: Map<string, Item>): ChipState {
  if (waiting(item)) return "waiting";
  if (blockedBy(item, items).length) return "blocked";
  return item.stage === "Doing" ? "inWork" : "todo";
}

/** Who a waiting item waits on, or the stage in words. Done work says Done. */
export function stageText(item: Item, items: Map<string, Item>) {
  if (item.stage === "Done") return "Done";
  const state = chipState(item, items);
  return state === "waiting"
    ? `Waiting on ${reviewerName(item)}`
    : { inWork: "In work", blocked: "Blocked", todo: "To do" }[state];
}

export type Chip = { item: Item; state: ChipState };
export type AreaRow = { area: Area; chips: Chip[]; done: number };
/**
 * One row per area (a top-level epic, then Other) until requirements replace
 * them in B62: the area's open top-level work as chips, waiting first, and how
 * much of its top-level work is done. Ideas and agent suggestions stay in
 * Ideas and Triage, so Other appears only when work besides ideas is there.
 */
export function areaRows(areas: Area[], items: Map<string, Item>): AreaRow[] {
  const rows = areas.map((area) => {
    const top = area.items.filter((i) => isTop(i, items));
    const chips = top
      .filter((i) => i.stage !== "Done" && bucket(i) !== "ideas")
      .map((item) => ({ item, state: chipState(item, items) }))
      .map((chip, index) => ({ chip, index }))
      .sort(
        (a, b) =>
          chipOrder.indexOf(a.chip.state) - chipOrder.indexOf(b.chip.state) || a.index - b.index,
      )
      .map(({ chip }) => chip);
    return { area, chips, done: top.filter((i) => i.stage === "Done").length };
  });
  // Other is not an area the owner made: it shows only when work sits there.
  return rows.filter((r) => r.area.epic || r.chips.length || r.done);
}

export type InWorkRow = {
  /** Top-level work: an area's issue, or work with no parent. */
  item: Item;
  key?: string;
  area: string | null;
  /** Who holds it: the agent, the harness session or the person; null when nobody has claimed it. */
  who: string | null;
  agent: boolean;
  /** The session an agent's claim names, when Hub knows it. */
  session: string | null;
  /** The state in words; a harness session's as its source reported it (ADR 0028). */
  text: string;
  /** Waiting on a person: the only amber state. */
  wait: boolean;
  heard: string | null;
  tasks: Item[];
  done: number;
};

/**
 * Top-level work in progress in one project: what agents hold (as Moving on
 * Now shows it), what a linked harness session holds, then the rest in Doing
 * or Review. Waiting on a person first.
 */
export function inWork(
  p: Project,
  areas: Pick<Area, "title" | "items">[],
  now: number,
  holds: SessionHold[] = [],
): InWorkRow[] {
  const f = facts(p);
  const areaOf = new Map<string, string>();
  for (const a of areas) for (const i of a.items) areaOf.set(i.id, a.title);
  const rows = new Map<string, InWorkRow>();
  const base = (item: Item) => {
    const tasks = tasksOf(p, item);
    const key = f.keys.get(item.id);
    return {
      item,
      ...(key ? { key } : {}),
      area: areaOf.get(item.id) ?? null,
      tasks,
      done: tasks.filter((t) => t.stage === "Done").length,
    };
  };
  for (const r of moving([p], now))
    rows.set(r.item.id, {
      ...base(r.item),
      who: r.agent,
      agent: true,
      session: r.session,
      text: stateWords[r.state],
      wait: r.state === "waiting",
      heard: r.heard,
    });
  for (const h of holds) {
    const held = h.itemId ? f.items.get(h.itemId) : undefined;
    if (!held || held.stage === "Done") continue;
    const top = topOf(held, f.items);
    if (top.stage === "Done") continue;
    const row = rows.get(top.id);
    // A session that reports it needs you outranks what the work's own state says.
    if (row) {
      if (h.needsYou && !row.wait)
        Object.assign(row, { text: `${h.text} · ${h.name}`, wait: true });
      continue;
    }
    rows.set(top.id, {
      ...base(top),
      who: h.name,
      agent: true,
      session: null,
      text: h.text,
      wait: h.needsYou,
      heard: null,
    });
  }
  for (const item of f.items.values()) {
    if (rows.has(item.id) || !isTop(item, f.items)) continue;
    if (item.stage !== "Doing" && item.stage !== "Review") continue;
    const holder = item.worker ?? item.assignee;
    rows.set(item.id, {
      ...base(item),
      who: holder?.name ?? null,
      agent: holder?.kind === "Agent",
      session: null,
      text: waiting(item) ? `Waiting on ${reviewerName(item)}` : "In work",
      wait: waiting(item),
      heard: f.heard.get(item.id)?.at ?? null,
    });
  }
  return [...rows.values()]
    .map((row, index) => ({ row, index }))
    .sort((a, b) => Number(b.row.wait) - Number(a.row.wait) || a.index - b.index)
    .map(({ row }) => row);
}

/** Who made a task: the creator it names or the agent that wrote it, else the owner. */
export function madeBy(p: Project, item: Item) {
  return facts(p).created.get(item.id)?.by ?? "you";
}

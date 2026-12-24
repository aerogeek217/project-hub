import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { putBack } from "./assignments";
import {
  type Area,
  bucket,
  counted,
  holdWords,
  inAgentReview,
  onHold,
  reviewText,
  waiting,
} from "./focus";
import type { SessionHold } from "./harness";
import { moving, stateWords } from "./now";
import { type RequirementView, requirementKey, requirements } from "./requirements";
import { facts, isTop, type Rollup, rollUp, shownUnder, tasksOf } from "./rollup";
import { takenIn } from "./tiers";
import { blockedBy } from "./work";

/**
 * The one-page project view (B58, ADR 0044): the areas map and In work, from
 * data Hub already has. Pure read projections; nothing here writes.
 */

/** A piece of open work's stage in words. Only Waiting is amber. */
export type ChipState = "waiting" | "inWork" | "blocked" | "held" | "todo";
const chipOrder: ChipState[] = ["waiting", "inWork", "blocked", "held", "todo"];

/** What In work says of a piece of work, so its chip and detail say the same. */
export type Held = Pick<InWorkRow, "wait" | "text">;

/**
 * Waiting on someone first, a decision included, then the owner's hold, then blocked, then the
 * stage the work is in. Work that In work lists, held by an agent, a harness
 * session or a person, takes that row's state: amber when the row is, and in
 * work even while still To do. Work in an agent's review, such as a
 * coordinator's, is in work, never waiting. Work the owner holds reads On hold,
 * not in work or waiting, unless a session on it needs you (B70).
 */
export function chipState(
  item: Item,
  items: ReadonlyMap<string, Item>,
  held?: Held,
  task = false,
): ChipState {
  // An agent's own task in Review waits on nobody: it is still the agent's work (B59).
  if ((waiting(item) && !task) || held?.wait) return "waiting";
  // An agent's own task under a hold, whoever set it, waits on nobody either.
  if (item.hold && item.stage !== "Done") return "held";
  if (blockedBy(item, items).length) return "blocked";
  return item.stage === "Doing" || item.stage === "Review" || held ? "inWork" : "todo";
}

/**
 * Who a waiting item waits on, or the stage in words; In work's words for held
 * work. Done work says Done; work the owner holds says On hold; work in an
 * agent's review says In review by that agent, and any other agent task
 * (`task`) in Review says In review.
 */
export function stageText(item: Item, items: ReadonlyMap<string, Item>, held?: Held, task = false) {
  if (item.stage === "Done") return "Done";
  const state = chipState(item, items, held, task);
  if (state === "held") return holdWords;
  if (held && state !== "blocked") return held.text;
  if (state === "inWork" && item.stage === "Review")
    return inAgentReview(item) ? reviewText(item) : "In review";
  return state === "waiting"
    ? reviewText(item)
    : { inWork: "Being worked on", blocked: "Blocked", todo: "To do" }[state];
}

export type Chip = { item: Item; state: ChipState; held?: Held };
export type AreaRow = { area: Area; chips: Chip[]; done: number };
/**
 * One row per area (a top-level epic, then Other) until requirements replace
 * them in B62: the area's open top-level work as chips, waiting first, and how
 * much of its top-level work is done. Ideas and agent suggestions stay in
 * Ideas and Triage, so Other appears only when work besides ideas is there.
 * `held` is In work by item, so a chip and its row agree.
 */
export function areaRows(
  areas: Area[],
  items: ReadonlyMap<string, Item>,
  held: Map<string, Held> = new Map(),
): AreaRow[] {
  const rows = areas.map((area) => {
    const top = area.items.filter((i) => isTop(i, items));
    const chips = top
      .filter((i) => i.stage !== "Done" && bucket(i) !== "ideas")
      .map((item) => {
        const h = held.get(item.id);
        return { item, state: chipState(item, items, h), ...(h ? { held: h } : {}) };
      })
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

/** The requirements an item is linked to, but for those the owner dropped, in the order they were linked (B62). */
export const servedBy = (p: Project, item: Item): RequirementView[] =>
  (item.cites ?? []).flatMap((id) => {
    const view = requirements(p).get(id);
    return view && view.record.state !== "dropped" ? [view] : [];
  });

export type InWorkRow = {
  /** Top-level work: an area's issue, or work with no parent. */
  item: Item;
  key?: string;
  area: string | null;
  /** The keys of the requirements it serves, but for those the owner dropped (B62). */
  serves?: string[];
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
  /** Its agent tasks at any depth, listed with Show agent work on (B59). */
  tasks: Item[];
  /** How many of them are done. */
  done: number;
  /** The same tasks rolled up, shown whatever the switch says. */
  rollup: Rollup;
};

/**
 * Top-level work in progress in one project: what agents hold and what linked
 * sessions that need you wait on; then what other linked sessions hold; then the
 * rest in Doing or Review. Waiting on a person first. Agent tasks are never rows; they roll up into the owner's work (B59).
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
    const rollup = rollUp(tasks, f.items);
    const key = f.keys.get(item.id);
    const serves = servedBy(p, item).map((view) => requirementKey(p, view));
    return {
      item,
      ...(key ? { key } : {}),
      ...(serves.length ? { serves } : {}),
      area: areaOf.get(item.id) ?? null,
      tasks,
      done: rollup.done,
      rollup,
    };
  };
  for (const r of moving([p], now, new Map([[p.id, holds]])))
    rows.set(r.item.id, {
      ...base(r.item),
      who: r.agent,
      agent: true,
      session: r.session,
      text: r.text ?? stateWords[r.state],
      wait: r.state === "waiting",
      heard: r.heard,
    });
  for (const h of holds) {
    const held = h.itemId ? f.items.get(h.itemId) : undefined;
    if (!held || held.stage === "Done") continue;
    const top = shownUnder(held, f.items, f.agent);
    if (rows.has(top.id)) continue;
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
    if (rows.has(item.id) || !isTop(item, f.items, f.agent)) continue;
    if (item.stage !== "Doing" && item.stage !== "Review") continue;
    const holder = putBack(p, item) ? null : (item.worker ?? item.assignee);
    rows.set(item.id, {
      ...base(item),
      who: holder?.name ?? null,
      agent: holder?.kind === "Agent",
      session: null,
      text: onHold(item)
        ? holdWords
        : waiting(item) || item.stage === "Review"
          ? reviewText(item)
          : "Being worked on",
      wait: waiting(item),
      heard: f.heard.get(item.id)?.at ?? null,
    });
  }
  return [...rows.values()]
    .map((row, index) => ({ row, index }))
    .sort((a, b) => Number(b.row.wait) - Number(a.row.wait) || a.index - b.index)
    .map(({ row }) => row);
}

/**
 * How an agent task is marked wherever it shows: "Builder's own issue", by the
 * agent Hub recorded, not the creator the item names. Null for the owner's work (B59).
 */
export function agentMark(p: Project, item: Item) {
  const f = facts(p);
  if (!f.agent.has(item.id)) return null;
  const made = f.created.get(item.id);
  const by = made?.agent ?? made?.by;
  return by ? `${by}'s own issue` : "An agent's own issue";
}

/**
 * The owner's own work under an item at any depth, in the order it was made:
 * what its detail always lists, even under an agent task. Agent tasks are left
 * to the roll-up and to Show agent work (B59).
 */
export function ownerTasksOf(p: Project, item: Item) {
  const { children, agent } = facts(p);
  const out: Item[] = [];
  const seen = new Set([item.id]);
  const stack = [...(children.get(item.id) ?? [])].reverse();
  while (stack.length) {
    const next = stack.pop();
    if (!next || seen.has(next.id)) continue;
    seen.add(next.id);
    if (counted(next) && !agent.has(next.id) && takenIn(next)) out.push(next);
    stack.push(...[...(children.get(next.id) ?? [])].reverse());
  }
  return out;
}

/** Who made a task: the creator it names or the agent that wrote it, else the owner. */
export function madeBy(p: Project, item: Item) {
  return facts(p).created.get(item.id)?.by ?? "you";
}

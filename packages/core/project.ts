import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { idleWords, putBack } from "./assignments";
import { holdWords, inAgentReview, onHold, reviewText, waiting } from "./focus";
import type { SessionHold } from "./harness";
import { hubNames, type Names } from "./names";
import { moving, stateWords } from "./now";
import { type RequirementView, requirements } from "./requirements";
import { facts, isTop, shownUnder } from "./rollup";
import { restWords } from "./wakePage";
import { blockedBy } from "./work";

/**
 * How a piece of work stands, in words, wherever it shows, and what it serves (B58, ADR 0044).
 * Pure read projections; nothing here writes.
 */

/** A piece of open work's stage in words. Only Waiting is amber. */
export type ChipState = "waiting" | "inWork" | "blocked" | "held" | "todo";

/** What is said of work that somebody has in hand. Waiting on a person is the only amber state. */
export type Held = { wait: boolean; text: string };

/**
 * Waiting on someone first, a decision included, then the owner's hold, then blocked, then the
 * stage the work is in. Work that an agent, a harness session or a person has in hand (`inWork`)
 * goes by that: amber when that is, and in work even while still To do. Work in an agent's review,
 * such as a coordinator's, is in work, never waiting. Work the owner holds reads On hold, not in
 * work or waiting, unless a session on it needs you (B70).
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
 * Who a waiting item waits on, or the stage in words; the words of `inWork` for work
 * in hand. Done work says Done; work the owner holds says On hold; work in an
 * agent's review says In review by that agent, and any other agent task
 * (`task`) in Review says In review.
 */
export function stageText(
  item: Item,
  items: ReadonlyMap<string, Item>,
  held?: Held,
  task = false,
  names: Names = hubNames,
) {
  if (item.stage === "Done") return names.Done;
  const state = chipState(item, items, held, task);
  if (state === "held") return holdWords;
  if (held && state !== "blocked") return held.text;
  if (state === "inWork" && item.stage === "Review")
    return inAgentReview(item) ? reviewText(item) : "In review";
  return state === "waiting"
    ? reviewText(item)
    : { inWork: names.Doing, blocked: "Blocked", todo: names["To do"] }[state];
}

/** The requirements an item is linked to, but for those the owner dropped, in the order they were linked (B62). */
export const servedBy = (p: Project, item: Item): RequirementView[] =>
  (item.cites ?? []).flatMap((id) => {
    const view = requirements(p).get(id);
    return view && view.record.state !== "dropped" ? [view] : [];
  });

/**
 * What is said of the top-level work in progress in one project, by its ID: what agents hold and
 * what linked sessions that need you wait on, then what other linked sessions hold, then the rest in
 * Doing or Review. Agent tasks have no words of their own; they roll up into the owner's work (B59).
 */
export function inWork(
  p: Project,
  now: number,
  holds: SessionHold[] = [],
  names: Names = hubNames,
): Map<string, Held> {
  const f = facts(p);
  const said = new Map<string, Held>();
  for (const r of moving([p], now, new Map([[p.id, holds]])))
    said.set(r.item.id, { text: r.text ?? stateWords[r.state], wait: r.state === "waiting" });
  for (const h of holds) {
    const held = h.itemId ? f.items.get(h.itemId) : undefined;
    if (!held || held.stage === "Done") continue;
    const { id } = shownUnder(held, f.items, f.agent);
    // The words are the session's own, as its source reported them (ADR 0028).
    if (!said.has(id)) said.set(id, { text: h.text, wait: h.needsYou });
  }
  for (const item of f.items.values()) {
    if (said.has(item.id) || !isTop(item, f.items, f.agent)) continue;
    if (item.stage !== "Doing" && item.stage !== "Review") continue;
    const text = onHold(item)
      ? holdWords
      : waiting(item) || item.stage === "Review"
        ? reviewText(item)
        : (restWords(item, now) ?? (putBack(p, item) ? idleWords(item) : names.Doing));
    said.set(item.id, { text, wait: waiting(item) });
  }
  return said;
}

/**
 * How an agent task is marked wherever it shows: "Subtask by Builder", by the
 * agent Hub recorded, not the creator the item names. Null for the owner's work (B59).
 */
export function agentMark(p: Project, item: Item) {
  const f = facts(p);
  if (!f.agent.has(item.id)) return null;
  const made = f.created.get(item.id);
  const by = made?.agent ?? made?.by;
  return by ? `Subtask by ${by}` : "Subtask by an agent";
}

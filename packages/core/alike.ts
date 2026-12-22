import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { landed } from "./blockers";
import { itemKeys } from "./keys";
import { agentTasks, perProject, takenIn, waitsInTriage } from "./tiers";
import { trailOf } from "./trail";
import { workspace } from "./work";

/** What an item that looks like another is now. What was merged stands for the work it went into. */
export type AlikeState = "triage" | "planned" | "done" | "parked" | "dropped";
export type Alike = {
  id: string;
  key?: string;
  title: string;
  state: AlikeState;
  /** The note it was parked or dropped with. */
  why?: string;
};

/** English words that are in many titles and say nothing of what one is about. */
const common = new Set(
  "add all also and any are but can could did didn does doesn don for from get had has have how into isn its just may new not off one only our out should some than that the them then there they this too use was wasn were what when where which while who why will with won would you your".split(
    " ",
  ),
);
/** Titles are compared by their words of three letters or more, whatever their case and accents. */
const fold = (title: string) => title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const wordsOf = (title: string) =>
  new Set(
    (fold(title).match(/[\p{L}\p{N}]+/gu) ?? []).filter(
      (word) => [...word].length >= 3 && !common.has(word),
    ),
  );
/** The words of the owner's issues and subtasks, by item. An epic, a milestone or an agent's step is no report. */
const titles = perProject((p): ReadonlyMap<string, ReadonlySet<string>> => {
  const tasks = agentTasks(p);
  const out = new Map<string, ReadonlySet<string>>();
  for (const item of workspace(p).items.values())
    if ((item.kind === "Issue" || item.kind === "Subtask") && !tasks.has(item.id))
      out.set(item.id, wordsOf(item.title));
  return out;
});
/** Between two that match as well, first what somebody means to do, then what may still come. */
const order: AlikeState[] = ["planned", "triage", "done", "parked", "dropped"];
const stateOf = (item: Item): AlikeState => {
  if (waitsInTriage(item)) return "triage";
  if (item.suggestion === "parked") return "parked";
  if (!takenIn(item)) return "dropped";
  return item.stage === "Done" ? "done" : "planned";
};

/**
 * What in a project looks like an item, the best match first (B64). Two titles match when they
 * share at least two words of three letters or more, and those are at least half of the shorter
 * title's. Words that are common in English don't count. It is only a hint, for whoever reports
 * something and whoever decides on it, and it can be explained. What became a requirement is left
 * out, since nothing can be merged into it.
 */
export function alike(p: Project, id: string, limit = 3): Alike[] {
  const { items } = workspace(p);
  const item = items.get(id);
  if (!item) return [];
  const words = wordsOf(item.title);
  const found = new Map<string, number>();
  for (const [one, theirs] of titles(p)) {
    const at = landed(one, items);
    if (one === id || at === id || items.get(at)?.into) continue;
    const shared = [...theirs].filter((word) => words.has(word)).length;
    if (shared < 2 || shared * 2 < Math.min(words.size, theirs.size)) continue;
    const near = shared / Math.max(words.size, theirs.size);
    found.set(at, Math.max(near, found.get(at) ?? 0));
  }
  return [...found]
    .map(([at, near]) => {
      const one = items.get(at) as Item;
      return { one, near, state: stateOf(one) };
    })
    .sort(
      (a, b) =>
        b.near - a.near ||
        order.indexOf(a.state) - order.indexOf(b.state) ||
        b.one.revision - a.one.revision,
    )
    .slice(0, limit)
    .map(({ one, state }) => {
      const key = itemKeys(p).get(one.id);
      const answer = trailOf(p, one.id)?.answer;
      // Planned work that was put away later says nothing of why, and its answer was to accept it.
      const why = one.suggestion && answer?.outcome !== "accept" ? answer?.note : undefined;
      return {
        id: one.id,
        ...(key ? { key } : {}),
        title: one.title,
        state,
        ...(why ? { why } : {}),
      };
    });
}

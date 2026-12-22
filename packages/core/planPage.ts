import type { Project } from "../contracts";
import type { Item, ReviewSetting, WorkEvent } from "../contracts/work";
import { itemKeys } from "./keys";
import { levelFor } from "./levels";
import { goAheadIn, isPlan, marks, planAsk, planChoice, takesPlans } from "./plans";
import { listed, quoted, type Request, requests } from "./requests";
import { isAgentTask } from "./tiers";
import { workspace } from "./work";

/**
 * What the owner's screens say about a plan (B63, ADR 0044, "B63 notes"). The rules are in
 * plans.ts and levels.ts, and nothing here says more than what they do. Pure, and free of
 * checks.ts and answers.ts, which may use it.
 */

/** An item inside a sentence: its key, or its title in quotation marks. */
function nameOf(p: Project, id: string) {
  const title = workspace(p).items.get(id)?.title;
  const key = p.key && itemKeys(p).get(id);
  return key || (title === undefined ? "This item" : quoted(title, 60));
}

/** What the pane has beside the plan itself: its buttons and what they ask. */
export const planPaneWords = {
  plan: "The plan",
  go: "Go ahead",
  no: "Not like this…",
  note: "What should be different?",
  noteMissing: "Say what should be different. It's all the agent has to go on.",
} as const;

/** The owner's work under a plan's own that a go-ahead for it lets agents start too. */
export function planCovers(p: Project, r: Request): Item[] {
  const { items } = workspace(p);
  const now = marks(p);
  // As if the owner had just said yes.
  const plans = (now.plans.get(r.on) ?? []).map((plan) =>
    plan.id === r.id ? { ...plan, answer: { go: true, at: Number.POSITIVE_INFINITY } } : plan,
  );
  const then = { ...now, plans: new Map([...now.plans, [r.on, plans]]) };
  return [...items.values()].filter((item) => {
    if (item.id === r.on || item.stage !== "To do" || !takesPlans(item)) return false;
    // Neither an agent's own step, which needs no plan, nor what the owner hasn't taken in.
    if (isAgentTask(p, item)) return false;
    if (item.suggestion === "open" || item.suggestion === "dismissed") return false;
    const { state, on } = goAheadIn(then, item, items);
    return state === "approved" && on === r.on;
  });
}

export type PlanPane = {
  /** Who wants to start on what. */
  title: string;
  /** The plan in one line, and in full. Both are the agent's text. */
  brief: string;
  plan: string;
  /** What else a go-ahead lets agents start, when there is anything. */
  covers?: string;
  /** What holds until the owner answers. */
  until: string;
};
/** What the pane says about a plan that waits. Undefined for any other request. */
export function planPane(
  p: Project,
  r: Request,
  standard: ReviewSetting | undefined,
): PlanPane | undefined {
  const d = r.raise.decide;
  const { items } = workspace(p);
  const item = items.get(r.on);
  if (!d || !item || !isPlan(r)) return undefined;
  const covers = planCovers(p, r);
  const asks = levelFor(p, item, items, standard) === "hands-on";
  return {
    title: `${r.by.agent ?? "An agent"} wants to start on ${nameOf(p, r.on)}`,
    brief: d.question,
    plan: d.why ?? "",
    ...(covers.length
      ? {
          covers: `Your go-ahead also covers ${
            covers.length > 3
              ? `the ${covers.length} pieces of work under it`
              : `${listed(covers.map((one) => nameOf(p, one.id)))} under it`
          }.`,
        }
      : {}),
    // Where they check less now nobody waits for them, so nothing may say so.
    until: asks
      ? `${planAsk("", "").fallback} You don't have to: move it to Doing yourself, and any agent may take it up.`
      : "You check less here now, so an agent may start without your answer.",
  };
}

/** The line in the bar once an answer to a plan is saved. */
export function planSaved(p: Project, r: Request, choice: number | undefined) {
  const agent = r.by.agent ?? "The agent";
  if (choice === planChoice.go) return `${agent} can start on ${nameOf(p, r.on)}.`;
  if (choice === planChoice.no) return `${agent} gets your note and can send a new plan.`;
  return `Plan dismissed. ${agent} will see it.`;
}

/** What became of a plan, as one sentence. Undefined while it waits, and for any other request. */
export function planSettled(p: Project, r: Request): string | undefined {
  const s = r.resolution;
  if (!s || !isPlan(r)) return undefined;
  const key = nameOf(p, r.on);
  const by = s.by.agent ?? "You";
  if (s.outcome === "dismissed") return "You dismissed this plan.";
  if (s.outcome === "ended")
    return s.why === "superseded"
      ? `${by} changed ${key} after this plan was sent, so it needs a new one.`
      : s.why === "moved"
        ? `${by} started ${key}, so this plan needs no answer.`
        : `${by} finished ${key} or put it away, so this plan needs no answer.`;
  if (s.choice === planChoice.no) return "You turned this plan down.";
  const over =
    workspace(p).items.get(r.on)?.stage === "To do" && (marks(p).ended.get(r.on) ?? 0) > r.revision;
  return over
    ? `You said go ahead, but ${key} has been changed, moved or finished since, so an agent has to ask again.`
    : "You said go ahead.";
}
/** What a plan or its answer is called where the owner reads the activity, or undefined for any other entry. */
export function planEntry(p: Project, work: WorkEvent) {
  if (work.type === "ask") return work.raise?.decide?.plan ? "Plan" : undefined;
  const [said] = work.type === "answer" ? (work.resolve ?? []) : [];
  const r = said && requests(p).get(said.id);
  if (!r || !isPlan(r)) return undefined;
  return said.outcome === "dismissed"
    ? "Plan dismissed"
    : r.raise.decide?.options[said.choice ?? planChoice.go]?.title;
}

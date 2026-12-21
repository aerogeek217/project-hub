import type { Project } from "../contracts";
import { type Concern, requestLimits } from "../contracts/requests";
import type { Item, WorkEvent } from "../contracts/work";
import { inAgentReview, reviewersOf } from "./focus";
import { itemKeys } from "./keys";
import {
  concernsOf,
  concernText,
  deliveredNow,
  type Request,
  reportedOn,
  requests,
  uncheckedWords,
} from "./requests";
import { agentTasks } from "./tiers";
import { blockedBy, workspace } from "./work";

/**
 * What the owner's screens say about a request (ADR 0044, B60). Pure read
 * projections over requests.ts, which stays free of work.ts. All request text
 * is an agent's, plain and inert: show it as text, never as Markdown or a link.
 */

/** A request's row ID on Now and on the Requests page. */
export const requestRowId = (p: Project, id: string) => `${p.id}:${id}`;

/**
 * Who sent the work a check is about. An approval, or another agent's ask, opens
 * a check in its own name, so take the agent whose review delivered the work this
 * round, else the item's worker.
 */
export function sentBy(p: Project, r: Request): string | null {
  const delivered = r.via === "review" ? r : deliveredNow(p, r.on);
  return delivered?.by.agent ?? workspace(p).items.get(r.on)?.worker?.name ?? r.by.agent ?? null;
}

export type CheckText = {
  /** What changed, in the words of the review that delivered it. */
  changed?: string;
  test?: string;
  expected?: string;
  /** Where to get it: text to copy, never a link. */
  build?: string;
  evidence?: string;
  checks?: string;
  remaining?: string;
  candidate?: string;
  /** What the latest review, or a task under the work, reported. */
  concerns: Concern[];
  /** The review that passed the work on, by an agent or by you, with its note. */
  reviewed?: { by: string; note?: string };
};
/**
 * What a Verify or a Review tells the owner. "What changed" falls back to the
 * delivering review's note, never to the note of whoever approved it, and work
 * moved into Review by hand says none of it.
 */
export function checkText(p: Project, r: Request): CheckText {
  const delivered = r.via === "review" ? r : deliveredNow(p, r.on);
  const { changed = delivered?.note, ...fields } = r.raise.verify ?? {};
  const candidate = r.raise.verify?.candidate ?? r.raise.review?.candidate;
  const passed = r.from ? requests(p).get(r.from)?.resolution : undefined;
  return {
    ...fields,
    ...(changed ? { changed } : {}),
    ...(candidate ? { candidate } : {}),
    concerns: concernsOf(p, r.on),
    ...(passed
      ? {
          reviewed: { by: passed.by.agent ?? "you", ...(passed.note ? { note: passed.note } : {}) },
        }
      : {}),
  };
}

/**
 * The concerns that sent this work to the owner, in one sentence that says where
 * they came from: the review that delivered it, or agent tasks under it, which
 * nobody else has looked at. Undefined when nobody reported any.
 */
export function concernSentence(p: Project, r: Request) {
  const { review, tasks } = reportedOn(p, r.on);
  const under = concernText(tasks.flatMap((t) => t.concerns));
  const from = tasks.length > 1 ? "agent tasks under it" : "an agent task under it";
  const who = sentBy(p, r) ?? "The agent";
  if (review.length)
    return `${who} reported ${concernText(review)}${under ? `, and ${from} reported ${under}` : ""}.`;
  return under ? `${from.charAt(0).toUpperCase()}${from.slice(1)} reported ${under}.` : undefined;
}

/**
 * The bugs earlier checks of this work filed: those fixed since its last failed
 * check, and those still open that a Pass can close, oldest first. A Pass is one
 * write, so a bug on hold or blocked is left out, as it would refuse the whole
 * Pass, and so is any past the most one Pass can close.
 */
export function foundBugs(p: Project, r: Request): { fixed: Item[]; open: Item[] } {
  const { items } = workspace(p);
  const found = [...items.values()].filter((i) => i.found && i.parent === r.on);
  const failed = [...requests(p).values()]
    .filter((q) => q.on === r.on && q.resolution?.outcome === "failed")
    .at(-1)?.resolution?.revision;
  const closed = new Map<string, number>();
  const stage = new Map<string, Item["stage"]>();
  for (const { work, revision } of p.history) {
    if (!work || !("item" in work) || !work.item.found) continue;
    const { id, stage: now } = work.item;
    if (now === "Done" && stage.get(id) !== "Done") closed.set(id, revision);
    stage.set(id, now);
  }
  return {
    fixed: found.filter(
      (i) => i.stage === "Done" && failed !== undefined && (closed.get(i.id) ?? 0) > failed,
    ),
    open: found
      .filter((i) => i.stage !== "Done" && !i.hold && !blockedBy(i, items).length)
      .slice(0, requestLimits.closes),
  };
}

export type AgentReviewRow = {
  id: string;
  project: Project;
  item: Item;
  key?: string;
  /** The open Review; an older review, from before B60, has none. */
  request?: Request;
  reviewer: string;
  /** Who sent the work. */
  requester: string | null;
  /** Since when it waits for the reviewer. */
  since: string | null;
};
/**
 * The owner's work that agents are reviewing, oldest first: every open Review,
 * and older reviews whose item names an agent reviewer. It waits on nobody, so
 * nothing counts it, but a reviewer may never come, so the owner can find it and
 * see how long it has waited. Agent tasks are left out, as everywhere (B59).
 */
export function agentReviews(projects: Project[]): AgentReviewRow[] {
  const rows: AgentReviewRow[] = [];
  for (const project of projects) {
    const { items } = workspace(project);
    const agent = agentTasks(project);
    const keys = itemKeys(project);
    const asked = new Set<string>();
    const base = (item: Item) => {
      const key = keys.get(item.id);
      return { project, item, ...(key ? { key } : {}) };
    };
    for (const request of requests(project).values()) {
      const item = items.get(request.on);
      if (request.kind !== "review" || request.resolution || !item) continue;
      asked.add(item.id);
      if (agent.has(item.id)) continue;
      rows.push({
        ...base(item),
        id: requestRowId(project, request.id),
        request,
        reviewer: request.for?.name ?? "",
        requester: sentBy(project, request),
        since: request.at,
      });
    }
    const older = [...items.values()].filter(
      (i) => inAgentReview(i) && !agent.has(i.id) && !asked.has(i.id),
    );
    if (!older.length) continue;
    // An older review waits since it was last sent, or moved into Review by hand.
    const sent = new Map<string, string>();
    const stage = new Map<string, Item["stage"]>();
    for (const { work, at } of project.history) {
      if (!work || !("item" in work)) continue;
      const { id, stage: now } = work.item;
      if (now === "Review" && (work.type === "review" || stage.get(id) !== "Review"))
        sent.set(id, at);
      stage.set(id, now);
    }
    for (const item of older)
      rows.push({
        ...base(item),
        id: requestRowId(project, item.id),
        reviewer: reviewersOf(item)[0] ?? "",
        requester: item.worker?.name ?? null,
        since: sent.get(item.id) ?? null,
      });
  }
  return rows.sort((a, b) => (a.since ?? "").localeCompare(b.since ?? ""));
}

/** How a request stands or ended, in the owner's words: who has it, or what became of it. */
export function settledWords(r: Request): string {
  const s = r.resolution;
  if (!s) return r.for ? `with ${r.for.name}` : "waiting on you";
  const by = s.by.agent ?? "you";
  // An agent's close is never told as a check, whichever request it settled.
  if (s.unchecked) return uncheckedWords(by);
  switch (s.outcome) {
    case "answered": {
      const choice = s.choice === undefined ? undefined : r.raise.decide?.options[s.choice];
      // The option's title is an agent's, so it stands in quotation marks.
      return choice ? `you chose “${choice.title}”` : "you answered it";
    }
    case "dismissed":
      return "you dismissed it";
    case "passed":
      return "you passed it";
    case "failed":
      return "you failed it";
    case "approved":
      return `approved by ${by}`;
    case "changes":
      return `sent back by ${by}`;
    case "ended":
      if (s.why === "superseded") return "replaced by a newer check";
      if (s.why === "closed") return `${by} closed the work`;
      return s.why === "returned" ? "the work was sent back" : "the work left Review";
  }
}

/** What a history entry is called where the owner reads the activity: requests in words, the rest by type. */
export function entryWords(work: WorkEvent): string {
  if (work.type === "ask") return work.raise?.kind === "review" ? "Review request" : "Question";
  if (work.type === "answer") {
    const outcome = work.resolve?.[0]?.outcome;
    if (outcome === "approved") return "Review approved";
    return outcome === "dismissed" ? "Question dismissed" : "Answer";
  }
  if (work.type === "ownerCheck")
    return work.item.ownerCheck ? "You'll check this yourself" : "Your check mark was cleared";
  return work.type;
}

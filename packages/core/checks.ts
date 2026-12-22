import type { Project } from "../contracts";
import { type Concern, type CriterionReport, requestLimits } from "../contracts/requests";
import { requirementLimits } from "../contracts/requirements";
import type { Item, WorkEvent } from "../contracts/work";
import { inAgentReview, reviewersOf } from "./focus";
import { clip } from "./index";
import { itemKeys } from "./keys";
import {
  concernsOf,
  concernText,
  deliveredNow,
  drawsNothing,
  optionTitle,
  quoted,
  type Request,
  reportedOn,
  requests,
  uncheckedWords,
} from "./requests";
import { type RequirementView, requirements, requirementWords } from "./requirements";
import { agentTasks, perProject } from "./tiers";
import { blockedBy, workspace } from "./work";

/**
 * What the owner's screens say about a request (ADR 0044, B60). Pure read
 * projections over requests.ts, which stays free of work.ts. All request text
 * is an agent's, plain and inert: show it as text, never as Markdown or a link.
 */

/** A request's row ID on Now and on the Requests page. */
export const requestRowId = (p: Project, id: string) => `${p.id}:${id}`;

/**
 * The round of work a check belongs to: the revision that raised it, once it has
 * ended or when it has pictures, since the work goes on and another agent may
 * have it by now (B61). Undefined for one that is about the work as it is.
 */
const roundOf = (r: Request) => (r.resolution || r.raise.images ? r.revision : undefined);
/** The review that delivered the work a check is about. */
const deliveryOf = (p: Project, r: Request) =>
  r.via === "review" ? r : deliveredNow(p, r.on, roundOf(r));
/**
 * Who sent the work a check is about. An approval, or another agent's ask, opens
 * a check in its own name, so take the agent whose review delivered the work this
 * round, else the item's worker.
 */
export function sentBy(p: Project, r: Request): string | null {
  const round = roundOf(r);
  const then = round && p.history.find((entry) => entry.revision === round)?.work;
  const item = then && "item" in then ? then.item : workspace(p).items.get(r.on);
  return deliveryOf(p, r)?.by.agent ?? item?.worker?.name ?? r.by.agent ?? null;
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
  /** What the agent says of the criteria of requirements, each once: its own report (B62). */
  criteria?: CriterionReport[];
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
  const delivered = deliveryOf(p, r);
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

/** The bugs earlier checks of some work filed, as its next check shows them. */
export type FoundBugs = {
  /** Fixed since the last failed check. */
  fixed: Item[];
  /** Still open, and a Pass can close them. */
  open: Item[];
  /** Still open, and a Pass can't close them, with why. */
  stays: { item: Item; why: string }[];
  /** How many more a Pass could close than one Pass takes. */
  more: number;
};
/** Every bug a check filed by the work that check was on, when each was last closed and that work last failed. */
const allFound = perProject((p) => {
  const { items } = workspace(p);
  const found = new Map<string, Item[]>();
  const failed = new Map<string, number>();
  const asked = requests(p);
  for (const item of items.values()) {
    const on = item.found && asked.get(item.found)?.on;
    if (on) found.set(on, [...(found.get(on) ?? []), item]);
  }
  for (const { on, resolution } of asked.values())
    if (resolution?.outcome === "failed") failed.set(on, resolution.revision);
  const closed = new Map<string, number>();
  const stage = new Map<string, Item["stage"]>();
  for (const { work, revision } of p.history) {
    if (!work || !("item" in work) || !work.item.found) continue;
    const { id, stage: now } = work.item;
    if (now === "Done" && stage.get(id) !== "Done") closed.set(id, revision);
    stage.set(id, now);
  }
  return { items, found, failed, closed };
});
/**
 * The bugs earlier checks of this work filed, oldest first. A bug is known by
 * the check that found it, so one moved under other work still shows. A Pass is
 * one write, and a bug on hold, blocked or moved would refuse the whole of it,
 * so those are named as staying open instead of offered.
 */
export function foundBugs(p: Project, r: Request): FoundBugs {
  const { items, closed, ...all } = allFound(p);
  const found = all.found.get(r.on) ?? [];
  const failed = all.failed.get(r.on);
  const open: Item[] = [];
  const stays: FoundBugs["stays"] = [];
  for (const item of found) {
    if (item.stage === "Done") continue;
    const why = item.hold
      ? "On hold"
      : blockedBy(item, items).length
        ? "Blocked"
        : item.parent !== r.on
          ? "Moved"
          : undefined;
    if (why) stays.push({ item, why: `${why}, stays open` });
    else open.push(item);
  }
  return {
    fixed: found.filter(
      (i) => i.stage === "Done" && failed !== undefined && (closed.get(i.id) ?? 0) > failed,
    ),
    open: open.slice(0, requestLimits.closes),
    stays,
    more: Math.max(0, open.length - requestLimits.closes),
  };
}

/** What the owner checks at once: the open checks on some work, and the requirements they answer. */
export type Check = {
  /** The Verifies, oldest first. Each keeps its own text, pictures and sender. */
  requests: Request[];
  /** Requirements this check can answer whole, at most four. None when it is about one piece only. */
  requirements: RequirementView[];
  /**
   * Bugs those requirements wait for that have no check here: they are met only if the
   * answer closes these as well, in its `closes`. Never the work of one of `requests`.
   */
  closes: string[];
};
/**
 * The owner's open checks, gathered by requirement (B62): every open Verify once,
 * oldest first. A requirement is ready when the owner could say now that it is met:
 * each piece of work that counts is Done, has its Verify open and no hold, or is a
 * bug the same answer closes, and at least one Verify is open. The pieces of a ready
 * one are one check, joined with those of any other it shares a piece with. One that
 * would make a check too large for a single answer is left out, so its other pieces
 * show on their own, and so does every piece of one that isn't ready: an agent's
 * late link can hold the whole back, but never a piece's own check. So does every
 * piece of new work on one the owner has verified, which they don't check again.
 * Worked out once per project, so read it and don't change it.
 */
export const checksOf = perProject((p): readonly Check[] => {
  const { items } = workspace(p);
  const open = [...requests(p).values()].filter((r) => r.kind === "verify" && !r.resolution);
  const byItem = new Map(open.map((r) => [r.on, r]));
  const singly = (r: Request): Group => ({
    requests: new Set([r]),
    requirements: [],
    bugs: new Set(),
  });
  type Group = { requests: Set<Request>; requirements: RequirementView[]; bugs: Set<string> };
  const groups = new Map<Request, Group>();
  const ready = [...requirements(p).values()].flatMap((view): Group[] => {
    if (view.record.state !== "accepted" || view.status === "verified") return [];
    const pieces = view.work.flatMap((id) => byItem.get(id) ?? []);
    if (!pieces.length || pieces.some((r) => items.get(r.on)?.hold)) return [];
    const left = view.work.filter((id) => items.get(id)?.stage !== "Done" && !byItem.has(id));
    // Most open work is no bug, which settles it without a look at any other.
    if (left.some((id) => !items.get(id)?.found)) return [];
    const parents = new Set(left.map((id) => items.get(id)?.parent));
    const under = pieces.filter((r) => parents.has(r.on));
    const closable = new Set(under.flatMap((r) => foundBugs(p, r).open.map((bug) => bug.id)));
    if (left.some((id) => !closable.has(id))) return [];
    return [{ requests: new Set(pieces), requirements: [view], bugs: new Set(left) }];
  });
  // Those the owner linked come first, so an agent's links can't crowd one out.
  const linked = ({ requests: pieces, requirements: [view] }: Group) =>
    [...pieces].some((r) => view?.byAgent.includes(r.on)) ? 1 : 0;
  for (const one of ready.sort((a, b) => linked(a) - linked(b))) {
    const parts = new Set([one, ...[...one.requests].flatMap((r) => groups.get(r) ?? [])]);
    const whole: Group = {
      requests: new Set([...parts].flatMap((part) => [...part.requests])),
      requirements: [...parts].flatMap((part) => part.requirements),
      bugs: new Set([...parts].flatMap((part) => [...part.bugs])),
    };
    if (
      whole.requests.size > requirementLimits.pieces ||
      whole.requirements.length > requirementLimits.together ||
      whole.bugs.size > requestLimits.closes
    )
      continue;
    for (const r of whole.requests) groups.set(r, whole);
  }
  // Each check where its oldest Verify is, with everything in it oldest first.
  const checks = new Map<Group, Check>();
  for (const r of open) {
    const group = groups.get(r) ?? singly(r);
    const check = checks.get(group);
    if (check) check.requests.push(r);
    else
      checks.set(group, {
        requests: [r],
        requirements: group.requirements.sort((a, b) => a.number - b.number),
        closes: group.bugs.size ? [...items.keys()].filter((id) => group.bugs.has(id)) : [],
      });
  }
  return [...checks.values()];
});

/**
 * What shows of an agent's text before Show all, or undefined when all of it
 * does. It is cut by characters and by lines, and while it is cut, blank lines
 * in a row count as one, so no run of them can push the answer off the page.
 * Text only a little over is not worth cutting.
 */
export function cutText(text: string, max: number, lines = 12): string | undefined {
  const rows = text.split(/\r\n|[\n\u2028\u2029]/);
  if (text.length <= max * 1.2 && rows.length <= lines * 1.25) return undefined;
  const kept: string[] = [];
  for (const row of rows) {
    if (!drawsNothing(row)) kept.push(row);
    else if (kept.length && kept.at(-1) !== "") kept.push("");
  }
  while (kept.at(-1) === "") kept.pop();
  const all = kept.join("\n");
  const short = clip(kept.slice(0, lines).join("\n"), max).trimEnd();
  return short.length < all.trimEnd().length ? `${short}\u2026` : short;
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
      const { decide } = r.raise;
      const choice = decide && s.choice !== undefined && optionTitle(decide.options, s.choice);
      return choice ? `you chose ${quoted(choice)}` : "you answered it";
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
  if (work.type === "keep") return "Picture kept";
  if (work.type === "ownerCheck")
    return work.item.ownerCheck ? "You'll check this yourself" : "Your check mark was cleared";
  if (work.type === "cite") return "Requirement links";
  if (work.type === "requirement") return requirementWords(work);
  if (work.type === "level") return "Review level";
  return work.type;
}

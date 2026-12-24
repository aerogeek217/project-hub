import type { Project } from "../contracts";
import { type Concern, type CriterionReport, requestLimits } from "../contracts/requests";
import { requirementLimits } from "../contracts/requirements";
import type { Item, WorkEvent } from "../contracts/work";
import { handedWords } from "./coordinatorPage";
import { inAgentReview, reviewersOf } from "./focus";
import { clip } from "./index";
import { itemKeys } from "./keys";
import { levelNames } from "./levels";
import { nextPlan, planEntry, planLate, planSettled } from "./planPage";
import { isPlan } from "./plans";
import {
  concernsOf,
  concernText,
  deliveredNow,
  doneByWords,
  drawsNothing,
  forCoordinator,
  isSpot,
  listed,
  openOn,
  optionTitle,
  quoted,
  type Request,
  reportedOn,
  requests,
  spotDays,
  spotOn,
  spotUntil,
  uncheckedWords,
} from "./requests";
import {
  type RequirementView,
  requirementKey,
  requirements,
  requirementWords,
} from "./requirements";
import { agentTasks, perProject, setAside } from "./tiers";
import { blockedBy, workspace } from "./work";

/**
 * What the owner's screens say about a request (ADR 0044, B60). Pure read
 * projections over requests.ts, which stays free of work.ts. All request text
 * is an agent's, plain and inert: show it as text, never as Markdown or a link.
 */

/** A request's row ID in the Inbox. */
export const requestRowId = (p: Project, id: string) => `${p.id}:${id}`;

/** How many pictures came with several requests together, such as "2 pictures". */
export function picturesIn(list: readonly Request[]) {
  const images = list.flatMap((r) => r.raise.images ?? []);
  return images.length === 1
    ? "1 picture"
    : images.length
      ? `${images.length} pictures`
      : undefined;
}
/** The row that asks a request: the check it is gathered in has one row for them all (B62). */
export const rowOf = (p: Project, id: string) =>
  requestRowId(
    p,
    checksOf(p).find((one) => one.requests.some((r) => r.id === id))?.requests[0]?.id ?? id,
  );

/**
 * The round of work a check belongs to: the revision that raised it, once it has
 * ended or when it has pictures, since the work goes on and another agent may
 * have it by now (B61). Undefined for one that is about the work as it is. A spot
 * check is about the work as it was closed (B63).
 */
const roundOf = (r: Request) =>
  r.resolution || r.raise.images || isSpot(r) ? r.revision : undefined;
/** The review that delivered the work a check is about: for a spot check, what was in Review when it was closed. */
export const deliveryOf = (p: Project, r: Request) =>
  r.via === "review" ? r : deliveredNow(p, r.on, isSpot(r) ? r.revision - 1 : roundOf(r));
/**
 * Who sent the work a check is about. An approval, or another agent's ask, opens
 * a check in its own name, so take the agent whose review delivered the work this
 * round, else the item's worker. Never whoever closed it, for a spot check (B63).
 */
export function sentBy(p: Project, r: Request): string | null {
  const round = roundOf(r);
  const then = round && p.history.find((entry) => entry.revision === round)?.work;
  const item = then && "item" in then ? then.item : workspace(p).items.get(r.on);
  return (
    deliveryOf(p, r)?.by.agent ?? item?.worker?.name ?? (isSpot(r) ? null : (r.by.agent ?? null))
  );
}

/** The agent whose close a spot check is about (B63). */
const closerOf = (r: Request) => r.by.agent ?? "an agent";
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
  /** The agent that closed the work, for a spot check, with what it says it checked and who did it (B63). */
  closed?: { by: string; note?: string; doneBy?: string };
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
    ...(isSpot(r)
      ? {
          closed: {
            by: closerOf(r),
            ...(r.note ? { note: r.note } : {}),
            ...(r.doneBy ? { doneBy: r.doneBy } : {}),
          },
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
  const from = tasks.length > 1 ? "agents' own issues under it" : "an agent's own issue under it";
  const who = sentBy(p, r) ?? "The agent";
  if (review.length)
    return `${who} reported ${concernText(review)}${under ? `, and ${from} reported ${under}` : ""}.`;
  return under ? `${from.charAt(0).toUpperCase()}${from.slice(1)} reported ${under}.` : undefined;
}

/** The problems reported on the work of a check, each by what it is on. An agent task can report one at any time. */
const problemsOf = (p: Project, r: Request) => {
  const { review, tasks } = reportedOn(p, r.on);
  return [{ id: r.on, concerns: review }, ...tasks].flatMap(({ id, concerns }) =>
    concerns.map((one) => ({ on: id, problem: `${r.id} ${id} ${one}` })),
  );
};
/** What is reported about the work of some checks, to tell later whether there is more of it. */
export const concernsIn = (p: Project, list: readonly Request[]) =>
  list.flatMap((r) => problemsOf(p, r).map(({ problem }) => problem));
/** The agents that reported a problem with the work of a check that isn't in what was read of it. */
export function reportedSince(p: Project, r: Request, read: readonly string[]) {
  const last = (id: string) => {
    let who: string | undefined;
    for (const { work: w, agent } of p.history)
      if (w?.type === "review" && w.item.id === id) who = agent;
    return who ?? "An agent";
  };
  const news = problemsOf(p, r).filter(({ problem }) => !read.includes(problem));
  return [...new Set(news.map(({ on }) => last(on)))];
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
 * so those are named as staying open instead of offered. So is one that was put
 * away or parked, which nobody means to do as things stand (B64).
 */
export function foundBugs(p: Project, r: Request): FoundBugs {
  const { items, closed, ...all } = allFound(p);
  const found = all.found.get(r.on) ?? [];
  const failed = all.failed.get(r.on);
  const open: Item[] = [];
  const stays: FoundBugs["stays"] = [];
  for (const item of found) {
    if (item.stage === "Done") continue;
    if (setAside(item)) {
      const parked = item.suggestion === "parked";
      stays.push({ item, why: parked ? "Parked, stays open" : "Put away, stays that way" });
      continue;
    }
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

/** The same where the owner accepts what waits for a coordinator, which closes no bug with it (B63). */
export function bugsLeft(p: Project, r: Request): FoundBugs {
  const bugs = foundBugs(p, r);
  const open = bugs.open.map((item) => ({ item, why: "Stays open" }));
  return { ...bugs, open: [], stays: [...open, ...bugs.stays] };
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
 * piece of new work on one the owner has verified, which they don't check again. A
 * spot check is on a piece that is Done, so it is in none of these, holds none up and
 * makes none ready (B63).
 */
const gathered = perProject((p): { checks: readonly Check[]; over: ReadonlySet<string> } => {
  const { items } = workspace(p);
  const open = [...requests(p).values()].filter(
    (r) => r.kind === "verify" && !r.resolution && !isSpot(r),
  );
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
  const over = new Set<string>();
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
    ) {
      for (const view of one.requirements) over.add(view.record.id);
      continue;
    }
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
  return { checks: [...checks.values()], over };
});
/** The owner's open checks. Worked out once per project, so read them and don't change them. */
export const checksOf = (p: Project): readonly Check[] => gathered(p).checks;
/** Requirements that are ready but would make a check too large for a single answer, by ID (B62). */
export const tooLarge = (p: Project): ReadonlySet<string> => gathered(p).over;

/**
 * What shows of an agent's text before Show all, or undefined when all of it
 * does. It is cut by characters and by lines, and while it is cut, blank lines
 * in a row count as one, so no run of them can push the answer off the page.
 * Text only a little over is not worth cutting.
 */
export function cutText(text: string, max: number, lines = 12): string | undefined {
  const rows = rowsOf(text);
  if (text.length <= max * 1.2 && rows.length <= lines * 1.25) return undefined;
  const kept = closed(rows);
  const all = kept.join("\n");
  const short = clip(kept.slice(0, lines).join("\n"), max).trimEnd();
  return short.length < all.trimEnd().length ? `${short}\u2026` : short;
}
const rowsOf = (text: string) => text.split(/\r\n|[\n\u2028\u2029]/);
/** Lines with one blank one for every run of them, and none at either end. */
function closed(rows: readonly string[]) {
  const kept: string[] = [];
  for (const row of rows) {
    if (!drawsNothing(row)) kept.push(row);
    else if (kept.length && kept.at(-1) !== "") kept.push("");
  }
  while (kept.at(-1) === "") kept.pop();
  return kept;
}
/**
 * All of an agent's text that the owner approves, such as a plan (B63). Nothing of it is
 * behind a button, and no run of blank lines can put the end of it out of sight.
 */
export const wholeText = (text: string) => closed(rowsOf(text)).join("\n");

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
        reviewer: request.for?.kind === "Agent" ? request.for.name : "a coordinator",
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

/**
 * The requirements a picked close is for, by its spot check, once the owner has passed every
 * one of them since, whole and with this work linked (B63). They have looked at it there, so
 * Hub doesn't ask them to look again. Whatever becomes of those requirements later, it is so.
 */
const lookedAt = perProject((p): ReadonlyMap<string, RequirementView[]> => {
  const out = new Map<string, RequirementView[]>();
  const views = [...requirements(p).values()].filter((view) => view.record.state === "accepted");
  for (const r of requests(p).values()) {
    const needs = views.filter((view) => view.work.includes(r.on));
    if (!isSpot(r) || r.resolution || !needs.length) continue;
    const passed = new Set<string>();
    let cites: readonly string[] = [];
    for (const { work: w, actor, revision } of p.history) {
      if (!w) continue;
      if ("item" in w) cites = w.item.id === r.on ? (w.item.cites ?? []) : cites;
      else if (w.type !== "requirement" || w.act !== "verify" || !w.check) continue;
      else if (actor === "Owner" && revision > r.revision && cites.includes(w.requirement.id))
        passed.add(w.requirement.id);
    }
    if (needs.every((view) => passed.has(view.record.id))) out.set(r.id, needs);
  }
  return out;
});
/** How such a close reads instead of "not checked by you". Undefined for any other. */
export function sinceWords(p: Project, close: { agent?: string; spot?: string; doneBy?: string }) {
  const needs = close.spot && lookedAt(p).get(close.spot);
  if (!needs) return undefined;
  const names =
    needs.length > 3
      ? `all ${needs.length} requirements it is for`
      : listed(needs.map((view) => needName(p, view)));
  const by = `Closed by ${close.agent ?? "an agent"}${doneByWords(close.doneBy)}`;
  return `${by}. You checked ${names} since.`;
}

export type SpotCheckRow = {
  id: string;
  project: Project;
  item: Item;
  key?: string;
  request: Request;
  /** The agent that closed the work, and since when it is closed. */
  closer: string;
  since: string;
  /** Who did the work. */
  requester: string | null;
};
/**
 * The closes Hub picked for the owner to look at, oldest first (B63). They wait on
 * nobody: nothing counts them, and one that nobody answers leaves after `spotDays`. It
 * stays on its item, where it can still be answered. `now` alone says so: nothing is
 * written when it leaves. So does one whose requirements they have all passed since.
 * `open` is the row in front of the owner, which stays for as long as they do, however
 * late. Agent tasks are left out, as everywhere (B59).
 */
export function spotChecks(projects: Project[], now: number, open?: string): SpotCheckRow[] {
  const rows: SpotCheckRow[] = [];
  for (const project of projects)
    for (const request of requests(project).values()) {
      if (!isSpot(request) || request.resolution) continue;
      const id = requestRowId(project, request.id);
      const over = now >= spotUntil(request) || lookedAt(project).has(request.id);
      if (over && id !== open) continue;
      const item = workspace(project).items.get(request.on);
      if (!item || agentTasks(project).has(item.id)) continue;
      const key = itemKeys(project).get(item.id);
      rows.push({
        id,
        project,
        item,
        ...(key ? { key } : {}),
        request,
        closer: closerOf(request),
        since: request.at,
        requester: sentBy(project, request),
      });
    }
  return rows.sort((a, b) => a.since.localeCompare(b.since));
}

/**
 * How a request stands or ended, in the owner's words: who has it, or what became of it. A plan
 * needs its project, which says what has happened to its work since.
 */
export function settledWords(r: Request, p?: Project): string {
  const plan = p && planSettled(p, r);
  if (plan) return plan.replace(/^You /, "you ").replace(/\.$/, "");
  const s = r.resolution;
  if (!s && isSpot(r)) return "picked for you to look at";
  if (!s && r.for?.kind === "Agent") return `with ${r.for.name}`;
  if (!s) return r.for ? "waiting for a coordinator" : "waiting for you";
  const by = s.by.agent ?? "you";
  // An agent's close is never told as a check, whichever request it settled.
  if (s.unchecked) return uncheckedWords(by, s.doneBy);
  switch (s.outcome) {
    case "answered": {
      const { decide } = r.raise;
      const choice = decide && s.choice !== undefined && optionTitle(decide.options, s.choice);
      return choice ? `you chose ${quoted(choice)}` : "you answered it";
    }
    case "dismissed":
      return "you dismissed it";
    case "passed":
      return "you approved it";
    case "failed":
      return "you sent it back";
    case "approved":
      // The owner accepts what waits for a coordinator, in the button's own word (B63).
      if (forCoordinator(r) && !s.by.agent) return `accepted by ${by}`;
      // Handed on by a coordinator, it opened the owner's own check.
      return forCoordinator(r) && s.next ? `left to you by ${by}` : `approved by ${by}`;
    case "changes":
      return `sent back by ${by}`;
    case "ended":
      if (s.why === "superseded") return "replaced by a newer check";
      if (s.why === "closed") return `${by} closed the work`;
      if (isSpot(r)) return `${by} reopened the work`;
      return s.why === "returned" ? "the work was sent back" : "the work left Review";
  }
}

/** An item inside a sentence: its key, or its title in quotation marks. */
export function nameOf(p: Project, id: string) {
  const item = workspace(p).items.get(id);
  return itemKeys(p).get(id) ?? (item ? quoted(item.title, 60) : "This item");
}
/** Who did the work an agent closed, on that agent's word, as a sentence of its own (B63). */
export const helperLine = (doneBy: string) => `${doneByWords(doneBy).replace(/^\. /, "")}.`;
/** A requirement inside a sentence: its key, or its title in quotation marks (B62). */
export const needName = (p: Project, view: RequirementView) =>
  p.key || view.record.ref ? requirementKey(p, view) : quoted(view.record.title, 60);

/**
 * What became of a request the owner was on or had answered: who ended it and
 * how. `next` is a newer check of the same work, which is what to answer now, or
 * the spot check on it since an agent closed it. For a plan it is the one that waits
 * now. `now` is the time by which a spot check has left its list or not. Without it, it has.
 */
export function wentWords(
  p: Project,
  r: Request,
  first = false,
  now = Number.POSITIVE_INFINITY,
): { text: string; next?: string } {
  const item = workspace(p).items.get(r.on);
  const key = nameOf(p, r.on);
  const s = r.resolution;
  // It leaves the list by itself, and nothing else has happened to it (B63).
  if (!s && isSpot(r)) {
    const left =
      now >= spotUntil(r) ? `left this list after ${spotDays} days` : "isn't listed here";
    return { text: `${key} ${left}. You can still check it on the work itself.` };
  }
  if (!s)
    return {
      text: item?.heldFor
        ? `${key} waits for your decision first. This check comes back after it.`
        : `${key} is on hold. This check comes back when the hold is lifted.`,
    };
  if (isPlan(r)) {
    const next = nextPlan(p, r);
    const text = first ? `${planLate(p, r)}.` : (planSettled(p, r) ?? "");
    return { text, ...(next ? { next } : {}) };
  }
  const by = s.by.agent ?? "You";
  // Sent again, by a new review or after taking the work back, there is a new check to answer.
  const open = openOn(p, r.on).filter((one) => one.id !== r.id);
  const newer =
    open.find((one) => one.kind === "verify") ??
    // The owner can settle what waits for a coordinator too, also when they had their own (B63).
    open.find(forCoordinator) ??
    spotOn(p, r.on);
  const to = newer && r.kind !== "decide" ? { next: newer.id } : {};
  // An agent's close is never told as a check, whichever request it settled.
  if (s.unchecked) return { text: `${uncheckedWords(by, s.doneBy)}.`, ...to };
  if (r.kind === "decide") return { text: "This question was already settled." };
  // Left to the owner by a coordinator, which opened a check of their own in the same write (B63).
  const left =
    forCoordinator(r) &&
    [...requests(p).values()].find((one) => one.on === r.on && one.revision === s.revision);
  const handed = left && handedWords(p, left);
  if (handed) return { text: handed, ...to };
  if (s.outcome === "changes") return { text: `${by} sent ${key} back.`, ...to };
  if (s.outcome === "approved") {
    const did = forCoordinator(r) && !s.by.agent ? "accepted" : "approved";
    return { text: `${by} ${did} ${key}.`, ...to };
  }
  if (newer) {
    // It was the owner's to check, and now an agent may come first (B63).
    const moved = r.kind === "verify" && !isSpot(r) && forCoordinator(newer);
    return {
      text: isSpot(newer)
        ? `${closerOf(newer)} closed ${key} again${doneByWords(newer.doneBy)}.`
        : `${sentBy(p, newer) ?? "The agent"} sent ${key} for review again${moved ? ", this time to a coordinator" : ""}.`,
      ...to,
    };
  }
  if (s.outcome !== "ended") return { text: `${key} was already checked.` };
  const soon = first ? " first" : "";
  const text = {
    superseded: `${by} sent ${key} for review again.`,
    closed: `${by} closed ${key}${soon}.`,
    returned: `${by} sent ${key} back${soon}.`,
    moved: isSpot(r) ? `${by} reopened ${key}${soon}.` : `${by} took ${key} out of review${soon}.`,
  }[s.why ?? "moved"];
  return { text };
}
/** A level the owner set or cleared, for the project or an area, which goes by its title now (B63). */
function levelSet(
  { level, capability }: Extract<WorkEvent, { type: "level" }>,
  items?: ReadonlyMap<string, Item>,
) {
  const area = capability && (items?.get(capability)?.title ?? "an area");
  const own = level && `${levelNames[level]}${area ? ` for ${area}` : ""}`;
  const cleared = area ? `${area} no longer has its own setting` : "same as your other projects";
  return `You set how much you check: ${own ?? cleared}`;
}
const answers = {
  accept: "Accepted",
  merge: "Merged",
  park: "Parked",
  drop: "Dropped",
  back: "Put back in triage",
} as const;
/** What was decided on a report or an idea, or what an agent would do with it (B64). */
function triagedWords(triage: NonNullable<Extract<WorkEvent, { item: Item }>["triage"]>) {
  const { outcome, into, advice, left } = triage;
  if (into?.type === "requirement") return "Made a requirement";
  if (!advice) return outcome ? answers[outcome] : "Triage";
  const would = outcome && `dvice to ${outcome} it`;
  if (!left) return would ? `A${would}` : "Advice";
  return would ? `Left to you, with a${would}` : "Left to you";
}
/**
 * What a history entry is called where the owner reads the activity: requests in words, the
 * rest by type. `items` has the titles, for an entry about an area.
 */
export function entryWords(work: WorkEvent, items?: ReadonlyMap<string, Item>): string {
  const plan = planEntry(work);
  if (plan) return plan;
  if (work.type === "ask") return work.raise?.kind === "review" ? "Review request" : "Question";
  if (work.type === "answer") {
    const outcome = work.resolve?.[0]?.outcome;
    if (outcome === "approved") return "Review approved";
    // An agent that leaves what it did itself to the owner gives no verdict on it (B63).
    if (outcome === "ended") return "Left to you";
    return outcome === "dismissed" ? "Question dismissed" : "Answer";
  }
  if (work.type === "triage" && work.triage) return triagedWords(work.triage);
  if (work.type === "keep") return "Picture kept";
  if (work.type === "ownerCheck")
    return work.item.ownerCheck ? "You'll check this yourself" : "Your check mark was cleared";
  if (work.type === "assign") return work.item.assignment ? "Assignment" : "Assignment removed";
  if (work.type === "cite") return "Requirement links";
  if (work.type === "requirement") return requirementWords(work);
  if (work.type === "level") return levelSet(work, items);
  return work.type;
}

import type { Project } from "../contracts";
import type { Activity } from "../contracts/clients";
import type { DroppedNote } from "../contracts/context";
import type { DiscussionsWaiting } from "../contracts/discussions";
import type { PendingRequest } from "../contracts/inbox";
import type { Item, ReviewSetting } from "../contracts/work";
import { ranOut } from "./assignments";
import { type OwnerRow, ownerRows } from "./attention";
import { picturesIn, sinceWords } from "./checks";
import { type OwnersNow, wholesLater } from "./coordinatorPage";
import {
  holdWords,
  inAgentReview,
  onHold,
  returnedWords,
  reviewersOf,
  reviewText,
  waiting,
} from "./focus";
import { quietAfterMs, type SessionHold, type SessionRow } from "./harness";
import { pictureCount } from "./images";
import { author, holderSession } from "./index";
import { isPlan } from "./plans";
import { type RequirementView, requirementKey } from "./requirements";
import { facts, type Heard, type Rollup, rollupOf, shownUnder } from "./rollup";
import { portfolioRow } from "./table";
import { ownerOf } from "./tiers";
import type { There } from "./trail";
import { gathered, type TriageRow, triageRows } from "./triagePage";
import { localDay } from "./work";

/**
 * What needs the owner, for the Inbox and every count of it, and what is moving and what landed,
 * for Agents (B58, ADR 0044), across projects. Pure read projections over the catalog and, on the
 * desktop, the held requests, dropped notes and harness sessions the bridge
 * already supplies. Nothing here writes.
 */

export type NeedKind =
  | "approve"
  | "session"
  | "plan"
  | "decide"
  | "discuss"
  | "verify"
  | "review"
  | "triage"
  | "handoff"
  | "note"
  | "revisit";
export const needWords: Record<NeedKind, string> = {
  approve: "Approve",
  session: "Session",
  plan: "Plan",
  decide: "Decide",
  discuss: "Discussion",
  verify: "Verify",
  review: "Review",
  triage: "Triage",
  handoff: "Handoff",
  note: "Dropped note",
  revisit: "Revisit",
};
export type NeedRow = {
  kind: NeedKind;
  /** The row's ID on the request page, so it can open there selected. */
  id: string;
  title: string;
  key?: string;
  projectId: string | null;
  project: string | null;
  itemId?: string;
  /** All the work it is about, where one row stands for several pieces. */
  about?: string[];
  /** The message it is about, for a discussion (PH-15). */
  message?: { discussion: string; id: string };
  /** The requirement a Triage row proposes, or proposes to change (B62). A row for many has neither. */
  requirement?: string;
  /** The requirement a piece to check counts toward, while others are still to come (B62). */
  part?: string;
  /** One line of context, inert agent or owner text. */
  line: string;
  who: string | null;
  /** How many pictures came with it, such as "2 pictures" (B61). */
  pictures?: string;
  /** When it started waiting, in milliseconds. Revisits have a date instead. */
  since: number | null;
  date?: string;
  /** How many things it gathers, when it is one row for several. */
  many?: number;
};
/** How many things some rows stand for. Each counts, also in a row for several, so an answer takes one off. */
export const amount = (rows: readonly { many?: number }[]) =>
  rows.reduce((n, row) => n + (row.many ?? 1), 0);
export type NeedsInput = {
  projects: Project[];
  /** Questions, checks, reviews, handoffs and revisits; computed from the projects at `now` when not given. */
  owner?: OwnerRow[];
  /**
   * What waits in triage, as `triageRows` gives it; computed from the projects when not given,
   * and then all of it waits for the owner, since nobody says that a coordinator is there.
   */
  triage?: TriageRow[];
  now?: number;
  /** Held agent requests and dropped notes: the desktop only. */
  pending?: PendingRequest[];
  drops?: DroppedNote[];
  /** Harness sessions as `sessionRows` gives them: the desktop only. */
  sessions?: SessionRow[];
  /** What waits on the owner in discussions: the desktop only. */
  discussions?: DiscussionsWaiting;
  /** Finished work that was an agent's to check and is the owner's by now, as `ownersNow` has it. */
  owners?: OwnersNow[];
  /** How much the owner checks by default, once that is known. */
  standard?: ReviewSetting | undefined;
  /** Who with full access Hub has heard from, once that is known. */
  there?: There | undefined;
};
/**
 * What is the owner's, each piece of work once (B138). What was handed to a person has its row for
 * that. What is in Review without a check has the row of any such review, which says why it is
 * theirs, whether or not that was one before. And an epic that other work comes before isn't theirs
 * yet, wherever somebody moved it: those are `later`.
 */
export function ownersOnce(
  input: Pick<NeedsInput, "projects" | "owners" | "standard" | "there">,
  rows: OwnerRow[],
  now: number,
) {
  const later = wholesLater(input.projects, { review: input.standard, now }, input.there);
  const notYet = new Set(later.map(({ item }) => item.id));
  const handed = new Set(rows.flatMap((r) => (r.kind === "handoff" ? [r.item?.id] : [])));
  const all = (input.owners ?? []).filter(({ item }) => !handed.has(item.id));
  const inReview = ({ item, request }: OwnersNow) => item.stage === "Review" && !request;
  const why = new Map(all.filter(inReview).map((r) => [r.item.id, r]));
  const owner = rows.flatMap((r) => {
    if (r.kind !== "review" || !r.item) return [r];
    if (notYet.has(r.item.id)) return [];
    const waits = why.get(r.item.id)?.waits;
    why.delete(r.item.id);
    return [waits ? { ...r, waits } : r];
  });
  const more = [...why.values()].map(
    ({ reviewer: _reviewer, item, ...r }): OwnerRow => ({
      ...r,
      item,
      kind: "review",
      title: item.title,
      line: `Review ${item.title}`,
    }),
  );
  return { owner: [...owner, ...more], owners: all.filter((r) => !inReview(r)), later };
}

const firstLine = (text: string | undefined) =>
  (text ?? "").split(/\r?\n/, 1)[0]?.trim().slice(0, 200) ?? "";
/** A heading or section label, such as the Scope a finding opens with (B59). */
const label = /^(#.*|[^.!?]{1,40}:|scope|summary|description|acceptance criteria)$/i;
/** The first line that says something: past blank lines, headings and labels. */
export function gist(text: string | undefined) {
  const lines = (text ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const line = lines.find((l) => !label.test(l)) ?? lines[0] ?? "";
  return line.replace(/^#+\s*/, "").slice(0, 200);
}
/** The work a session is on, with its key: for an agent task the owner's work it counts under (B59). */
export function sessionWork({ link }: SessionRow, p: Project | undefined) {
  const f = p ? facts(p) : undefined;
  const linked = link?.itemId ? f?.items.get(link.itemId) : undefined;
  const itemId = f && linked ? ownerOf(linked, f.items, f.agent).id : link?.itemId;
  const key = itemId ? f?.keys.get(itemId) : undefined;
  return { ...(itemId ? { itemId } : {}), ...(key ? { key } : {}) };
}
const oldest = (a: NeedRow, b: NeedRow) =>
  (a.since ?? Number.POSITIVE_INFINITY) - (b.since ?? Number.POSITIVE_INFINITY);

/**
 * Everything waiting on the owner: approvals, sessions that need you, agents'
 * questions, discussions, work to check, older reviews, reports, ideas and proposed
 * requirements to triage (B62, B64) with dropped notes, handoffs, then due revisits.
 * Oldest first within each kind, except that questions that stop work come before the
 * rest (B60). What a coordinator decides on is in none of it, and a project with many
 * reports and ideas has one row for them (B64).
 */
export function needsYou(input: NeedsInput): NeedRow[] {
  const { projects } = input;
  const byId = new Map(projects.map((p) => [p.id, p]));
  const now = input.now ?? Date.now();
  const { owner, owners } = ownersOnce(
    input,
    input.owner ?? ownerRows(projects, new Date(now)),
    now,
  );
  const approvals: NeedRow[] = (input.pending ?? []).map((r) => ({
    kind: "approve",
    id: r.id,
    title: r.message,
    projectId: r.projectId,
    project: (r.projectId ? byId.get(r.projectId)?.title : undefined) ?? r.project,
    line: r.action,
    who: r.agent,
    since: r.created,
  }));
  const sessions: NeedRow[] = (input.sessions ?? [])
    .filter((r) => r.presence.needsYou)
    .map((r) => {
      const p = r.link ? byId.get(r.link.projectId) : undefined;
      return {
        kind: "session",
        id: `session:${r.session.id}`,
        title: r.session.name,
        projectId: p?.id ?? null,
        project: p?.title ?? null,
        ...sessionWork(r, p),
        line: firstLine(r.session.waitingText) || r.presence.text,
        who: r.harness,
        since: r.session.statusSince,
      };
    });
  const fromOwner = (r: OwnerRow): NeedRow => {
    const pictures = r.check ? picturesIn(r.check.requests) : pictureCount(r.request);
    const { requests = [], closes = [] } = r.check ?? {};
    const about = [...requests.map(({ on }) => on), ...closes];
    return {
      kind: r.request && isPlan(r.request) ? "plan" : r.kind,
      id: r.id,
      title: r.title,
      ...(r.key ? { key: r.key } : {}),
      projectId: r.project.id,
      project: r.project.title,
      ...(r.item ? { itemId: r.item.id } : {}),
      ...(about.length > 1 ? { about } : {}),
      line: r.line,
      who: r.requester,
      ...(pictures ? { pictures } : {}),
      ...(r.part ? { part: r.part } : {}),
      since: r.kind === "revisit" || !r.since ? null : Date.parse(r.since),
      ...(r.kind === "revisit" && r.since ? { date: r.since } : {}),
    };
  };
  const triage = gathered(
    input.triage ??
      triageRows(projects, {
        standard: { review: undefined, now },
        there: undefined,
      }),
  ).map((row): NeedRow => {
    const { id, title, project } = row;
    const common = {
      kind: "triage" as const,
      id,
      title,
      projectId: project.id,
      project: project.title,
      since: Date.parse(row.since),
    };
    if (row.kind === "group") {
      const about = row.entries.map(({ item }) => item.id);
      return { ...common, about, line: "", who: null, many: about.length };
    }
    const key = row.key ? { key: row.key } : {};
    if (row.kind === "proposal") {
      const { record } = row.view;
      const line = `${record.pending ? "A change to it: " : ""}${gist(row.why)}`;
      return { ...common, ...key, requirement: record.id, line, who: row.who };
    }
    const { item, origin, mine, who } = row;
    const line =
      gist(item.description) || `${origin === "idea" ? "An idea" : "A report"} to look at`;
    return { ...common, ...key, itemId: item.id, line, who: mine ? "You" : (who ?? null) };
  });
  const notes: NeedRow[] = (input.drops ?? []).map((n) => ({
    kind: "note",
    id: `drop:${n.id}`,
    title: n.file,
    ...(n.key ? { key: n.key } : {}),
    projectId: n.projectId,
    project: byId.get(n.projectId)?.title ?? n.project,
    ...(n.itemId ? { itemId: n.itemId } : {}),
    line: firstLine(n.text),
    who: "Author unverified",
    since: n.receivedAt,
  }));
  const asked: NeedRow[] = (input.discussions ?? []).map((w) => ({
    kind: "discuss",
    id: `discuss:${w.projectId}:${w.event}`,
    title: w.subject,
    projectId: w.projectId,
    project: byId.get(w.projectId)?.title ?? null,
    message: { discussion: w.discussion, id: w.message },
    line: w.line,
    who: w.who,
    since: Date.parse(w.since),
  }));
  const theirs = owners.map(
    (r): NeedRow => ({
      kind: "review",
      id: r.id,
      title: r.item.title,
      ...(r.key ? { key: r.key } : {}),
      projectId: r.project.id,
      project: r.project.title,
      itemId: r.item.id,
      line: firstLine(r.request?.note) || `Check ${r.item.title}`,
      who: r.requester,
      since: r.since ? Date.parse(r.since) : null,
    }),
  );
  const of = (kind: OwnerRow["kind"]) => owner.filter((r) => r.kind === kind).map(fromOwner);
  return [
    ...approvals.sort(oldest),
    ...sessions.sort(oldest),
    // Questions keep the owner rows' order: those that stop work first.
    ...of("decide"),
    ...asked.sort(oldest),
    ...of("verify").sort(oldest),
    ...[...of("review"), ...theirs].sort(oldest),
    ...[...triage, ...notes].sort(oldest),
    ...of("handoff").sort(oldest),
    // Revisits keep the revisit queue's order: overdue first, then by date.
    ...of("revisit"),
  ];
}

/** How a piece of work stands. Only waiting is amber. */
export type WorkState =
  "waiting" | "review" | "working" | "quiet" | "lapsed" | "returned" | "held" | "person";
export const stateWords: Record<WorkState, string> = {
  waiting: "Waiting for you",
  review: "In review",
  working: "Working",
  quiet: "Quiet",
  lapsed: "Stopped reporting",
  returned: returnedWords,
  held: holdWords,
  person: "With a person",
};
const live = (item: Item, now: number) => !!item.lease && Date.parse(item.lease.until) > now;
/**
 * Work an agent's question holds waits on you, and so does Review, unless an
 * agent reviews it, such as a coordinator: then it is in review and waits on
 * nobody. An agent with a live claim is working
 * while it was heard from in the last 10 minutes and quiet after that; its
 * claim has lapsed once it runs out with the item still in Doing (`gone`, see
 * `ranOut`). Work it put back or was given and hasn't claimed is in no such state. A person
 * in Doing holds it. An agent's own `task` in Review waits on nobody: it is
 * still the agent's work (B59). In an agent's review it has no state at all.
 * Work the owner holds is held whoever works on it, since a hold does not stop
 * a live claim (B70). A review sent back (`back`) is returned until someone
 * claims it, not a lapsed claim (B73).
 */
export function workState(
  item: Item,
  heard: Heard | undefined,
  now: number,
  task = false,
  back = false,
  gone = true,
): WorkState | null {
  if (item.stage === "Done" || item.suggestion === "dismissed") return null;
  // A hold on an agent task is the task's own: the owner's work above it is not held.
  if (!task && onHold(item)) return "held";
  if (!task && waiting(item)) return "waiting";
  if (!task && inAgentReview(item)) return "review";
  // An agent task in an agent's review stays hidden: it is neither worked on nor lapsed.
  if (task && inAgentReview(item)) return null;
  if (item.stage !== "Doing" && !(task && item.stage === "Review")) return null;
  if (item.worker?.kind === "Agent") {
    if (!live(item, now)) return back ? "returned" : gone ? "lapsed" : null;
    const last = heard ? Date.parse(heard.at) : Number.NEGATIVE_INFINITY;
    return now - last < quietAfterMs ? "working" : "quiet";
  }
  return item.worker?.kind === "Human" ? "person" : null;
}

export type AgentState = Exclude<WorkState, "person">;
export type MovingRow = {
  project: Project;
  /**
   * Top-level work: an area's issue, or work with no parent. When that is closed
   * while an agent still works under it, the nearest open work, else the held item.
   */
  item: Item;
  key?: string;
  agent: string | null;
  session: string | null;
  state: AgentState;
  /**
   * A harness session's own words when its wait sets the state (ADR 0028), else
   * who a review waits on, or the agent reviewing it: "In review by Coordinator".
   */
  text?: string;
  /** When the agent was last heard from on this work. */
  heard: string | null;
  /** Its agent tasks, rolled up (B59). */
  tasks: Rollup;
};
const statePriority: AgentState[] = [
  "waiting",
  "working",
  "quiet",
  "returned",
  "lapsed",
  "review",
  "held",
];
/**
 * Work agents hold, the work itself or a task under it, with agent tasks rolled up,
 * and the owner's work in an agent's review. The row takes the most active state
 * among what agents hold: waiting, then working, quiet, returned, lapsed, in
 * review and held. Held work reads held, never waiting, whatever is under it.
 * Work in Review waits on you or the person named, whoever holds its tasks, and
 * work an agent reviews, such as a coordinator, is in review by that agent,
 * unless the owner's work under it waits on a person. A linked harness session that needs you makes its work wait too,
 * and a session that needs you on work no agent claims is a row of its own.
 * Live work always shows: under its top-level work, else its nearest open
 * work, else itself. Waiting first, then most recently heard.
 */
export function moving(
  projects: Project[],
  now: number,
  holds?: Map<string, SessionHold[]>,
): MovingRow[] {
  const rows: MovingRow[] = [];
  for (const p of projects) {
    const f = facts(p);
    const linked = holds?.get(p.id) ?? [];
    if (!f.held.length && !linked.some((h) => h.needsYou)) continue;
    const groups = new Map<string, { held: Item[]; waits: SessionHold[] }>();
    const group = (item: Item) => {
      const id = shownUnder(item, f.items, f.agent).id;
      const found = groups.get(id) ?? { held: [], waits: [] };
      groups.set(id, found);
      return found;
    };
    for (const item of f.held) group(item).held.push(item);
    for (const h of linked) {
      const item = h.needsYou && h.itemId ? f.items.get(h.itemId) : undefined;
      if (item && item.stage !== "Done") group(item).waits.push(h);
    }
    for (const [id, { held, waits }] of groups) {
      const under = f.items.get(id);
      if (!under) continue;
      const states = held.map((item) => ({
        item,
        state: workState(
          item,
          f.heard.get(item.id),
          now,
          f.agent.has(item.id),
          f.returned.has(item.id),
          !!ranOut(p, item, now),
        ) as AgentState | null,
      }));
      const lead = statePriority
        .map((s) => states.find((x) => x.state === s))
        .find((x) => x !== undefined);
      const wait = waits[0];
      if (!lead?.state && !wait) continue;
      const heard = held
        .map((i) => f.heard.get(i.id)?.at)
        .filter((at): at is string => !!at)
        .sort()
        .at(-1);
      const lease = lead?.item.lease;
      const key = f.keys.get(under.id);
      // The agent at work on it, else the agent reviewing it.
      const agent =
        (lead?.item.worker?.kind === "Agent"
          ? lead.item.worker.name
          : lead?.state === "review"
            ? reviewersOf(lead.item)[0]
            : undefined) ??
        wait?.name ??
        null;
      // The work's own Review sets its state, whoever works on the tasks under it,
      // except that the owner's work waiting on a person under an agent's review still waits.
      // The owner's hold on the work sets it before either: held work waits on nobody,
      // though a session that needs you still does (B70).
      const below =
        lead?.state === "waiting" && !waiting(under) && !onHold(under) ? lead.item : undefined;
      const state: AgentState = wait
        ? "waiting"
        : onHold(under)
          ? "held"
          : waiting(under) || below
            ? "waiting"
            : inAgentReview(under)
              ? "review"
              : (lead?.state as AgentState);
      const reviewed = below ?? (waiting(under) || inAgentReview(under) ? under : lead?.item);
      rows.push({
        project: p,
        item: under,
        ...(key ? { key } : {}),
        agent,
        session:
          (lead && lease && live(lead.item, now) ? holderSession(lease.client) : undefined) ??
          (lead ? f.heard.get(lead.item.id)?.session : undefined) ??
          null,
        state,
        // The session's words, naming it when the row names an agent's claim instead.
        ...(wait
          ? { text: wait.name === agent ? wait.text : `${wait.name}: ${wait.text}` }
          : (state === "waiting" || state === "review") && reviewed
            ? { text: reviewText(reviewed) }
            : {}),
        heard: heard ?? null,
        tasks: rollupOf(p, under),
      });
    }
  }
  return rows.sort(
    (a, b) =>
      Number(b.state === "waiting") - Number(a.state === "waiting") ||
      (b.heard ?? "").localeCompare(a.heard ?? "") ||
      a.project.title.localeCompare(b.project.title),
  );
}

/** How many of those rows are in each state, for the cards and the table of projects. */
export function agentCounts(rows: MovingRow[]): Record<AgentState, number> {
  const counts = {
    working: 0,
    waiting: 0,
    quiet: 0,
    lapsed: 0,
    returned: 0,
    review: 0,
    held: 0,
  };
  for (const r of rows) counts[r.state]++;
  return counts;
}

/**
 * Agents at work: distinct names across those that hold work, sessions of programs
 * and running agent requests.
 */
export function agentsWorking(
  rows: readonly { name: string; state: string }[],
  activity: readonly Pick<Activity, "name" | "status">[] = [],
) {
  const names = new Set<string>();
  for (const r of rows) if (r.state === "working") names.add(r.name);
  for (const a of activity) if (a.status === "Running") names.add(a.name);
  return names.size;
}

export const weekMs = 7 * 86_400_000;
export const landedShown = 8;
export type LandedRow = {
  project: Project;
  /** The work that was closed. None for a requirement. */
  item?: Item;
  /** The requirement the owner checked and found met (B62). */
  requirement?: RequirementView;
  /** How many pieces of work that same answer closed, which have no rows of their own. */
  pieces?: number;
  title: string;
  key?: string;
  at: string;
  /** "you", or the agent that closed it. */
  by: string;
  /** The agent that closed it before you checked it, by its plain name (B60). */
  unchecked?: string;
  /** The agent that closed it, when you have looked at it since and passed it (B63). */
  checked?: string;
  /** The helper that did the work, on the word of the agent that closed it (B63). */
  doneBy?: string;
  /** The spot check on that close, by its request, while you haven't answered it (B63). */
  spot?: string;
  /** What it says of a picked close once you've passed all it is for, in place of the other three (B63). */
  since?: string;
};
/**
 * Top-level work moved to Done in the last seven days, newest first, after any
 * work an agent closed before you checked it, subtasks and epics included, so
 * the limit never hides one behind work you closed yourself (B60). The closes Hub
 * picked for you to look at come before the rest of those, but for one you have
 * looked at since with all it is for (B63). A requirement
 * you verified has one row, which stands for the work that answer closed too
 * (B62). `work` counts every piece and `verified` those requirements. Each
 * project's closures are cached newest first, so a project with nothing in the
 * window costs one comparison.
 */
export function landed(projects: Project[], now: number, shown = landedShown) {
  const all: LandedRow[] = [];
  let work = 0;
  for (const p of projects) {
    const f = facts(p);
    const told = new Set<string>();
    for (const { view, at, closed } of f.verified) {
      if (at < now - weekMs) break;
      if (at > now) continue;
      for (const id of closed) told.add(id);
      all.push({
        project: p,
        requirement: view,
        pieces: closed.length,
        title: view.record.title,
        ...(p.key || view.record.ref ? { key: requirementKey(p, view) } : {}),
        at: view.checked?.at ?? "",
        by: "you",
      });
    }
    for (const { item, close, at } of f.landings) {
      if (at < now - weekMs) break;
      if (at > now) continue;
      work++;
      if (told.has(item.id) && !close.unchecked) continue;
      const key = f.keys.get(item.id);
      const since = sinceWords(p, close);
      all.push({
        project: p,
        item,
        title: item.title,
        ...(key ? { key } : {}),
        at: close.at,
        by: close.actor === "Agent" ? author(close) : "you",
        ...(close.checked ? { checked: close.agent ?? "an agent" } : {}),
        ...(close.doneBy ? { doneBy: close.doneBy } : {}),
        ...(since ? { since } : {}),
        ...(close.unchecked && !since ? { unchecked: close.agent ?? "an agent" } : {}),
        ...(close.spot && !since ? { spot: close.spot } : {}),
      });
    }
  }
  all.sort(
    (a, b) =>
      Number(!!b.spot) - Number(!!a.spot) ||
      Number(!!b.unchecked) - Number(!!a.unchecked) ||
      b.at.localeCompare(a.at) ||
      a.project.title.localeCompare(b.project.title),
  );
  return {
    rows: all.slice(0, shown),
    more: Math.max(0, all.length - shown),
    total: all.length,
    work,
    verified: all.filter((r) => r.requirement).length,
  };
}

export type NextLine =
  /** `held` is work on hold with nothing else left, and `waits` that a question holds it (B60). */
  | {
      kind: "item";
      text: string;
      key?: string;
      itemId: string;
      held?: boolean;
      waits?: boolean;
    }
  | { kind: "revisit"; date: string; due: boolean }
  | { kind: "resume"; text: string }
  | { kind: "action"; text: string }
  | { kind: "none" };
export type ProjectLine = {
  project: Project;
  completed: boolean;
  /** Top-level work done out of planned, in work and done. */
  done: number;
  total: number;
  /** Verified requirements out of those the owner wants, which say more of it where there are any (B62). */
  requirements?: { verified: number; total: number };
  needs: number;
  agents: Record<AgentState, number>;
  next: NextLine;
};
export type LineContext = {
  now: Date;
  rank: (priority: string) => number;
  /** Whether a status counts as completed, from the status definitions. */
  completed: (status: string) => boolean;
  needs: NeedRow[];
  moving: MovingRow[];
};
/** How much waits on the owner in each project: what Projects counts (B88). */
export function needsByProject(rows: NeedRow[]) {
  const needs = new Map<string, number>();
  for (const r of rows)
    if (r.projectId) needs.set(r.projectId, (needs.get(r.projectId) ?? 0) + amount([r]));
  return needs;
}

/**
 * One line per project for the Projects table: for a project that is not
 * Active, its revisit date first; then Next up's first item not on hold, or
 * the first held one, marked, when nothing else is left; then, when not
 * Active, what it waits for; then its next action text; else nothing. Needing
 * you first, then agents at work, then title.
 */
export function projectLines(projects: Project[], ctx: LineContext): ProjectLine[] {
  const today = localDay(ctx.now);
  const needs = needsByProject(ctx.needs);
  const agents = new Map<string, MovingRow[]>();
  for (const r of ctx.moving) agents.set(r.project.id, [...(agents.get(r.project.id) ?? []), r]);
  const lines = projects.map((p): ProjectLine => {
    const { top, wanted } = facts(p);
    const first = portfolioRow(p, { now: ctx.now, rank: ctx.rank }).next;
    const next: NextLine =
      p.status !== "Active" && p.revisitDate
        ? { kind: "revisit", date: p.revisitDate, due: p.revisitDate <= today }
        : first?.itemId
          ? {
              kind: "item",
              text: first.text,
              itemId: first.itemId,
              ...(first.key ? { key: first.key } : {}),
              ...(first.held ? { held: true } : {}),
              ...(first.waits ? { waits: true } : {}),
            }
          : p.status !== "Active" && p.resumeConditions.trim()
            ? { kind: "resume", text: firstLine(p.resumeConditions) }
            : p.nextAction.trim()
              ? { kind: "action", text: firstLine(p.nextAction) }
              : { kind: "none" };
    return {
      project: p,
      completed: ctx.completed(p.status),
      done: top.done,
      total: top.total,
      ...(wanted.total ? { requirements: wanted } : {}),
      needs: needs.get(p.id) ?? 0,
      agents: agentCounts(agents.get(p.id) ?? []),
      next,
    };
  });
  const busy = (l: ProjectLine) => l.agents.working + l.agents.waiting + l.agents.quiet;
  return lines.sort(
    (a, b) =>
      b.needs - a.needs || busy(b) - busy(a) || a.project.title.localeCompare(b.project.title),
  );
}

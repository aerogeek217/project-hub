import type { Project } from "../contracts";
import {
  type Item,
  type ReviewLevel,
  type ReviewSetting,
  type WorkInput,
  workFields,
} from "../contracts/work";
import { alike } from "./alike";
import { sentBy } from "./checks";
import { markedAt } from "./computerOnly";
import { deliveredBy, type WaitsFor, waitsFor } from "./coordinators";
import { moment, zoneOf } from "./dates";
import { brief } from "./index";
import { itemKeys } from "./keys";
import { heldByEpic, type Inactive } from "./later";
import { levelOf, planOn, type Standard, toldOf, whoAt } from "./levels";
import { hubNames, type Names } from "./names";
import { barsOn, byPriority, plannedWork, type Rank } from "./next";
import { hasReply, textAsks } from "./ownerAsks";
import type { PlanState } from "./plans";
import { closedTo } from "./reach";
import {
  forCoordinator,
  heldQuestion,
  listed,
  mayReview,
  quoted,
  type Request,
  requestRef,
  requests,
} from "./requests";
import { citedKeys, type Unmet, unmetAt } from "./requirementTools";
import { agentTasks, ownerOf, setAside } from "./tiers";
import { type There, trailOf } from "./trail";
import { type Entry, entryOf, mergedKeys, type Standing, saidAll, standingOf } from "./triageSays";
import { type WaitRow, waitRow } from "./waitSays";
import { namedOnly } from "./waits";
import { sameName, wakerOf, wakeWait } from "./wakeUps";
import { blockedBy, gateOf, reservedBy, returned, sharing, workAbove, workspace } from "./work";
import { projectSessions } from "./workSession";

/** An edit replaces every field, so start from the item's own (ADR 0033). */
export function fieldsOf(item: Item) {
  const fields: Record<string, unknown> = {};
  for (const key of workFields.keyof().options)
    if (item[key] !== undefined) fields[key] = item[key];
  return fields as Extract<WorkInput, { type: "edit" }>["fields"];
}

/** The owner's comment that sends a review back (ADR 0032). */
export const changesRequested = "Changes requested:";

export const live = (item: Item, now: number) => !!item.lease && Date.parse(item.lease.until) > now;
const agentAssigned = (item: Item) => item.assignee?.kind === "Agent";

export type Ready = { project: Project; item: Item; key?: string };
/**
 * Items the owner can give an agent now: planned work that nothing keeps from starting (B114).
 * What is assigned to a person may still be given to an agent, and a plan comes after that, so
 * neither counts here. Agent tasks are never dispatched (B59). Projects follow their priority;
 * items keep Next up order within each project. A project that agents leave alone isn't here
 * (B154), and `restingWork` says so.
 */
export function readyToDispatch(
  projects: readonly Project[],
  rank: Rank,
  now = Date.now(),
  inactive?: Inactive,
): Ready[] {
  return byPriority(projects, rank).flatMap((p) => {
    if (inactive?.has(p.status)) return [];
    const keys = itemKeys(p);
    return plannedWork(p, rank)
      .filter(
        (i) =>
          !i.worker &&
          !agentAssigned(i) &&
          barsOn(p, i, { now }).every(({ reason }) => reason === "assigned" || reason === "plan"),
      )
      .map((item) => ({ project: p, item, key: keys.get(item.id) }));
  });
}

const restingMost = 3;
/** Which projects aren't in that list although something in them could start, and why. */
export function restingWork(
  projects: readonly Project[],
  rank: Rank,
  now: number,
  inactive: Inactive,
): string | undefined {
  const left = projects.filter(
    (p) => inactive.has(p.status) && readyToDispatch([p], rank, now).length,
  );
  const [only] = left;
  if (!only) return undefined;
  if (left.length === 1)
    return `Agents leave ${only.title} alone while it's ${inactive.get(only.status)}, so its issues aren't listed here.`;
  const more = left.length - restingMost;
  return `Agents leave these projects alone, so their issues aren't listed here: ${listed([
    ...left.slice(0, restingMost).map((p) => `${p.title} (${inactive.get(p.status)})`),
    ...(more > 0 ? [`${more} more`] : []),
  ])}.`;
}

/**
 * The owner's words for a refused claim or start, naming the items involved:
 * who works on it now, the question that holds the work, its own or the work above
 * an agent task, the owner's hold above one, or the item whose reservation is in the
 * way, as the owner's own write sees it. The question, a hold's reason, a path and a
 * title stand in quotation marks, as they are not Hub's words. Undefined for an
 * item's own ordinary hold and other reasons, which keep their usual message
 * (B60, B70, B72).
 */
export function refusalText(
  p: Project,
  id: string,
  reason: string,
  names: Names = hubNames,
  now = Date.now(),
) {
  const { items } = workspace(p);
  const item = items.get(id);
  if (!item) return undefined;
  const keys = itemKeys(p);
  const name = (i: Item) => keys.get(i.id) ?? quoted(i.title);
  if (reason === "claimed") {
    // Only while they have it: a claim on a step of it, or one that has ended since, has no name here.
    if (!live(item, now) || !item.worker || item.worker.name === "Owner") return undefined;
    const who = item.worker.name;
    return `Nothing was saved, because ${who} is working on ${name(item)} right now. Wait until ${who} is done, or open ${name(item)} and take over first.`;
  }
  if (reason === "unscoped")
    return `Nothing was saved, because ${name(item)} doesn't say which files it will change. Edit ${name(item)} and fill in Affected files under More.`;
  if (reason === "mismatch")
    return `Nothing was saved, because there's a newer version to review. Open ${name(item)} to see it.`;
  if (reason === "held") {
    const held = item.hold
      ? item
      : workAbove(item, items).find((i) => i.hold && i.stage !== "Done");
    if (!held?.hold) return undefined;
    const question = heldQuestion(p, held);
    if (question !== undefined) {
      const which = held === item ? name(item) : `${name(held)}, above ${name(item)},`;
      const said = quoted(question);
      const end = /[.?!]\u201d$/.test(said) ? "" : ".";
      return `Nothing was saved, because ${which} is waiting for your answer: ${said}${end} Answer it, or take the issue off hold.`;
    }
    // The item's own hold keeps the usual words; its panel shows the reason.
    if (held === item) return undefined;
    return `Nothing was saved, because ${name(held)}, above ${name(item)}, is on hold: ${quoted(held.hold)}. Take ${name(held)} off hold first.`;
  }
  if (reason === "reserved") {
    const [first] = reservedBy(item, items, sharing(p, now, true));
    const other = first && items.get(first.id);
    if (!first || !other) return undefined;
    return `Nothing was saved, because ${name(other)} is in progress and changes ${quoted(first.resource)}, which ${name(item)} changes too. Finish ${name(other)} first, move it back to ${names["To do"]}, or open it and release its files.`;
  }
  if (reason === "over" || reason === "sessionPaused") {
    // Read when the refusal is shown, so a session changed meanwhile has no words here.
    const gate = gateOf(p, item, items, new Date(now));
    const session = projectSessions(p).get(
      ownerOf(item, items, agentTasks(p)).assignment?.session ?? "",
    );
    if (!gate || !session) return undefined;
    if (gate.reason === "sessionPaused")
      return `Nothing was saved, because ${name(item)} belongs to a work session you paused. Resume the session first.`;
    const timeZone = zoneOf(session.timeZone);
    return `Nothing was saved. The time for ${name(item)} ran out on ${moment(gate.cutoff, { now, timeZone })} (${timeZone}). It needs more time before anyone can work on it again.`;
  }
  return undefined;
}

/** Assign an item to a named agent through the ordinary edit command. */
export function dispatchAction(item: Item, agent: string): WorkInput {
  return {
    type: "edit",
    id: item.id,
    fields: { ...fieldsOf(item), assignee: { kind: "Agent", name: agent } },
  };
}

/**
 * Where a grant may take work: a full session anywhere, a project grant only
 * in its own project and only with write access.
 */
export function canTake(
  grant: { scope?: { projectId: string; write: boolean } },
  projectId: string,
) {
  return !grant.scope || (grant.scope.write && grant.scope.projectId === projectId);
}

export type QueueRow = {
  projectId: string;
  project: string;
  revision: number;
  id: string;
  key: string;
  title: string;
  stage: Item["stage"];
  /** When its turn is, which only an epic says. */
  lane?: string;
  /** How much the owner checks there (B63). None on an agent's own task. */
  level?: ReviewLevel;
  /** The one agent that closes what others finish there, where the owner chose one (B138). */
  coordinator?: string;
  /** Whether the owner has approved a plan for it, where they do that before work starts (B63). */
  plan?: PlanState;
  /** Its epic, by key, while the owner has that under Later and nobody starts on this (B153). */
  later?: string;
  /** It's only for agents on the owner's computer (B191). */
  computerOnly?: true;
  blocked: number;
  /** The owner's reason when the item is on hold (B70), and the question that holds it (B60). */
  hold?: string;
  request?: ReturnType<typeof requestRef>;
  claimedUntil: string | null;
  mine: boolean;
  /** Since when it is here. None for what is only here to be decided on: `triage` has `since`. */
  dispatched?: string | null;
  /**
   * Sent back from review for this agent and not claimed since: where to read
   * why (B73), and the bug a failed check filed under it, while it is open (B60). A
   * check of whole requirements says what wasn't met, with the owner's note (B62).
   */
  returned?: { revision: number; session: string | null; bug?: FoundBug } & Unmet;
  /** The requirements it serves, by key (B62). */
  requirements?: string[];
  /** Questions this agent asked on it that the owner has settled since it last worked there (B60). */
  answered?: Answered[];
  /**
   * A check waiting for this agent: the request to settle, and who delivered the work (B60).
   * One that waits for any coordinator says what to do about it (B63).
   */
  review?: { request: string; by: string | null } | WaitsFor;
  /**
   * How it stands with triage (B64). For an agent that can write also what it is, who reported it
   * and what to do about it, unless `review` says that. `since` is when it came into triage, and
   * `alike` is what looks like it, by key.
   */
  triage?: Standing & Partial<Entry> & { since?: string; alike?: string[] };
  /**
   * What it waits for (B182). Work that waits for a wake-up is here for whoever has to wake an agent,
   * and once that is over also for the agent that let go of it. Both come before everything else.
   */
  wait?: WaitRow;
  /** What was merged into it, by key: whoever does or checks this does that too (B64). */
  alsoReported?: string[];
};
/** Where the check of some work says what to do, how it stands with triage doesn't say it again. */
const unsaid = ({ says: _says, ...rest }: NonNullable<QueueRow["triage"]>) => rest;
/** The bug a failed check filed with a return (B60). */
export type FoundBug = { id: string; key: string; title: string };
/** A Decide the owner answered or dismissed, as the agent that asked reads it back (B60). */
export type Answered = {
  request: string;
  question: string;
  outcome: "answered" | "dismissed";
  at: string;
  /** The task it was asked from, when it was. */
  about?: string;
  /** It was a plan: "Go ahead" means that the work may start (B63). */
  plan?: true;
  /** The title of the option the owner chose. */
  choice?: string;
  note?: string;
  cut?: true;
  length?: number;
  /** The Decision document the answer wrote. */
  decision?: string;
};
export const queueLimit = 50;
/**
 * The bug a return at this revision filed, as a failed check's verdict, until it is Done or the
 * owner has put it away (B60, B91).
 */
export function returnedBug(p: Project, revision: number, items = workspace(p).items) {
  const w = p.history.find((h) => h.revision === revision)?.work;
  const id = w && "resolve" in w ? w.resolve?.find((r) => r.bug)?.bug : undefined;
  const bug = id ? items.get(id) : undefined;
  return id && bug && bug.stage !== "Done" && !setAside(bug)
    ? { bug: { id, key: itemKeys(p).get(id) ?? id, title: bug.title } }
    : {};
}
/** The writes that take an answer in: the agent works on the item again, or stops (B60). */
const takesUp = new Set(["claim", "progress", "review", "release", "handoff"]);
/** How long an answer on finished work stays in the queue: nobody takes that up again (B144). */
const answeredDays = 7;
/**
 * What an agent asked with a request that the owner has settled with an answer to it. In a check
 * more than one can ask, and none of them has to be who the check comes from: a coordinator closed
 * the work, or passed it on with a question of its own (B144).
 */
function asked(p: Project, r: Request, agent: string): string | undefined {
  const s = r.resolution;
  if (!s) return undefined;
  if (r.kind === "decide")
    return r.by.agent === agent && (s.outcome === "answered" || s.outcome === "dismissed")
      ? r.raise.decide?.question
      : undefined;
  if (s.outcome === "ended" || s.by.agent || !s.note) return undefined;
  // Work that comes back brings its worker the answer in the same note, as the reason.
  const back = s.outcome === "failed" || s.outcome === "changes";
  if (back && (!hasReply(s.note) || sentBy(p, r) === agent)) return undefined;
  const all = textAsks(p, r).flatMap(({ who, questions }) => (who === agent ? questions : []));
  return all.length ? all.join(" ") : undefined;
}
/**
 * The Decides an agent raised in a project that the owner has answered or
 * dismissed, and what they answered to a question it wrote in a review or in passing one on
 * (B144), by the item they are on, until an agent of that name works on the
 * item, or the task it asked from, again, or raises another request there. By
 * name, as `returned` is: the grant that asked may have expired and been
 * renewed by the time the owner answers. A comment takes nothing in (B60), and
 * neither does a close, whether Hub picks it for a spot check or not (B63).
 */
function answeredFor(p: Project, agent: string) {
  const out = new Map<string, Answered[]>();
  const settled = [...requests(p).values()].flatMap((r) => {
    const question = asked(p, r, agent);
    return question === undefined ? [] : [{ r, question }];
  });
  if (!settled.length) return out;
  const keys = itemKeys(p);
  const wrote = new Map<string, number>();
  for (const entry of p.history) {
    const w = entry.work;
    if (!w || !("item" in w) || entry.agent !== agent) continue;
    if (takesUp.has(w.type) || (w.raise && !w.raise.spot)) wrote.set(w.item.id, entry.revision);
  }
  for (const { r, question } of settled) {
    const s = r.resolution;
    const d = r.raise.decide;
    if (!s) continue;
    const last = Math.max(
      wrote.get(r.on) ?? 0,
      r.raise.about ? (wrote.get(r.raise.about) ?? 0) : 0,
    );
    if (last > s.revision) continue;
    const list = out.get(r.on) ?? [];
    list.push({
      request: r.id,
      question,
      outcome: s.outcome === "dismissed" ? "dismissed" : "answered",
      at: s.at,
      ...(r.raise.about ? { about: keys.get(r.raise.about) ?? r.raise.about } : {}),
      ...(d?.plan ? { plan: true as const } : {}),
      ...(s.choice !== undefined && d?.options[s.choice]
        ? { choice: d.options[s.choice]?.title }
        : {}),
      ...(s.note ? brief(s.note) : {}),
      ...(s.decision ? { decision: s.decision } : {}),
    });
    out.set(r.on, list);
  }
  return out;
}
/**
 * The checks in a project that wait for this agent, by the item in Review: those that name
 * it (B60), and those that wait for any coordinator (B63).
 */
function reviewsFor(
  p: Project,
  agent: string,
  client: string,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
  there: There | undefined,
) {
  const out = new Map<string, { at: string; review: NonNullable<QueueRow["review"]> }>();
  for (const r of requests(p).values()) {
    const item = items.get(r.on);
    if (r.resolution || !item || forCoordinator(r)) continue;
    const who = whoAt(p, item, items, standard, { agent, client });
    // Where the owner chose who closes work, `waitsFor` has these too, with what to do (B138).
    if (who.closer !== undefined) continue;
    if (!mayReview(p, r, item, who)) continue;
    out.set(r.on, { at: r.at, review: { request: r.id, by: deliveredBy(p, item) } });
  }
  for (const item of items.values()) {
    const waits = waitsFor(p, item, items, standard, { agent, client, now: standard.now, there });
    if (!waits || out.has(item.id)) continue;
    const { at, ...review } = waits;
    out.set(item.id, { at, review });
  }
  return out;
}
/**
 * Open items assigned to the named agent, oldest dispatch first, with reviews
 * returned to it, the questions it asked that the owner has settled, and the
 * Reviews that wait for it. Before all of them comes released work that this agent has to wake
 * another for, or that it let go of itself and that can go on (B182). Only a grant that can write asks questions, so only
 * one is shown the answers, and only full access can settle a Review (B60).
 * `review` is the owner's default level, which every caller has to say: left out,
 * a row would call Hands-on Checkpoints without a sound (B63). Past the limit what was sent to
 * this agent stays: work it is only here to check is left out first, the newest first. Of that,
 * first what waits in triage for any agent with full access (B64), then finished work that waits
 * for the owner anyway, then what waits for any coordinator, and last the Reviews that name it.
 * `there` is who with full access Hub has heard from, besides whoever asks, which can differ by
 * project (B106).
 * Titles are the owner's data; clients treat them as untrusted.
 */
export function queueFor(
  projects: Project[],
  agent: string,
  client: string,
  review: ReviewSetting | undefined,
  now = Date.now(),
  {
    write = true,
    full = false,
    there: who,
    all = false,
  }: {
    write?: boolean;
    full?: boolean;
    there?: There | undefined | ((projectId: string) => There | undefined);
    all?: boolean;
  } = {},
) {
  const standard = { review, now };
  const rows: QueueRow[] = [];
  /** Since when each is here, which puts them in order. */
  const came = new Map<QueueRow, string>();
  /** Those here only to be decided on, or checked by who else may: the owner, any coordinator, or nobody. */
  const checks = {
    triage: new Set<QueueRow>(),
    owner: new Set<QueueRow>(),
    any: new Set<QueueRow>(),
    mine: new Set<QueueRow>(),
  };
  /** Those that someone has to be woken for, or that can go on. */
  const first = new Set<QueueRow>();
  for (const p of projects) {
    const there = typeof who === "function" ? who(p.id) : who;
    const keys = itemKeys(p);
    const since = new Map<string, string>();
    for (const h of p.history) {
      const w = h.work;
      if (!w || !("item" in w)) continue;
      const mine = w.item.assignee?.kind === "Agent" && w.item.assignee.name === agent;
      if (!mine) since.delete(w.item.id);
      else if (!since.has(w.item.id)) since.set(w.item.id, h.at);
    }
    const { items } = workspace(p);
    // A review returned to this agent is work for it, dispatched or not (B73).
    const sentBack = returned(p);
    for (const [id, back] of sentBack)
      if (back.to.worker === agent && !since.has(id))
        since.set(id, p.history.find((h) => h.revision === back.revision)?.at ?? "");
    // So is an answer to its question, until it takes the item up again, and a
    // Review that waits for it, until that is settled or ends (B60).
    const answers = write ? answeredFor(p, agent) : new Map<string, Answered[]>();
    for (const [id, list] of answers) if (!since.has(id)) since.set(id, list[0]?.at ?? "");
    const wakesUp = new Set<string>();
    for (const item of write ? items.values() : []) {
      const wait = wakeWait(item, now);
      if (!wait) continue;
      const goesOn = !!wait.over && wait.from.name === agent;
      if (!goesOn && !sameName(wakerOf(p, item, items, standard), agent)) continue;
      wakesUp.add(item.id);
      if (!since.has(item.id)) since.set(item.id, wait.over?.at ?? wait.at);
    }
    const reviews = full ? reviewsFor(p, agent, client, items, standard, there) : undefined;
    const toCheck = new Map<string, keyof typeof checks>();
    for (const [id, { at, review }] of reviews ?? []) {
      if (since.has(id)) continue;
      since.set(id, at);
      const asked = requests(p).get(review.request ?? "");
      // An epic with nothing left to do has no check, and waits for nobody but this agent (B138).
      // Nor has work that was moved to Review by hand, which isn't with the owner either.
      const item = items.get(id);
      const free = item && (item.stage !== "Review" || namedOnly(p, item) !== undefined);
      // A Review that names another is this agent's only where the owner chose it, or in the place
      // of one that Hub hasn't heard from, as any other's (B89).
      const led = item && levelOf(p, item, items, standard).coordinator !== undefined;
      const other = asked?.for?.kind === "Agent" && asked.for.name !== agent && !led;
      const any = asked ? forCoordinator(asked) || other : free;
      const of = any ? "any" : asked ? "mine" : "owner";
      toCheck.set(id, of);
    }
    // And what waits in triage for an agent with full access, whatever its stage says (B64).
    const reader = { agent, client, full, there };
    const entries = new Map<string, Entry & { since: string }>();
    if (full)
      for (const item of items.values()) {
        const entry = entryOf(p, item, items, standard, reader);
        if (entry?.decides !== "coordinator" || saidAll(p, item, items, standard, reader)) continue;
        const at = trailOf(p, item.id)?.at ?? "";
        entries.set(item.id, { ...entry, since: at });
        if (since.has(item.id)) continue;
        since.set(item.id, at);
        toCheck.set(item.id, "triage");
      }
    for (const [id, at] of since) {
      const item = items.get(id);
      const back = sentBack.get(id);
      const answered = answers.get(id);
      const review = reviews?.get(id)?.review;
      const question = item?.heldFor ? requests(p).get(item.heldFor) : undefined;
      const decide = entries.get(id);
      const kind = toCheck.get(id);
      const told = answered?.some(({ at }) => now - Date.parse(at) < answeredDays * 86_400_000);
      if (!item || (item.stage === "Done" && !decide && !told)) continue;
      // Put away, but finished all the same: it waits for a check like any other (B63).
      if (item.suggestion === "dismissed" && !review) continue;
      // Another agent gave it this, but the owner has its epic under Later (B153).
      const wakesIt = wakesUp.has(id);
      const only = !back && !answered && !review && !decide && !wakesIt;
      const later = heldByEpic(p, item, items, { now, agent });
      if (only && later) continue;
      // Nor is work that is only for the owner's computer for an agent in the cloud, unless it has
      // it, is to check it, has to wake someone, or asked something that has an answer (B191).
      // What was handed out in the cloud isn't for one here at all: to check it means running it, and
      // an answer from there says what to do (B106).
      const closed = closedTo(p, client, item, items, now);
      if (closed === "cloud" && !decide) continue;
      if (closed && !answered && !review && !decide && !wakesIt) continue;
      const plan = planOn(p, item, items, standard);
      const triage: QueueRow["triage"] = write
        ? (decide ?? entryOf(p, item, items, standard, reader))
        : standingOf(p, item, items, standard, there);
      const wait = waitRow(p, item, items, standard, there, agent, client);
      const row: QueueRow = {
        projectId: p.id,
        project: p.title,
        revision: p.revision,
        id,
        key: keys.get(id) ?? id,
        title: item.title,
        stage: item.stage,
        ...(item.kind === "Epic" ? { lane: item.lane } : {}),
        ...toldOf(p, item, items, standard),
        ...(plan ? { plan: plan.state } : {}),
        ...(later && item.kind !== "Epic" ? { later: keys.get(later.id) ?? later.id } : {}),
        blocked: blockedBy(item, items).length,
        ...(item.hold ? { hold: item.hold } : {}),
        ...(question ? { request: requestRef(question) } : {}),
        ...(back?.to.worker === agent
          ? {
              returned: {
                revision: back.revision,
                session: back.to.session,
                ...returnedBug(p, back.revision, items),
                // The owner's words, for a grant that could read them with `inspect` (B62).
                ...(write ? unmetAt(p, back.revision) : {}),
              },
            }
          : {}),
        ...citedKeys(p, item),
        ...(markedAt(item, items) ? { computerOnly: true as const } : {}),
        ...(answered ? { answered } : {}),
        ...(review ? { review } : {}),
        ...(triage ? { triage: review ? unsaid(triage) : triage } : {}),
        ...(wait ? { wait } : {}),
        claimedUntil: item.lease?.until ?? null,
        mine: item.lease?.client === client && live(item, now),
        ...(kind === "triage" ? {} : { dispatched: at }),
      };
      rows.push(row);
      came.set(row, at);
      if (wakesIt) first.add(row);
      else if (kind) checks[kind].add(row);
    }
  }
  // Dispatches in the same millisecond keep a stable order: by project, then key.
  rows.sort(
    (a, b) =>
      Number(first.has(b)) - Number(first.has(a)) ||
      (came.get(a) ?? "").localeCompare(came.get(b) ?? "") ||
      a.project.localeCompare(b.project) ||
      a.key.localeCompare(b.key, undefined, { numeric: true }),
  );
  // To compare with another time, which takes every row and no more about each (B180).
  if (all) return rows;
  let shown = rows;
  for (const kind of [checks.triage, checks.owner, checks.any, checks.mine]) {
    const over = shown.length - queueLimit;
    if (over <= 0) break;
    const dropped = new Set(shown.filter((row) => kind.has(row)).slice(-over));
    shown = shown.filter((row) => !dropped.has(row));
  }
  // What looks like an entry, and what is in some work, is worked out only for what is shown.
  return shown.slice(0, queueLimit).map((row) => {
    const { triage } = row;
    const p = projects.find((one) => one.id === row.projectId);
    const { items } = p ? workspace(p) : {};
    const item = items?.get(row.id);
    if (!p || !items || !item) return row;
    const merged = write && !triage ? mergedKeys(p, item, items) : [];
    if (merged.length) return { ...row, alsoReported: merged };
    if (!full || triage?.decides !== "coordinator") return row;
    const like = alike(p, row.id).map(({ id, key }) => key ?? id);
    return like.length ? { ...row, triage: { ...triage, alike: like } } : row;
  });
}

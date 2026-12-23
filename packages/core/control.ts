import type { Project } from "../contracts";
import {
  type Item,
  type ReviewLevel,
  type ReviewSetting,
  type WorkInput,
  workFields,
} from "../contracts/work";
import { alike } from "./alike";
import { deliveredBy, type WaitsFor, waitsFor } from "./coordinators";
import { awaitingDecision, counted, nextUpCompare, waiting } from "./focus";
import type { SessionHold } from "./harness";
import { brief } from "./index";
import { itemKeys } from "./keys";
import { levelFor, levelOf, partDelegated, planOn } from "./levels";
import type { PlanState } from "./plans";
import { forCoordinator, heldQuestion, mayReview, quoted, requestRef, requests } from "./requests";
import { citedKeys, type Unmet, unmetAt } from "./requirementTools";
import { agentTasks, ownerOf, takenIn } from "./tiers";
import { trailOf, waitsAbove } from "./trail";
import { type Entry, entryOf, mergedKeys, type Standing, standingOf } from "./triageSays";
import { blockedBy, gateOf, reservedBy, returned, sharing, workAbove, workspace } from "./work";
import { localTime, projectSessions } from "./workSession";

/** An edit replaces every field, so start from the item's own (ADR 0033). */
export function fieldsOf(item: Item) {
  const fields: Record<string, unknown> = {};
  for (const key of workFields.keyof().options)
    if (item[key] !== undefined) fields[key] = item[key];
  return fields as Extract<WorkInput, { type: "edit" }>["fields"];
}

/** The owner's comment that sends a review back (ADR 0032). */
export const changesRequested = "Changes requested:";

const live = (item: Item, now: number) => !!item.lease && Date.parse(item.lease.until) > now;
const agentAssigned = (item: Item) => item.assignee?.kind === "Agent";

export type Ready = { project: Project; item: Item; key?: string };
/**
 * Items an agent could start now: the owner's work, To do in the Now or Next
 * lane, accepted, unblocked, not on hold, with time left if it is timed
 * (PH-4), writing nothing another item reserves, with no worker, no live claim
 * and no agent assignee. Agent tasks are never dispatched (B59). Projects
 * follow their priority; items keep Next up order within each project.
 */
export function readyToDispatch(
  projects: Project[],
  rank: (priority: string) => number,
  now = Date.now(),
): Ready[] {
  const out: Ready[] = [];
  const sorted = projects
    .slice()
    .sort((a, b) => rank(a.priority) - rank(b.priority) || a.title.localeCompare(b.title));
  for (const p of sorted) {
    const { items } = workspace(p);
    const agent = agentTasks(p);
    const order = new Map([...items.keys()].map((id, i) => [id, i]));
    const keys = itemKeys(p);
    const ready = [...items.values()]
      .filter(
        (i) =>
          counted(i) &&
          !agent.has(i.id) &&
          takenIn(i) &&
          !waitsAbove(p, i, items) &&
          i.stage === "To do" &&
          (i.lane === "Now" || i.lane === "Next") &&
          !i.worker &&
          !agentAssigned(i) &&
          !live(i, now) &&
          !i.hold &&
          !gateOf(p, i, items, new Date(now)) &&
          !blockedBy(i, items).length &&
          !reservedBy(i, items, sharing(p, now)).length,
      )
      .sort(nextUpCompare(p, rank, order));
    for (const item of ready) out.push({ project: p, item, key: keys.get(item.id) });
  }
  return out;
}

/**
 * The owner's words for a refused claim or start, naming the items involved:
 * the question that holds the work, its own or the work above an agent task,
 * the owner's hold above one, or the item whose reservation is in the way, as
 * the owner's own write sees it. The question, a hold's reason, a path and a
 * title stand in quotation marks, as they are not Hub's words. Undefined for an
 * item's own ordinary hold and other reasons, which keep their usual message
 * (B60, B70, B72).
 */
export function refusalText(p: Project, id: string, reason: string, now = Date.now()) {
  const { items } = workspace(p);
  const item = items.get(id);
  if (!item) return undefined;
  const keys = itemKeys(p);
  const name = (i: Item) => keys.get(i.id) ?? quoted(i.title);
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
      return `${which} waits for your decision: ${said}${end} Answer it, or lift the hold.`;
    }
    // The item's own hold keeps the usual words; its panel shows the reason.
    if (held === item) return undefined;
    return `${name(held)}, above ${name(item)}, is on hold: ${quoted(held.hold)}. Lift the hold first.`;
  }
  if (reason === "reserved") {
    const [first] = reservedBy(item, items, sharing(p, now, true));
    const other = first && items.get(first.id);
    if (!first || !other) return undefined;
    return `Another item in Doing or Review writes the same files: ${name(other)} (${other.stage}) holds ${quoted(first.resource)}, which ${name(item)} writes. Finish ${name(other)}, move it back to To do or release its reservation first.`;
  }
  if (reason === "over" || reason === "sessionPaused") {
    // Read when the refusal is shown, so a session changed meanwhile has no words here.
    const gate = gateOf(p, item, items, new Date(now));
    const session = projectSessions(p).get(
      ownerOf(item, items, agentTasks(p)).assignment?.session ?? "",
    );
    if (!gate || !session) return undefined;
    if (gate.reason === "sessionPaused")
      return `${name(item)} belongs to a work session you paused. Resume it before starting this work.`;
    const { date, time, zone } = localTime(gate.cutoff, session.timeZone);
    return `${name(item)} ran out of time on ${date} at ${time} (${zone}). Give it more time, or take its assignment away, before starting it.`;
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
  lane: string;
  /** How much the owner checks there (B63). None on an agent's own task. */
  level?: ReviewLevel;
  /** Whether the owner has approved a plan for it, where they do that before work starts (B63). */
  plan?: PlanState;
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
/** The bug a return at this revision filed, as a failed check's verdict, until it is Done (B60). */
export function returnedBug(p: Project, revision: number, items = workspace(p).items) {
  const w = p.history.find((h) => h.revision === revision)?.work;
  const id = w && "resolve" in w ? w.resolve?.find((r) => r.bug)?.bug : undefined;
  const bug = id ? items.get(id) : undefined;
  return id && bug && bug.stage !== "Done"
    ? { bug: { id, key: itemKeys(p).get(id) ?? id, title: bug.title } }
    : {};
}
/** The writes that take an answer in: the agent works on the item again, or stops (B60). */
const takesUp = new Set(["claim", "progress", "review", "release", "handoff"]);
/**
 * The Decides an agent raised in a project that the owner has answered or
 * dismissed, by the item they are on, until an agent of that name works on the
 * item, or the task it asked from, again, or raises another request there. By
 * name, as `returned` is: the grant that asked may have expired and been
 * renewed by the time the owner answers. A comment takes nothing in (B60), and
 * neither does a close, whether Hub picks it for a spot check or not (B63).
 */
function answeredFor(p: Project, agent: string) {
  const out = new Map<string, Answered[]>();
  const settled = [...requests(p).values()].filter(
    (r) =>
      r.kind === "decide" &&
      r.by.agent === agent &&
      (r.resolution?.outcome === "answered" || r.resolution?.outcome === "dismissed"),
  );
  if (!settled.length) return out;
  const keys = itemKeys(p);
  const wrote = new Map<string, number>();
  for (const entry of p.history) {
    const w = entry.work;
    if (!w || !("item" in w) || entry.agent !== agent) continue;
    if (takesUp.has(w.type) || (w.raise && !w.raise.spot)) wrote.set(w.item.id, entry.revision);
  }
  for (const r of settled) {
    const s = r.resolution;
    const d = r.raise.decide;
    if (!s || !d) continue;
    const last = Math.max(
      wrote.get(r.on) ?? 0,
      r.raise.about ? (wrote.get(r.raise.about) ?? 0) : 0,
    );
    if (last > s.revision) continue;
    const list = out.get(r.on) ?? [];
    list.push({
      request: r.id,
      question: d.question,
      outcome: s.outcome as Answered["outcome"],
      at: s.at,
      ...(r.raise.about ? { about: keys.get(r.raise.about) ?? r.raise.about } : {}),
      ...(d.plan ? { plan: true as const } : {}),
      ...(s.choice !== undefined && d.options[s.choice]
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
  items: Map<string, Item>,
  standard: ReviewSetting | undefined,
  now: number,
) {
  const out = new Map<string, { at: string; review: NonNullable<QueueRow["review"]> }>();
  const shared = partDelegated(p, standard);
  for (const r of requests(p).values()) {
    const item = items.get(r.on);
    if (r.resolution || !item || forCoordinator(r)) continue;
    const { level } = levelOf(p, item, items, standard);
    if (!mayReview(p, r, item, { agent, client, level, shared })) continue;
    out.set(r.on, { at: r.at, review: { request: r.id, by: deliveredBy(p, item) } });
  }
  for (const item of items.values()) {
    const waits = waitsFor(p, item, items, standard, { agent, client, now });
    if (!waits || out.has(item.id)) continue;
    const { at, ...review } = waits;
    out.set(item.id, { at, review });
  }
  return out;
}
/**
 * Open items assigned to the named agent, oldest dispatch first, with reviews
 * returned to it, the questions it asked that the owner has settled, and the
 * Reviews that wait for it. Only a grant that can write asks questions, so only
 * one is shown the answers, and only full access can settle a Review (B60).
 * `standard` is the owner's default level, which every caller has to say: left out,
 * a row would call Hands-on Checkpoints without a sound (B63). Past the limit what was sent to
 * this agent stays: work it is only here to check is left out first, the newest first. Of that,
 * first what waits in triage for any agent with full access (B64), then finished work that waits
 * for the owner anyway, then what waits for any coordinator, and last the Reviews that name it.
 * `connected` is whether anybody with full access is there, for whoever hasn't got it.
 * Titles are the owner's data; clients treat them as untrusted.
 */
export function queueFor(
  projects: Project[],
  agent: string,
  client: string,
  standard: ReviewSetting | undefined,
  now = Date.now(),
  {
    write = true,
    full = false,
    connected = full,
  }: { write?: boolean; full?: boolean; connected?: boolean } = {},
) {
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
  for (const p of projects) {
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
    const reviews = full ? reviewsFor(p, agent, client, items, standard, now) : undefined;
    const toCheck = new Map<string, keyof typeof checks>();
    for (const [id, { at, review }] of reviews ?? []) {
      if (since.has(id)) continue;
      since.set(id, at);
      const asked = requests(p).get(review.request ?? "");
      toCheck.set(id, !asked ? "owner" : forCoordinator(asked) ? "any" : "mine");
    }
    // And what waits in triage for an agent with full access, whatever its stage says (B64).
    const reader = { agent, client, full, connected };
    const entries = new Map<string, Entry & { since: string }>();
    if (full)
      for (const item of items.values()) {
        const entry = entryOf(p, item, items, standard, reader);
        if (entry?.decides !== "coordinator") continue;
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
      if (!item || (item.stage === "Done" && !decide)) continue;
      // Put away, but finished all the same: it waits for a check like any other (B63).
      if (item.suggestion === "dismissed" && !review) continue;
      const level = levelFor(p, item, items, standard);
      const plan = planOn(p, item, items, standard);
      const triage: QueueRow["triage"] = write
        ? (decide ?? entryOf(p, item, items, standard, reader))
        : standingOf(p, item, items, standard, connected);
      const row: QueueRow = {
        projectId: p.id,
        project: p.title,
        revision: p.revision,
        id,
        key: keys.get(id) ?? id,
        title: item.title,
        stage: item.stage,
        lane: item.lane,
        ...(level ? { level } : {}),
        ...(plan ? { plan: plan.state } : {}),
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
        ...(answered ? { answered } : {}),
        ...(review ? { review } : {}),
        ...(triage ? { triage: review ? unsaid(triage) : triage } : {}),
        claimedUntil: item.lease?.until ?? null,
        mine: item.lease?.client === client && live(item, now),
        ...(kind === "triage" ? {} : { dispatched: at }),
      };
      rows.push(row);
      came.set(row, at);
      if (kind) checks[kind].add(row);
    }
  }
  // Dispatches in the same millisecond keep a stable order: by project, then key.
  rows.sort(
    (a, b) =>
      (came.get(a) ?? "").localeCompare(came.get(b) ?? "") ||
      a.project.localeCompare(b.project) ||
      a.key.localeCompare(b.key, undefined, { numeric: true }),
  );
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

export const windows = [
  { id: "hour", label: "Last hour", ms: 3_600_000 },
  { id: "day", label: "Last 8 hours", ms: 8 * 3_600_000 },
  { id: "week", label: "Last week", ms: 7 * 86_400_000 },
] as const;
export type LaneEvent = {
  at: string;
  type: "dispatch" | "claim" | "progress" | "review" | "handoff" | "release" | "changes";
  project: Project;
  item: Item;
  key?: string;
  note?: string;
};
export type Lane = {
  name: string;
  events: LaneEvent[];
  /** Items the agent holds under a live lease. */
  running: Item[];
  /** Items it was working on whose lease ended; the owner can take them over. */
  stalled: Item[];
  /**
   * Reviews sent back to it for corrections that nobody has claimed since: in
   * Doing with no live claim, but waiting for the agent, not stalled (B73).
   */
  returned: Item[];
  /** Assigned To do items nobody has claimed. */
  queued: number;
  /** Work it sent that waits on a person to check, and its open questions for you (B60). */
  waiting: number;
  /** Open items sent back with changes requested. */
  failed: number;
  sessions: SessionHold[];
};

/**
 * One lane per agent name from catalog work events and linked harness
 * sessions (ADR 0033). Read-only: derives everything and writes nothing.
 * Lanes with something running or waiting come first. Unless `agentWork`
 * shows agent tasks, an agent's work on its tasks rolls up to the owner's
 * work they count under, once per lane, and their events are left out (B59).
 */
export function controlRoom(
  projects: Project[],
  holds: Map<string, SessionHold[]>,
  since: number,
  now = Date.now(),
  o: { agentWork?: boolean } = {},
): Lane[] {
  const lanes = new Map<string, Lane>();
  const lane = (name: string) => {
    let found = lanes.get(name);
    if (!found) {
      found = {
        name,
        events: [],
        running: [],
        stalled: [],
        returned: [],
        queued: 0,
        waiting: 0,
        failed: 0,
        sessions: [],
      };
      lanes.set(name, found);
    }
    return found;
  };
  for (const p of projects) {
    const keys = itemKeys(p);
    const hidden = o.agentWork ? new Set<string>() : agentTasks(p);
    const workers = new Map<string, string | null>();
    const assignees = new Map<string, string | null>();
    const sentBack = new Set<string>();
    for (const h of p.history) {
      const w = h.work;
      if (!w || !("item" in w)) continue;
      const id = w.item.id;
      const before = workers.get(id) ?? null;
      const agent = w.item.worker?.kind === "Agent" ? w.item.worker.name : null;
      workers.set(id, agent);
      const assigned = agentAssigned(w.item) ? (w.item.assignee?.name ?? null) : null;
      const wasAssigned = assignees.get(id) ?? null;
      assignees.set(id, assigned);
      if (w.type === "review") sentBack.delete(id);
      // Sent back for corrections: a `return`, or the owner's comment from before B73.
      const back =
        w.type === "return" ||
        (w.type === "comment" && typeof w.note === "string" && w.note.startsWith(changesRequested));
      if (back) sentBack.add(id);
      const at = Date.parse(h.at);
      if (at < since || hidden.has(id)) continue;
      const base = { at: h.at, project: p, item: w.item, key: keys.get(id) };
      const note = "note" in w && typeof w.note === "string" ? w.note : undefined;
      if (assigned && assigned !== wasAssigned)
        lane(assigned).events.push({ ...base, type: "dispatch" });
      if (back && agent)
        lane(agent).events.push({
          ...base,
          type: "changes",
          note: note?.startsWith(changesRequested)
            ? note.slice(changesRequested.length).trim()
            : note,
        });
      if (w.type === "handoff" && before)
        lane(before).events.push({ ...base, type: "handoff", note });
      else if (
        agent &&
        (w.type === "claim" || w.type === "progress" || w.type === "review" || w.type === "release")
      )
        lane(agent).events.push({ ...base, type: w.type, note });
    }
    const { items } = workspace(p);
    const back = returned(p);
    for (const item of items.values()) {
      if (item.stage === "Done" || item.suggestion === "dismissed") continue;
      const name = item.worker?.kind === "Agent" ? item.worker.name : null;
      // Work on a hidden agent task shows on the owner's work above it, and waits on nobody.
      const task = hidden.has(item.id);
      const shown = task ? ownerOf(item, items, hidden) : item;
      const add = (list: Item[]) => list.some((i) => i.id === shown.id) || list.push(shown);
      if (name && live(item, now)) add(lane(name).running);
      else if (name && item.stage === "Doing")
        add(back.has(item.id) ? lane(name).returned : lane(name).stalled);
      if (task) continue;
      // Work a question holds is counted once, by its question below.
      if (name && waiting(item) && !awaitingDecision(item)) lane(name).waiting++;
      if (name && sentBack.has(item.id)) lane(name).failed++;
      if (item.assignee?.kind === "Agent" && item.stage === "To do" && !live(item, now))
        lane(item.assignee.name).queued++;
    }
    for (const r of requests(p).values())
      if (r.kind === "decide" && !r.resolution && r.by.agent) lane(r.by.agent).waiting++;
  }
  for (const list of holds.values())
    for (const hold of list) {
      const found = lane(hold.name.slice(0, 80));
      if (!found.sessions.some((s) => s.id === hold.id)) found.sessions.push(hold);
    }
  const busy = (l: Lane) =>
    l.running.length + l.waiting + l.sessions.filter((s) => s.needsYou).length;
  const latest = (l: Lane) => l.events.at(-1)?.at ?? "";
  for (const l of lanes.values()) {
    l.events.sort((a, b) => a.at.localeCompare(b.at));
    // Owner work an agent still runs a task under is running, not stalled or returned.
    l.stalled = l.stalled.filter((i) => !l.running.some((r) => r.id === i.id));
    l.returned = l.returned.filter((i) => !l.running.some((r) => r.id === i.id));
    l.stalled = l.stalled.filter((i) => !l.returned.some((r) => r.id === i.id));
  }
  return [...lanes.values()]
    .filter(
      (l) =>
        l.events.length ||
        busy(l) ||
        l.queued ||
        l.failed ||
        l.stalled.length ||
        l.returned.length ||
        l.sessions.length,
    )
    .sort(
      (a, b) =>
        busy(b) - busy(a) || latest(b).localeCompare(latest(a)) || a.name.localeCompare(b.name),
    );
}

import { type Project, project } from "../contracts";
import {
  type DocumentEntry,
  folded,
  type Item,
  type WorkCommand,
  type WorkEvent,
} from "../contracts/work";
import { author, by, Conflict, details, holderSession } from "./index";
import { agentTasks } from "./tiers";

export class WorkError extends Error {
  constructor(
    public reason:
      | "cycle"
      | "blocked"
      | "held"
      | "reserved"
      | "unscoped"
      | "claimed"
      | "expired"
      | "invalid",
    /** The prerequisites still open, for `blocked` (B70). */
    public unmet?: string[],
    /** The hold's reason, for `held` (B70). */
    public hold?: string,
    /** The reservations in the way, for `reserved` (B72). */
    public conflicts?: Reservation[],
  ) {
    super(reason);
  }
}
export function workspace(p: Project) {
  const items = new Map<string, Item>();
  const documents = new Map<string, DocumentEntry>();
  for (const { work } of p.history) {
    if (!work || work.type === "snooze" || work.type === "order" || work.type === "scope") continue;
    if (work.type === "document") documents.set(work.document.id, work.document);
    else items.set(work.item.id, work.item);
  }
  return { items, documents };
}
/**
 * Prerequisites still open. A prerequisite is met when it is Done. One the item
 * lists as a retest is also met in Review, so its candidate can be checked
 * before the owner closes it, unless that prerequisite is on hold (B70,
 * ADR 0046, which amends B52), and only while the candidate its review
 * delivered is the one the retest names (B74).
 */
export function blockedBy(item: Item, items: Map<string, Item>) {
  const tested = new Map(item.retests.map((r) => [r.dependency, r.candidate]));
  return item.dependencies.filter((id) => {
    const dep = items.get(id);
    if (dep?.stage === "Done") return false;
    const named = tested.get(id);
    return !(
      dep?.stage === "Review" &&
      !dep.hold &&
      named !== undefined &&
      named === dep.candidate
    );
  });
}
/**
 * The live claims on an item and on the subtasks above it, up to and including
 * their issue, nearest first (B59).
 */
export function claimsAbove(item: Item, items: Map<string, Item>, now: Date) {
  const claims: NonNullable<Item["lease"]>[] = [];
  const seen = new Set<string>();
  let current: Item | undefined = item;
  while (current && !seen.has(current.id)) {
    if (current.kind !== "Issue" && current.kind !== "Subtask") break;
    seen.add(current.id);
    if (current.lease && Date.parse(current.lease.until) > now.getTime())
      claims.push(current.lease);
    if (current.kind === "Issue") break;
    current = current.parent ? items.get(current.parent) : undefined;
  }
  return claims;
}
/** The live claim that covers work under an item: the nearest of `claimsAbove` (B59). */
export function coveringClaim(item: Item, items: Map<string, Item>, now: Date) {
  return claimsAbove(item, items, now)[0] ?? null;
}
/**
 * Retests that name another candidate than their prerequisite delivered, so
 * they need a fresh check: in Review, where none recorded counts too, and
 * after Done when one was recorded. The retest's own stage does not matter: a
 * finished one that passed on something else is flagged as well (B74).
 */
export function recheck(item: Item, items: Map<string, Item>) {
  return item.retests.flatMap(({ dependency, candidate }) => {
    const dep = items.get(dependency);
    const delivered = dep?.candidate ?? null;
    const compared = dep?.stage === "Review" || (dep?.stage === "Done" && delivered !== null);
    return compared && delivered !== candidate ? [{ dependency, candidate, delivered }] : [];
  });
}
function refuseBlocked(item: Item, items: Map<string, Item>) {
  const unmet = blockedBy(item, items);
  if (unmet.length) throw new WorkError("blocked", unmet);
}
/** Whether work must declare its resources before it starts: the newest `scope` entry (B72). */
export function scopeRequired(p: Project) {
  for (let i = p.history.length - 1; i >= 0; i--) {
    const work = p.history[i]?.work;
    if (work?.type === "scope") return work.required;
  }
  return false;
}
/** A parent overlaps its children. Segments compare whole, without regard to case (B72). */
export function overlap(a: string, b: string) {
  const x = folded(a).split("/");
  const y = folded(b).split("/");
  return x.slice(0, y.length).every((segment, i) => segment === y[i]);
}
/**
 * What an item holds: its declared resources from the moment it starts, through
 * Review, rework and a lapsed lease, until it is Done, back in To do, or its
 * reservation is released by hand (B72, ADR 0047).
 */
export function reserved(item: Item) {
  const started = item.stage === "Doing" || item.stage === "Review";
  return started && !item.unreserved ? (item.resources ?? []) : [];
}
/** Another item's reservation, and the resource of yours that it overlaps. */
export type Reservation = { id: string; resource: string; yours: string };
/** The work above an item, up to and including its issue, nearest first (B59). */
export function workAbove(item: Item, items: Map<string, Item>) {
  const above: Item[] = [];
  const seen = new Set([item.id]);
  let current = item.parent ? items.get(item.parent) : undefined;
  while (current && !seen.has(current.id)) {
    if (current.kind !== "Issue" && current.kind !== "Subtask") break;
    seen.add(current.id);
    above.push(current);
    if (current.kind === "Issue") break;
    current = current.parent ? items.get(current.parent) : undefined;
  }
  return above;
}
/**
 * What decides whether two reservations are one piece of work, and when (B59,
 * B72). `owner` is a write, or a view, from the owner's own path.
 */
export type Sharing = { agent: ReadonlySet<string>; now: number; owner?: boolean };
export function sharing(p: Project, now = Date.now(), owner = false): Sharing {
  return { agent: agentTasks(p), now, ...(owner ? { owner } : {}) };
}
/** The session of an item's live claim; a claim being made is already its lease. */
function liveClaim(item: Item, now: number) {
  return item.lease && Date.parse(item.lease.until) > now ? item.lease.client : undefined;
}
/**
 * Whether two items are one piece of work: an agent task and the work above
 * it, up to the issue. They share a reservation unless a different session
 * holds a live claim on the other one. A lapsed or released claim, or none,
 * shares, so a new session can take up an issue and its tasks once the old
 * one has gone. Reads, which do not know who will claim, count an overlap
 * only while the other item's claim is live. The owner is the authority: the
 * owner's own writes always share, so Take over is never refused by the
 * agent's own task or issue (B59, B72).
 */
function oneWork(a: Item, b: Item, items: Map<string, Item>, share: Sharing) {
  const under = (task: Item, other: Item) =>
    share.agent.has(task.id) && workAbove(task, items).some((i) => i.id === other.id);
  if (!under(a, b) && !under(b, a)) return false;
  if (share.owner) return true;
  const theirs = liveClaim(b, share.now);
  return theirs === undefined || theirs === liveClaim(a, share.now);
}
/**
 * Reservations of other items that overlap what this item writes, one per
 * reserved resource. With `share`, an agent task and the work above it share
 * theirs unless another session holds a live claim on the other (B59).
 */
export function reservedBy(item: Item, items: Map<string, Item>, share?: Sharing) {
  const out: Reservation[] = [];
  if (!item.resources?.length) return out;
  for (const other of items.values()) {
    if (other.id === item.id) continue;
    const held = reserved(other);
    if (!held.length || (share && oneWork(item, other, items, share))) continue;
    for (const resource of held) {
      const yours = item.resources.find((mine) => overlap(mine, resource));
      if (yours !== undefined) out.push({ id: other.id, resource, yours });
    }
  }
  return out;
}
function refuseReserved(item: Item, items: Map<string, Item>, share: Sharing) {
  const conflicts = reservedBy(item, items, share);
  if (conflicts.length) throw new WorkError("reserved", undefined, undefined, conflicts);
}
/** The owner's hold on the work above an agent task, nearest first, as `list` and `inspect` report it. */
export function heldAbove(item: Item, items: Map<string, Item>, agent: ReadonlySet<string>) {
  if (!agent.has(item.id)) return undefined;
  return workAbove(item, items).find((i) => i.hold && i.stage !== "Done")?.hold;
}
/**
 * The owner's holds on the work around agent tasks (B59, B70). A hold refuses
 * new claims beneath it, except by the session holding the live claim on the
 * held item. A live claim already in hand keeps working: its holder can
 * progress, review, release, and add or close tasks beneath the item it holds,
 * as long as that claim sits at or below the held item.
 *
 * `chain` runs from the item worked on, or a new task's parent, up to its
 * issue. `inHand` is the index in `chain` of the live claim the work goes on
 * under, or undefined for a new claim. Gives the reason of the nearest hold
 * that bars `client`.
 */
export function holdBarring(chain: Item[], client: string, now: Date, inHand?: number) {
  return chain.find(
    (held, i) =>
      held.hold &&
      held.stage !== "Done" &&
      !(inHand !== undefined && inHand <= i) &&
      liveClaim(held, now.getTime()) !== client,
  )?.hold;
}
/** Where in `chain` the nearest live claim is, the one work beneath it goes on under. */
export function claimInHand(chain: Item[], now: Date) {
  const i = chain.findIndex((item) => liveClaim(item, now.getTime()) !== undefined);
  return i < 0 ? undefined : i;
}
/** `previous` is the item before this write; a new item has none. */
function validate(
  item: Item,
  items: Map<string, Item>,
  required: boolean,
  share: Sharing,
  previous?: Item,
) {
  items.set(item.id, item);
  if (
    (item.start && item.due && item.start > item.due) ||
    new Set(item.dependencies).size !== item.dependencies.length ||
    // A retest names a prerequisite of this item, once.
    new Set(item.retests.map((r) => r.dependency)).size !== item.retests.length ||
    item.retests.some((r) => !item.dependencies.includes(r.dependency))
  )
    throw new WorkError("invalid");
  if (
    item.milestone &&
    (items.get(item.milestone)?.kind !== "Milestone" || item.kind === "Milestone")
  )
    throw new WorkError("invalid");
  if (item.kind === "Subtask" && !item.parent) throw new WorkError("invalid");
  // The edited node is the only possible entry point for a new cycle.
  for (const edges of [(i: Item) => (i.parent ? [i.parent] : []), (i: Item) => i.dependencies]) {
    const stack = [...edges(item)];
    const visited = new Set<string>();
    while (stack.length) {
      const id = stack.pop();
      if (!id || visited.has(id)) continue;
      if (id === item.id) throw new WorkError("cycle");
      visited.add(id);
      const other = items.get(id);
      if (!other) throw new WorkError("invalid");
      stack.push(...edges(other));
    }
  }
  // Prerequisites are checked when work starts or its prerequisites change, not
  // on every write: a prerequisite may reopen for rework without stranding the
  // work in hand (B52). A claim checks them as well, in `update` (B70).
  const deps = (i: Item) =>
    [...i.dependencies].sort().join() +
    "|" +
    i.retests
      .map((r) => r.dependency)
      .sort()
      .join();
  const leavingToDo = item.stage !== "To do" && (!previous || previous.stage === "To do");
  // A hold stops work from starting and from being accepted as Done. It does
  // not interrupt work in hand: the holder may still report, review and release.
  if (item.hold && (leavingToDo || item.stage === "Done"))
    throw new WorkError("held", undefined, item.hold);
  if (item.stage !== "To do" && (leavingToDo || (previous && deps(previous) !== deps(item))))
    refuseBlocked(item, items);
  // Under the project's rule, work does not start, or carry on, with an unknown scope.
  const started = item.stage === "Doing" || item.stage === "Review";
  if (
    required &&
    started &&
    item.resources === undefined &&
    (leavingToDo || previous?.resources !== undefined)
  )
    throw new WorkError("unscoped");
  // Whatever the item newly holds is checked against the other reservations:
  // a start, a wider scope, or a scope declared on work under way (B72).
  const holds = (i?: Item) => (i ? reserved(i).map(folded).sort().join("\n") : "");
  if (holds(item) && holds(item) !== holds(previous)) refuseReserved(item, items, share);
}
export const leaseMs = 30 * 60 * 1000;
const held = new Set(["claim", "progress", "review", "release", "handoff"]);
/** A review sent back and not yet taken up: when, by whom and for whom. */
export type Returned = {
  revision: number;
  by: string;
  to: { worker: string | null; session: string | null };
};
/**
 * Reviews returned for corrections that nobody has claimed since, by item.
 * `to` is the worker and the last session that held the item, so the right
 * session can pick it up, though any may (B73).
 */
export function returned(p: Project) {
  const pending = new Map<string, Returned>();
  const sessions = new Map<string, string>();
  for (const entry of p.history) {
    const work = entry.work;
    if (!work || !("item" in work)) continue;
    const { id, stage, worker } = work.item;
    if (work.type === "return")
      pending.set(id, {
        revision: entry.revision,
        by: author(entry),
        to: { worker: worker?.name ?? null, session: sessions.get(id) ?? null },
      });
    else if (work.type === "claim" || stage !== "Doing") pending.delete(id);
    if (entry.session && held.has(work.type)) sessions.set(id, entry.session);
  }
  return pending;
}
/** `owner` is a write from the owner's own path, not an agent's grant or session (B47). */
function update(
  p: Project,
  { action: a, requestId }: WorkCommand,
  client: string,
  now: Date,
  owner: boolean,
): WorkEvent {
  const { items, documents } = workspace(p);
  const revision = p.revision + 1;
  const required = scopeRequired(p);
  if (a.type === "snooze" || a.type === "scope") return a;
  if (a.type === "order") {
    if (a.ids.some((id) => !items.has(id))) throw new WorkError("invalid");
    return a;
  }
  if (a.type === "document") {
    if (
      a.fields.source > p.revision ||
      !p.history.some((h) => h.revision === a.fields.source) ||
      (a.id && !documents.has(a.id))
    )
      throw new WorkError("invalid");
    // A new document never takes the ID of one that exists, which would replace it.
    if (!a.id && documents.has(requestId)) throw new Conflict("replayed");
    return { type: a.type, document: { ...a.fields, id: a.id ?? requestId, revision } };
  }
  if (a.type === "create") {
    // A request ID that names an existing item is used up: creating under it would
    // replace that item. A true retry never gets here; its first result is replayed.
    if (items.has(requestId)) throw new Conflict("replayed");
    const { resources: declared, ...fields } = a.fields;
    const item = {
      ...fields,
      ...(declared ? { resources: declared } : {}),
      id: requestId,
      revision,
      lease: null,
      ...(a.creator ? { creator: a.creator } : {}),
      // An agent idea starts in Later and counts only once the owner accepts it.
      ...(a.suggest ? { suggestion: "open" as const, lane: "Later", stage: "To do" as const } : {}),
    };
    validate(item, items, required, sharing(p, now.getTime(), owner));
    return { type: a.type, item };
  }
  const current = items.get(a.id);
  if (!current) throw new Conflict("unknown");
  const active =
    current.lease && Date.parse(current.lease.until) > now.getTime() ? current.lease : null;
  const item = { ...current, revision, lease: active };
  const lease = { client, until: new Date(now.getTime() + leaseMs).toISOString() };
  switch (a.type) {
    case "comment":
      return { type: a.type, item, note: a.note };
    case "hold":
      // The owner's "not yet". The reason is the entry's note, so it reads in the activity.
      if (current.stage === "Done") throw new WorkError("invalid");
      return { type: a.type, item: { ...item, hold: a.reason }, note: a.reason };
    case "unhold": {
      if (!current.hold) throw new WorkError("invalid");
      const { hold: _lifted, ...free } = item;
      return { type: a.type, item: free, note: a.note };
    }
    case "unreserve":
      // The earlier work is reconciled. The item keeps its stage and holds nothing
      // until it is claimed or started again.
      if (!reserved(current).length) throw new WorkError("invalid");
      return { type: a.type, item: { ...item, unreserved: true }, note: a.note };
    case "attach":
      return { type: a.type, item, attachment: a.attachment };
    case "return":
      // Corrections are wanted. The item goes back to Doing with nobody holding
      // it, also when the reviewer's lease was live: the next claim is how the
      // return is delivered (B73).
      if (current.stage !== "Review") throw new WorkError("invalid");
      item.stage = "Doing";
      delete item.stageId;
      item.lease = null;
      break;
    case "close":
      // The review is accepted. Only the stage moves, so nothing has to be resent.
      // As with an edit, not over another client's live claim.
      if (current.stage !== "Review") throw new WorkError("invalid");
      if (active && active.client !== client) throw new WorkError("claimed");
      item.stage = "Done";
      delete item.stageId;
      delete item.unreserved;
      item.lease = null;
      break;
    case "edit": {
      // An edit replaces every field but the resources, which it keeps unless it
      // names them: `null` clears the list to unknown (B72).
      const { resources: declared, ...fields } = a.fields;
      if (a.fields.kind !== current.kind) throw new WorkError("invalid");
      if (
        active &&
        (active.client !== client ||
          JSON.stringify(a.fields.worker) !== JSON.stringify(current.worker))
      )
        throw new WorkError("claimed");
      Object.assign(item, { stageId: undefined, kindId: undefined, priority: undefined }, fields);
      if (declared) item.resources = declared;
      else if (declared === null) delete item.resources;
      if (item.stage === "Done" || item.stage === "To do") item.lease = null;
      // A release by hand lasts until the work is closed, shelved or started again.
      if (item.stage === "Done" || item.stage === "To do" || current.stage === "To do")
        delete item.unreserved;
      // Moved into Review by hand: nothing says what is delivered now, and what
      // an earlier review delivered may have changed since (B74).
      if (item.stage === "Review" && current.stage !== "Review") delete item.candidate;
      break;
    }
    case "accept":
      // Accept an open idea into Next, or restore a dismissed item where it was.
      if (current.suggestion === "open") item.lane = "Next";
      else if (current.suggestion !== "dismissed") throw new WorkError("invalid");
      item.suggestion = "accepted";
      break;
    case "dismiss":
      // Keep the item and its history, hidden from the project page and Plan.
      if (current.stage !== "To do" || current.suggestion === "dismissed")
        throw new WorkError("invalid");
      item.suggestion = "dismissed";
      item.lease = null;
      break;
    case "claim": {
      if (active) throw new WorkError("claimed");
      if (item.stage === "Done") throw new WorkError("blocked");
      // Every claim is a start for whoever makes it, also on work already in
      // Doing whose lease lapsed or was released (B70).
      if (item.hold) throw new WorkError("held", undefined, item.hold);
      const share = sharing(p, now.getTime(), owner);
      if (share.agent.has(current.id)) {
        // An agent task is the work of the session holding the work above it, as
        // for `task`: no other agent takes it up while that claim is live. The
        // owner's Take over may, as on any lapsed claim (B59).
        const parent = current.parent ? items.get(current.parent) : undefined;
        if (!owner && parent && claimsAbove(parent, items, now).some((c) => c.client !== client))
          throw new WorkError("claimed");
        // A new claim beneath held work needs the held item's live claim (B70).
        const barred = holdBarring(workAbove(current, items), client, now);
        if (barred) throw new WorkError("held", undefined, barred);
      }
      refuseBlocked(item, items);
      item.worker = a.worker;
      item.stage = "Doing";
      delete item.stageId;
      item.lease = lease;
      // The claim takes the reservation in the same write, also one released by
      // hand, and may declare what it will write (B72).
      if (a.resources) item.resources = a.resources;
      delete item.unreserved;
      if (required && item.resources === undefined) throw new WorkError("unscoped");
      refuseReserved(item, items, share);
      break;
    }
    default:
      // An agent's own task closes on review, from its own claim or, while nobody
      // holds the task, from the claim on the work above it (B59). This comes
      // before the rest of `review`: Done ends the claim, so `release` asks for
      // nothing more and never ends the claim above, and Done ends the
      // reservation, as `close` does (B72, B73). The candidate is recorded, or
      // cleared, as on any review (B74). A hold on the task refuses it, as it
      // refuses every move to Done, and a hold above it refuses it unless the
      // claim in hand sits at or below the held item (B70).
      if (a.type === "review" && agentTasks(p).has(current.id)) {
        const above = current.parent ? items.get(current.parent) : undefined;
        const claim = active ?? (above ? coveringClaim(above, items, now) : null);
        if (!claim) throw new WorkError("expired");
        if (claim.client !== client) throw new WorkError("claimed");
        // The claim in hand closes the task unless a hold sits below it (B70).
        const chain = [current, ...workAbove(current, items)];
        const barred = holdBarring(chain, client, now, claimInHand(chain, now));
        if (barred) throw new WorkError("held", undefined, barred);
        item.stage = "Done";
        delete item.stageId;
        delete item.unreserved;
        item.lease = null;
        if (a.candidate) item.candidate = a.candidate;
        else delete item.candidate;
        break;
      }
      if (!active) throw new WorkError("expired");
      if (active.client !== client) throw new WorkError("claimed");
      if (a.type === "handoff") {
        item.worker = a.worker;
        item.lease = null;
      }
      if (a.type === "release") item.lease = null;
      if (a.type === "progress" || a.type === "review") {
        item.lease = lease;
        delete item.stageId;
        item.stage = a.type === "review" ? "Review" : "Doing";
      }
      // Review and release in one write, so no second revision is needed (B73).
      if (a.type === "review" && a.release) item.lease = null;
      // A review says what it delivers. One that names nothing clears the
      // record: what an earlier review delivered is not what is in review now (B74).
      if (a.type === "review") {
        if (a.candidate) item.candidate = a.candidate;
        else delete item.candidate;
      }
  }
  validate(item, items, required, sharing(p, now.getTime(), owner), current);
  return { type: a.type, item, note: "note" in a ? a.note : undefined };
}
/** `agent` names the agent that made the change; without it the owner did (B47). */
export function applyWork(p: Project, cmd: WorkCommand, client: string, now: Date, agent?: string) {
  if (cmd.projectId !== p.id) throw new Conflict("unknown");
  if (cmd.expectedRevision !== p.revision) throw new Conflict("stale");
  const work = update(p, cmd, client, now, agent === undefined);
  const before = details(p);
  const after = work.type === "snooze" ? { ...before, revisitDate: work.date } : before;
  const revision = p.revision + 1;
  // An agent's entry records its session, so notes tell sessions apart (B55).
  const entry = {
    ...by(agent, agent ? holderSession(client) : undefined),
    at: now.toISOString(),
    before,
    after,
    work,
    revision,
  };
  return project.parse({ ...p, ...after, revision, history: [...p.history, entry] });
}

export function localDay(date: Date, offset = 0) {
  const d = new Date(date);
  d.setDate(d.getDate() + offset);
  return [
    d.getFullYear().toString().padStart(4, "0"),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export function revisit(projects: Project[], now: Date) {
  const today = localDay(now);
  const rows = projects.map((project) => {
    const last = project.history.at(-1)?.at;
    const date = project.revisitDate;
    const activity = last ? localDay(new Date(last)) : null;
    const reason = date
      ? date < today
        ? "Overdue"
        : date === today
          ? "Today"
          : "Upcoming"
      : activity && activity <= localDay(now, -30)
        ? "Stale"
        : "Recent";
    return { project, reason, date: date ?? activity };
  });
  const order = ["Overdue", "Today", "Stale", "Upcoming", "Recent"];
  return rows.sort(
    (a, b) =>
      order.indexOf(a.reason) - order.indexOf(b.reason) ||
      (a.date ?? "").localeCompare(b.date ?? "") * (a.reason === "Recent" ? -1 : 1) ||
      a.project.title.localeCompare(b.project.title),
  );
}

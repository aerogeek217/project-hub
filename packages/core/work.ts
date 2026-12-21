import { type Project, project } from "../contracts";
import type { DocumentEntry, Item, WorkCommand, WorkEvent } from "../contracts/work";
import { by, Conflict, details, holderSession } from "./index";

export class WorkError extends Error {
  constructor(
    public reason: "cycle" | "blocked" | "held" | "claimed" | "expired" | "invalid",
    /** The prerequisites still open, for `blocked` (B70). */
    public unmet?: string[],
    /** The hold's reason, for `held` (B70). */
    public hold?: string,
  ) {
    super(reason);
  }
}
export function workspace(p: Project) {
  const items = new Map<string, Item>();
  const documents = new Map<string, DocumentEntry>();
  for (const { work } of p.history) {
    if (!work || work.type === "snooze" || work.type === "order") continue;
    if (work.type === "document") documents.set(work.document.id, work.document);
    else items.set(work.item.id, work.item);
  }
  return { items, documents };
}
/**
 * Prerequisites still open. A prerequisite is met when it is Done. One the item
 * lists as a retest is also met in Review, so its candidate can be checked
 * before the owner closes it, unless that prerequisite is on hold (B70,
 * ADR 0046, which amends B52).
 */
export function blockedBy(item: Item, items: Map<string, Item>) {
  const retested = new Set(item.retests.map((r) => r.dependency));
  return item.dependencies.filter((id) => {
    const dep = items.get(id);
    return dep?.stage !== "Done" && !(dep?.stage === "Review" && retested.has(id) && !dep.hold);
  });
}
function refuseBlocked(item: Item, items: Map<string, Item>) {
  const unmet = blockedBy(item, items);
  if (unmet.length) throw new WorkError("blocked", unmet);
}
/** `previous` is the item before this write; a new item has none. */
function validate(item: Item, items: Map<string, Item>, previous?: Item) {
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
}
export const leaseMs = 30 * 60 * 1000;
function update(
  p: Project,
  { action: a, requestId }: WorkCommand,
  client: string,
  now: Date,
): WorkEvent {
  const { items, documents } = workspace(p);
  const revision = p.revision + 1;
  if (a.type === "snooze") return a;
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
    return { type: a.type, document: { ...a.fields, id: a.id ?? requestId, revision } };
  }
  if (a.type === "create") {
    const item = {
      ...a.fields,
      id: requestId,
      revision,
      lease: null,
      ...(a.creator ? { creator: a.creator } : {}),
      // An agent idea starts in Later and counts only once the owner accepts it.
      ...(a.suggest ? { suggestion: "open" as const, lane: "Later", stage: "To do" as const } : {}),
    };
    validate(item, items);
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
    case "attach":
      return { type: a.type, item, attachment: a.attachment };
    case "edit":
      if (a.fields.kind !== current.kind) throw new WorkError("invalid");
      if (
        active &&
        (active.client !== client ||
          JSON.stringify(a.fields.worker) !== JSON.stringify(current.worker))
      )
        throw new WorkError("claimed");
      Object.assign(item, { stageId: undefined, kindId: undefined, priority: undefined }, a.fields);
      if (item.stage === "Done" || item.stage === "To do") item.lease = null;
      break;
    case "accept":
      // Accept an open idea into Next, or restore a dismissed item where it was.
      if (current.suggestion === "open") item.lane = "Next";
      else if (current.suggestion !== "dismissed") throw new WorkError("invalid");
      item.suggestion = "accepted";
      break;
    case "dismiss":
      // Keep the item and its history, hidden from Focus and Plan.
      if (current.stage !== "To do" || current.suggestion === "dismissed")
        throw new WorkError("invalid");
      item.suggestion = "dismissed";
      item.lease = null;
      break;
    case "claim":
      if (active) throw new WorkError("claimed");
      if (item.stage === "Done") throw new WorkError("blocked");
      // Every claim is a start for whoever makes it, also on work already in
      // Doing whose lease lapsed or was released (B70).
      if (item.hold) throw new WorkError("held", undefined, item.hold);
      refuseBlocked(item, items);
      item.worker = a.worker;
      item.stage = "Doing";
      delete item.stageId;
      item.lease = lease;
      break;
    default:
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
  }
  validate(item, items, current);
  return { type: a.type, item, note: "note" in a ? a.note : undefined };
}
/** `agent` names the agent that made the change; without it the owner did (B47). */
export function applyWork(p: Project, cmd: WorkCommand, client: string, now: Date, agent?: string) {
  if (cmd.projectId !== p.id) throw new Conflict("unknown");
  if (cmd.expectedRevision !== p.revision) throw new Conflict("stale");
  const work = update(p, cmd, client, now);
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

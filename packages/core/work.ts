import { type Project, project } from "../contracts";
import type { DocumentEntry, Item, WorkCommand, WorkEvent } from "../contracts/work";
import { by, Conflict, details, holderSession } from "./index";
import { agentTasks } from "./tiers";

export class WorkError extends Error {
  constructor(public reason: "cycle" | "blocked" | "claimed" | "expired" | "invalid") {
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
 * Prerequisites still open. One in Review counts as delivered, so a dependent
 * can retest it before the owner marks it Done (B52, ADR 0043).
 */
export function blockedBy(item: Item, items: Map<string, Item>) {
  return item.dependencies.filter((id) => {
    const stage = items.get(id)?.stage;
    return stage !== "Review" && stage !== "Done";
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
/** `previous` is the item before this write; a new item has none. */
function validate(item: Item, items: Map<string, Item>, previous?: Item) {
  items.set(item.id, item);
  if (
    (item.start && item.due && item.start > item.due) ||
    new Set(item.dependencies).size !== item.dependencies.length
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
  // on every write: a prerequisite may go back to Doing for rework while a
  // dependent retests it (B52).
  const deps = (i: Item) => [...i.dependencies].sort().join();
  const starting =
    item.stage !== "To do" &&
    (!previous || previous.stage === "To do" || deps(previous) !== deps(item));
  if (starting && blockedBy(item, items).length) throw new WorkError("blocked");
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
    // A new document never takes the ID of one that exists, which would replace it.
    if (!a.id && documents.has(requestId)) throw new Conflict("replayed");
    return { type: a.type, document: { ...a.fields, id: a.id ?? requestId, revision } };
  }
  if (a.type === "create") {
    // A request ID that names an existing item is used up: creating under it would
    // replace that item. A true retry never gets here; its first result is replayed.
    if (items.has(requestId)) throw new Conflict("replayed");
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
      // Keep the item and its history, hidden from the project page and Plan.
      if (current.stage !== "To do" || current.suggestion === "dismissed")
        throw new WorkError("invalid");
      item.suggestion = "dismissed";
      item.lease = null;
      break;
    case "claim":
      if (active) throw new WorkError("claimed");
      if (item.stage === "Done") throw new WorkError("blocked");
      item.worker = a.worker;
      item.stage = "Doing";
      delete item.stageId;
      item.lease = lease;
      break;
    default:
      // An agent's own task closes on review, from its own claim or, while nobody
      // holds the task, from the claim on the work above it (B59).
      if (a.type === "review" && agentTasks(p).has(current.id)) {
        const above = current.parent ? items.get(current.parent) : undefined;
        const claim = active ?? (above ? coveringClaim(above, items, now) : null);
        if (!claim) throw new WorkError("expired");
        if (claim.client !== client) throw new WorkError("claimed");
        item.stage = "Done";
        delete item.stageId;
        item.lease = null;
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

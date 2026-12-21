import type { Project } from "../contracts";
import { envelope, type Grant, operations } from "../contracts/clients";
import type { Item, WorkInput } from "../contracts/work";
import { queueFor } from "./control";
import { agentGuide } from "./guide";
import { author, Conflict, list } from "./index";
import { formatKey, itemByNumber, itemNumbers, parseKey } from "./keys";
import { rollupOf, tasksOf } from "./rollup";
import { agentTasks } from "./tiers";
import { claimsAbove, WorkError, workspace } from "./work";
export interface Owner {
  get(id: string): Project | undefined;
  /**
   * `agent` names the agent the history entry is attributed to (B47). `check`
   * runs on the current project inside the write, after a retry has been
   * answered from its first attempt, and refuses a new request by throwing.
   */
  work(input: unknown, client: string, agent?: string, check?: (p: Project) => void): Project;
  /** Project holding a prefix, current or retired. */
  keyOwner?(prefix: string): string | undefined;
  /** Every project, for a full session's queue across projects. */
  all?(): unknown[];
}
class Unresolved extends Error {}
/**
 * Resolve an item ID or key within one project. A key whose prefix belongs to
 * another project, or no project, fails like an unknown item, so keys cannot
 * probe outside the grant (ADR 0029).
 */
export function resolveItem(db: Owner, projectId: string, ref: string) {
  const key = parseKey(ref);
  if (!key) return ref;
  const p = db.get(projectId);
  const owner = db.keyOwner
    ? db.keyOwner(key.prefix)
    : p?.key === key.prefix
      ? projectId
      : undefined;
  const id = p && owner === projectId ? itemByNumber(p, key.number) : undefined;
  if (!id) throw new Unresolved();
  return id;
}
export function keyOf(p: Project | undefined, id: string) {
  return formatKey(p?.key, p ? itemNumbers(p).get(id) : undefined, id);
}
const leaseEvents = new Set(["claim", "progress", "review", "release", "handoff"]);
/** The last claim event of each item, to tell a handoff from a release. */
function lastLeaseEvents(p: Project) {
  const last = new Map<string, string>();
  for (const { work } of p.history)
    if (work && "item" in work && leaseEvents.has(work.type)) last.set(work.item.id, work.type);
  return last;
}
/**
 * Who holds an item and until when, whether a lease lapsed, and who it was
 * handed to, so agents need no clock arithmetic or history reads (B51).
 */
function holding(item: Item, client: string, last: Map<string, string>, now = Date.now()) {
  const { lease, worker } = item;
  const live = !!lease && Date.parse(lease.until) > now;
  return {
    claimedUntil: lease?.until ?? null,
    mine: live && lease?.client === client,
    expired: !!lease && !live,
    holder:
      live && lease
        ? { name: worker?.name ?? null, session: lease.client.split("/")[1] ?? null }
        : null,
    worker: worker?.name ?? null,
    handedTo: last.get(item.id) === "handoff" && worker ? worker : null,
  };
}
/** Where an item sits (B59): the owner's work, or an agent's task, and the key of its parent. */
function placing(p: Project, item: Item, numbers: Map<string, number>) {
  return {
    tier: agentTasks(p).has(item.id) ? ("agent" as const) : ("owner" as const),
    parent: item.parent ? formatKey(p.key, numbers.get(item.parent), item.parent) : null,
  };
}
/** Work a task may go under: an open issue or subtask the owner has not left in triage. */
function takesTasks(item: Item) {
  return (
    (item.kind === "Issue" || item.kind === "Subtask") &&
    item.stage !== "Done" &&
    (item.suggestion === undefined || item.suggestion === "accepted")
  );
}
/** What every write reply says of the item it touched: its key, the revision and its stage (B59). */
function written(p: Project, id: string) {
  return {
    id,
    key: keyOf(p, id),
    revision: p.revision,
    stage: workspace(p).items.get(id)?.stage ?? null,
  };
}
/** History after a revision, one line per change, for the full-access `project` read (B51). */
export function historySince(p: Project, since: number, limit = 50) {
  const after = p.history.filter((e) => e.revision > since);
  const page = after.slice(0, limit);
  const numbers = itemNumbers(p);
  return {
    history: page.map((e) => {
      const work = e.work;
      const item = work && "item" in work ? work.item : undefined;
      const note = work && "note" in work ? work.note : undefined;
      return {
        revision: e.revision,
        at: e.at,
        by: author(e),
        ...(e.session ? { session: e.session } : {}),
        type: work?.type ?? (e.location ? "location" : e.launch ? "launch" : "project"),
        ...(item
          ? {
              id: item.id,
              key: formatKey(p.key, numbers.get(item.id), item.id),
              title: item.title,
              stage: item.stage,
            }
          : {}),
        ...(note ? { note: note.slice(0, 1500) } : {}),
      };
    }),
    next: after.length > limit ? (page.at(-1)?.revision ?? null) : null,
  };
}
export function dispatch(db: Owner, grant: Grant, input: unknown) {
  const parsed = envelope.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const { requestId, operation, payload } = parsed.data;
  const fail = (reason: string) => ({ ok: false, reason, requestId });
  const params = operations[operation].safeParse(payload);
  if (!params.success) return fail("invalid");
  const { projectId, client } = grant;
  const creator = { kind: "Agent" as const, name: grant.name ?? "External client" };
  try {
    const data = params.data;
    if (operation === "standard") return { ok: true, requestId, standard: agentGuide };
    if (operation === "queue") {
      // A project grant sees its own project; a full session sees every project.
      const projects = projectId
        ? [db.get(projectId)].filter((p) => p !== undefined)
        : db.all
          ? list({ all: () => db.all?.() ?? [] }).projects
          : [];
      if (projectId && !projects.length) return fail("unavailable");
      return { ok: true, requestId, items: queueFor(projects, creator.name, client) };
    }
    if (operation === "issue") {
      if (!grant.write) return fail("forbidden");
      const {
        expectedRevision,
        title,
        scope,
        acceptance,
        dependencies: refs,
      } = operations.issue.parse(payload);
      const dependencies = refs.map((ref) => resolveItem(db, projectId, ref));
      // An agent's finding waits in the owner's triage and counts once accepted (B59).
      const action: WorkInput = {
        type: "create",
        fields: {
          kind: "Issue",
          title,
          description: `Scope\n${scope}\n\nAcceptance criteria\n${acceptance}`,
          dependencies,
        },
        creator,
        suggest: true,
      };
      const updated = db.work(
        { projectId, requestId, expectedRevision, action },
        client,
        creator.name,
      );
      return { ok: true, requestId, ...written(updated, requestId), suggestion: "open" };
    }
    if (operation === "task") {
      if (!grant.write) return fail("forbidden");
      const { expectedRevision, title, note, ...refs } = operations.task.parse(payload);
      const parentId = resolveItem(db, projectId, refs.parent);
      const dependencies = (refs.dependencies ?? []).map((ref) => resolveItem(db, projectId, ref));
      const p = db.get(projectId);
      const parent = p ? workspace(p).items.get(parentId) : undefined;
      if (!parent) return fail("unavailable");
      // Checked inside the write, so a retry of a task already made returns it even
      // after the claim has ended, and every new request is checked (B59).
      const check = (current: Project) => {
        const items = workspace(current).items;
        const above = items.get(parentId);
        if (!above) throw new Unresolved();
        if (!takesTasks(above)) throw new WorkError("invalid");
        // Only under work the caller holds, the parent or the subtasks and issue above
        // it, and nobody else holds: once the owner takes the issue, no more go under it.
        const claims = claimsAbove(above, items, new Date());
        if (!claims.length) throw new WorkError("expired");
        if (claims.some((c) => c.client !== client)) throw new WorkError("claimed");
      };
      const action: WorkInput = {
        type: "create",
        fields: {
          kind: "Subtask",
          title,
          description: note ?? "",
          parent: parentId,
          lane: parent.lane,
          dependencies,
        },
        creator,
      };
      const updated = db.work(
        { projectId, requestId, expectedRevision, action },
        client,
        creator.name,
        check,
      );
      return {
        ok: true,
        requestId,
        ...written(updated, requestId),
        parent: keyOf(updated, parentId),
      };
    }
    if (operation === "idea") {
      if (!grant.write) return fail("forbidden");
      const { expectedRevision, title, note } = operations.idea.parse(payload);
      const action: WorkInput = {
        type: "create",
        fields: { kind: "Issue", title, description: note ?? "" },
        creator,
        suggest: true,
      };
      const updated = db.work(
        { projectId, requestId, expectedRevision, action },
        client,
        creator.name,
      );
      return { ok: true, requestId, ...written(updated, requestId), suggestion: "open" };
    }
    if (operation === "inspect") {
      if (!grant.write) return fail("forbidden");
      const { id: ref, before } = operations.inspect.parse(payload);
      const id = resolveItem(db, projectId, ref);
      const p = db.get(projectId);
      const item = p && workspace(p).items.get(id);
      if (!item || !p) return fail("unavailable");
      // Notes with time and author, four at a time, newest last (B51).
      const notes = p.history.flatMap((entry) => {
        const { revision, at, work } = entry;
        return work && "item" in work && work.item.id === id && work.note
          ? [
              {
                revision,
                at,
                by: author(entry),
                ...(entry.session ? { session: entry.session } : {}),
                type: work.type,
                note: work.note.slice(0, 1500),
              },
            ]
          : [];
      });
      const older = before === undefined ? notes : notes.filter((n) => n.revision < before);
      const activity = older.slice(-4);
      const numbers = itemNumbers(p);
      // The agent tasks under it, oldest first, and how they stand (B59).
      const tasks = tasksOf(p, item)
        .sort((a, b) => (numbers.get(a.id) ?? 0) - (numbers.get(b.id) ?? 0))
        .slice(0, 50)
        .map((t) => ({ key: keyOf(p, t.id), title: t.title, stage: t.stage }));
      return {
        ok: true,
        requestId,
        revision: p.revision,
        id,
        key: keyOf(p, id),
        title: item.title,
        description: item.description,
        stage: item.stage,
        ...placing(p, item, numbers),
        dependencies: item.dependencies,
        ...holding(item, client, lastLeaseEvents(p)),
        tasks,
        rollup: rollupOf(p, item),
        activity,
        earlier: older.length > activity.length ? (activity[0]?.revision ?? null) : null,
      };
    }
    if (operation === "list") {
      const p = db.get(projectId);
      if (!p) return fail("unavailable");
      const { items } = workspace(p);
      const numbers = itemNumbers(p);
      const last = lastLeaseEvents(p);
      const offset = operations.list.parse(payload).offset ?? 0;
      const rows = [...items.values()].slice(offset, offset + 25).map((item) => ({
        kind: item.kind,
        id: item.id,
        key: formatKey(p.key, numbers.get(item.id), item.id),
        title: item.title,
        stage: item.stage,
        lane: item.lane,
        ...placing(p, item, numbers),
        dependencies: item.dependencies,
        ...holding(item, client, last),
      }));
      return {
        ok: true,
        requestId,
        revision: p.revision,
        title: p.title,
        items: rows,
        next: offset + rows.length < items.size ? offset + rows.length : null,
      };
    }
    if (!grant.write) return fail("forbidden");
    if (!("id" in data) || !("expectedRevision" in data)) return fail("invalid");
    const id = resolveItem(db, projectId, data.id);
    const { expectedRevision } = data;
    let action: WorkInput;
    if (operation === "handoff") {
      const transfer = operations.handoff.parse(payload);
      action = {
        type: "handoff",
        id,
        note: transfer.note,
        worker: { kind: transfer.kind, name: transfer.recipient },
      };
    } else if (operation === "review") {
      const { note, evidence, verification, remaining } = operations.review.parse(payload);
      action = {
        type: "review",
        id,
        note: `${note}\nEvidence · ${evidence}\nVerification · ${verification}\nRemaining · ${remaining}`,
      };
    } else if (operation === "progress")
      action = { type: operation, id, note: operations.progress.parse(payload).note };
    else
      action =
        operation === "claim" ? { type: "claim", id, worker: creator } : { type: "release", id };
    const result = db.work(
      { projectId, requestId, expectedRevision, action },
      client,
      creator.name,
    );
    // A claim, renewal or review says when the lease ends (B51), and every write the stage,
    // so a review shows whether it closed a task or waits on its reviewer, or on the owner
    // when none is named (B59).
    const lease = workspace(result).items.get(id)?.lease;
    return {
      ok: true,
      requestId,
      ...written(result, id),
      claimedUntil: lease?.until ?? null,
    };
  } catch (error) {
    if (error instanceof Unresolved) return fail("unavailable");
    // Say what conflicted and where the project is now, so a retry needs no guesswork (B50).
    if (error instanceof Conflict)
      return {
        ...fail("conflict"),
        ...(error.why ? { cause: error.why } : {}),
        ...(db.get(projectId) ? { revision: db.get(projectId)?.revision } : {}),
      };
    return fail(error instanceof WorkError ? error.reason : "internal");
  }
}

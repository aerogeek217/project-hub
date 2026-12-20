import type { Project } from "../contracts";
import { envelope, type Grant, operations } from "../contracts/clients";
import type { WorkInput } from "../contracts/work";
import { queueFor } from "./control";
import { agentGuide } from "./guide";
import { Conflict, list } from "./index";
import { formatKey, itemByNumber, itemNumbers, parseKey } from "./keys";
import { WorkError, workspace } from "./work";
export interface Owner {
  get(id: string): Project | undefined;
  /** `agent` names the agent the history entry is attributed to (B47). */
  work(input: unknown, client: string, agent?: string): Project;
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
      const action: WorkInput = {
        type: "create",
        fields: {
          kind: "Issue",
          title,
          description: `Scope\n${scope}\n\nAcceptance criteria\n${acceptance}`,
          dependencies,
        },
        creator,
      };
      const updated = db.work(
        { projectId, requestId, expectedRevision, action },
        client,
        creator.name,
      );
      return {
        ok: true,
        requestId,
        id: requestId,
        key: keyOf(updated, requestId),
        revision: updated.revision,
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
      return {
        ok: true,
        requestId,
        id: requestId,
        key: keyOf(updated, requestId),
        revision: updated.revision,
      };
    }
    if (operation === "inspect") {
      if (!grant.write) return fail("forbidden");
      const id = resolveItem(db, projectId, operations.inspect.parse(payload).id);
      const p = db.get(projectId);
      const item = p && workspace(p).items.get(id);
      if (!item || !p) return fail("unavailable");
      const activity = p.history
        .flatMap(({ revision, work }) =>
          work && "item" in work && work.item.id === id && work.note
            ? [{ revision, type: work.type, note: work.note.slice(0, 1500) }]
            : [],
        )
        .slice(-4);
      return {
        ok: true,
        requestId,
        revision: p.revision,
        id,
        key: keyOf(p, id),
        title: item.title,
        description: item.description,
        stage: item.stage,
        dependencies: item.dependencies,
        activity,
      };
    }
    if (operation === "list") {
      const p = db.get(projectId);
      if (!p) return fail("unavailable");
      const { items } = workspace(p);
      const numbers = itemNumbers(p);
      const offset = operations.list.parse(payload).offset ?? 0;
      const rows = [...items.values()]
        .slice(offset, offset + 25)
        .map(({ id, kind, title, stage, lane, lease, dependencies }) => ({
          kind,
          id,
          key: formatKey(p.key, numbers.get(id), id),
          title,
          stage,
          lane,
          dependencies,
          claimedUntil: lease?.until ?? null,
          mine: lease?.client === client && Date.parse(lease.until) > Date.now(),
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
    return { ok: true, requestId, id, key: keyOf(result, id), revision: result.revision };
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

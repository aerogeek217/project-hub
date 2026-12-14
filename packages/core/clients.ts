import type { Project } from "../contracts";
import { envelope, type Grant, operations } from "../contracts/clients";
import type { WorkInput } from "../contracts/work";
import { Conflict } from "./index";
import { issueStandard } from "./standard";
import { WorkError, workspace } from "./work";
export interface Owner {
  get(id: string): Project | undefined;
  work(input: unknown, client: string): Project;
}
export function dispatch(db: Owner, grant: Grant, input: unknown) {
  const parsed = envelope.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const { requestId, operation, payload } = parsed.data;
  const fail = (reason: string) => ({ ok: false, reason, requestId });
  const params = operations[operation].safeParse(payload);
  if (!params.success) return fail("invalid");
  const { projectId, client } = grant;
  try {
    const data = params.data;
    if (operation === "standard") return { ok: true, requestId, standard: issueStandard };
    if (operation === "issue") {
      if (!grant.write) return fail("forbidden");
      const { expectedRevision, title, scope, acceptance, dependencies } =
        operations.issue.parse(payload);
      const action: WorkInput = {
        type: "create",
        fields: {
          kind: "Issue",
          title,
          description: `Scope\n${scope}\n\nAcceptance criteria\n${acceptance}`,
          dependencies,
        },
      };
      const updated = db.work({ projectId, requestId, expectedRevision, action }, client);
      return { ok: true, requestId, id: requestId, revision: updated.revision };
    }
    if (operation === "inspect") {
      if (!grant.write) return fail("forbidden");
      const { id } = operations.inspect.parse(payload);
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
      const offset = operations.list.parse(payload).offset ?? 0;
      const rows = [...items.values()]
        .slice(offset, offset + 25)
        .map(({ id, kind, title, stage, lane, lease, dependencies }) => ({
          kind,
          id,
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
    const { id, expectedRevision } = data;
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
        operation === "claim"
          ? { type: "claim", id, worker: { kind: "Agent", name: "External client" } }
          : { type: "release", id };
    const result = db.work({ projectId, requestId, expectedRevision, action }, client);
    return { ok: true, requestId, id, revision: result.revision };
  } catch (error) {
    return fail(
      error instanceof Conflict
        ? "conflict"
        : error instanceof WorkError
          ? error.reason
          : "internal",
    );
  }
}

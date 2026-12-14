import type { Project } from "../contracts";
import { envelope, type Grant, operations } from "../contracts/clients";
import type { WorkInput } from "../contracts/work";
import { Conflict } from "./index";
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
    if (!("id" in data)) {
      const p = db.get(projectId);
      if (!p) return fail("unavailable");
      const { items } = workspace(p);
      const offset = data.offset ?? 0;
      const rows = [...items.values()]
        .slice(offset, offset + 25)
        .map(({ id, title, stage, lane, lease, dependencies }) => ({
          id,
          title,
          stage,
          lane,
          dependencies,
          claimedUntil: lease?.until ?? null,
          mine: lease?.client === client,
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
    } else if (operation === "review" || operation === "progress")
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

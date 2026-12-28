import { change, type Fields, type Project } from "../../packages/contracts";
import { details } from "../../packages/core";
import { clashes, type FieldName, isThere } from "../../packages/core/projectFields";
import { load, submit } from "./catalog";

type SavedFields =
  | { ok: true; project: Project }
  /** The same field says something else by now, so the owner decides. Nothing was written. */
  | { ok: false; reason: "clash"; now: Project; names: FieldName[] }
  | { ok: false; reason: "conflict" | "invalid" | "taken" | "storage"; why?: string | undefined };

/**
 * Writes what the owner changed about a project, and only that, on the newest state of it (B134).
 * `opened` is what they saw when they began. Agents write all the time, which is no reason to
 * refuse this. The store stays as strict as it is: it takes a write only on the state it is for.
 */
export async function saveFields(
  opened: Fields,
  latest: Project,
  changed: Partial<Fields>,
  jpeg?: string,
): Promise<SavedFields> {
  let now = latest;
  for (let tries = 1; ; tries++) {
    const names = clashes(opened, changed, details(now));
    if (names.length) return { ok: false, reason: "clash", now, names };
    if (isThere(changed, details(now))) return { ok: true, project: now };
    const command = change.safeParse({
      version: 2,
      requestId: crypto.randomUUID(),
      id: now.id,
      expectedRevision: now.revision,
      fields: { ...details(now), ...changed },
    });
    if (!command.success) return { ok: false, reason: "invalid" };
    const result = await submit(command.data, jpeg);
    if (result.ok || result.reason !== "conflict" || tries === 3) return result;
    const read = (await load()).find((p) => p.id === latest.id);
    if (!read || read.revision === now.revision) return result;
    now = read;
  }
}

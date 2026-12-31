import { change, type Fields, type Project } from "../../packages/contracts";
import { details } from "../../packages/core";
import { clashes, type FieldName, isThere } from "../../packages/core/projectFields";
import { load, submit } from "./catalog";

/** Why nothing of a form was saved, in the owner's words. */
export const notSaved = {
  conflict: "This project keeps changing, so nothing was saved. Try again.",
  invalid:
    "Check the date, the labels and the issue prefix. You can add up to 32 different labels of up to 80 characters each. An issue prefix has 2 to 6 letters or digits and starts with a letter.",
  taken: "Another project uses this issue prefix or has used it before. Choose a different one.",
  /** A prefix that no page shows can be that of a project they removed. */
  maybeRemoved:
    "Another project uses this issue prefix or has used it before. It may be one you removed. Choose a different prefix.",
  storage:
    "Nothing was saved. Check what you typed and make sure there's enough free disk space, then try again.",
  gone: "This project is no longer in Hub, so nothing was saved. You can still copy what you typed.",
};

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

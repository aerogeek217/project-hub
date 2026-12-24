import type { LocationResult, Project } from "../../packages/contracts";
import {
  type Location,
  type LocationAction,
  type LocationDelta,
  LocationError,
  locationAction,
} from "../../packages/contracts/locations";
import { Conflict } from "../../packages/core";
import { previousLocation, propose, sameDirectory } from "../../packages/core/locations";
import { titled } from "../../packages/core/pulls";
import { checkLocation, inspectLocation } from "../../packages/platform/locations";

type Store = {
  get(id: string): Project | undefined;
  setLocation(action: LocationAction, candidate: Location | null): Project;
};
export interface Prompts {
  authorize?(): void;
  choose(kind: Location["kind"]): Promise<string | undefined>;
  confirm(title: string, detail: string, yes?: string): Promise<boolean>;
}
function describe({ before, after }: LocationDelta) {
  if (!after) return `${before?.path}\n\nYour files stay where they are.`;
  if (!before)
    return `${after.path}\n\nHub only remembers where it is. It copies nothing and changes nothing in it.`;
  const identity = sameDirectory(before, after)
    ? "It's the same folder in another place."
    : "This isn't the folder that was linked before. Only go on if you know it's the right one.";
  return `Linked until now\n${before.path}\n\nLinked from now on\n${after.path}\n\n${identity} Your files stay where they are.`;
}
export async function manageLocation(
  store: Store,
  input: unknown,
  prompts: Prompts,
): Promise<LocationResult> {
  const parsed = locationAction.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const action = parsed.data;
  try {
    const current = store.get(action.projectId);
    if (!current) throw new Conflict();
    const previous = previousLocation(current, action);
    let candidate: Location | null = null;
    if (action.action !== "detach") {
      const kind = action.action === "attach" ? action.kind : previous?.kind;
      if (!kind) throw new Conflict();
      const path = await prompts.choose(kind);
      if (!path) return { ok: false, reason: "cancelled" };
      candidate = await inspectLocation(path, kind);
    }
    const delta = propose(current, action, candidate);
    const name = (previous ?? candidate)?.kind === "git" ? "Git repository" : "folder";
    const [question, yes] = {
      attach: [`Link this ${name} to ${titled(current.title)}?`, "Link"],
      relink: [`Link ${titled(current.title)} to another ${name}?`, "Change link"],
      detach: [`Remove the link from ${titled(current.title)} to this ${name}?`, "Remove link"],
    }[action.action] as [string, string];
    if (!(await prompts.confirm(question, describe(delta), yes)))
      return { ok: false, reason: "cancelled" };
    if (candidate) {
      const state = await checkLocation(candidate);
      if (state !== "available") return { ok: false, reason: state };
    }
    prompts.authorize?.();
    return { ok: true, project: store.setLocation(action, candidate) };
  } catch (error) {
    if (error instanceof Conflict) return { ok: false, reason: "conflict" };
    if (error instanceof LocationError && error.code !== "available")
      return { ok: false, reason: error.code };
    return { ok: false, reason: "storage" };
  }
}

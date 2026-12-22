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
  confirm(title: string, detail: string): Promise<boolean>;
}
function describe({ before, after }: LocationDelta) {
  if (!after)
    return `${before?.path}\n\nOnly the catalog link will be removed. Files stay in place.`;
  if (!before)
    return `${after.path}\n\nStore a reference only. No files will be copied or changed.`;
  const identity = sameDirectory(before, after)
    ? "The directory identity matches."
    : "The directory identity differs. Confirm only if you recognize this replacement.";
  return `Previously linked\n${before.path}\n\nNew location\n${after.path}\n\n${identity}\nFiles stay in place.`;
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
    const verb = { attach: "Attach", relink: "Relink", detach: "Detach" }[action.action];
    const name = (previous ?? candidate)?.kind === "git" ? "Git repository" : "folder";
    if (!(await prompts.confirm(`${verb} ${name} for ${titled(current.title)}?`, describe(delta))))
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

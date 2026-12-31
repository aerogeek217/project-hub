import type { LocationResult, Project } from "../../packages/contracts";
import {
  type Location,
  type LocationAction,
  type LocationDelta,
  LocationError,
  locationAction,
} from "../../packages/contracts/locations";
import { Conflict, storageWhy } from "../../packages/core";
import { type Choice, linkChoice } from "../../packages/core/choosing";
import { previousLocation, propose, sameDirectory, samePlace } from "../../packages/core/locations";
import { titled } from "../../packages/core/pulls";
import { atOnce, type Through } from "../../packages/core/syncing";
import { untouched } from "../../packages/core/untouched";
import { checkLocation, inspectLocation } from "../../packages/platform/locations";

type Store = {
  get(id: string): Project | undefined;
  setLocation(action: LocationAction, candidate: Location | null): Project;
};
export interface Prompts {
  authorize?(): void;
  choose(what: "folder", choice: Choice): Promise<string | undefined>;
  confirm(title: string, detail: string, yes?: string): Promise<boolean>;
}
function describe({ before, after }: LocationDelta) {
  if (!after) return `${before?.path}\n\nYour files stay where they are.`;
  if (!before) return `${after.path}\n\nLinking doesn't copy or change anything in this folder.`;
  if (before.kind !== after.kind && samePlace(before, after))
    return `${after.path}\n\nThis is linked as a plain folder now. As a Git repository, Hub can also check whether finished work is merged. Linking doesn't copy or change anything in it.`;
  const identity = sameDirectory(before, after)
    ? "It's the same folder in another location."
    : "This isn't the folder that was linked before. Only continue if you're sure it's the right one.";
  return `Current folder\n${before.path}\n\nNew folder\n${after.path}\n\n${identity} Your files stay where they are.`;
}
export async function manageLocation(
  store: Store,
  input: unknown,
  prompts: Prompts,
  through: Through = atOnce,
): Promise<LocationResult> {
  const parsed = locationAction.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
  const { projectId, expectedRevision } = parsed.data;
  /** What agents write about the project meanwhile is no reason to refuse this (B141). */
  const newest = (since: number) => {
    const now = untouched(store.get(projectId), since, "location");
    if (!now) throw new Conflict();
    return now;
  };
  try {
    const current = newest(expectedRevision);
    const action = { ...parsed.data, expectedRevision: current.revision };
    const previous = previousLocation(current, action);
    let candidate: Location | null = null;
    if (action.action !== "detach") {
      const kind = action.action === "attach" ? action.kind : previous?.kind;
      if (!kind) throw new Conflict();
      const path = await prompts.choose("folder", linkChoice(kind, current.title, previous?.path));
      if (!path) return { ok: false, reason: "cancelled" };
      // An agent's request can wait for minutes, and then this may be linked or gone.
      newest(current.revision);
      candidate = await inspectLocation(path, kind);
    }
    const delta = propose(current, action, candidate);
    const name = (previous ?? candidate)?.kind === "git" ? "Git repository" : "folder";
    const [question, yes] = {
      attach: [`Link this ${name} to ${titled(current.title)}?`, "Link"],
      relink: [`Link ${titled(current.title)} to another ${name}?`, "Change link"],
      detach: [`Unlink this ${name} from ${titled(current.title)}?`, "Unlink"],
    }[action.action] as [string, string];
    if (!(await prompts.confirm(question, describe(delta), yes)))
      return { ok: false, reason: "cancelled" };
    if (candidate) {
      const state = await checkLocation(candidate);
      if (state !== "available") return { ok: false, reason: state };
    }
    const project = await through(() => {
      prompts.authorize?.();
      const { revision } = newest(current.revision);
      return store.setLocation({ ...action, expectedRevision: revision }, candidate);
    });
    return { ok: true, project };
  } catch (error) {
    if (error instanceof Conflict) return { ok: false, reason: "conflict" };
    if (error instanceof LocationError && error.code !== "available")
      return { ok: false, reason: error.code };
    return { ok: false, reason: "storage", ...storageWhy(error) };
  }
}

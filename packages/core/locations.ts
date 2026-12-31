import { extended, type Project } from "../contracts";
import {
  type Location,
  type LocationAction,
  type LocationDelta,
  LocationError,
  location,
} from "../contracts/locations";
import { by, Conflict, details } from "./index";
import { foldPath } from "./paths";

export function sameDirectory(left: Location, right: Location) {
  return (
    left.platform === right.platform && left.device === right.device && left.fileId === right.fileId
  );
}
export function duplicate(a: Location, b: Location) {
  if (a.platform !== b.platform) return false;
  return sameDirectory(a, b) || foldPath(a.path, a.platform) === foldPath(b.path, b.platform);
}
/** The same folder in the same place, so nobody moved or replaced it. */
export const samePlace = (a: Location, b: Location) =>
  sameDirectory(a, b) && foldPath(a.path, a.platform) === foldPath(b.path, b.platform);
/**
 * Whether the project had this folder and it was unlinked. Only the owner can do that, so an agent
 * doesn't link it again without asking them (PH-186).
 */
export const tookOut = (p: Pick<Project, "history">, folder: Location) =>
  p.history.some(
    ({ location: d }) =>
      !!d?.before && duplicate(d.before, folder) && !(d.after && duplicate(d.after, folder)),
  );
export function previousLocation(current: Project | undefined, action: LocationAction) {
  if (!current || current.id !== action.projectId || current.revision !== action.expectedRevision)
    throw new Conflict();
  if (action.action === "attach") return null;
  const before = current.locations.find((r) => r.id === action.locationId);
  if (!before) throw new Conflict();
  return before;
}
export function propose(
  current: Project,
  action: LocationAction,
  candidate: Location | null,
): LocationDelta {
  const had = previousLocation(current, action);
  if (action.action === "detach") return { before: had, after: null };
  const kind = action.action === "attach" ? action.kind : had?.kind;
  const selected = location.parse(candidate);
  // A plain folder that is linked as the repository it is becomes one, in the same place (PH-186).
  const plain = (r: Location) => r.kind === "folder" && duplicate(r, selected);
  const before =
    action.action === "attach" && kind === "git" ? (current.locations.find(plain) ?? null) : had;
  if (selected.kind !== kind) throw new LocationError("invalid-git");
  if (!before && current.locations.length >= 64) throw new LocationError("limit");
  // The same path in other letters is no other place, so a folder that becomes one keeps its own.
  const stays =
    action.action === "attach" &&
    !!before &&
    foldPath(before.path, before.platform) === foldPath(selected.path, selected.platform);
  const after = {
    ...selected,
    id: before?.id ?? selected.id,
    ...(stays ? { path: before.path } : {}),
  };
  if (
    current.locations.some((r) => r.id !== before?.id && (r.id === after.id || duplicate(r, after)))
  )
    throw new LocationError("duplicate");
  return { before, after };
}
export function updateList(items: Location[], { before, after }: LocationDelta) {
  if (!before) return after ? [...items, after] : items;
  return after
    ? items.map((r) => (r.id === before.id ? after : r))
    : items.filter((r) => r.id !== before.id);
}
export function applyLocation(
  current: Project,
  action: LocationAction,
  candidate: Location | null,
  at: string,
  agent?: string,
) {
  const delta = propose(current, action, candidate);
  const revision = current.revision + 1;
  const data = details(current);
  const item = { revision, at, ...by(agent), before: data, after: data, location: delta };
  const locations = updateList(current.locations, delta);
  return extended(current.history, { ...current, revision, locations }, [item]);
}

export function locationKeys(r: Pick<Location, "platform" | "path" | "device" | "fileId">) {
  return [
    JSON.stringify([r.platform, r.device, r.fileId]),
    JSON.stringify([r.platform, foldPath(r.path, r.platform)]),
  ] as const;
}

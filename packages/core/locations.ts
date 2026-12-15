import { type Project, project } from "../contracts";
import {
  type Location,
  type LocationAction,
  type LocationDelta,
  LocationError,
  location,
} from "../contracts/locations";
import { Conflict, details } from "./index";

export function sameDirectory(left: Location, right: Location) {
  return (
    left.platform === right.platform && left.device === right.device && left.fileId === right.fileId
  );
}
export function duplicate(a: Location, b: Location) {
  if (a.platform !== b.platform) return false;
  return (
    sameDirectory(a, b) ||
    (a.platform === "win32" ? a.path.toLowerCase() === b.path.toLowerCase() : a.path === b.path)
  );
}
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
  const before = previousLocation(current, action);
  if (action.action === "detach") return { before, after: null };
  const kind = action.action === "attach" ? action.kind : before?.kind;
  const selected = location.parse(candidate);
  if (selected.kind !== kind) throw new LocationError("invalid-git");
  if (!before && current.locations.length >= 64) throw new LocationError("limit");
  const after = { ...selected, id: before?.id ?? selected.id };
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
) {
  const delta = propose(current, action, candidate);
  const revision = current.revision + 1;
  const data = details(current);
  const item = { revision, at, actor: "Owner", before: data, after: data, location: delta };
  return project.parse({
    ...current,
    revision,
    locations: updateList(current.locations, delta),
    history: [...current.history, item],
  });
}

export function locationKeys(r: Pick<Location, "platform" | "path" | "device" | "fileId">) {
  return [
    JSON.stringify([r.platform, r.device, r.fileId]),
    JSON.stringify([r.platform, r.platform === "win32" ? r.path.toLowerCase() : r.path]),
  ] as const;
}

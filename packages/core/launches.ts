import { type Project, project } from "../contracts";
import {
  type Definition,
  type LaunchAction,
  type LaunchEvent,
  manifest,
} from "../contracts/launches";
import { Conflict, details } from "./index";
export type NamedLaunch = Definition & {
  origin: "local" | "manifest";
  locationId: string;
  digest: string;
};
export function launches(p: Project) {
  const entries = new Map<string, NamedLaunch>();
  for (const { launch } of p.history) {
    if (launch?.action === "add") {
      const { origin, locationId, digest, data } = launch;
      for (const d of data.launches) entries.set(d.name, { ...d, origin, locationId, digest });
    } else if (launch?.action === "remove") entries.delete(launch.name);
  }
  return entries;
}
export class InvalidLaunch extends Error {}
export async function prepare(
  action: Extract<LaunchAction, { action: "add" }>,
): Promise<LaunchEvent> {
  const { source, origin, locationId } = action;
  const data = manifest.parse(JSON.parse(source));
  if (origin === "local" && data.launches.length !== 1) throw new InvalidLaunch();
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  const digest = Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, "0")).join("");
  return { action: "add", origin, locationId, digest, data };
}
export function applyLaunch(p: Project, expected: number, launch: LaunchEvent) {
  if (p.revision !== expected) throw new Conflict();
  const active = launches(p);
  if (launch.action === "add") {
    const names = new Set([...active.keys()].map((n) => n.toLowerCase()));
    if (
      !p.locations.some((l) => l.id === launch.locationId) ||
      active.size + launch.data.launches.length > 64 ||
      launch.data.launches.some((d) => names.has(d.name.toLowerCase()))
    )
      throw new InvalidLaunch();
  } else if (!active.has(launch.name)) throw new Conflict();
  const revision = expected + 1;
  const before = details(p);
  const item = {
    actor: "Owner",
    at: new Date().toISOString(),
    revision,
    before,
    after: before,
    launch,
  };
  return project.parse({ ...p, revision, history: [...p.history, item] });
}

import type { Candidate, Decisions, Directory, Report, Role } from "../contracts/discovery";
import type { Location } from "../contracts/locations";
import { locationKeys } from "./locations";

export function confidence(c: Candidate) {
  if (c.signals.some((s) => ["JavaScript", "Git", "Python", "Rust", "C#", "KiCad"].includes(s)))
    return "High";
  if (c.signals.some((s) => s !== "Photos" && s !== "Readme")) return "Medium";
  return c.signals.length ? "Low" : "None";
}
export function decisionKey(location: Location) {
  return JSON.stringify([...locationKeys(location), location.rootDevice]);
}
export function within(parent: Location, child: Location) {
  if (parent.platform !== child.platform || parent.device !== child.device) return false;
  const path = (l: Location) => (l.platform === "win32" ? l.path.toLowerCase() : l.path);
  const sep = parent.platform === "win32" ? "\\" : "/";
  const root = path(parent);
  return path(child) === root || path(child).startsWith(root.endsWith(sep) ? root : root + sep);
}
export function remember(saved: Decisions, location: Location, role?: Role) {
  const next = saved.filter((s) =>
    role ? decisionKey(s.location) !== decisionKey(location) : !within(location, s.location),
  );
  if (role && role !== "Auto") next.push({ location, role });
  return next;
}

// The worker visits parents before children. A folder under a project must be
// promoted explicitly, even if it contains a full software manifest.
export function resolveFolders(
  source: Report,
  saved: Decisions = [],
  temporary = new Map<string, Role>(),
  linked?: (l: Location) => boolean,
): Report {
  const all: Directory[] = source.directories ?? source.items;
  const rules = new Map(saved.map((r) => [decisionKey(r.location), r.role]));
  const childrenWithSignals = new Set<string>();
  for (let i = all.length - 1; i >= 0; i--) {
    const c: Directory | undefined = all[i];
    if (c?.parent && (c.signals.length || c.linked || childrenWithSignals.has(c.location.id)))
      childrenWithSignals.add(c.parent);
  }
  const directories: Directory[] = [],
    items: Candidate[] = [];
  const inside = new Set<string>(),
    ignored = new Set<string>();
  let limited = source.limited;
  for (const c of all) {
    const id = c.location.id;
    const stored = rules.get(decisionKey(c.location));
    const role = temporary.get(id) ?? stored ?? "Auto";
    const known = !!c.linked || !!linked?.(c.location);
    const nested = !!c.parent && inside.has(c.parent);
    const auto = c.signals.length > 0 && !(confidence(c) === "Low" && childrenWithSignals.has(id));
    let state: Directory["state"];
    if (c.parent && ignored.has(c.parent)) {
      ignored.add(id);
      continue;
    }
    if (role === "Ignore") {
      ignored.add(id);
      state = "Ignored";
    } else if (known) {
      state = "Linked";
      if (role !== "Container") inside.add(id);
    } else if (role === "Container") state = "Container";
    else if (role === "Project" || (!nested && auto)) {
      inside.add(id);
      if (items.length >= 500) {
        state = "Limited";
        limited = true;
      } else {
        state = "Project";
        const { location, folders, title, signals, images } = c;
        items.push({ location, folders, title, signals, images });
      }
    } else if (nested) {
      state = "Contents";
      inside.add(id);
    } else state = "Container";
    directories.push({
      ...c,
      role,
      state,
      linked: known,
      remembered: !!stored && !temporary.has(id),
    });
  }
  return { ...source, items, directories, limited };
}

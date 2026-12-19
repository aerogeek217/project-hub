import type {
  Candidate,
  Correction,
  Decisions,
  Directory,
  Report,
  Role,
} from "../contracts/discovery";
import type { Location } from "../contracts/locations";
import { locationKeys } from "./locations";
import { foldPath } from "./paths";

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
  const path = (l: Location) => foldPath(l.path, l.platform);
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

// Excluding a branch masks any earlier corrections. Restore reveals them again.
type Draft = { roles: Map<string, Role>; excluded: Set<string> };
export class FolderEdits {
  private current: Draft = { roles: new Map(), excluded: new Set() };
  private history: Draft[] = [];
  get overrides() {
    const out = new Map(this.current.roles);
    for (const id of this.current.excluded) out.set(id, "Ignore");
    return out;
  }
  resetOverrides(roles: Map<string, Role>) {
    const excluded = new Set<string>();
    for (const id of this.current.excluded)
      if (roles.get(id) === "Ignore") {
        excluded.add(id);
        const prior = this.current.roles.get(id);
        if (prior) roles.set(id, prior);
        else roles.delete(id);
      }
    this.current = { roles, excluded };
    this.history = [];
  }
  correct(rows: Directory[], operation: Correction, ids: string[]) {
    if (operation === "Undo") {
      if (ids.length || !this.history.length) return false;
      const previous = this.history.pop();
      if (!previous) return false;
      this.current = previous;
      return true;
    }
    const targets = new Set(ids);
    const known = new Set(rows.map((r) => r.location.id));
    if (!ids.length || targets.size !== ids.length || ids.some((id) => !known.has(id)))
      return false;
    const roles = new Map(this.current.roles),
      excluded = new Set(this.current.excluded);
    const beneath = new Set<string>();
    // Parents precede children. Process the entire selection in one pass.
    for (const row of rows) {
      const id = row.location.id;
      if (targets.has(id)) {
        switch (operation) {
          case "Exclude":
            excluded.add(id);
            break;
          case "Restore":
            if (!excluded.delete(id)) roles.set(id, "Auto");
            break;
          case "Children":
            roles.set(id, "Container");
            beneath.add(id);
            break;
          case "Contents":
            roles.set(id, "Project");
            beneath.add(id);
            break;
          default:
            roles.set(id, operation);
        }
      } else if (row.parent && beneath.has(row.parent)) {
        beneath.add(id);
        if (row.state !== "Ignored" && !excluded.has(id)) {
          roles.set(id, operation === "Children" && targets.has(row.parent) ? "Project" : "Auto");
        }
      }
    }
    this.history.push(this.current);
    if (this.history.length > 100) this.history.shift();
    this.current = { roles, excluded };
    return true;
  }
}

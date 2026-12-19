import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { itemKeys } from "./keys";
import { workspace } from "./work";

/** Issues and subtasks that are not Done and not dismissed ideas (ADR 0031 sidebar). */
export function openWork(p: Project) {
  let n = 0;
  for (const item of workspace(p).items.values())
    if (
      (item.kind === "Issue" || item.kind === "Subtask") &&
      item.suggestion !== "dismissed" &&
      item.stage !== "Done"
    )
      n++;
  return n;
}

export type SidebarGroup = {
  status: string;
  projects: { project: Project; open: number }[];
};
/** Projects grouped by status in the owner's status order, then by title. */
export function sidebarGroups(projects: Project[], statuses: string[]): SidebarGroup[] {
  const order = new Map(statuses.map((s, i) => [s, i]));
  const groups = new Map<string, SidebarGroup>();
  for (const project of projects) {
    const group = groups.get(project.status) ?? { status: project.status, projects: [] };
    group.projects.push({ project, open: openWork(project) });
    groups.set(project.status, group);
  }
  for (const g of groups.values())
    g.projects.sort((a, b) => a.project.title.localeCompare(b.project.title));
  return [...groups.values()].sort(
    (a, b) =>
      (order.get(a.status) ?? statuses.length) - (order.get(b.status) ?? statuses.length) ||
      a.status.localeCompare(b.status),
  );
}

export type PaletteHit =
  | { kind: "project"; project: Project }
  | { kind: "item"; project: Project; item: Item; key: string };

const words = (value: string) => value.toLowerCase().split(/\s+/).filter(Boolean);

/**
 * Projects and work items for the command palette (ADR 0031). An exact item key wins,
 * then projects by title or key, then items whose title holds every word.
 */
export function paletteSearch(projects: Project[], query: string, limit = 8): PaletteHit[] {
  const terms = words(query);
  if (!terms.length) return [];
  const exact: PaletteHit[] = [];
  const named: PaletteHit[] = [];
  const titled: PaletteHit[] = [];
  const upper = query.trim().toUpperCase();
  for (const project of projects) {
    const hay = `${project.title} ${project.key ?? ""}`.toLowerCase();
    if (terms.every((t) => hay.includes(t))) named.push({ kind: "project", project });
    const keys = itemKeys(project);
    for (const item of workspace(project).items.values()) {
      if (item.suggestion === "dismissed") continue;
      const key = keys.get(item.id) ?? item.id.slice(0, 8);
      const hit = { kind: "item" as const, project, item, key };
      if (key.toUpperCase() === upper) exact.push(hit);
      else if (terms.every((t) => item.title.toLowerCase().includes(t))) titled.push(hit);
    }
  }
  return [...exact, ...named, ...titled].slice(0, limit);
}

import { type Project, type Snapshot, snapshot } from "../contracts";
export interface Catalog {
  all(): unknown[];
}
export function list(catalog: Catalog): Snapshot {
  return snapshot.parse({ version: 1, projects: catalog.all() });
}
export function filterProjects(projects: Project[], status: string, query: string) {
  const term = query.trim().toLowerCase();
  return projects.filter(
    (p) =>
      (status === "All" || p.status === status) &&
      [p.title, p.brief, p.category].some((field) => field.toLowerCase().includes(term)),
  );
}
export interface Inference {
  complete(prompt: string): Promise<string>;
}

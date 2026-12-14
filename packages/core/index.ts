import { type Change, type Project, project, type Snapshot, snapshot } from "../contracts";
export interface Catalog {
  all(): unknown[];
}
export function list(catalog: Catalog): Snapshot {
  return snapshot.parse({ version: 2, projects: catalog.all() });
}
export function filterProjects(projects: Project[], status: string, query: string) {
  const term = query.trim().toLowerCase();
  return projects.filter(
    (p) =>
      (status === "All" || p.status === status) &&
      [p.title, p.brief, p.nextAction, ...p.categories, ...p.tags].some((field) =>
        field.toLowerCase().includes(term),
      ),
  );
}
export interface Inference {
  complete(prompt: string): Promise<string>;
}
export class Conflict extends Error {
  constructor() {
    super("Conflict");
  }
}
export function applyChange(
  existing: Project | undefined,
  command: Change,
  newId: string,
  at: string,
): Project {
  if (existing?.id !== command.id || (existing?.revision ?? 0) !== command.expectedRevision)
    throw new Conflict();
  const revision = command.expectedRevision + 1;
  const before = existing ? details(existing) : null;
  const item = { revision, at, actor: "Owner", before, after: command.fields };
  return project.parse({
    ...command.fields,
    id: existing?.id ?? newId,
    revision,
    history: [...(existing?.history ?? []), item],
  });
}
export function details({ id: _id, revision: _rev, history: _history, ...data }: Project) {
  return data;
}

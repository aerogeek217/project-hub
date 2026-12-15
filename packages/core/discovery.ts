import { change, type Project, project } from "../contracts";
import {
  type Remote,
  remote,
  type Selection,
  type Signal,
  selection,
} from "../contracts/discovery";
import type { Location } from "../contracts/locations";
import { applyChange, Conflict, details } from "./index";
import { applyLocation } from "./locations";

// Tiny offline nearest-neighbour model. Input vocabulary is only known marker types.
const examples: [string, Signal[]][] = [
  ["Software", ["JavaScript", "Git"]],
  ["Software", ["Python"]],
  ["Software", ["Rust"]],
  ["Software", ["C#"]],
  ["Electronics", ["KiCad"]],
  ["Electronics", ["PCB", "Arduino"]],
  ["Electronics", ["Arduino", "Git"]],
  ["Electronics", ["PCB", "CAD"]],
  ["Design", ["CAD", "3D"]],
  ["Design", ["CAD"]],
  ["Photography", ["Photos"]],
];
export function classify(signals: Signal[]) {
  let best = 0,
    category = "General";
  for (const [label, markers] of examples) {
    const score = markers.filter((m) => signals.includes(m)).length / Math.sqrt(markers.length);
    if (score > best) {
      best = score;
      category = label;
    }
  }
  return category;
}
export function imported(location: Location, input: Selection, at: string) {
  const { title, category, cover, status, priority, tags, categories } = selection.parse(input);
  const initial = applyChange(
    undefined,
    change.parse({
      version: 2,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      fields: {
        title,
        status,
        priority,
        tags,
        categories: categories ?? (category ? [category] : []),
        cover: cover?.digest,
      },
    }),
    crypto.randomUUID(),
    at,
  );
  const linked = applyLocation(
    initial,
    { action: "attach", kind: location.kind, projectId: initial.id, expectedRevision: 1 },
    location,
    at,
  );
  return { initial, linked };
}
export function recordRemote(
  current: Project | undefined,
  revision: number,
  value: Remote | null,
  at: string,
) {
  if (!current || current.revision !== revision) throw new Conflict();
  const data = details(current);
  return project.parse({
    ...current,
    revision: revision + 1,
    history: [
      ...current.history,
      {
        actor: "Owner",
        before: data,
        after: data,
        revision: revision + 1,
        at,
        github: remote.nullable().parse(value),
      },
    ],
  });
}
export function cached(project: Project) {
  return project.history
    .slice()
    .reverse()
    .find((e) => e.github !== undefined)?.github;
}

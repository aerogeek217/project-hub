import type { Fields, Project } from "../contracts";
import {
  definitions,
  type Group,
  keys,
  type Preferences,
  preferences,
} from "../contracts/preferences";
import type { Item } from "../contracts/work";
import { Conflict } from "./index";
export function withLabels(p: Preferences, projects: Project[]) {
  const next = { ...p };
  for (const key of ["categories", "tags"] as const) {
    const remaining = new Set(projects.flatMap((item) => item[key]));
    for (const row of p[key]) remaining.delete(row.id);
    next[key] = [...p[key], ...definitions([...remaining])];
  }
  return next;
}
export function references(projects: Project[]) {
  const used = new Map<Group, Set<string>>();
  for (const key of keys) used.set(key, new Set());
  function record(f: Fields) {
    used.get("statuses")?.add(f.status);
    used.get("priorities")?.add(f.priority);
    for (const k of ["categories", "tags"] as const) for (const id of f[k]) used.get(k)?.add(id);
  }
  for (const p of projects) {
    record(p);
    for (const e of p.history) {
      record(e.after);
      if (e.work && "item" in e.work) {
        const i = e.work.item;
        used.get("kinds")?.add(i.kindId ?? i.kind);
        used.get("stages")?.add(i.stageId ?? i.stage);
        used.get("lanes")?.add(i.lane);
        if (i.priority) used.get("priorities")?.add(i.priority);
      }
    }
  }
  return used;
}
export function configure(current: Preferences, input: unknown, projects: Project[]) {
  const next = preferences.parse(input);
  if (current.revision !== next.revision) throw new Conflict();
  const used = references(projects);
  for (const key of keys) {
    const existing = new Map(next[key].map((r) => [r.id, r]));
    for (const r of current[key]) {
      const row = existing.get(r.id);
      if (row ? r.semantic !== row.semantic : used.get(key)?.has(r.id))
        throw Error("Protected definition");
    }
  }
  return { ...next, revision: next.revision + 1 };
}
export function checkFields(p: Preferences, fields: Fields) {
  if (
    !p.statuses.some((r) => r.id === fields.status) ||
    !p.priorities.some((r) => r.id === fields.priority)
  )
    throw new Conflict();
  for (const key of ["categories", "tags"] as const)
    for (const id of fields[key])
      if (p[key].some((r) => r.id !== id && r.name === id)) throw new Conflict();
}
export function checkItem(p: Preferences, i: Omit<Item, "lease" | "revision" | "id">) {
  if (
    !p.stages.some((r) => r.id === (i.stageId ?? i.stage) && r.semantic === i.stage) ||
    !p.kinds.some((r) => r.id === (i.kindId ?? i.kind) && r.semantic === i.kind) ||
    !p.lanes.some((r) => r.id === i.lane) ||
    (i.priority && !p.priorities.some((r) => r.id === i.priority))
  )
    throw new Conflict();
}
export function stageFields(p: Preferences, id: string) {
  const stage = p.stages.find((r) => r.id === id)?.semantic as Item["stage"];
  return { stage, stageId: id === stage ? undefined : id };
}

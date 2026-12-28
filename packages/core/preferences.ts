import type { Fields, Project } from "../contracts";
import {
  definitions,
  type Group,
  keys,
  type Preferences,
  preferences,
} from "../contracts/preferences";
import type { Item } from "../contracts/work";
import { applyChange, Conflict, details } from "./index";
import { levelWords, sameSetting } from "./levels";
import { newClash } from "./listNames";
import { namedTypes } from "./typeName";
import { applyWork, refused, workspace } from "./work";
export function withLabels(p: Preferences, projects: Project[]) {
  const next = { ...p, kinds: namedTypes(p.kinds) };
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
      // Activity still names what an answer did that the owner took back (B166).
      const work = e.work ?? e.undone?.work;
      if (work && "item" in work) {
        const i = work.item;
        used.get("kinds")?.add(i.kindId ?? i.kind);
        used.get("stages")?.add(i.stageId ?? i.stage);
        used.get("lanes")?.add(i.lane);
        if (i.priority) used.get("priorities")?.add(i.priority);
      }
    }
  }
  return used;
}
/**
 * How much the owner checks by default, after a write to the definitions (B63).
 * Only the owner changes it. What an agent leaves out stays as it was, as leaving
 * it out would otherwise clear it. The owner leaving it out does clear it.
 */
function reviewAfter(
  was: Preferences["review"],
  given: Preferences["review"],
  agent: string | undefined,
) {
  if (sameSetting(was, given) || (agent !== undefined && given === undefined)) return was;
  if (agent !== undefined) throw refused("forbidden", levelWords.set);
  return given;
}
/**
 * The owner's lists decide what work comes first, what is finished and which projects rest, so an
 * agent adds categories and tags and changes nothing else (B154).
 */
function onlyAdds(current: Preferences, next: Omit<Preferences, "review">) {
  // Both come out of the same schema, which puts the fields in one order.
  const { review: _review, ...was } = preferences.parse(current);
  const kept = { ...next };
  for (const key of ["categories", "tags"] as const)
    kept[key] = next[key].slice(0, was[key].length);
  return JSON.stringify(kept) === JSON.stringify(was);
}
/** `agent` names the agent that writes, or is undefined for the owner, and every caller says which. */
export function configure(
  current: Preferences,
  input: unknown,
  projects: Project[],
  write: (p: Project) => void,
  agent: string | undefined,
): Preferences {
  const { review: given, ...next } = preferences.parse(input);
  if (current.revision !== next.revision) throw new Conflict();
  const review = reviewAfter(current.review, given, agent);
  if (agent !== undefined && !onlyAdds(current, next)) throw refused("forbidden", levelWords.lists);
  const taken = newClash(current, next);
  if (taken) throw refused("invalid", taken);
  const used = references(projects);
  const start = current.retired.length;
  if (JSON.stringify(next.retired.slice(0, start)) !== JSON.stringify(current.retired))
    throw new Conflict();
  const removals = next.retired.slice(start);
  const statuses = new Map<string, string>(),
    priorities = new Map<string, string>();
  for (const { group, id, name, replacement } of removals) {
    if (
      !current[group].some((r) => r.id === id && r.name === name) ||
      !next[group].some((r) => r.id === replacement)
    )
      throw new Conflict();
    (group === "statuses" ? statuses : priorities).set(id, replacement);
  }
  for (const key of keys) {
    const existing = new Map(next[key].map((r) => [r.id, r]));
    for (const r of current[key]) {
      const row = existing.get(r.id);
      if (key === "statuses" || key === "priorities") {
        if (!row && !(key === "statuses" ? statuses : priorities).has(r.id)) throw new Conflict();
        continue;
      }
      if (row ? r.semantic !== row.semantic : used.get(key)?.has(r.id))
        throw Error("Protected definition");
    }
  }
  if (removals.length)
    for (const p of projects)
      replaced(p, statuses, priorities, write, () => {
        throw new Conflict();
      });
  return { ...next, ...(review ? { review } : {}), revision: next.revision + 1 };
}
/** Gives a project and its issues the statuses and priorities that took the place of others. */
function replaced(
  p: Project,
  statuses: ReadonlyMap<string, string>,
  priorities: ReadonlyMap<string, string>,
  write: (p: Project) => void,
  /** An issue that somebody works on can't be changed under them. */
  busy: () => void,
) {
  const now = new Date();
  const status = statuses.get(p.status),
    priority = priorities.get(p.priority);
  if (status || priority) {
    p = applyChange(
      p,
      {
        version: 2,
        id: p.id,
        requestId: crypto.randomUUID(),
        expectedRevision: p.revision,
        fields: { ...details(p), status: status ?? p.status, priority: priority ?? p.priority },
      },
      p.id,
      now.toISOString(),
    );
    write(p);
  }
  if (priorities.size)
    for (const item of workspace(p).items.values()) {
      if (!item.priority) continue;
      const to = priorities.get(item.priority);
      if (!to) continue;
      const { id, lease, revision, ...fields } = item;
      if (lease && Date.parse(lease.until) > now.getTime()) {
        busy();
        continue;
      }
      p = applyWork(
        p,
        {
          projectId: p.id,
          requestId: crypto.randomUUID(),
          expectedRevision: p.revision,
          action: { type: "edit", id, fields: { ...fields, priority: to } },
        },
        "owner",
        now,
      );
      write(p);
    }
}
/**
 * The same for a project that was on another computer while the owner replaced one here, or here
 * while they did that on another (B106). What somebody works on is left for the next time.
 */
export function refit(current: Preferences, p: Project, write: (p: Project) => void) {
  const now = (group: "statuses" | "priorities") => {
    const next = new Map(
      current.retired.filter((r) => r.group === group).map((r) => [r.id, r.replacement]),
    );
    // One that took another's place can have been replaced since.
    const last = (id: string) => {
      let to = next.get(id);
      for (let step = 0; step < next.size && to !== undefined && next.has(to); step++)
        to = next.get(to);
      return to;
    };
    const live = new Set(current[group].map((r) => r.id));
    return new Map(
      [...next.keys()].flatMap((id) => {
        const to = last(id);
        return to !== undefined && live.has(to) ? [[id, to] as const] : [];
      }),
    );
  };
  replaced(p, now("statuses"), now("priorities"), write, () => {});
}
/**
 * The owner's lists as another computer has them, with those of this one that somebody still needs
 * (B106). `theirs` decide on names, order and what replaced what. So nothing that is in use loses
 * its name, and one that `theirs` replaced goes the same way here (`refit`).
 */
export function joinLists(
  theirs: Preferences,
  ours: Preferences,
  needs: (group: Group, id: string) => boolean,
): Preferences {
  const next = { ...theirs, retired: [...theirs.retired] };
  for (const group of keys) {
    const gone = new Set(theirs.retired.filter((r) => r.group === group).map((r) => r.id));
    const rows = [...theirs[group]];
    const ids = new Set(rows.map((r) => r.id));
    const same = (name: string) =>
      group === "tags" || group === "categories" ? name : name.toLowerCase();
    const names = new Set(rows.flatMap((r) => [same(r.id), same(r.name)]));
    for (const row of ours[group]) {
      if (ids.has(row.id) || gone.has(row.id) || !needs(group, row.id)) continue;
      let name = row.name;
      for (let n = 2; names.has(same(name)); n++) name = `${row.name.slice(0, 74)} ${n}`;
      rows.push({ ...row, name });
      ids.add(row.id);
      names.add(same(name)).add(same(row.id));
    }
    next[group] = rows;
    for (const one of ours.retired)
      if (one.group === group && !ids.has(one.id) && !gone.has(one.id)) next.retired.push(one);
  }
  return preferences.parse(next);
}
/** Whether two are the same to the owner. The number only says how often one computer changed them. */
export const sameLists = (a: Preferences, b: Preferences) =>
  JSON.stringify(preferences.parse({ ...a, revision: 0 })) ===
  JSON.stringify(preferences.parse({ ...b, revision: 0 }));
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
export function checkItem(
  p: Preferences,
  i: Pick<Item, "stage" | "stageId" | "kind" | "kindId" | "lane" | "priority">,
) {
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

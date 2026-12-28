import type { Fields, Project } from "../contracts";
import {
  type Definition,
  definitions,
  type Group,
  keys,
  type Preferences,
  preferences,
} from "../contracts/preferences";
import type { Item } from "../contracts/work";
import { applyChange, Conflict, details } from "./index";
import { levelWords, sameSetting, stricter } from "./levels";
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
    const ids = new Set(theirs[group].map((r) => r.id));
    const rows = ours[group].filter(
      ({ id }) => !ids.has(id) && !gone.has(id) && needs(group, id) && ids.add(id),
    );
    next[group] = named(group, [...theirs[group], ...rows], theirs[group]);
    for (const one of ours.retired)
      if (one.group === group && !ids.has(one.id) && !gone.has(one.id)) next.retired.push(one);
  }
  return preferences.parse(next);
}
/** Rows that got the same name on two computers get different ones again. Those of `first` keep it. */
function named(group: Group, rows: readonly Definition[], first: readonly Definition[]) {
  const isLabel = group === "tags" || group === "categories";
  const same = (name: string) => (isLabel ? name : name.toLowerCase());
  const had = new Map(first.map(({ id, name }) => [id, name]));
  // A project has a label by its first name, so one with that name can't make way for another.
  const rank = ({ id, name }: Definition) =>
    isLabel && id === name ? 0 : had.get(id) === name ? 1 : 2;
  const ids = new Set(isLabel ? rows.map(({ id }) => id) : []);
  const names = new Set<string>();
  const next = new Map<string, Definition>();
  for (const row of [...rows].sort((a, b) => rank(a) - rank(b))) {
    let { name } = row;
    const isTaken = () => names.has(same(name)) || (name !== row.id && ids.has(name));
    for (let n = 2; isTaken(); n++) name = `${row.name.slice(0, 74)} ${n}`;
    names.add(same(name));
    next.set(row.id, { ...row, name });
  }
  return rows.flatMap(({ id }) => next.get(id) ?? []);
}

/** What only one of the two changed is as it is there. What both changed is as it is here. */
const either = <T>(before: T, theirs: T, ours: T): T =>
  JSON.stringify(ours) === JSON.stringify(before) ? theirs : ours;
const byId = <T extends { id: string }>(rows: readonly T[]) => new Map(rows.map((r) => [r.id, r]));
/**
 * The owner's lists once they were changed on two computers (B106). `before` is what both had last.
 * Each new row, name, color, order and default counts, and so does each row that went, on whichever
 * of the two it was. Where both changed the very same thing, this one is the last to say so. Of two
 * levels the stricter one counts, so nothing gets by the owner. What a project here still needs is
 * for `joinLists`.
 */
export function bothLists(
  before: Preferences,
  theirs: Preferences,
  ours: Preferences,
): Preferences {
  const next: Preferences = { ...theirs, retired: [] };
  const stage = either(before.defaultStage, theirs.defaultStage, ours.defaultStage);
  for (const group of keys) {
    const [was, there, here] = [byId(before[group]), byId(theirs[group]), byId(ours[group])];
    const gone = replacedIn(group, theirs, ours);
    // A project status or a priority only goes when another one takes its place.
    const isReplaced = group === "statuses" || group === "priorities";
    const rows = inOrder([...was.keys()], [...there.keys()], [...here.keys()]).flatMap((id) => {
      const [a, b, c] = [was.get(id), there.get(id), here.get(id)];
      const row = b && c ? (a ? bothRows(a, b, c) : c) : (b ?? c);
      if (!row || gone.has(id)) return [];
      // One that was taken out on one of them stays where the other one changed or chose it since.
      const isChanged = !a || JSON.stringify(a) !== JSON.stringify(row);
      const isChosen = group === "stages" && id === stage;
      return (b && c) || isReplaced || isChanged || isChosen ? [row] : [];
    });
    next[group] = named(group, rows, theirs[group]);
    next.retired.push(...gone.values());
  }
  const now = (group: Group, key: "defaultStatus" | "defaultPriority") =>
    lastOf(replacedIn(group, theirs, ours), either<string>(before[key], theirs[key], ours[key]));
  const { review: _, ...rest } = next;
  const review = bothLevels(before.review, theirs.review, ours.review);
  return preferences.parse({
    ...{ ...rest, defaultStage: stage, defaultStatus: now("statuses", "defaultStatus") },
    ...{ defaultPriority: now("priorities", "defaultPriority"), ...(review ? { review } : {}) },
  });
}
/** One row that both have, with what each of them changed of it. */
function bothRows(was: Definition, theirs: Definition, ours: Definition): Definition {
  const of = <K extends keyof Definition>(key: K) => either(was[key], theirs[key], ours[key]);
  const [semantic, completed, resting] = [theirs.semantic, of("completed"), of("resting")];
  return {
    ...{ id: theirs.id, name: of("name"), color: of("color") },
    ...(semantic === undefined ? {} : { semantic }),
    ...(completed === undefined ? {} : { completed }),
    ...(resting === undefined ? {} : { resting }),
  };
}
/** What went on either of the two and what took its place, so that each leads to one that is there. */
function replacedIn(group: Group, theirs: Preferences, ours: Preferences) {
  const gone = byId(theirs.retired.filter((one) => one.group === group));
  // Two that were put in place of each other would both be gone, so then theirs counts.
  for (const one of ours.retired)
    if (one.group === group && !gone.has(one.id) && lastOf(gone, one.replacement) !== one.id)
      gone.set(one.id, one);
  return gone;
}
function lastOf(gone: ReadonlyMap<string, { replacement: string }>, id: string): string {
  let at = id;
  for (let step = 0; step <= gone.size; step++) at = gone.get(at)?.replacement ?? at;
  return at;
}
/** The order of the one that moved something. What only the other one has comes after the same row. */
function inOrder(was: readonly string[], theirs: readonly string[], ours: readonly string[]) {
  const [there, here] = [new Set(theirs), new Set(ours)];
  const both = (ids: readonly string[]) => ids.filter((id) => there.has(id) && here.has(id));
  const isMoved = both(ours).join() !== both(was).join();
  const [first, second] = isMoved ? [ours, theirs] : [theirs, ours];
  const [all, has] = [[...first], new Set(first)];
  for (const [i, id] of second.entries())
    if (!has.has(id)) {
      all.splice(all.indexOf(second[i - 1] ?? "") + 1, 0, id);
      has.add(id);
    }
  return all;
}
/** The owner's level for all projects without one of their own, where Checkpoints is the usual one. */
function bothLevels(
  before: Preferences["review"],
  theirs: Preferences["review"],
  ours: Preferences["review"],
): Preferences["review"] {
  if (sameSetting(before, ours)) return theirs;
  if (sameSetting(before, theirs) || sameSetting(theirs, ours)) return ours;
  const usual: NonNullable<Preferences["review"]> = { level: "checkpoints" };
  const [there, here] = [theirs ?? usual, ours ?? usual];
  if (there.level !== here.level)
    return stricter(there.level, here.level) === here.level ? here : there;
  // Only where both let an agent close work does one of them go on doing that.
  return there.coordinator && here.coordinator ? here : { level: here.level };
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

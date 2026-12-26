import { z } from "zod";
import { kinds, lanes, reviewSetting, stages } from "./work";

export const statuses = ["Active", "Planned", "Paused", "Completed"] as const;
export const priorities = ["High", "Normal", "Low"] as const;
export const groups = {
  statuses: "Project statuses",
  priorities: "Priorities",
  categories: "Categories",
  tags: "Tags",
  kinds: "Issue types",
  stages: "Issue statuses",
  lanes: "Roadmap columns",
};
export type Group = keyof typeof groups;
export const keys = Object.keys(groups) as Group[];
export const label = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^,\r\n]+$/);
export const labels = label
  .array()
  .max(32)
  .refine((xs) => new Set(xs.map((x) => x.toLowerCase())).size === xs.length);
export const statusKey = z.union([z.enum(statuses), z.uuid()]);
export const priorityKey = z.union([z.enum(priorities), z.uuid()]);
const definition = z.strictObject({
  id: label,
  name: label,
  color: z.string().regex(/^#[a-fA-F0-9]{6}$/),
  semantic: label.optional(),
  completed: z.boolean().optional(),
  /** Hub offers agents nothing from projects with this status (B154). See `leftAlone`. */
  resting: z.boolean().optional(),
});
export type Definition = z.infer<typeof definition>;
const collection = definition.array().max(5000);
const fixed = { statuses, priorities, kinds, stages, lanes };
export const preferences = z
  .strictObject({
    revision: z.int().nonnegative(),
    retired: z
      .strictObject({
        group: z.enum(["statuses", "priorities"]),
        id: label,
        name: label,
        replacement: label,
      })
      .array()
      .default([]),
    statuses: collection,
    priorities: collection,
    categories: collection,
    tags: collection,
    kinds: collection,
    stages: collection,
    lanes: collection,
    defaultStatus: statusKey,
    defaultStage: label,
    defaultPriority: priorityKey,
    /** How much the owner checks in a project without its own level. Absent means Checkpoints (B63). */
    review: reviewSetting.optional(),
  })
  .refine((p) => {
    for (const key of keys) {
      const rows = p[key];
      const aliases = new Set(rows.map((r) => r.id));
      const isLabel = key === "tags" || key === "categories";
      const names = new Set<string>(),
        ids = new Set<string>();
      const base: readonly string[] = key === "tags" || key === "categories" ? [] : fixed[key];
      for (const { name, id, semantic, completed: rowCompleted, resting } of rows) {
        if (
          names.has(isLabel ? name : name.toLowerCase()) ||
          ids.has(id) ||
          (key === "statuses" && name.toLowerCase() === "all")
        )
          return false;
        names.add(isLabel ? name : name.toLowerCase());
        ids.add(id);
        if (key !== "statuses" && (rowCompleted ?? resting) !== undefined) return false;
        if (key === "tags" || key === "categories") {
          if (semantic || (id !== name && aliases.has(name))) return false;
        } else {
          if (!base.includes(id) && !z.uuid().safeParse(id).success) return false;
          if (key === "stages" || key === "kinds") {
            if (
              !semantic ||
              !base.includes(semantic) ||
              (base.includes(id) ? semantic !== id : key === "kinds" && semantic !== "Issue")
            )
              return false;
          } else if (semantic) return false;
        }
      }
      if (key === "statuses" || key === "priorities") {
        const retired = p.retired.filter((r) => r.group === key).map((r) => r.id);
        if (new Set(retired).size !== retired.length || retired.some((id) => ids.has(id)))
          return false;
      } else if (!base.every((id) => ids.has(id))) return false;
    }
    return (
      p.statuses.some((r) => r.id === p.defaultStatus) &&
      p.priorities.some((r) => r.id === p.defaultPriority) &&
      p.stages.some((r) => r.id === p.defaultStage && r.semantic === "To do")
    );
  });
export type Preferences = z.infer<typeof preferences>;
/** What of a project's status says how Hub treats the project. */
export type ProjectStatus = Pick<Definition, "id" | "completed" | "resting"> &
  Partial<Pick<Definition, "name">>;
/**
 * Whether agents are offered nothing from projects with this status: one that counts as completed,
 * one the owner ticked for it, and Hub's own Paused for as long as the owner said nothing else.
 */
export const leftAlone = ({ id, completed, resting }: ProjectStatus) =>
  !!completed || (resting ?? id === "Paused");
const colors = ["#218467", "#4775af", "#bc7919", "#7862a9"];
/** What Hub calls a type, a status or a column of its own before the owner renames it. */
export const startName = (id: string) => (id === "Doing" ? "In progress" : id);
/** `map` is for Hub's own types and statuses of issues. */
export function definitions(names: readonly string[], map = false): Definition[] {
  return names.map((id, i) => ({
    id,
    name: map ? startName(id) : id,
    color: colors[i % 4] ?? "#218467",
    ...(map ? { semantic: id } : {}),
  }));
}
export function defaults(): Preferences {
  return {
    revision: 0,
    retired: [],
    statuses: definitions(statuses).map((r) => ({ ...r, completed: r.id === "Completed" })),
    priorities: definitions(priorities),
    categories: definitions(["Software", "Electronics", "Design", "Photography", "General"]),
    tags: [],
    kinds: definitions(kinds, true),
    stages: definitions(stages, true),
    lanes: definitions(lanes),
    defaultStage: "To do",
    defaultStatus: "Planned",
    defaultPriority: "Normal",
  };
}
export function display(rows: Definition[], id: string) {
  return rows.find((r) => r.id === id)?.name ?? id;
}
export function labelIds(rows: Definition[], text: string) {
  return text
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => rows.find((r) => r.name === x)?.id ?? x);
}

// Only schema 13 and pre-upgrade browser demos stored status aliases.
export function upgradePreferences(raw: unknown) {
  const old = z.object({ statuses: collection }).passthrough().parse(raw);
  return preferences.parse({
    ...old,
    statuses: old.statuses.map(({ semantic, ...r }) => ({
      ...r,
      completed: r.completed ?? semantic === "Completed",
    })),
  });
}
/**
 * Schema 46: the status that Hub started with as Doing is called In progress (B183). Its ID stays,
 * and so does a name that the owner gave it, or another status that has the new one. Called once for
 * each catalog, since the owner can call it Doing again after that.
 */
export function inProgress(p: Preferences): Preferences {
  const name = startName("Doing");
  if (p.stages.some((r) => r.name.toLowerCase() === name.toLowerCase())) return p;
  const named = (r: Definition) => r.id === "Doing" && r.name === "Doing";
  if (!p.stages.some(named)) return p;
  // Whoever read them before has to read them again to change them.
  const stages = p.stages.map((r) => (named(r) ? { ...r, name } : r));
  return { ...p, revision: p.revision + 1, stages };
}
export function historical(p: Preferences, group: "statuses" | "priorities", id: string) {
  return p.retired.find((r) => r.group === group && r.id === id)?.name ?? display(p[group], id);
}

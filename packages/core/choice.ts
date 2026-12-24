/**
 * The projects the owner chose in the top bar (W21): what a page then shows, and in words what
 * it leaves out. No project chosen means all of them.
 */
export type Choice = ReadonlySet<string>;
export type LeftOut = {
  /** Rows of projects that are not chosen. */
  others: number;
  /** Rows that belong to no project, such as a session nobody linked. */
  none: number;
};
export const nothingLeft: LeftOut = { others: 0, none: 0 };

/**
 * Splits rows by the choice. `idOf` names a row's project, if it has one, and `many` says for how
 * many things it stands.
 */
export function chosenOnly<T>(
  rows: readonly T[],
  choice: Choice,
  idOf: (row: T) => string | null | undefined,
  many: (row: T) => number = () => 1,
): { rows: T[]; left: LeftOut } {
  if (!choice.size) return { rows: [...rows], left: nothingLeft };
  const left = { others: 0, none: 0 };
  const kept = rows.filter((row) => {
    const id = idOf(row);
    if (id && choice.has(id)) return true;
    left[id ? "others" : "none"] += many(row);
    return false;
  });
  return { rows: kept, left };
}

/** "5 more in other projects and 2 without a project", or nothing when all of it shows. */
export function leftOutWords({ others, none }: LeftOut) {
  const elsewhere = others === 1 ? "another project" : "other projects";
  if (others && none) return `${others} more in ${elsewhere} and ${none} without a project`;
  if (others) return `${others} more in ${elsewhere}`;
  return none ? `${none} more without a project` : "";
}

/** What a page says instead when the choice leaves nothing out. */
export const nothingMore = "Nothing more in other projects";

/** Calm, and dark enough to stand out on white and on a chip. Never the only sign of a project. */
export const projectColors = [
  "#1B6B55",
  "#6B4FA0",
  "#2B5FA8",
  "#A04E1F",
  "#93386B",
  "#6E6A1E",
] as const;
/** A project's color, the same at every launch, since it follows from the ID alone. */
export function projectColor(id: string): (typeof projectColors)[number] {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619) >>> 0;
  return projectColors[(hash >>> 13) % projectColors.length] ?? projectColors[0];
}

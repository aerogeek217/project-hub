import type { Definition } from "../contracts/preferences";

/**
 * What the types of an issue are called (W21, B133). The stored type "Issue" reads "Task", since
 * everything in a project is an issue. What is stored and what agents send stays as it is, and so
 * does a name the owner gave.
 */
export const taskType = "Issue";
export function namedTypes(kinds: readonly Definition[]): Definition[] {
  const taken = kinds.some(({ name }) => name.toLowerCase() === "task");
  return kinds.map((kind) =>
    kind.id === taskType && kind.name === taskType && !taken ? { ...kind, name: "Task" } : kind,
  );
}
/** Whether a type is called something else than Hub calls it. */
export const ownName = ({ id, name }: Definition) =>
  name !== id && !(id === taskType && name === "Task");

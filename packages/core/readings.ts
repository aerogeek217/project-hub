import type { Project } from "../contracts";

/*
 * What is worked out of a project, and what an agent was told of it, is kept by its revision. Once
 * Hub finds that a project's saved state differs from its history (B160), the same revision can say
 * something else. So a project that is read again from then on counts as another reading of it.
 */
type History = Project["history"];
const readings = new Map<string, number>();
/** Which reading a history is, by its first entry, which every later version of it keeps. */
const byFirst = new WeakMap<History[number], number>();

/** Nothing that was read of this project until now counts for what is read from now on. */
export function readAnew(projectId: string) {
  readings.set(projectId, readingsOf(projectId) + 1);
}
const readingsOf = (projectId: string) => readings.get(projectId) ?? 0;
/** Says of a history that it was read just now. */
export function asRead(projectId: string, history: History) {
  const [first] = history;
  if (first && readings.has(projectId)) byFirst.set(first, readingsOf(projectId));
  return history;
}
export function readingOf({ history: [first] }: Project) {
  return (first && byFirst.get(first)) ?? 0;
}

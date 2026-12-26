import type { Project } from "../contracts";

/**
 * The project as it is now, when nobody touched what the owner decides about since the revision
 * they saw, or else nothing (B141). Agents write all the time, also while a question of Hub's own
 * is open, and what they write about issues changes nothing about a folder or a repository. The
 * title counts, since the question names it.
 */
export function untouched(
  now: Project | undefined,
  revision: number,
  what: "location" | "github",
): Project | undefined {
  if (!now || now.revision < revision) return undefined;
  const later = now.history.filter((e) => e.revision > revision);
  return later.some(
    (e) => e[what] !== undefined || e.computer === what || e.before?.title !== e.after.title,
  )
    ? undefined
    : now;
}

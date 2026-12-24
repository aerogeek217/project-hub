import type { Project } from "../contracts";
import { perProject } from "./tiers";
import { workspace } from "./work";
import { projectSessions } from "./workSession";

/**
 * What ends in a project by the clock alone, as times in milliseconds, the first first: its work
 * session and the claims agents hold (B141).
 */
const endsIn = perProject((p): readonly number[] =>
  [
    ...[...projectSessions(p).values()].flatMap(({ finished, end }) => (finished ? [] : end)),
    ...[...workspace(p).items.values()].flatMap(({ lease }) => lease?.until ?? []),
  ]
    .map((at) => Date.parse(at))
    .sort((a, b) => a - b),
);
/** The next of those in any project, after `now`. */
export function nextMoment(projects: readonly Project[], now: number): number | undefined {
  let next: number | undefined;
  for (const p of projects) {
    const at = endsIn(p).find((one) => one > now);
    if (at !== undefined && (next === undefined || at < next)) next = at;
  }
  return next;
}

/**
 * Keeps what is worked out for a project from who is there and what the clock ends, since every
 * page asks it again with each write in any project (B138, B141). `by` is all else that it goes by,
 * in words. A write makes a new project, so nothing here gets old.
 */
export function perMoment<T>() {
  const cache = new WeakMap<Project, { by: string; value: T }>();
  return (p: Project, now: number, by: string, compute: () => T): T => {
    const goesBy = `${endsIn(p).filter((at) => at <= now).length}/${by}`;
    const kept = cache.get(p);
    if (kept?.by === goesBy) return kept.value;
    const value = compute();
    cache.set(p, { by: goesBy, value });
    return value;
  };
}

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

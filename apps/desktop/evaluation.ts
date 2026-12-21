import { join } from "node:path";

/**
 * Where evaluation images live (ADR 0044, ADR 0045, B61): `_hub` beside the
 * context folder's default place, `~/Project Hub/_hub` or, for a named
 * profile, `~/Project Hub (<name>)/_hub`. `title` is the profile's title from
 * `profileTitle`. It does not follow a moved context folder, which the owner
 * can put anywhere, even inside a project.
 */
export function evaluationRoot(home: string, title: string) {
  return join(home, title, "_hub");
}

import type { PullChecks } from "../../packages/contracts/pulls";
import { checkWords } from "../../packages/core/pulls";

/** What a page says of a pull request's checks: the words, then each that didn't pass, and how. */
export function toldOf(checks: PullChecks | undefined) {
  const { text, failing } = checkWords(checks);
  const names = failing.map(({ name, how }) =>
    how === "failed" ? `“${name}”` : `“${name}” ${how}`,
  );
  return [text, names.join(", ")].filter(Boolean).join(": ");
}

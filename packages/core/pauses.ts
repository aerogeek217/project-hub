import { mostPauses, type Pause } from "../contracts/sync";

/*
 * Pause all agents, on all of the owner's computers (B106, ADR 0098). The owner can pause them on one
 * computer and let them go on at another while neither knows of the other. No clock says which of
 * the two they did last. So letting them go on ends only the pauses that this computer knew of, and
 * one that it didn't know of still counts.
 */
export const isPaused = (one: Pick<Pause, "on"> | undefined) => !!one?.on.length;
/** What counts once all of these came together. Those that were said last are kept the longest. */
export function together(...all: readonly (Partial<Pause> | undefined)[]): Pause {
  const each = (of: keyof Pause) =>
    [...new Set(all.flatMap((one) => one?.[of] ?? []).reverse())].reverse();
  const over = each("off");
  const on = each("on").filter((id) => !over.includes(id));
  return { on: on.slice(-mostPauses), off: over.slice(-200) };
}
/** Whether both say the same. */
export const samePause = (a: Pause, b: Pause) =>
  (["on", "off"] as const).every((of) => {
    const all = new Set(a[of]);
    return all.size === b[of].length && b[of].every((id) => all.has(id));
  });

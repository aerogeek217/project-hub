/*
 * How much of a host's memory something takes (B102, ADR 0094). A project's history and its messages
 * are in memory while somebody works with it, and Cloudflare ends the program at 128 MB. These are
 * estimates, and tests/server/full.test.ts compares them with what the program really holds.
 */
/**
 * About so many bytes a value from JSON has in memory. One letter outside Latin-1, such as an arrow,
 * makes the whole text twice as long there.
 */
export function weigh(value: unknown): number {
  if (typeof value === "string") return lettersOf(value) + 16;
  if (value === null || typeof value !== "object") return 4;
  const all = Object.values(value);
  return all.reduce((sum: number, one) => sum + 8 + weigh(one), 32);
}
/** The same of a text alone, without what comes with each. */
export const lettersOf = (text: string) => text.length * (/[\u0100-\uffff]/.test(text) ? 2 : 1);

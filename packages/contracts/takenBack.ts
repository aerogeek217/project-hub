/**
 * How an answer the owner took back is read as never given (B166, ADR 0082). Nothing in the log is
 * changed or deleted: an `undo` entry names the entries it takes back, and this puts what each of
 * those wrote aside. Every project goes through it wherever it is read or written, so whoever reads
 * the log goes by `work` alone and knows nothing of it. Only what tells the owner or an agent what
 * happened looks at `undone`.
 */
type Entry = {
  revision: number;
  work?: { type: string } | undefined;
  undone?: { work: { type: string }; by: number } | undefined;
};
const without = <T extends Entry, K extends keyof T>(entry: T, key: K) => {
  const { [key]: _gone, ...rest } = entry;
  return rest;
};
/**
 * Worked out anew from all entries each time, also for some that went through it before. So it says
 * the same of a history that was put together from parts, or cut off before the `undo`.
 */
export function standing<T extends Entry>(history: readonly T[]): T[] {
  const by = new Map<number, number>();
  for (const { work, revision } of history)
    if (work?.type === "undo" && "takes" in work)
      // One that names what comes later says nothing of it, or it would be gone as it is written.
      for (const one of work.takes as number[]) if (one < revision) by.set(one, revision);
  if (!by.size && !history.some((entry) => entry.undone)) return [...history];
  return history.map((entry) => {
    const taker = by.get(entry.revision);
    if (taker === entry.undone?.by) return entry;
    const work = entry.undone?.work ?? entry.work;
    const rest = without(without(entry, "undone"), "work" as keyof Omit<T, "undone">);
    if (!work) return entry;
    return (
      taker === undefined ? { ...rest, work } : { ...rest, undone: { work, by: taker } }
    ) as T;
  });
}

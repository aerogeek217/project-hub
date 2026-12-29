/*
 * All that the server needs of whoever hosts it (B102, ADR 0094): a place for a few SQLite tables,
 * and that several statements count together or not at all. There are two parts that give this, and
 * each is the only file that knows its host: cloudflare.ts and node.ts. `pnpm build` refuses a
 * server in which any other file reaches for one of them.
 */
export type Value = string | number | null | Uint8Array;
export type Row = Record<string, Value>;
export interface Storage {
  /** Runs one statement to its end and gives its rows. */
  run(sql: string, ...values: Value[]): Row[];
  /** What it writes is there as a whole, or not at all when it throws. Never one inside another. */
  once<T>(write: () => T): T;
  /**
   * Takes everything out, so that no byte of it stays where this keeps it. Tables that are dropped
   * leave their text behind. It can be used again at once. Not within `once`.
   */
  empties(): void;
  /** The rows it read and wrote so far, by the host's count, with those in an index. */
  readonly used: { read: number; written: number };
  /** How many bytes it has, with what was written and isn't stored for good yet. */
  readonly size: number;
}

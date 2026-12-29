import { rows as full } from "./limits";
import { Damaged, jsonOf, sealOf } from "./log";
import type { Storage } from "./storage";

/*
 * A list that only gets longer, with many lines to a row (B102, ADR 0094). A host counts the rows
 * that are read and not their bytes, and what is said in a project is read as a whole each time the
 * host starts it anew. Each row has a hash, and one that isn't as written is never used.
 */
export class Pack {
  readonly #at: Storage;
  readonly #name: "messages" | "readers";
  /** Its table, which begins with something else while the copy it belongs to isn't complete. */
  readonly #table: string;
  /** The hash of the last row, once this one has read or written it. */
  #last: string | undefined;
  constructor(at: Storage, name: "messages" | "readers", beside = "") {
    this.#at = at;
    this.#name = name;
    this.#table = beside + name;
  }
  make() {
    this.#at.run(
      `CREATE TABLE ${this.#table}(n INTEGER PRIMARY KEY,lines TEXT NOT NULL,seal TEXT NOT NULL) STRICT`,
    );
  }
  /** In how many rows it is, which is what reading all of it takes. */
  size(): number {
    const [last] = this.#at.run(`SELECT MAX(n) AS n FROM ${this.#table}`);
    return Number(last?.n ?? 0);
  }
  /** What was read may not be what is there, after a write that failed. */
  forget() {
    this.#last = undefined;
  }
  /** One row, as text, once it's what was written. */
  #text(n: number, last: boolean): string {
    const [row] = this.#at.run(`SELECT lines,seal FROM ${this.#table} WHERE n=?`, n);
    const lines = String(row?.lines);
    if (!row || sealOf(`${this.#name} ${n}`, lines) !== row.seal)
      throw new Damaged("What was said isn't what was written");
    if (last) this.#last = String(row.seal);
    return lines;
  }
  row(n: number, last = false): unknown[] {
    const lines = jsonOf(this.#text(n, last));
    if (!Array.isArray(lines)) throw new Damaged("What was said can't be read");
    return lines;
  }
  /** Every line and the row it's in, from that row on. It has one row at a time in memory. */
  *all(first = 1): Generator<{ line: unknown; n: number }> {
    const last = this.size();
    for (let n = first; n <= last; n++)
      for (const line of this.row(n, n === last)) yield { line, n };
  }
  /** Writes lines behind the others, and gives the row of each. */
  add(lines: readonly unknown[]): number[] {
    const last = this.size();
    let n = last || 1;
    const seen = this.#last;
    let text = last ? this.#text(last, true).slice(0, -1) : "";
    // Whoever writes decided by what it read, so nobody else may have written since.
    if (seen !== undefined && this.#last !== seen) throw Error("Somebody else wrote to this list");
    // No text has a line break as it is, since JSON writes that in another way.
    let count = text ? text.split("\n").length : 0;
    const put = () => {
      const all = `${text}]`;
      this.#last = sealOf(`${this.#name} ${n}`, all);
      this.#at.run(
        `INSERT INTO ${this.#table} VALUES(?,?,?) ON CONFLICT DO UPDATE SET lines=excluded.lines,seal=excluded.seal`,
        ...[n, all, this.#last],
      );
    };
    const { entries, bytes } = full.talk;
    const at: number[] = [];
    for (const [i, line] of lines.entries()) {
      if (count >= entries || Buffer.byteLength(text) >= bytes) {
        if (i) put();
        n++;
        text = "";
        count = 0;
      }
      text += `${count ? ",\n" : "["}${JSON.stringify(line)}`;
      count++;
      at.push(n);
    }
    if (lines.length) put();
    return at;
  }
  /** Puts these in place of all that is there. */
  again(lines: readonly unknown[]) {
    this.#at.run(`DELETE FROM ${this.#table}`);
    this.#last = undefined;
    this.add(lines);
  }
}

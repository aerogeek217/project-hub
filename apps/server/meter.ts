import { WorkError } from "../../packages/core/work";
import { type Cost, changes } from "./limits";
import type { Row, Storage, Value } from "./storage";

/*
 * What one call to a project takes from the host, while it runs (B102, ADR 0094). A key pays for a
 * call before it runs. One that turns out to take more stops before that, says how much it needs, and
 * is run again once that is paid. So a call never stops after its first write: whatever it can
 * change has to be paid for by then. What a computer asks for has no limit here.
 */
export type Paid = Omit<Cost, "requests">;
/** What a try takes besides what it asks for by name. */
const besides = 60;
/** A call needs more than was paid for it. Nothing is written, and what was read stays in memory. */
export class Dearer extends Error {
  readonly needs: Paid;
  constructor(needs: Paid) {
    super("This takes more than was paid for");
    this.needs = needs;
  }
}
/** The project has all that it can have. */
export class Full extends WorkError {
  constructor(why: string) {
    super("limited", undefined, undefined, undefined, why);
  }
}
type Call = {
  /** Without it there is no limit. */
  paid?: Paid | undefined;
  /** So many rows it can change. */
  changes?: number;
  /**
   * So large the database can be, and so much of the memory the project can take, and what is said to
   * whoever would write more.
   */
  most?: { bytes: number; memory: number; why: string };
};

export class Meter implements Storage {
  readonly #at: Storage;
  /** What the project takes of the memory now. */
  readonly #weighs: () => number;
  /** How many of the bytes aren't the project's, but of a copy that takes its place later. */
  readonly #besides: () => number;
  #call: Call = {};
  #read = 0;
  #wrote = false;
  #dearer: Dearer | undefined;
  constructor(at: Storage, weighs = () => 0, besides = () => 0) {
    this.#at = at;
    this.#weighs = weighs;
    this.#besides = besides;
  }
  get used() {
    return this.#at.used;
  }
  get size() {
    return this.#at.size;
  }
  once<T>(write: () => T): T {
    return this.#at.once(write);
  }
  empties() {
    this.writes();
    this.#at.empties();
  }
  run(sql: string, ...values: Value[]): Row[] {
    if (!/^\s*SELECT\b/i.test(sql)) this.writes();
    const before = this.#at.used.read;
    const all = this.#at.run(sql, ...values);
    this.#read += this.#at.used.read - before;
    const { paid } = this.#call;
    if (paid && this.#read > paid.read) {
      const read = Math.max(paid.read * 4, 2 * this.#read + besides);
      this.#ask({ ...paid, read });
    }
    return all;
  }
  /** Runs one call. When that takes more than was paid for, it gives what another try needs. */
  call<T>(call: Call, run: () => T): T | { needs: Paid } {
    this.#call = call;
    this.#read = 0;
    this.#wrote = false;
    this.#dearer = undefined;
    try {
      const done = run();
      // Whatever a rule made of it, nothing counts that came after it.
      return this.#dearer ? { needs: (this.#dearer as Dearer).needs } : done;
    } catch (error) {
      if (this.#dearer) return { needs: (this.#dearer as Dearer).needs };
      throw error;
    } finally {
      this.#call = {};
      this.#dearer = undefined;
    }
  }
  /** Stops the call here, and at whatever it still tries. */
  #ask(needs: Paid) {
    if (this.#wrote) return;
    this.#dearer ??= new Dearer(needs);
    throw this.#dearer;
  }
  /** So many rows are read next, which has to be paid for before. */
  expects(rows: number) {
    if (this.#dearer) throw this.#dearer;
    const { paid } = this.#call;
    const read = this.#read + rows;
    if (paid && read > paid.read) this.#ask({ ...paid, read: read + besides });
  }
  /**
   * The call writes from here on: these rows more than it can change anyway, and texts of that size.
   * Only the first time counts, so whoever writes most says it before.
   */
  writes(rows = 0, bytes = 0) {
    if (this.#dearer) throw this.#dearer;
    if (this.#wrote) return;
    const { paid, most, changes: can = changes.write } = this.#call;
    if (most) {
      const over = this.#at.size + bytes - most.bytes;
      if (this.#weighs() + bytes > most.memory || (over > 0 && over > this.#besides()))
        throw new Full(most.why);
    }
    const written = can + rows;
    if (paid && (written > paid.written || bytes > paid.bytes))
      this.#ask({
        read: Math.max(paid.read, this.#read + besides),
        written: Math.max(paid.written, written),
        bytes: Math.max(paid.bytes, bytes),
      });
    this.#wrote = true;
  }
}

/*
 * Agents wait for each other in front of a project, and the owner's computers never wait for them
 * (B102, ADR 0094). A project does one thing at a time, and a search in a long one takes a second or
 * more. Calls that agents sent side by side come one after another here, with a moment between two of
 * them in which the host brings in what else has arrived. So a computer waits for the one call that
 * runs, and not for all that came before its own.
 */
/**
 * So many milliseconds after a call that can take long. A request has some way to go before it's in
 * front of the project, and a shorter moment lets it do only a part of that.
 */
export const breath = 20;
/**
 * The calls that are under way, of each key and of all together (B105, ADR 0096). Each is in the
 * memory while it is, so nobody can fill that with calls that are sent at once.
 */
export class UnderWay {
  readonly #most: { key: number; all: number };
  readonly #longest: number;
  #calls: { key: string; bytes: number; at: number }[] = [];
  /**
   * When somebody hangs up, a host can drop the call without a word. So one that is there for longer
   * than any call takes doesn't count.
   */
  constructor(most: { key: number; all: number }, longest: number) {
    this.#most = most;
    this.#longest = longest;
  }
  /** Lets one more in and gives what has to be run once it's done, or nothing when there are enough. */
  enters(key: string, bytes = 0): (() => void) | undefined {
    const calls = this.#there();
    const { key: most, all } = this.#most;
    if (calls.length >= all || calls.filter((one) => one.key === key).length >= most)
      return undefined;
    const call = { key, bytes, at: Date.now() };
    calls.push(call);
    return () => {
      this.#calls = this.#calls.filter((one) => one !== call);
    };
  }
  /** What they take of the memory together. */
  get bytes(): number {
    return this.#there().reduce((sum, one) => sum + one.bytes, 0);
  }
  #there() {
    const since = Date.now() - this.#longest;
    this.#calls = this.#calls.filter(({ at }) => at >= since);
    return this.#calls;
  }
}
export class Turns {
  /** Ends with how long the next one leaves to others first. */
  #last: Promise<number> = Promise.resolve(0);
  /** Runs this once those before it are done, however they ended. `rest` is for whoever is next. */
  async next<T>(run: () => T | Promise<T>, rest = 0): Promise<T> {
    const before = this.#last;
    let done = (_: number) => {};
    this.#last = new Promise((over) => {
      done = over;
    });
    try {
      const wait = await before;
      await new Promise((go) => setTimeout(go, wait));
      return await run();
    } finally {
      done(rest);
    }
  }
}

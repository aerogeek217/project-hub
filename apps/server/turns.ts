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

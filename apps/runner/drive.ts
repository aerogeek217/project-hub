import { type Deps, quietly, type Runner } from "./loop";

/** What the outside gives to one start of the runner, so that tests can put something else there. */
export type Outside = Pick<Deps, "now" | "wait" | "say"> & {
  /**
   * Calls `ask` each time the owner asks the runner to stop, with `closed` when they did so by
   * closing the window. Gives what ends that.
   */
  onAsk: (ask: (closed: boolean) => void) => () => void;
  /** Calls `look` again and again, whatever else goes on. Gives what ends that. */
  every: (ms: number, look: () => void) => () => void;
  /** Ends this program at once. */
  leave: () => void;
};
const second = 1000;

/**
 * One start of the runner, from taking up what the last one left until everything has ended: by
 * Ctrl-C, when the time is up (B165), or after one look with `once`.
 */
export async function drive(
  runner: Runner,
  { now, wait, say, onAsk, every, leave }: Outside,
  given: { once?: boolean; forget?: boolean },
) {
  let asked = 0;
  const unheard = onAsk((closed) => {
    // A window that closes says so more than once, and nobody meant "at once" with that.
    if (closed && runner.ending()) return;
    asked++;
    if (asked === 1) {
      if (runner.ending())
        quietly(say)("It is stopping already. Another Ctrl-C ends the runs at once.");
      // At once, so that a pass that goes on starts nothing more. An error of it shows below.
      else runner.stop("owner").catch(() => undefined);
      return;
    }
    // Said twice: the next start takes up what this leaves.
    void runner.kill().finally(leave);
  });
  let unwatch = () => {};
  let failed = true;
  try {
    await runner.recover();
    if (given.forget) runner.forget();
    // Beside the passes, because one that waits for Hub or Git may take longer than the time left.
    unwatch = every(second, () => runner.look());
    if (!runner.ending()) await runner.pass();
    if (given.once) runner.accepting = false;
    while (!runner.ending() && !(given.once && !runner.running)) {
      await wait(second);
      runner.look();
      if (!runner.ending() && now() >= runner.due) await runner.pass();
    }
    if (given.once && !runner.ending()) await runner.pass();
    failed = false;
  } finally {
    // Also after an error of its own, so that nothing is left running without a runner.
    try {
      await runner.stop(failed ? "error" : undefined);
    } finally {
      unwatch();
      unheard();
    }
  }
}

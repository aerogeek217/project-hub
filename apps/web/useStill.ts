import { type RefObject, useCallback, useEffect, useLayoutEffect, useReducer, useRef } from "react";

/** The owner isn't reading any more once they have touched nothing for this long. */
export const quietMs = 60_000;
/** All that says they are there. A drag has events of its own. */
const inputs = [
  "pointermove",
  "pointerdown",
  "keydown",
  "wheel",
  "touchstart",
  "touchmove",
  "dragover",
] as const;

/** When the owner last did anything, and when that was too long ago for them to be reading. */
export class Awake {
  private last = Date.now();
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly quiet: () => void) {
    this.wait(quietMs);
  }
  get now() {
    return Date.now() - this.last < quietMs;
  }
  heard() {
    this.last = Date.now();
    if (this.timer === undefined) this.wait(quietMs);
  }
  stop() {
    clearTimeout(this.timer);
  }
  /** One timer for any number of moves: when it is over it looks how long ago the last one was. */
  private wait(ms: number) {
    this.timer = setTimeout(() => {
      const left = this.last + quietMs - Date.now();
      this.timer = undefined;
      if (left > 0) this.wait(left);
      else this.quiet();
    }, ms);
  }
}

export type StillBy<T> = {
  /** Whether the owner did this themselves or asked for it, so that it shows at once. */
  own: (had: T, now: T) => boolean;
  /** Whether both look the same to them. */
  same: (had: T, now: T) => boolean;
};
/** What to draw: what was there, for as long as the owner reads and would see something move. */
export const stillOf = <T>(had: T, now: T, reads: boolean, { own, same }: StillBy<T>) =>
  had !== now && reads && !own(had, now) && !same(had, now) ? had : now;

/**
 * Keeps a page as it was while the owner is in it, so that nothing moves under their hands (W21).
 * They are in it while the pointer or the focus is in there and they do something now and then.
 * What they did themselves shows at once, and so does everything once they leave or ask for it.
 *
 * `value` is what to draw. `newer` says that there is something else by now, and `show` shows it.
 * `within` goes on the element that is the page, and `also` names what counts as a part of it, such
 * as the panel beside a list. `busy` holds it whatever else is so, as while they drag something, and
 * `reads` says whether they are there. A write goes by the newest state, never by `value`. `turn`
 * changes each time everything is put in its place anew, for `KeepsSize`.
 */
export function useStill<T>(
  now: T,
  { busy = false, also, ...by }: StillBy<T> & { busy?: boolean; also?: string },
) {
  const box: RefObject<HTMLElement | null> = useRef(null);
  const awake = useRef<Awake>(undefined);
  const had = useRef(now);
  const [, look] = useReducer((n: number) => n + 1, 0);
  const isIn = (part: Element | null) =>
    !!part &&
    (part.matches(":hover") || (document.hasFocus() && part.contains(document.activeElement)));
  const within = () => isIn(box.current) || (!!also && isIn(document.querySelector(also)));
  const reads = busy || (!!awake.current?.now && within());
  const value = stillOf(had.current, now, reads, by);
  // While they read, what only says something else leaves everything where it is.
  const anew = had.current !== now && value === now && !(reads && by.same(had.current, now));
  const turns = useRef(0);
  const turn = turns.current + Number(anew);
  // Before anything can be pressed. Later, it would undo a `show` that came first.
  useLayoutEffect(() => {
    had.current = value;
    turns.current = turn;
  });
  useEffect(() => {
    const on = new Awake(look);
    awake.current = on;
    const heard = () => on.heard();
    const how = { capture: true, passive: true };
    for (const type of inputs) window.addEventListener(type, heard, how);
    window.addEventListener("blur", look);
    return () => {
      on.stop();
      for (const type of inputs) window.removeEventListener(type, heard, how);
      window.removeEventListener("blur", look);
    };
  }, []);
  /** The browser says where the pointer and the focus are only after the event. */
  const leaves = useCallback(() => void requestAnimationFrame(() => look()), []);
  return {
    value,
    newer: value !== now,
    reads,
    turn,
    show: () => {
      had.current = now;
      turns.current += 1;
      look();
    },
    within: { ref: box, onPointerLeave: leaves, onBlur: leaves },
  };
}

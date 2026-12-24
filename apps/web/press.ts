import type { MouseEvent } from "react";

/**
 * A press on an answer. When one goes, the next can slide under the pointer, and the second
 * half of a double-click would answer that one unread. So only the first click counts.
 */
export const firstClick = (press: (e: MouseEvent) => void) => (e: MouseEvent) => {
  if (e.detail <= 1) press(e);
};

/**
 * Moves the page at the next frame, after the browser's own scrolling and before anything is
 * drawn. It can't move under a pressed pointer, or the press would select text, so then it waits
 * until that is up.
 */
export function afterPress(move: () => void) {
  let frame = 0;
  let still: (() => boolean) | undefined;
  const soon = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (!still || still()) move();
    });
  };
  let pressed = false;
  let late = false;
  const press = (e: Event) => {
    pressed = e.type === "pointerdown";
    if (pressed || !late) return;
    late = false;
    soon();
  };
  const presses = ["pointerdown", "pointerup", "pointercancel", "keydown"];
  for (const one of presses) window.addEventListener(one, press, true);
  return {
    /** With `unscrolled` it moves nothing once the owner has scrolled. */
    settle: (unscrolled?: () => boolean) => {
      still = unscrolled;
      if (pressed) late = true;
      else soon();
    },
    stop: () => {
      cancelAnimationFrame(frame);
      for (const one of presses) window.removeEventListener(one, press, true);
    },
  };
}

/**
 * Whether what has the focus is still where it was. Only the owner's own scrolling moves both the
 * page and what is on it: the browser moves the page alone, to keep a place when text comes above
 * it, and such text by itself moves only what is below. `scrolled` says how far down the page is.
 */
export function unscrolled(at: DOMRect, scrolled: () => number) {
  const was = scrolled();
  return () => scrolled() === was || document.activeElement?.getBoundingClientRect().top === at.top;
}

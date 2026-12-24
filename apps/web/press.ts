import type { MouseEvent } from "react";

/**
 * A press on an answer. When one goes, the next can slide under the pointer, and the second
 * half of a double-click would answer that one unread. So only the first click counts.
 */
export const firstClick = (press: () => void) => (e: MouseEvent) => {
  if (e.detail <= 1) press();
};

/**
 * Moves the page at the next frame, after the browser's own scrolling and before anything is
 * drawn. It can't move under a pressed pointer, or the press would select text, so then it waits
 * until that is up.
 */
export function afterPress(move: () => void) {
  let frame = 0;
  const soon = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(move);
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
    settle: () => {
      if (pressed) late = true;
      else soon();
    },
    stop: () => {
      cancelAnimationFrame(frame);
      for (const one of presses) window.removeEventListener(one, press, true);
    },
  };
}

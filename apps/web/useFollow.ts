import { type RefObject, useLayoutEffect, useReducer, useRef } from "react";

/**
 * A card or a row that a button on it moved is drawn somewhere else, and the focus goes with it,
 * there, and back when it wasn't saved. `to` are the buttons that can have it, the first one that
 * is there and can be pressed.
 */
export function useFollow(box: RefObject<HTMLElement | null>) {
  const going = useRef<{ row: string; to: string[]; done?: true }>(undefined);
  const [, draw] = useReducer((n: number) => n + 1, 0);
  useLayoutEffect(() => {
    const { row, to = [], done } = going.current ?? {};
    if (!row) return;
    if (done) going.current = undefined;
    const at = document.activeElement;
    const there = box.current?.querySelector(`[data-row="${CSS.escape(row)}"]`);
    // It has the focus already, and now it stands where it stays, which can be out of sight.
    if (done && at && there?.contains(at)) at.scrollIntoView({ block: "nearest" });
    // The owner can be somewhere else by now. A button that can't be pressed any more isn't a place.
    if (at && at !== document.body && !at.matches(":disabled")) return;
    for (const button of to) {
      const found = there?.querySelector<HTMLElement>(`${button}:not(:disabled)`);
      if (found) return found.focus({ preventScroll: !done });
    }
  });
  return async (row: string, to: string[], go: () => Promise<unknown>) => {
    going.current = { row, to };
    await go();
    // By now it stands where it stays, which is where it was if it wasn't saved.
    if (going.current?.row !== row) return;
    going.current.done = true;
    draw();
  };
}

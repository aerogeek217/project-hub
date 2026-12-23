import type { MouseEvent } from "react";

/**
 * A press on an answer. When one goes, the next can slide under the pointer, and the second
 * half of a double-click would answer that one unread. So only the first click counts.
 */
export const firstClick = (press: () => void) => (e: MouseEvent) => {
  if (e.detail <= 1) press();
};

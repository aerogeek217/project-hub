import type { RefObject } from "react";
import { flushSync } from "react-dom";

/**
 * Draws something else at once and puts the focus on a row of it, or on the first one that shows,
 * since what was pressed for it is gone or stands below what is new (B133).
 */
export function focusRow(box: RefObject<HTMLElement | null>, draw: () => void, row?: string) {
  flushSync(draw);
  const at = row === undefined ? "" : `[data-row="${CSS.escape(row)}"] `;
  const rows = box.current?.querySelectorAll<HTMLElement>(`${at}[data-pick]`) ?? [];
  [...rows].find((one) => one.offsetParent)?.focus();
}

import { type RefObject, useEffect } from "react";
import { reveal, wasClear } from "../../packages/core/wholeAnswer";
import { afterPress, unscrolled } from "./press";

/** Room that stays between a control and the edge it was scrolled clear of. */
const spare = 12;

/**
 * Keeps what the owner is in, in a box that scrolls, in sight: once it takes the focus, since
 * Chromium brings only the line being typed into view and not the whole field, and when the box
 * gets lower or the bar with their last answer comes over it. One they had scrolled away from
 * stays where it is, also when they scroll in that very moment.
 */
export function useInSight(box: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const { current: scroll } = box;
    if (!scroll) return;
    const bar = document.querySelector<HTMLElement>(".answers");
    /** What the box shows of itself above that bar. */
    const room = () => {
      const { top, bottom } = scroll.getBoundingClientRect();
      const over = bar?.querySelector(".answer") && bar.getBoundingClientRect().top;
      return { top, bottom: Math.min(bottom, over || bottom) };
    };
    const focused = () => {
      const at = document.activeElement;
      return at && scroll.contains(at) ? at.getBoundingClientRect() : undefined;
    };
    const { settle, stop } = afterPress(() => {
      const at = focused();
      const { top, bottom } = room();
      if (at) scroll.scrollTop += reveal(at, { top: top + spare, bottom: bottom - spare });
    });
    const taken = () => settle();
    scroll.addEventListener("focusin", taken);
    let had: number | undefined;
    const watch = new ResizeObserver(() => {
      const { bottom } = room();
      const lost = (had ?? bottom) - bottom;
      had = bottom;
      const at = lost > 0 ? focused() : undefined;
      if (at && wasClear(at, bottom, lost)) settle(unscrolled(at, () => scroll.scrollTop));
    });
    watch.observe(scroll);
    if (bar) watch.observe(bar);
    return () => {
      stop();
      scroll.removeEventListener("focusin", taken);
      watch.disconnect();
    };
  }, [box]);
}

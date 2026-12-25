import { type RefObject, useLayoutEffect } from "react";

/** The bar of saved answers stands above the buttons below this box, however high they are. */
export function useFoot(box: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const { current } = box;
    if (!current) return;
    const { style } = document.documentElement;
    const watch = new ResizeObserver(() => {
      const below = window.innerHeight - current.getBoundingClientRect().bottom;
      style.setProperty("--inbox-foot", `${Math.max(0, Math.round(below))}px`);
    });
    watch.observe(current);
    return () => {
      watch.disconnect();
      style.removeProperty("--inbox-foot");
    };
  }, [box]);
}

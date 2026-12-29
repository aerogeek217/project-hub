import { type RefObject, useLayoutEffect } from "react";

/**
 * How much of the page of an issue its head, its box and what came meanwhile cover while the rest
 * scrolls under them, for its styles: what gets the focus then comes to stand between them (B181).
 * They cover nothing where they scroll along, nor does what stands beside the work.
 */
export function useCovers(box: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const at = box.current;
    if (!at) return;
    const parts = [".sheet-head", ".sheet-talk", ".panel-news"] as const;
    const high = (part: string) => {
      const el = at.querySelector<HTMLElement>(part);
      return el && getComputedStyle(el).position === "sticky" ? el.offsetHeight : 0;
    };
    const look = () => {
      const [head, talk, news] = parts.map(high) as [number, number, number];
      const below = at.dataset.side === undefined ? talk : 0;
      at.style.setProperty("--over", `${head}px`);
      at.style.setProperty("--talk", `${below}px`);
      at.style.setProperty("--under", `${below + news}px`);
    };
    const sizes = new ResizeObserver(look);
    sizes.observe(at);
    for (const el of at.querySelectorAll(parts.join())) sizes.observe(el);
    look();
    return () => sizes.disconnect();
  }, [box]);
}

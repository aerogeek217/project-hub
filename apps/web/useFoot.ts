import { type RefObject, useLayoutEffect } from "react";

/** How high the buttons are that the bar stands above, and how high it stands. */
const foot = { now: 0, held: 0, page: "" };
function stand() {
  const { style } = document.documentElement;
  // It came up above the buttons of what was answered. What opens next can have fewer, and Undo
  // brings those back, so it goes up for higher ones and never down.
  foot.held = document.querySelector(".answer-one") ? Math.max(foot.held, foot.now) : foot.now;
  style.setProperty("--inbox-foot", `${foot.held}px`);
  style.setProperty("--inbox-lift", `${foot.held - foot.now}px`);
}
/** The bar has something else to say, or nothing any more, so it finds its place anew. */
export function barAnew() {
  foot.held = 0;
  stand();
}
/** The owner opened something else, so the bar goes by the buttons of that. */
export function barFollows() {
  foot.held = 0;
  foot.now = 0;
}

/**
 * The bar of saved answers stands above the buttons below this box, however high they are. On
 * another page it goes by the buttons of that one. The panel makes room for it, and has no such box.
 * `other` can stand in the place of the box, as the Details of an issue do (B181).
 */
export function useFoot(
  box: RefObject<HTMLElement | null> | undefined,
  page: string,
  other?: RefObject<HTMLElement | null>,
) {
  useLayoutEffect(() => {
    const current = box?.current;
    if (!current) return;
    const watch = new ResizeObserver(() => {
      const shows = [current, other?.current].find((one) => one?.getClientRects().length);
      if (!shows) return;
      const below = window.innerHeight - shows.getBoundingClientRect().bottom;
      if (foot.page !== page) foot.held = 0;
      foot.page = page;
      foot.now = Math.max(0, Math.round(below));
      stand();
    });
    watch.observe(current);
    if (other?.current) watch.observe(other.current);
    return () => {
      watch.disconnect();
      foot.now = 0;
      // Once the next thing has had its time to open. On another page there is nothing to stand above.
      setTimeout(() => {
        if (!foot.now) barAnew();
      }, 200);
    };
  }, [box, page, other]);
}

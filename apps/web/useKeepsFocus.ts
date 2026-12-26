import { type RefObject, useEffect } from "react";
import { titleIn } from "./answerFocus";

/** Longer than an answer takes to find a place for the focus itself, see answerFocus.ts. */
const waitMs = 400;
/**
 * What had the focus on the page of an issue can go: a button with the answer it gave, or one that a
 * narrower window has no room for. The title has the focus then, so that the keyboard goes on from
 * the issue and not from the top of the app (B181).
 */
export function useKeepsFocus(box: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const at = box.current;
    if (!at) return;
    let had: Element | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const gone = () =>
      !!had &&
      document.activeElement === document.body &&
      !(had.isConnected && had.checkVisibility());
    const look = () => {
      // A hidden button has the focus until the page is drawn, so what is gone shows only then.
      timer ??= setTimeout(() => {
        timer = undefined;
        // Once a popup over the page closes, what had the focus before that can be gone as well.
        if (document.querySelector("dialog[open]")) return look();
        if (!gone()) return;
        had = undefined;
        titleIn(at)?.focus({ preventScroll: true });
      }, waitMs);
    };
    const keep = ({ target }: FocusEvent) => {
      if (target instanceof Element) had = target;
    };
    at.addEventListener("focusin", keep);
    const changes = new MutationObserver(look);
    changes.observe(at, { childList: true, subtree: true, attributeFilter: ["hidden"] });
    const sizes = new ResizeObserver(look);
    sizes.observe(at);
    return () => {
      clearTimeout(timer);
      at.removeEventListener("focusin", keep);
      changes.disconnect();
      sizes.disconnect();
    };
  }, [box]);
}

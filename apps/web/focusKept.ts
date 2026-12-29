import { type RefObject, useEffect, useRef } from "react";

/**
 * Keeps the focus in here when the button that had it goes, or can't be pressed for a while: after a
 * step, and also when an answer changes what is shown while the owner does nothing.
 */
export function useFocusKept(heading: RefObject<HTMLElement | null>, busy: boolean) {
  const box = useRef<HTMLElement>(null);
  /** What had the focus in here last, until the owner went somewhere else. */
  const last = useRef<Element | null>(null);
  useEffect(() => {
    const heard = () => {
      const on = document.activeElement;
      last.current = on && box.current?.contains(on) ? on : null;
    };
    const pressed = ({ target }: Event) => {
      if (!last.current?.contains(target as Node)) last.current = null;
    };
    document.addEventListener("focusin", heard);
    document.addEventListener("pointerdown", pressed);
    return () => {
      document.removeEventListener("focusin", heard);
      document.removeEventListener("pointerdown", pressed);
    };
  }, []);
  useEffect(() => {
    const to = last.current;
    const lost = !document.activeElement || document.activeElement === document.body;
    if (busy || !to || !lost) return;
    const stays = to instanceof HTMLElement && to.isConnected && !to.matches(":disabled");
    (stays ? to : heading.current)?.focus();
  });
  return box;
}

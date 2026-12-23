import { useEffect, useRef, useState } from "react";

/**
 * A small menu under its button. While open, a click or focus outside closes it, and Escape
 * closes it without going Back: it listens in the capture phase, so it hears the key before
 * the page does.
 */
export function usePopup() {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setOpen(false);
      toggle.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", dismiss, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", dismiss, true);
    };
  }, [open]);
  /** Closes it and runs a choice. Back, or closing what it opens, returns to the button. */
  function pick(run: () => void) {
    setOpen(false);
    toggle.current?.focus();
    run();
  }
  return { open, setOpen, box, toggle, pick };
}

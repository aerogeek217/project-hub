import { type RefObject, useEffect, useRef } from "react";
import { useKept } from "./DiscussionForm";

const typing = "input:not([type=checkbox]), textarea, select, [contenteditable=true]";
/**
 * Which rows the owner has ticked, by box or by the key X, with Shift for all from the last one to
 * this (B152). Escape takes them all off before it leads anywhere else.
 */
export function useTicks(
  box: RefObject<HTMLElement | null>,
  /** Where they are kept while the owner is elsewhere. */
  name: string,
  /** What there is to tick, in the order it stands in. */
  ids: readonly string[],
  /** Everything on the page. What was ticked and can't be any more stays ticked, and is named then. */
  there: ReadonlySet<string>,
) {
  const [all, set] = useKept<readonly string[]>(name, []);
  const from = useRef<string>(undefined);
  const ticked = all.filter((id) => there.has(id));
  function tick(id: string, range: boolean) {
    const on = !ticked.includes(id);
    const [a, b] = [from.current === undefined ? -1 : ids.indexOf(from.current), ids.indexOf(id)];
    const these = range && a >= 0 && b >= 0 ? ids.slice(Math.min(a, b), Math.max(a, b) + 1) : [id];
    from.current = id;
    set(on ? [...new Set([...ticked, ...these])] : ticked.filter((one) => !these.includes(one)));
    // The bar comes with the first tick, and it never lies over what was ticked.
    requestAnimationFrame(() =>
      box.current
        ?.querySelector(`[data-tick="${CSS.escape(id)}"]`)
        ?.scrollIntoView({ block: "nearest" }),
    );
  }
  const pressed = useRef<(e: KeyboardEvent) => void>(undefined);
  pressed.current = (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (document.querySelector("dialog[open]") || box.current?.closest("[inert]")) return;
    const target = e.target as HTMLElement;
    if (e.key === "Escape") {
      // The panel closes first, and in a field Escape is for the field.
      if (!ticked.length || document.querySelector(".issue-panel") || target.closest(typing))
        return;
      e.preventDefault();
      set([]);
      if (target.closest(".epic-several"))
        box.current
          ?.querySelector<HTMLElement>("[data-page-focus]")
          ?.focus({ preventScroll: true });
    } else if (e.key.toLowerCase() === "x" && !target.closest(`${typing}, .popup`)) {
      const row = target.closest<HTMLElement>("[data-tick]");
      const id = row && box.current?.contains(row) ? row.dataset.tick : undefined;
      if (id === undefined) return;
      e.preventDefault();
      tick(id, e.shiftKey);
    }
  };
  useEffect(() => {
    // Before the frame hears it, which goes back with Escape.
    const heard = (e: KeyboardEvent) => pressed.current?.(e);
    document.addEventListener("keydown", heard);
    return () => document.removeEventListener("keydown", heard);
  }, []);
  return { ticked, tick, set };
}

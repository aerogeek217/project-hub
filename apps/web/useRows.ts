import { type RefObject, useEffect, useRef } from "react";

const typing = "input:not([type=checkbox]), textarea, select, [contenteditable=true]";
/**
 * The keys j and k on a page of rows or cards (W21): each goes to the next `data-pick` or the one
 * before, from whatever has the focus in a `data-row`, or else from the one that is open.
 */
export function useRows(box: RefObject<HTMLElement | null>) {
  const pressed = useRef<(e: KeyboardEvent) => void>(undefined);
  pressed.current = (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    if (e.key !== "j" && e.key !== "k") return;
    const target = e.target as HTMLElement;
    if (target.closest(`${typing}, .issue-panel, .popup`)) return;
    if (document.querySelector("dialog[open]") || box.current?.closest("[inert]")) return;
    const rows = [...(box.current?.querySelectorAll<HTMLElement>("[data-pick]") ?? [])].filter(
      (row) => row.offsetParent,
    );
    const on = target.closest("[data-row]")?.querySelector<HTMLElement>("[data-pick]");
    const at = rows.indexOf(
      target.closest<HTMLElement>("[data-pick]") ??
        on ??
        box.current?.querySelector<HTMLElement>("[data-pick][aria-current]") ??
        target,
    );
    const next = rows[at < 0 ? 0 : at + (e.key === "j" ? 1 : -1)];
    e.preventDefault();
    next?.focus();
    next?.scrollIntoView({ block: "nearest" });
  };
  useEffect(() => {
    const heard = (e: KeyboardEvent) => pressed.current?.(e);
    window.addEventListener("keydown", heard);
    return () => window.removeEventListener("keydown", heard);
  }, []);
}

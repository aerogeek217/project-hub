import { type RefObject, useEffect, useRef, useState } from "react";
import { newIn, readTo, type Topic } from "../../packages/core/topics";

/** A topic that was only passed on the way to another one isn't read yet. */
const settleMs = 1000;
/** What starts this close to the edge isn't in sight. */
const edge = 8;
const placeIn = (scroll: HTMLElement | null, id: string) =>
  scroll?.querySelector<HTMLElement>(`[data-entry="${CSS.escape(id)}"]`);

/**
 * What of a topic the owner has had in sight, and what of the new is still below (B135). A message
 * counts once its end was on a screen they are at. `read` is told how far they have read whenever
 * that is further than Hub knows.
 */
export function useSight(
  scroll: RefObject<HTMLElement | null>,
  topic: Topic,
  seen: ReadonlySet<string> | undefined,
  read: (revision: number) => Promise<boolean>,
) {
  const [below, setBelow] = useState<readonly string[]>([]);
  const sight = useRef(new Set<string>());
  const told = useRef(0);
  const latest = useRef({ topic, seen, read });
  latest.current = { topic, seen, read };
  const look = useRef<() => void>(undefined);
  useEffect(() => {
    const opened = Date.now();
    let frame = 0;
    const now = () => {
      const box = scroll.current?.getBoundingClientRect();
      if (!box) return;
      const { topic, seen, read } = latest.current;
      const here = document.visibilityState === "visible" && document.hasFocus();
      // On a low window the page scrolls, and not the box in it.
      const top = Math.max(box.top, 0);
      const bottom = Math.min(box.bottom, window.innerHeight);
      const after: string[] = [];
      for (const id of newIn(topic, seen)) {
        const at = placeIn(scroll.current, id)?.getBoundingClientRect();
        if (!at) continue;
        if (at.top >= bottom - edge) after.push(id);
        else if (here && at.bottom <= bottom + 1 && at.bottom > top) sight.current.add(id);
      }
      setBelow((had) => (had.join() === after.join() ? had : after));
      if (Date.now() - opened < settleMs) return;
      const to = readTo(topic, seen, sight.current);
      if (!to || to <= told.current) return;
      const before = told.current;
      told.current = to;
      const undo = () => {
        told.current = before;
      };
      read(to).then((kept) => kept || undo(), undo);
    };
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(now);
    };
    look.current = soon;
    soon();
    const settled = setTimeout(soon, settleMs + 20);
    const how = { capture: true, passive: true };
    const sizes = new ResizeObserver(soon);
    if (scroll.current) sizes.observe(scroll.current);
    window.addEventListener("scroll", soon, how);
    window.addEventListener("focus", soon);
    document.addEventListener("visibilitychange", soon);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(settled);
      sizes.disconnect();
      window.removeEventListener("scroll", soon, how);
      window.removeEventListener("focus", soon);
      document.removeEventListener("visibilitychange", soon);
    };
  }, [scroll]);
  useEffect(() => look.current?.(), [topic, seen]);
  return below;
}
/** Shows an entry at the top of the box, or the end of all of them. */
export function showEntry(scroll: HTMLElement | null, id: string | undefined, room = 14) {
  if (!scroll) return undefined;
  const at = id ? placeIn(scroll, id) : undefined;
  scroll.scrollTop = at ? at.offsetTop - room : scroll.scrollHeight;
  // On a low window the page scrolls instead.
  if (at && scroll.scrollHeight <= scroll.clientHeight + 1) at.scrollIntoView({ block: "nearest" });
  return at;
}

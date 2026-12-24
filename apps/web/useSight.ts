import { type RefObject, useEffect, useRef, useState } from "react";
import { newIn, readTo, type Topic } from "../../packages/core/topics";

/** A message counts as read once it has been in sight for this long. One that only scrolls past isn't. */
const readMs = 1000;
/** How often that is looked at while there is one. */
const lookMs = 200;
/** What starts this close to the edge isn't in sight. */
const edge = 8;
const placeIn = (scroll: HTMLElement | null, id: string) =>
  scroll?.querySelector<HTMLElement>(`[data-entry="${CSS.escape(id)}"]`);
/** Whether nothing lies over the end of it, such as an issue, a menu or a dialog. */
function onTop(message: HTMLElement, { left, right }: DOMRect, y: number) {
  return [left + 12, (left + right) / 2, right - 12].every((x) =>
    message.contains(document.elementFromPoint(x, y)),
  );
}

/**
 * What of a topic the owner has had in sight, and what of the new is still below (B135). A message
 * counts once its end was on a screen they are at for a second, with nothing over it. `read` is told
 * how far they have read whenever that is further than Hub knows.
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
    /** Since when each new message has been in sight without a break. */
    const since = new Map<string, number>();
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const now = () => {
      clearTimeout(timer);
      const box = scroll.current?.getBoundingClientRect();
      if (!box) return;
      const { topic, seen, read } = latest.current;
      const here = document.visibilityState === "visible" && document.hasFocus();
      // On a low window the page scrolls, and not the box in it.
      const top = Math.max(box.top, 0);
      const bottom = Math.min(box.bottom, window.innerHeight);
      const after: string[] = [];
      const time = performance.now();
      /** One is on the screen that isn't read yet, whatever keeps it from that. */
      let waits = false;
      for (const id of newIn(topic, seen)) {
        const message = placeIn(scroll.current, id);
        const at = message?.getBoundingClientRect();
        if (!message || !at) continue;
        if (at.top >= bottom - edge) after.push(id);
        if (sight.current.has(id)) continue;
        const shows = here && at.bottom <= bottom + 1 && at.bottom > top;
        waits ||= shows;
        if (!shows || !onTop(message, at, Math.max(at.bottom - 8, top + 1))) since.delete(id);
        else if (!since.has(id)) since.set(id, time);
        else if (time - (since.get(id) ?? time) >= readMs) sight.current.add(id);
      }
      setBelow((had) => (had.join() === after.join() ? had : after));
      // Nothing tells when something comes to lie over the page or goes, so it is looked at again.
      if (waits) timer = setTimeout(now, lookMs);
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
    const how = { capture: true, passive: true };
    const sizes = new ResizeObserver(soon);
    if (scroll.current) sizes.observe(scroll.current);
    window.addEventListener("scroll", soon, how);
    window.addEventListener("focus", soon);
    window.addEventListener("blur", soon);
    document.addEventListener("visibilitychange", soon);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      sizes.disconnect();
      window.removeEventListener("scroll", soon, how);
      window.removeEventListener("focus", soon);
      window.removeEventListener("blur", soon);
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

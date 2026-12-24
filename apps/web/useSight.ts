import { type RefObject, useEffect, useRef, useState } from "react";
import { newIn, type Written } from "../../packages/core/topics";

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

const none = { above: [] as readonly string[], below: [] as readonly string[] };
const same = (a: readonly string[], b: readonly string[]) => a.join() === b.join();
/**
 * What of a topic the owner has had in sight, and what of the new is still above and below what
 * shows (B135, B148). A message counts once its end was on a screen they are at for a second, with
 * nothing over it. `read` is told which ones those are, and only those.
 *
 * `stands` says in the place of which other entry a message shows, such as the line it is folded in.
 * Undefined is for one that doesn't show at all, which is neither read nor above or below.
 */
export function useSight(
  scroll: RefObject<HTMLElement | null>,
  topic: Written | undefined,
  seen: ReadonlySet<string> | undefined,
  read: (entries: readonly string[]) => Promise<boolean>,
  stands: (id: string) => string | undefined = (id) => id,
) {
  const [out, setOut] = useState(none);
  const sight = useRef(new Set<string>());
  /** What `read` was told of, unless that failed. */
  const told = useRef(new Set<string>());
  const latest = useRef({ topic, seen, read, stands });
  latest.current = { topic, seen, read, stands };
  const again = useRef<() => void>(undefined);
  useEffect(() => {
    /** Since when each new message has been in sight without a break. */
    const since = new Map<string, number>();
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      clearTimeout(timer);
      const box = scroll.current?.getBoundingClientRect();
      if (!box) return;
      const { topic, seen, read, stands } = latest.current;
      const here = document.visibilityState === "visible" && document.hasFocus();
      // On a low window the page scrolls, and not the box in it.
      const top = Math.max(box.top, 0);
      const bottom = Math.min(box.bottom, window.innerHeight);
      const above: string[] = [];
      const below: string[] = [];
      const time = performance.now();
      /** One is on the screen that isn't read yet, whatever keeps it from that. */
      let waits = false;
      for (const id of topic ? newIn(topic, seen) : []) {
        const place = stands(id);
        const message = place ? placeIn(scroll.current, place) : undefined;
        const at = message?.getBoundingClientRect();
        // What is in a closed part of the page has no size.
        if (!message || !at?.height) continue;
        if (at.top >= bottom - edge) below.push(id);
        else if (at.bottom <= top + edge) above.push(id);
        if (sight.current.has(id)) continue;
        const shows = here && at.bottom <= bottom + 1 && at.bottom > top;
        waits ||= shows;
        if (!shows || !onTop(message, at, Math.max(at.bottom - 8, top + 1))) since.delete(id);
        else if (!since.has(id)) since.set(id, time);
        else if (time - (since.get(id) ?? time) >= readMs) sight.current.add(id);
      }
      setOut((had) => (same(had.above, above) && same(had.below, below) ? had : { above, below }));
      // Nothing tells when something comes to lie over the page or goes, so it is looked at again.
      if (waits) timer = setTimeout(look, lookMs);
      const isNew = [...sight.current].filter((id) => !told.current.has(id));
      if (!isNew.length) return;
      for (const id of isNew) told.current.add(id);
      const undo = () => {
        for (const id of isNew) told.current.delete(id);
      };
      read(isNew).then((kept) => kept || undo(), undo);
    };
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(look);
    };
    again.current = soon;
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
  useEffect(() => again.current?.(), [topic, seen, stands]);
  return out;
}
/** Shows an entry at the top of the box, or the end of all of them. */
export function showEntry(scroll: HTMLElement | null, id: string | undefined, room = 14) {
  if (!scroll) return undefined;
  const at = id ? placeIn(scroll, id) : undefined;
  // With the lines over it that say which day it was and that it's new.
  let from = at;
  for (let line = at?.previousElementSibling; line?.matches(".talk-day,.talk-fresh"); ) {
    if (line instanceof HTMLElement) from = line;
    line = line.previousElementSibling;
  }
  scroll.scrollTop = from ? from.offsetTop - room : scroll.scrollHeight;
  // On a low window the page scrolls instead.
  if (at && scroll.scrollHeight <= scroll.clientHeight + 1) at.scrollIntoView({ block: "nearest" });
  return at;
}

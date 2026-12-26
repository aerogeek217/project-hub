import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from "react";

/** What the keyboard goes to. A heading that only has the focus isn't what the owner is on. */
const control = "a, button, input, select, textarea, summary, [tabindex='0'], [contenteditable]";
const field = "input:not([type=checkbox], [type=radio]), textarea, select";
/** Hub's own frame, which stays in view whatever is below it. */
const frame = "[data-frame]";

/** The first thing at or below a height, as deep as it goes: what is there and not the box around it. */
function firstBelow(from: Element, y: number) {
  let at = from;
  for (;;) {
    const next = [...at.children].find((one) => {
      const { bottom, height } = one.getBoundingClientRect();
      return height > 0 && bottom > y && !one.matches(frame);
    });
    if (!next) return at;
    at = next;
  }
}

/**
 * What the owner is on in a box that scrolls stays where it is when something above it comes, goes
 * or grows (B141, W21): what they type in or went to with the keys, what is under the pointer, or
 * else the first thing they read. The box scrolls by as much, before anything is drawn. Where it
 * can't, room stands in, `--room-above` and `--room-below`, until they are somewhere else. With
 * another `turn` it shows something else, and starts anew. What it gives is for an answer of the
 * owner's own there: what they pressed goes, so no room has to stand in for what went above it.
 */
export function useKeepsPlace(box: RefObject<HTMLElement | null>, turn: unknown) {
  const reset = useRef<() => void>(undefined);
  const free = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    if (turn !== undefined) reset.current?.();
  }, [turn]);
  const there = turn !== undefined;
  useEffect(() => {
    const at = box.current;
    if (!there || !at) return;
    /** What the owner is on, from the inside out, and how far down each was. */
    let chain: [Element, number][] = [];
    let scroll = at.scrollTop;
    let byKeys = false;
    /** They answered here, and haven't gone on in it since. */
    let answered = false;
    let pointer: { x: number; y: number } | undefined;
    const room = { above: 0, below: 0 };
    const down = (one: Element) =>
      one.getBoundingClientRect().top - at.getBoundingClientRect().top + at.scrollTop;
    const inView = (one: Element) => {
      const [is, all] = [one.getBoundingClientRect(), at.getBoundingClientRect()];
      return is.bottom > all.top && is.top < all.bottom;
    };
    /** It, or what is there for the same when it went to another part of a list. A menu that closed is nowhere. */
    const asNow = (one: Element) => {
      const name = one.getAttribute("data-nav");
      if (one.isConnected || !name) return one.getClientRects().length ? one : undefined;
      return at.querySelector(`[data-nav="${CSS.escape(name)}"]`) ?? undefined;
    };
    const set = (above: number, below: number) => {
      Object.assign(room, { above, below });
      at.style.setProperty("--room-above", `${above}px`);
      at.style.setProperty("--room-below", `${below}px`);
    };
    function on(): Element | undefined {
      if (!at) return undefined;
      const { activeElement: focused } = document;
      const keys =
        focused && focused !== at && at.contains(focused) && focused.matches(control)
          ? focused
          : undefined;
      if (byKeys && keys && inView(keys)) return keys;
      const under = pointer && document.elementFromPoint(pointer.x, pointer.y);
      if (pointer && under && at.contains(under) && !under.closest(frame))
        return firstBelow(under, pointer.y);
      if (keys?.matches(field) && inView(keys)) return keys;
      return at.scrollTop > 0 ? firstBelow(at, at.getBoundingClientRect().top + 60) : undefined;
    }
    function mark() {
      if (!at) return;
      chain = [];
      scroll = at.scrollTop;
      for (let one = on(); one && one !== at; one = one.parentElement ?? undefined)
        chain.push([one, down(one)]);
    }
    function settle() {
      if (!at) return;
      const found = chain.flatMap(([had, was]) => {
        const one = asNow(had);
        return one ? [{ one, was }] : [];
      })[0];
      if (found) {
        const { one, was } = found;
        const top = at.scrollTop;
        const end = () => at.scrollHeight - at.clientHeight;
        // What was below is shorter now, so the browser had to go up.
        const from = top < scroll && top >= end() - 1 ? scroll : top;
        const to = from + down(one) - was;
        // On a low window the page scrolls, and not the box.
        const scrolls = () => getComputedStyle(at).overflowY !== "visible";
        if (Math.abs(to - top) >= 1 && scrolls()) {
          if (to < 0 && !answered) set(room.above - to, room.below);
          else if (to > end()) {
            // What is there may not even fill the box, so how much is missing shows with too much.
            const much = room.below + to + at.clientHeight;
            set(room.above, much);
            set(room.above, Math.max(0, much - Math.floor(end() - to)));
          }
          at.scrollTop = Math.max(0, to);
        }
      }
      mark();
    }
    /** Room nobody needs any more goes, where that moves nothing in view. */
    function relax(all = false) {
      if (!at || (!room.above && !room.below)) return;
      const cut = all ? room.above : Math.min(room.above, at.scrollTop);
      const spare = at.scrollHeight - at.clientHeight - at.scrollTop;
      set(room.above - cut, all ? 0 : Math.max(0, room.below - spare));
      if (cut) at.scrollTop -= cut;
      mark();
    }
    free.current = () => {
      answered = true;
      const cut = Math.min(room.above, at.scrollTop);
      set(0, room.below);
      if (cut) at.scrollTop -= cut;
      mark();
    };
    reset.current = () => {
      chain = [];
      scroll = 0;
      set(0, 0);
    };
    const moved = (e: PointerEvent) => {
      // The browser says it moved when only the page did.
      if (e.type === "pointermove" && pointer?.x === e.clientX && pointer.y === e.clientY) return;
      pointer = { x: e.clientX, y: e.clientY };
      byKeys = false;
      answered = false;
      mark();
    };
    const left = () => {
      pointer = undefined;
      relax(!at.contains(document.activeElement) || !document.activeElement?.matches(field));
      mark();
    };
    const typed = () => {
      byKeys = true;
      answered = false;
      mark();
    };
    const written = new MutationObserver(settle);
    written.observe(at, { childList: true, subtree: true, characterData: true, attributes: true });
    // Who draws a row anew can give it the focus back at once, before this has looked at it.
    const focused = () => (written.takeRecords().length ? settle() : mark());
    // A picture that has loaded grows without a change to the page.
    const grown = new ResizeObserver(settle);
    for (const part of at.children) grown.observe(part);
    const relaxed = () => relax();
    at.addEventListener("pointermove", moved);
    at.addEventListener("pointerdown", moved);
    at.addEventListener("pointerleave", left);
    at.addEventListener("keydown", typed);
    at.addEventListener("input", typed);
    at.addEventListener("focusin", focused);
    at.addEventListener("scroll", mark);
    at.addEventListener("scrollend", relaxed);
    mark();
    return () => {
      written.disconnect();
      grown.disconnect();
      at.removeEventListener("pointermove", moved);
      at.removeEventListener("pointerdown", moved);
      at.removeEventListener("pointerleave", left);
      at.removeEventListener("keydown", typed);
      at.removeEventListener("input", typed);
      at.removeEventListener("focusin", focused);
      at.removeEventListener("scroll", mark);
      at.removeEventListener("scrollend", relaxed);
      reset.current = undefined;
      free.current = undefined;
    };
  }, [there]);
  return useCallback(() => free.current?.(), []);
}

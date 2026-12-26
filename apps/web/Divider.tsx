import { type KeyboardEvent, type PointerEvent, useLayoutEffect, useRef, useState } from "react";

/*
 * The line between a list and what is open beside it, or before the issue panel, which the owner
 * drags (B167). The styles keep both sides usable, so what is kept here is only what the owner asked
 * for: in a wider window it counts again. This computer keeps it, and never the store.
 */
type Side = "list" | "panel";
const key = "hub.widths.v1";
const step = 24;
const root = () => document.documentElement;

type Widths = Partial<Record<Side, number>>;
/** What couldn't be stored, which lasts until the page closes. */
let unstored: Widths | undefined;
const kept = () => unstored ?? stored();
function stored(): Widths {
  try {
    const had: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (typeof had !== "object" || !had) return {};
    return Object.fromEntries(
      Object.entries(had).filter(
        ([side, width]) =>
          (side === "list" || side === "panel") && Number.isFinite(width) && width > 0,
      ),
    );
  } catch {
    return {};
  }
}
function keep(side: Side, width: number | undefined) {
  const { [side]: _, ...rest } = kept();
  const next = width ? { ...rest, [side]: width } : rest;
  try {
    localStorage.setItem(key, JSON.stringify(next));
    unstored = undefined;
  } catch {
    unstored = next;
  }
}
/** Shows it at this width, or at the usual one. */
function show(side: Side, width: number | undefined) {
  if (width) root().style.setProperty(`--${side}`, `${Math.round(width)}px`);
  else root().style.removeProperty(`--${side}`);
}

/** Both from the start, so that a page leaves room for a panel that isn't open yet. */
export const showWidths = () => {
  for (const side of ["list", "panel"] as const) show(side, kept()[side]);
};

export function Divider({ side, label }: { side: Side; label: string }) {
  const line = useRef<HTMLHRElement>(null);
  const [width, setWidth] = useState(0);
  const drag = useRef<{ from: number; at: number; had: number | undefined }>(undefined);
  /** As wide as it really is, which can be less than what the owner asked for. */
  const real = () => {
    const box = line.current?.getBoundingClientRect();
    if (!box) return 0;
    // It lies 4 pixels over the list, and as much over the page beside the panel.
    const page = line.current?.parentElement;
    const start = (page?.getBoundingClientRect().left ?? 0) + (page?.clientLeft ?? 0);
    return Math.round(side === "list" ? box.left + 4 - start : root().clientWidth - box.right + 5);
  };
  useLayoutEffect(() => {
    const look = () => setWidth(real());
    show(side, kept()[side]);
    look();
    window.addEventListener("resize", look);
    return () => {
      window.removeEventListener("resize", look);
      // Gone in the middle of a drag, as when Escape closes the panel: nobody lets go of it then.
      if (!drag.current) return;
      drag.current = undefined;
      delete root().dataset.dividing;
      show(side, kept()[side]);
    };
  }, [side]);
  /** Tries a width, and says which one there was room for. */
  function set(next: number | undefined) {
    show(side, next && Math.max(1, next));
    const now = real();
    // What there is no room for isn't asked for, so that the line follows a drag back at once.
    if (next) show(side, now);
    setWidth(now);
    return next ? now : undefined;
  }
  const grows = side === "list" ? 1 : -1;
  function press(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { from: event.clientX, at: real(), had: kept()[side] };
    root().dataset.dividing = "";
  }
  function move(event: PointerEvent<HTMLElement>) {
    const now = drag.current;
    if (now) set(now.at + (event.clientX - now.from) * grows);
  }
  /** Lets go. A press without a move changes nothing, and what was broken off is as it was. */
  function end(event: PointerEvent<HTMLElement>, off = false) {
    const now = drag.current;
    if (!now) return;
    drag.current = undefined;
    delete root().dataset.dividing;
    if (off || event.clientX === now.from) set(now.had);
    else keep(side, real());
  }
  function usual() {
    set(undefined);
    keep(side, undefined);
  }
  function type(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Enter") usual();
    else if (event.key === "ArrowLeft" || event.key === "ArrowRight")
      keep(side, set(real() + (event.key === "ArrowRight" ? step : -step) * grows));
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  return (
    <hr
      ref={line}
      className="divider"
      data-side={side}
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={width}
      aria-valuemin={0}
      aria-valuemax={Math.max(width, root().clientWidth)}
      aria-valuetext={`${width} pixels`}
      tabIndex={0}
      title="Drag to change the width. Double-click for the usual width."
      onPointerDown={press}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={(event) => end(event, true)}
      onLostPointerCapture={(event) => end(event, true)}
      onDoubleClick={usual}
      onKeyDown={type}
    />
  );
}

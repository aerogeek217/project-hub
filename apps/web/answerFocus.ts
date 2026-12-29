import { useEffect } from "react";

/*
 * Where the focus goes once the owner has answered something or taken an answer back (B166): never
 * behind what covers the page, and never to nowhere.
 */

/**
 * The issue panel, where the owner pressed last, else the request they are on or the page's
 * heading: where focus goes when its place is gone.
 */
export function focusPlace() {
  const places = [
    ...(pressedIn === "panel" ? [".issue-panel h2"] : []),
    '.inbox-row[aria-current="true"]',
    ".inbox-detail h2, .issue-panel h2",
    "[data-page-focus]",
  ].map((place) => document.querySelector<HTMLElement>(place));
  // The page takes no focus while the issue panel covers it.
  const to = places.find((place) => place && !place.closest("[inert]"));
  to?.focus({ preventScroll: true });
  if (to) put = to;
}

const inBarNow = () => document.querySelector<HTMLElement>(".answers .answer-one .answer-text");
/** To what the bar says. False while it says nothing. */
export function inBar() {
  const text = inBarNow();
  text?.focus({ preventScroll: true });
  return !!text;
}

/** Whether the owner sees all of it, with nothing over it. */
function seen(el: HTMLElement) {
  const box = el.getBoundingClientRect();
  if (!box.height || box.top < 0 || box.bottom > window.innerHeight || el.closest("[inert]"))
    return false;
  const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return !!at && (el.contains(at) || at.contains(el));
}
const controls = "button:not(:disabled), a[href], [tabindex]";
const all = (places: string[]) =>
  places.flatMap((place) => [...document.querySelectorAll<HTMLElement>(place)]);
const about = (projectId: string, id: string) =>
  `[data-about="${CSS.escape(`${projectId}:${id}`)}"]`;
const lineOf = (projectId: string, id: string) => `.last-answer${about(projectId, id)} .last-text`;
/** What there is of something on the screen: its row or its card, its title, or the line about the answer. */
function placesOf(projectId: string, id: string) {
  const [own, full] = [CSS.escape(id), CSS.escape(`${projectId}:${id}`)];
  return all([
    `.ip-rows [data-nav="${own}"]`,
    // In a narrow window that is behind the page of it.
    `.inbox-detail[data-nav="${own}"] h2`,
    `[data-row="${own}"]`,
    `[data-row="${full}"]`,
    `[data-nav="item:${own}"]`,
    lineOf(projectId, id),
    `:is(.issue-panel, .req-panel)${about(projectId, id)} :is(h2, h3[tabindex])`,
  ]);
}
/** Its page in a small window that has no room for the list. The title can be under the box there. */
const alonePage = (id: string) =>
  document.querySelector(".ip-rows")
    ? []
    : all([`.inbox-detail[data-nav="${CSS.escape(id)}"] h2`]).filter((h) => !h.closest("[inert]"));
/** The same in the issue panel, where the owner still is when they answered it there. */
function inPanel(projectId: string, id: string) {
  const panel = `.issue-panel${about(projectId, id)}`;
  return all([`${panel} ${lineOf(projectId, id)}`, `${panel} h2`]);
}
/** How many frames a page gets to draw what was saved, or what came back. */
const frames = 20;
/** The title of what is open in it. An issue has a second one above its Details, for while they show. */
export const titleIn = (panel: Element | null | undefined) =>
  [...(panel?.querySelectorAll<HTMLElement>("h2") ?? [])].find((h) => h.checkVisibility());
/**
 * The button that was pressed in the issue panel goes as soon as the page shows what was saved,
 * and the focus stays in the panel then, on its title.
 */
export function staysIn(panel: Element | null | undefined) {
  let next = 0;
  const look = (left: number) => {
    if (document.activeElement === document.body) titleIn(panel)?.focus({ preventScroll: true });
    if (left > 0) next = requestAnimationFrame(() => look(left - 1));
  };
  look(frames);
  return () => cancelAnimationFrame(next);
}

/** What the focus was put on last. */
let put: Element | undefined;
/**
 * To what was taken back, where that is on the screen, unless the owner has the focus somewhere
 * by then. Else it stays on what the bar says. A card can still be drawn at its old place first.
 */
export function atThing(projectId: string, ids: readonly string[]) {
  put = undefined;
  const look = (left: number) =>
    requestAnimationFrame(() => {
      const on = document.activeElement;
      const lost = !on || on === document.body;
      if (put && on === put) {
        if (left > 0) look(left - 1);
        return;
      }
      if (!lost && on !== inBarNow()) return;
      if (document.querySelector("dialog[open]")) return;
      const there = pressedIn === "panel" ? ids.flatMap((id) => inPanel(projectId, id)) : [];
      const places = there.length ? there : ids.flatMap((id) => placesOf(projectId, id));
      const found = places.find(seen) ?? ids.flatMap(alonePage)[0];
      const to = found?.matches(controls) ? found : found?.querySelector<HTMLElement>(controls);
      if (to) {
        to.focus({ preventScroll: seen(to) });
        put = to;
      } else if (lost) inBar();
      if (left > 0) look(left - 1);
    });
  look(frames);
}

const twiceMs = 600;
/** Whether the owner is where Undo left them, and hasn't gone on from there. */
const stillThere = ({ target }: Event) =>
  target === put ||
  target === document.body ||
  (target instanceof Element && !!target.closest(".answers, .last-answer"));
/**
 * Undo was pressed, or the × that closes the bar, and what comes in its place or under the focus
 * must not hear the second half of a double-click, or another Enter.
 */
export function onlyOnce() {
  const until = performance.now() + twiceMs;
  const heard = (e: Event) => {
    if (performance.now() > until) return;
    const again =
      e instanceof KeyboardEvent ? isPress(e) && stillThere(e) : (e as MouseEvent).detail > 1;
    if (!again) return;
    e.preventDefault();
    e.stopPropagation();
  };
  // The second press of the mouse would also take the focus off what came back.
  const presses = ["keydown", "mousedown", "click"];
  for (const one of presses) window.addEventListener(one, heard, true);
  setTimeout(() => {
    for (const one of presses) window.removeEventListener(one, heard, true);
  }, twiceMs);
}

/** Where the bar is: over the issue panel, or over the page beside that. */
export type Where = "panel" | "page";
let pressedIn: Where = "page";
const isPress = (e: Event): e is KeyboardEvent =>
  e instanceof KeyboardEvent && (e.key === "Enter" || e.key === " ");
/** How soon Enter or Space after the last one is the second half of a double press. */
const quickMs = 500;
let pressedAt = Number.NEGATIVE_INFINITY;
let quick = false;
/**
 * Whether the key that is down is the second half of a double press, or still down since the first.
 * An answer puts the focus on Undo, which must not hear either.
 */
export const secondPress = () => quick;
/** Where the owner pressed last. In a dialog or in the bar they are still where they were. */
export const lastPressed = () => pressedIn;
export function useLastPressed() {
  useEffect(() => {
    const heard = (e: Event) => {
      const { target, timeStamp } = e;
      quick = isPress(e) && (e.repeat || timeStamp - pressedAt < quickMs);
      pressedAt = isPress(e) ? timeStamp : Number.NEGATIVE_INFINITY;
      if (!(target instanceof Element) || target.closest("dialog")) return;
      const bar = target.closest<HTMLElement>(".answers");
      pressedIn = (bar ? bar.dataset.in === "panel" : target.closest(".issue-panel"))
        ? "panel"
        : "page";
    };
    for (const one of ["pointerdown", "keydown"]) window.addEventListener(one, heard, true);
    return () => {
      for (const one of ["pointerdown", "keydown"]) window.removeEventListener(one, heard, true);
    };
  }, []);
}

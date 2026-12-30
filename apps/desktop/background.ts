import type { App, BrowserWindow } from "electron";
import type { Held } from "../../packages/contracts";
import { startsProgram } from "./programs";

/**
 * Hub stays open without its window, when the owner wants that (B118, ADR 0065): closing the
 * window hides it, and the menu bar, or the notification area on Windows, brings it back or
 * quits. Off, which it is until they choose it, closing the window quits as it always has.
 *
 * What the page has yet to save holds the window (B60), and so does what the owner typed, but only
 * when Hub ends: a hidden window keeps that (B91). Main holds it, not the page: Chromium gives a
 * page about a second to object to closing and then closes it, so a busy page would lose the
 * answer. The page saves or asks, and then says whether to go on. It doesn't close the window
 * itself, which would destroy it without a word to main (B118).
 *
 * The parts of Electron come in from main.ts, so this has a test without a window.
 */
export type HubWindow = Pick<
  BrowserWindow,
  | "on"
  | "once"
  | "isDestroyed"
  | "isFullScreen"
  | "isMinimized"
  | "setFullScreen"
  | "restore"
  | "hide"
  | "show"
  | "focus"
  | "close"
  | "destroy"
>;
/** How long a quit may wait for an answer that is still being saved, before it counts as called off. */
export const quitWaitsMs = 30_000;
/** The second click of a double one is none of its own. */
const doubleMs = 1000;
const nothing: Held = { saving: false, typed: false, asks: false };

export function background({
  win,
  app,
  stayOpen,
  ask,
  tray,
  seen,
  told,
}: {
  win: HubWindow;
  app: Pick<App, "on" | "quit">;
  /** The owner's setting, as it is now. */
  stayOpen: () => boolean;
  /** Has the page save what it holds, and ask the owner first when Hub ends. */
  ask: (ends: boolean) => void;
  /** Puts Hub in the menu bar, and gives back what takes it out again. */
  tray: (menu: { open: () => void; quit: () => void }) => () => void;
  /** Whether the window can be seen, for whatever only runs while it can. */
  seen: (visible: boolean) => void;
  /** Says once that Hub is still open. */
  told: () => void;
}) {
  let quitting = false;
  let held = nothing;
  /** Since when the page has been at that, whether Hub ends after it, and whether it was told twice. */
  let closing: { at: number; ends: boolean; twice?: true } | undefined;
  /** This close comes from the page, which is done. */
  let through = false;
  let calledOff: ReturnType<typeof setTimeout> | undefined;
  let hidden = false;
  let said = false;
  let remove: (() => void) | undefined;
  const quits = () => {
    quitting = true;
    clearTimeout(calledOff);
  };
  /**
   * A quit that something may still stop: after a while it counts as called off, or the next close
   * would end Hub without a word. A question to the owner takes as long as they like.
   */
  const mayQuit = () => {
    clearTimeout(calledOff);
    if (held.asks) return;
    calledOff = setTimeout(() => {
      quitting = false;
    }, quitWaitsMs);
    calledOff.unref?.();
  };
  function show() {
    if (win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    if (hidden) {
      hidden = false;
      seen(true);
    }
    win.show();
    win.focus();
  }
  function hide() {
    if (win.isDestroyed()) return;
    hidden = true;
    win.hide();
    seen(false);
    if (said) return;
    said = true;
    told();
  }
  /** Hides the window instead of closing it, if that is what the owner wants now. */
  function leave() {
    if (quitting || !stayOpen()) return false;
    if (!win.isFullScreen()) hide();
    else {
      // macOS leaves an empty screen behind when a window is hidden in full screen.
      win.once("leave-full-screen", hide);
      win.setFullScreen(false);
    }
    return true;
  }
  /** The menu bar has Hub exactly while the setting is on. */
  function update() {
    if (stayOpen() && !remove) remove = tray({ open: show, quit: () => app.quit() });
    else if (!stayOpen() && remove) {
      remove();
      remove = undefined;
      // Without it a hidden window could only be found by starting Hub again.
      if (hidden) show();
    }
  }
  app.on("before-quit", quits);
  // Windows ends the session without asking the app to quit, and another program may stop it.
  win.on("query-session-end", () => {
    quits();
    mayQuit();
  });
  win.on("session-end", quits);
  app.on("activate", show);
  // The owner started Hub again. An app that started one of Hub's programs in a wrong way did not
  // (PH-146), and a Hub that isn't as new as this one still tells of that.
  app.on("second-instance", (_event, argv) => {
    if (!startsProgram(argv)) show();
  });
  // This is the last to hear of a close: a move of folders comes first, and may have stopped it.
  win.on("close", (event) => {
    if (event.defaultPrevented) {
      // The window is closed again once the folder is there, and that still quits.
      if (quitting) mayQuit();
      return;
    }
    const ends = quitting || !stayOpen();
    if (!through && (held.saving || (held.typed && ends))) {
      event.preventDefault();
      if (quitting) mayQuit();
      // One that only hid the window asked nothing.
      if (!closing || (ends && !closing.ends)) {
        closing = { at: Date.now(), ends };
        return ask(ends);
      }
      if (Date.now() - closing.at <= doubleMs) return;
      // They answer the question with it, and what is on its way is still saved first.
      if (held.asks && held.saving && !closing.twice) {
        closing = { at: Date.now(), ends, twice: true };
        return ask(ends);
      }
      // A second one goes through, so a page or a write that never comes back can't trap the
      // owner. What it still saves goes on when the window is only hidden.
      closing = undefined;
      if (!leave()) win.destroy();
      return;
    }
    closing = undefined;
    if (leave()) event.preventDefault();
  });
  /** What the page would lose now. `close` is what came of a close it was told about. */
  function hold(what: Held, close?: boolean) {
    const asked = held.asks;
    held = what;
    if (!closing) return;
    if (close === undefined) {
      // They may not have the window in sight.
      if (what.asks) {
        clearTimeout(calledOff);
        if (!asked) show();
      } else if (asked && quitting) mayQuit();
      return;
    }
    if (close) {
      through = true;
      win.close();
      through = false;
    } else {
      quitting = false;
      clearTimeout(calledOff);
    }
    // Whatever stopped it, the next one asks again.
    closing = undefined;
  }
  win.on("closed", () => {
    clearTimeout(calledOff);
    remove?.();
    remove = undefined;
  });
  update();
  return { update, show, hold };
}

/**
 * Hub's mark for the menu bar, drawn here because Hub has no icon files: a hub with a ring
 * around it, as raw pixels, each blue, green, red and how opaque it is.
 */
export function trayPixels(size: number, [red, green, blue]: readonly [number, number, number]) {
  const pixels = Buffer.alloc(size * size * 4);
  const middle = (size - 1) / 2;
  const edge = (distance: number, from: number, to: number) =>
    Math.max(0, Math.min(1, distance - from + 0.5, to - distance + 0.5));
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const out = Math.hypot(x - middle, y - middle);
      const ring = edge(out, size * 0.33, size * 0.44);
      const dot = edge(out, -1, size * 0.17);
      const spoke =
        out < size * 0.36 && out > size * 0.1 && Math.abs(x - middle) < size * 0.05 ? 1 : 0;
      const opaque = Math.max(ring, dot, spoke);
      // Electron takes colours already multiplied by how opaque they are.
      pixels.set(
        [blue, green, red, 255].map((c) => Math.round(c * opaque)),
        (y * size + x) * 4,
      );
    }
  return pixels;
}

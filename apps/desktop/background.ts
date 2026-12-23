import type { App, BrowserWindow } from "electron";

/**
 * Hub stays open without its window, when the owner wants that (B118, ADR 0065): closing the
 * window hides it, and the menu bar, or the notification area on Windows, brings it back or
 * quits. Off, which it is until they choose it, closing the window quits as it always has.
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
>;
/** How long a quit may wait for an answer that is still being saved, before it counts as called off. */
export const quitWaitsMs = 30_000;

export function background({
  win,
  app,
  stayOpen,
  tray,
  seen,
  told,
}: {
  win: HubWindow;
  app: Pick<App, "on" | "quit">;
  /** The owner's setting, as it is now. */
  stayOpen: () => boolean;
  /** Puts Hub in the menu bar, and gives back what takes it out again. */
  tray: (menu: { open: () => void; quit: () => void }) => () => void;
  /** Whether the window can be seen, for whatever only runs while it can. */
  seen: (visible: boolean) => void;
  /** Says once that Hub is still open. */
  told: () => void;
}) {
  let quitting = false;
  let calledOff: ReturnType<typeof setTimeout> | undefined;
  let hidden = false;
  let said = false;
  let remove: (() => void) | undefined;
  const quits = () => {
    quitting = true;
    clearTimeout(calledOff);
  };
  /** A quit that something may still stop: after a while it counts as called off. */
  const mayQuit = () => {
    clearTimeout(calledOff);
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
  app.on("second-instance", show);
  // This is the last to hear of a close: a move of folders or an answer that still waits comes
  // first, and may have stopped it.
  win.on("close", (event) => {
    if (event.defaultPrevented) {
      // The window is closed again once the answer is saved, and that still quits. After a
      // while the quit is over, or the next close would end Hub without a word.
      if (quitting) mayQuit();
      return;
    }
    if (leave()) event.preventDefault();
  });
  win.on("closed", () => {
    clearTimeout(calledOff);
    remove?.();
    remove = undefined;
  });
  update();
  return { update, show, leave };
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

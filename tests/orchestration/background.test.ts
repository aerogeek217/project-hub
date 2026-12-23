import { EventEmitter } from "node:events";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { background, type HubWindow, quitWaitsMs, trayPixels } from "../../apps/desktop/background";

/* Hub stays open without its window (B118), with stand-ins for Electron's window and app. */
function desk(on = true) {
  const setting = { stayOpen: on };
  const state = { visible: true, destroyed: false, full: false, quits: 0, told: 0, trays: 0 };
  const seen: boolean[] = [];
  const before: ((event: { preventDefault: () => void }) => void)[] = [];
  let menu: { open: () => void; quit: () => void } | undefined;
  const app = Object.assign(new EventEmitter(), {
    quit() {
      state.quits++;
      app.emit("before-quit");
      close();
    },
  });
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => state.destroyed,
    isFullScreen: () => state.full,
    isMinimized: () => false,
    restore: () => {},
    focus: () => {},
    hide: () => {
      state.visible = false;
    },
    show: () => {
      state.visible = true;
    },
    setFullScreen: (full: boolean) => {
      state.full = full;
      setTimeout(() => win.emit("leave-full-screen"), 10);
    },
  });
  function close() {
    let prevented = false;
    const event = {
      preventDefault: () => {
        prevented = true;
      },
      get defaultPrevented() {
        return prevented;
      },
    };
    for (const listen of before) listen(event);
    win.emit("close", event);
    if (prevented) return;
    state.destroyed = true;
    state.visible = false;
    win.emit("closed");
  }
  const stay = background({
    win: win as unknown as HubWindow,
    app: app as never,
    stayOpen: () => setting.stayOpen,
    tray: (given) => {
      menu = given;
      state.trays++;
      return () => {
        state.trays--;
      };
    },
    seen: (visible) => seen.push(visible),
    told: () => {
      state.told++;
    },
  });
  return { app, win, setting, state, seen, before, stay, close, menu: () => menu };
}
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test("while it's off, closing the window closes it and nothing is in the menu bar (B118)", () => {
  const d = desk(false);
  expect(d.state.trays).toBe(0);
  d.close();
  expect(d.state).toMatchObject({ destroyed: true, told: 0 });
  expect(d.seen).toEqual([]);
});

test("while it's on, closing hides the window, and the menu, the dock or a second start brings it back (B118)", () => {
  const d = desk();
  expect(d.state.trays).toBe(1);
  for (const back of [
    () => d.menu()?.open(),
    () => d.app.emit("activate"),
    () => d.app.emit("second-instance"),
  ]) {
    d.close();
    expect(d.state).toMatchObject({ destroyed: false, visible: false });
    back();
    expect(d.state.visible).toBe(true);
  }
  expect(d.seen).toEqual([false, true, false, true, false, true]);
  // It says so once, not at every close.
  expect(d.state.told).toBe(1);
});

test("Quit quits, from the menu bar and from the system (B118)", () => {
  const menu = desk();
  menu.close();
  menu.menu()?.quit();
  expect(menu.state).toMatchObject({ destroyed: true, trays: 0 });
  const system = desk();
  system.win.emit("session-end");
  system.close();
  expect(system.state.destroyed).toBe(true);
});

test("a quit that waits for an answer to be saved still quits, and one called off is forgotten (B118)", () => {
  const d = desk();
  let waits = true;
  d.before.push((event) => {
    if (waits) event.preventDefault();
  });
  d.app.quit();
  expect(d.state.destroyed).toBe(false);
  // The page has saved it, and closes the window itself.
  waits = false;
  d.close();
  expect(d.state.destroyed).toBe(true);
  const off = desk();
  waits = true;
  off.before.push((event) => {
    if (waits) event.preventDefault();
  });
  off.app.quit();
  vi.advanceTimersByTime(quitWaitsMs + 1);
  waits = false;
  off.close();
  expect(off.state).toMatchObject({ destroyed: false, visible: false });
});

test("an answer that waits is saved before the window is hidden (B118)", () => {
  const d = desk();
  let waits = true;
  d.before.push((event) => {
    if (waits) event.preventDefault();
  });
  d.close();
  expect(d.state.visible).toBe(true);
  waits = false;
  d.close();
  expect(d.state).toMatchObject({ destroyed: false, visible: false });
});

test("switched off while hidden, the window comes back, and switched on it counts at once (B118)", () => {
  const d = desk();
  d.close();
  d.setting.stayOpen = false;
  d.stay.update();
  expect(d.state).toMatchObject({ visible: true, trays: 0 });
  d.setting.stayOpen = true;
  d.stay.update();
  d.stay.update();
  expect(d.state.trays).toBe(1);
  d.close();
  expect(d.state).toMatchObject({ destroyed: false, visible: false });
});

test("a window in full screen leaves that first (B118)", () => {
  const d = desk();
  d.state.full = true;
  d.close();
  expect(d.state.visible).toBe(true);
  vi.advanceTimersByTime(20);
  expect(d.state).toMatchObject({ full: false, visible: false, destroyed: false });
});

test("the mark is drawn, clear at the corners and solid in the middle (B118)", () => {
  const pixels = trayPixels(36, [47, 160, 134]);
  expect(pixels).toHaveLength(36 * 36 * 4);
  const at = (x: number, y: number) => [...pixels.subarray((y * 36 + x) * 4, (y * 36 + x) * 4 + 4)];
  expect(at(0, 0)).toEqual([0, 0, 0, 0]);
  expect(at(18, 18)).toEqual([134, 160, 47, 255]);
});

test("a second close with an answer that can't be saved hides too, and never while quitting (B118)", () => {
  const d = desk();
  expect(d.stay.leave()).toBe(true);
  expect(d.state).toMatchObject({ visible: false, destroyed: false });
  d.setting.stayOpen = false;
  expect(d.stay.leave()).toBe(false);
  d.setting.stayOpen = true;
  d.app.emit("before-quit");
  expect(d.stay.leave()).toBe(false);
});

test("a shutdown of Windows that another program stopped is forgotten (B118)", () => {
  const d = desk();
  d.win.emit("query-session-end", {});
  vi.advanceTimersByTime(quitWaitsMs + 1);
  d.close();
  expect(d.state).toMatchObject({ visible: false, destroyed: false });
  // One that goes on ends Hub.
  d.win.emit("query-session-end", {});
  d.close();
  expect(d.state.destroyed).toBe(true);
});

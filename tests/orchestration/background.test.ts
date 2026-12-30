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
  const asked: boolean[] = [];
  Object.assign(win, {
    close,
    destroy: () => {
      state.destroyed = true;
      state.visible = false;
      win.emit("closed");
    },
  });
  const stay = background({
    win: win as unknown as HubWindow,
    app: app as never,
    stayOpen: () => setting.stayOpen,
    ask: (ends) => asked.push(ends),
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
  return { app, win, setting, state, seen, before, stay, close, asked, menu: () => menu };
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
    () => d.app.emit("second-instance", {}, ["C:\\Project Hub\\Project Hub.exe"]),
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

test("an app that starts the client in a wrong way leaves the window where it is (PH-146)", () => {
  const d = desk();
  const shown = vi.spyOn(d.win, "show");
  const front = vi.spyOn(d.win, "focus");
  const exe = "C:\\Project Hub\\Project Hub.exe";
  for (const argv of [
    [exe, "C:\\Project Hub\\resources\\client.cjs", "mcp", "--grant-file", "C:\\agents\\a.grant"],
    // Chromium may put its own words first.
    [exe, "--allow-file-access-from-files", "C:/Project Hub/resources/Client.cjs", "mcp"],
    [exe, "/Applications/Project Hub.app/Contents/Resources/hook.cjs", "/data/approvals"],
  ])
    d.app.emit("second-instance", {}, argv);
  expect([shown.mock.calls, front.mock.calls]).toEqual([[], []]);
  // The owner's own second start still brings it to the front, also with a profile.
  d.app.emit("second-instance", {}, [exe]);
  d.app.emit("second-instance", {}, [exe, "--profile=preview"]);
  expect([shown.mock.calls.length, front.mock.calls.length]).toEqual([2, 2]);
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

/** What the page says of itself. */
const page = { saving: false, typed: false, asks: false };
const saving = { ...page, saving: true };
const typed = { ...page, typed: true };
const asks = { ...typed, asks: true };

test("an answer that waits is saved before the window is hidden (B118)", () => {
  const d = desk();
  d.stay.hold(saving);
  d.close();
  expect(d.state.visible).toBe(true);
  expect(d.asked).toEqual([false]);
  d.stay.hold(page);
  d.stay.hold(page, true);
  expect(d.state).toMatchObject({ destroyed: false, visible: false });
});

test("only a close that ends Hub asks about what the owner typed (B91)", () => {
  const d = desk();
  d.stay.hold(typed);
  d.close();
  expect(d.state).toMatchObject({ destroyed: false, visible: false });
  expect(d.asked).toEqual([]);
  // The question needs the window.
  d.menu()?.quit();
  expect(d.asked).toEqual([true]);
  d.stay.hold(asks);
  expect(d.state).toMatchObject({ destroyed: false, visible: true });
  // Kept open, the quit is over, and closing the window only hides it again.
  d.stay.hold(typed, false);
  d.close();
  expect(d.state).toMatchObject({ destroyed: false, visible: false });
  d.menu()?.quit();
  expect(d.asked).toEqual([true, true]);
  // With the setting off, closing the window ends Hub.
  const off = desk(false);
  off.stay.hold(typed);
  off.close();
  expect(off.asked).toEqual([true]);
  off.stay.hold(asks);
  off.stay.hold(typed, true);
  expect(off.state.destroyed).toBe(true);
});

test("a quit asks though the window was only about to be hidden (B91)", () => {
  const d = desk();
  d.stay.hold({ ...saving, typed: true });
  d.close();
  vi.advanceTimersByTime(3000);
  d.menu()?.quit();
  expect(d.asked).toEqual([false, true]);
  expect(d.state).toMatchObject({ destroyed: false, visible: true });
});

test("the owner has as long as they like for the question, and a second quit goes through (B91)", () => {
  const quits = () => {
    const d = desk();
    d.stay.hold(typed);
    d.menu()?.quit();
    d.stay.hold(asks);
    vi.advanceTimersByTime(2 * quitWaitsMs);
    return d;
  };
  const yes = quits();
  yes.stay.hold(typed, true);
  expect(yes.state.destroyed).toBe(true);
  const twice = quits();
  twice.menu()?.quit();
  expect(twice.state.destroyed).toBe(true);
  // The second click of a double one is no answer.
  const double = desk();
  double.stay.hold(typed);
  double.menu()?.quit();
  double.menu()?.quit();
  expect(double.asked).toEqual([true]);
  expect(double.state.destroyed).toBe(false);
  // What is still being saved holds the second one too, once.
  const saves = () => {
    const d = desk();
    d.stay.hold({ ...saving, typed: true });
    d.menu()?.quit();
    d.stay.hold({ ...asks, saving: true });
    vi.advanceTimersByTime(3000);
    d.menu()?.quit();
    expect(d.asked).toEqual([true, true]);
    expect(d.state.destroyed).toBe(false);
    return d;
  };
  const waits = saves();
  waits.stay.hold({ ...saving, typed: true });
  waits.stay.hold(typed);
  waits.stay.hold(typed, true);
  expect(waits.state.destroyed).toBe(true);
  // A page or a store that never comes back can't trap them.
  const stuck = saves();
  vi.advanceTimersByTime(3000);
  stuck.menu()?.quit();
  expect(stuck.state.destroyed).toBe(true);
  // After it, what is saved has its time again.
  const slow = quits();
  slow.stay.hold({ ...saving, typed: true });
  vi.advanceTimersByTime(quitWaitsMs + 1);
  slow.stay.hold(typed, true);
  expect(slow.state).toMatchObject({ destroyed: false, visible: false });
});

test("a Hub that didn't end after Close Hub asks again the next time (B91)", () => {
  // An answer couldn't be saved, so the page says that it stays.
  const d = desk(false);
  d.stay.hold({ ...saving, typed: true });
  d.close();
  d.stay.hold({ ...asks, saving: true });
  d.stay.hold({ ...saving, typed: true });
  d.stay.hold(typed);
  d.stay.hold(typed, false);
  vi.advanceTimersByTime(3000);
  d.close();
  expect(d.asked).toEqual([true, true]);
  expect(d.state.destroyed).toBe(false);
  // A folder was moving, which stops every close until it is there.
  const moves = desk(false);
  let moving = true;
  moves.before.push((event) => {
    if (moving) event.preventDefault();
  });
  moves.stay.hold(typed);
  moving = false;
  moves.close();
  moves.stay.hold(asks);
  moving = true;
  moves.stay.hold(typed, true);
  expect(moves.state.destroyed).toBe(false);
  moving = false;
  vi.advanceTimersByTime(3000);
  moves.close();
  expect(moves.asked).toEqual([true, true]);
  expect(moves.state.destroyed).toBe(false);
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
  const second = (on: boolean, close: (d: ReturnType<typeof desk>) => void) => {
    const d = desk(on);
    d.stay.hold(saving);
    close(d);
    expect(d.state).toMatchObject({ visible: true, destroyed: false });
    vi.advanceTimersByTime(3000);
    close(d);
    return d.state;
  };
  expect(second(true, (d) => d.close())).toMatchObject({ visible: false, destroyed: false });
  expect(second(false, (d) => d.close()).destroyed).toBe(true);
  expect(second(true, (d) => d.menu()?.quit()).destroyed).toBe(true);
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

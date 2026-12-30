import { BrowserWindow, screen, session } from "electron";
import { answerOf, type Question, questionPage, yesAfter } from "../../packages/core/question";

/*
 * What Hub asks before something that only the owner may allow (PH-180, ADR 0205). It has a window
 * of its own that the main process opens, so the page and the agents can't open, read or answer it.
 * It has no preload and runs no script, not even Hub's. All it can do is go to one of the addresses
 * its buttons have, which Hub stops and takes as the answer. Cancel has the focus, and Escape or
 * closing the window says the same.
 */
/** A long text, such as a command, gets a wider window. */
const widthOf = ({ detail = "" }: Question) => (detail.length > 600 ? 640 : 480);
const least = 170;
/** Its own, in memory: nothing in it loads anything from anywhere. */
const place = "question";
const locked = new WeakSet<Electron.Session>();
function own() {
  const has = session.fromPartition(place, { cache: false });
  if (locked.has(has)) return has;
  locked.add(has);
  has.webRequest.onBeforeRequest(({ url }, go) => go({ cancel: !url.startsWith("data:") }));
  has.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
  has.setPermissionCheckHandler(() => false);
  return has;
}
/** The number of the button they pressed, where the first is Cancel. */
export async function askOwner(win: BrowserWindow, question: Question): Promise<number> {
  if (win.isDestroyed()) return 0;
  // Behind another window, or in the tray, nobody would see that Hub waits.
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  const width = widthOf(question);
  const box = new BrowserWindow({
    ...{ parent: win, modal: true, show: false, width, height: least, useContentSize: true },
    ...{ resizable: false, minimizable: false, maximizable: false, fullscreenable: false },
    ...{ title: "Project Hub", backgroundColor: "#ffffff", skipTaskbar: true },
    webPreferences: {
      ...{ session: own(), sandbox: true, contextIsolation: true, nodeIntegration: false },
      ...{ javascript: false, devTools: false, spellcheck: false, enablePreferredSizeMode: true },
    },
  });
  box.removeMenu();
  const page = box.webContents;
  return new Promise((done) => {
    let said = 0;
    let shown = Number.POSITIVE_INFINITY;
    const answer = (n: number) => {
      said = n;
      if (!box.isDestroyed()) box.close();
    };
    page.setWindowOpenHandler(() => ({ action: "deny" }));
    page.on("will-navigate", (event) => {
      event.preventDefault();
      const n = answerOf(event.url, question.buttons.length);
      if (n === 0 || (n && performance.now() - shown >= yesAfter)) answer(n);
    });
    page.on("before-input-event", (event, { type, key }) => {
      if (type !== "keyDown" || key !== "Escape") return;
      event.preventDefault();
      answer(0);
    });
    // As high as what it says, if the screen is. What doesn't fit scrolls, with yes at its end.
    page.on("preferred-size-changed", (_event, { height }) => {
      const over = win.getBounds();
      const { workArea: free } = screen.getDisplayMatching(over);
      const most = Math.max(least, Math.round(free.height * 0.85));
      box.setContentSize(width, Math.min(most, Math.max(least, height)));
      const mine = box.getBounds();
      const inside = (at: number, from: number, room: number) =>
        Math.round(Math.max(from, Math.min(at, from + room)));
      box.setPosition(
        inside(over.x + (over.width - mine.width) / 2, free.x, free.width - mine.width),
        inside(over.y + (over.height - mine.height) / 2, free.y, free.height - mine.height),
      );
    });
    page.on("render-process-gone", () => answer(0));
    // Another program can close Hub's window while this waits.
    const gone = () => answer(0);
    win.once("closed", gone);
    box.once("closed", () => {
      win.removeListener("closed", gone);
      if (!win.isDestroyed()) win.focus();
      done(said);
    });
    page.once("did-finish-load", () => {
      box.show();
      shown = performance.now();
      page.focus();
    });
    box.loadURL(questionPage(question)).catch(() => answer(0));
  });
}

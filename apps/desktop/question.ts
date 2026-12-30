import { BrowserWindow, session } from "electron";
import { answerOf, type Question, questionPage } from "../../packages/core/question";

/*
 * What Hub asks before something that only the owner may allow (PH-180, ADR 0205). It has a window
 * of its own that the main process opens, so the page and the agents can't open, read or answer it.
 * It has no preload and runs no script, not even Hub's. All it can do is go to one of the addresses
 * its buttons have, which Hub stops and takes as the answer. Cancel has the focus, and Escape or
 * closing the window says the same.
 */
const width = 480;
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
    const answer = (n: number) => {
      said = n;
      if (!box.isDestroyed()) box.close();
    };
    page.setWindowOpenHandler(() => ({ action: "deny" }));
    page.on("will-navigate", (event) => {
      event.preventDefault();
      const n = answerOf(event.url, question.buttons.length);
      if (n !== undefined) answer(n);
    });
    page.on("before-input-event", (event, { type, key }) => {
      if (type !== "keyDown" || key !== "Escape") return;
      event.preventDefault();
      answer(0);
    });
    // As high as what it says. More than fits scrolls above the buttons.
    page.on("preferred-size-changed", (_event, { height }) => {
      const most = Math.max(least, Math.round(win.getBounds().height * 0.85));
      box.setContentSize(width, Math.min(most, Math.max(least, height)));
      const [over, mine] = [win.getBounds(), box.getBounds()];
      box.setPosition(
        Math.round(over.x + (over.width - mine.width) / 2),
        Math.round(over.y + (over.height - mine.height) / 2),
      );
    });
    page.on("render-process-gone", () => answer(0));
    box.once("closed", () => {
      if (!win.isDestroyed()) win.focus();
      done(said);
    });
    // Another program can close Hub's window while this waits.
    win.once("closed", () => answer(0));
    page.once("did-finish-load", () => {
      box.show();
      page.focus();
    });
    box.loadURL(questionPage(question)).catch(() => answer(0));
  });
}

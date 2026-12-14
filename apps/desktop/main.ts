import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, ipcMain, session } from "electron";
import { list } from "../../packages/core";
import { openCatalog } from "../../packages/sqlite";

const smoke = process.argv.includes("--smoke");
app
  .whenReady()
  .then(async () => {
    const store = openCatalog(smoke ? ":memory:" : join(app.getPath("userData"), "catalog.sqlite"));
    app.once("will-quit", () => store.close());
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) =>
      callback(false),
    );
    session.defaultSession.setPermissionCheckHandler(() => false);
    const page = join(__dirname, "web", "index.html");
    const win = new BrowserWindow({
      width: 1240,
      height: 840,
      show: !smoke,
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(__dirname, "preload.cjs"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    ipcMain.handle("portfolio:list", (event, ...args) => {
      if (
        args.length ||
        event.senderFrame !== win.webContents.mainFrame ||
        event.senderFrame.url !== pathToFileURL(page).href
      )
        throw Error("Invalid caller");
      return list(store);
    });
    await win.loadFile(page);
    if (smoke) {
      const ok = await win.webContents.executeJavaScript(
        `(async()=>{for(let i=0;i<100;i++){if(document.querySelector('[data-empty="local"]'))return !window.require;await new Promise(resolve=>setTimeout(resolve,50))}return false})()`,
      );
      app.exit(ok ? 0 : 1);
    }
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
app.on("window-all-closed", () => app.quit());

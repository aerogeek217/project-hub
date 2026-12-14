import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog, type IpcMainInvokeEvent, ipcMain, session } from "electron";
import { change, coverKey, type Result } from "../../packages/contracts";
import { Conflict, list } from "../../packages/core";
import { openCatalog } from "../../packages/sqlite";
import { dailyBackup, saveBackup } from "../../packages/sqlite/recovery";

const smoke = process.argv.includes("--smoke");
app
  .whenReady()
  .then(async () => {
    const path = join(app.getPath("userData"), "catalog.sqlite");
    const store = await openCatalog(smoke ? ":memory:" : path);
    if (!smoke) {
      const schedule = () =>
        dailyBackup(path).catch(() =>
          dialog.showErrorBox(
            "Backup failed",
            "Check your profile permissions and free disk space. Use Back up to retry.",
          ),
        );
      await schedule();
      setInterval(schedule, 3600000).unref();
    }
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
    function authorize(event: IpcMainInvokeEvent) {
      if (
        event.senderFrame !== win.webContents.mainFrame ||
        event.senderFrame.url !== pathToFileURL(page).href
      )
        throw Error("Invalid caller");
    }
    ipcMain.handle("portfolio:list", (event, ...args) => {
      authorize(event);
      if (args.length) throw Error("Invalid request");
      return list(store);
    });
    ipcMain.handle("portfolio:save", (event, ...args): Result => {
      authorize(event);
      const parsed = change.safeParse(args[0]);
      if (
        args.length !== 2 ||
        !parsed.success ||
        (args[1] !== undefined && typeof args[1] !== "string")
      )
        return { ok: false, reason: "invalid" };
      try {
        return { ok: true, project: store.save(parsed.data, args[1]) };
      } catch (error) {
        return { ok: false, reason: error instanceof Conflict ? "conflict" : "storage" };
      }
    });
    ipcMain.handle("portfolio:cover", (event, ...args) => {
      authorize(event);
      const [id, key] = args;
      if (args.length !== 2 || typeof id !== "string" || !coverKey.safeParse(key).success)
        return null;
      return store.cover(id, key);
    });
    ipcMain.handle("portfolio:backup", async (event, ...args) => {
      authorize(event);
      if (args.length || smoke) throw Error("Invalid request");
      try {
        await saveBackup(path);
        return true;
      } catch {
        return false;
      }
    });
    await win.loadFile(page);
    if (smoke) {
      const ok = await win.webContents.executeJavaScript(
        `(async()=>{for(let i=0;i<100;i++){if(document.querySelector('[data-empty="local"]')){
        if(window.require)return false
        const request={version:2,requestId:crypto.randomUUID(),expectedRevision:0,fields:{title:"Smoke"}}
        const {project}=await window.portfolio.save(request)
        const edited=await window.portfolio.save({...request,id:project.id,requestId:crypto.randomUUID(),expectedRevision:1,fields:{title:"Updated"}})
        return edited.ok&&(await window.portfolio.list()).projects[0].history.length===2
      }await new Promise(resolve=>setTimeout(resolve,50))}return false})()`,
      );
      app.exit(ok ? 0 : 1);
    }
  })
  .catch((error) => {
    console.error(error);
    if (!smoke)
      dialog.showErrorBox(
        "Project Hub",
        "Could not open the catalog. Check disk space, permissions and catalog version.",
      );
    app.exit(1);
  });
app.on("window-all-closed", () => app.quit());

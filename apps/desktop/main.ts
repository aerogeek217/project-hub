import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  type IpcMainInvokeEvent,
  ipcMain,
  safeStorage,
  session,
} from "electron";
import { change, coverKey, type Result, type WorkResult } from "../../packages/contracts";
import { access } from "../../packages/contracts/clients";
import { report } from "../../packages/contracts/discovery";
import { draftRequest } from "../../packages/contracts/inference";
import { moveCommand } from "../../packages/contracts/moves";
import { operationRequest } from "../../packages/contracts/operations";
import { type PlanningResult, planningCommand } from "../../packages/contracts/planning";
import { workCommand } from "../../packages/contracts/work";
import { Conflict, list } from "../../packages/core";
import { generate } from "../../packages/core/inference";
import { operate } from "../../packages/core/operations";
import { InvalidPlan } from "../../packages/core/planning";
import { WorkError } from "../../packages/core/work";
import { adapters } from "../../packages/inference";
import { openChannel } from "../../packages/platform/channel";
import { execute } from "../../packages/platform/launch";
import { checkLocation, inspectLocation } from "../../packages/platform/locations";
import { shortcutSession } from "../../packages/platform/shortcuts";
import { openCatalog } from "../../packages/sqlite";
import { dailyBackup, saveBackup } from "../../packages/sqlite/recovery";
import { discoverySession, inspectTask } from "./discovery";
import { manageLaunch } from "./launch";
import { manageLocation } from "./locations";
import { moveSession } from "./moves";

const smoke = process.argv.includes("--smoke");
app
  .whenReady()
  .then(async () => {
    if (!smoke && !app.requestSingleInstanceLock()) {
      app.quit();
      return;
    }
    const path = join(app.getPath("userData"), "catalog.sqlite");
    const store = await openCatalog(smoke ? ":memory:" : path);
    if (!smoke) {
      store.ledger.recover();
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
    app.on("second-instance", () => {
      if (win.isMinimized()) win.restore();
      win.focus();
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
    const profile = app.getPath("userData");
    const destinations = moveSession(store, profile);
    let moving = false;
    win.on("close", (event) => {
      if (moving) event.preventDefault();
    });
    ipcMain.handle("portfolio:destinations", async (event, ...args) => {
      authorize(event);
      const parsed = moveCommand.safeParse(args[0]);
      if (smoke || args.length !== 1 || !parsed.success)
        return { kind: "error", reason: "invalid" };
      if (moving) return { kind: "error", reason: "busy" };
      moving = parsed.data.action === "move";
      try {
        return await destinations(parsed.data, {
          authorize: () => authorize(event),
          async choose() {
            const picked = await dialog.showOpenDialog(win, {
              title: "Choose a parent folder for projects",
              properties: ["openDirectory", "dontAddToRecent"],
            });
            authorize(event);
            return picked.canceled ? undefined : picked.filePaths[0];
          },
          async confirm(message, detail) {
            const answer = await dialog.showMessageBox(win, {
              type: "warning",
              message,
              detail,
              buttons: ["Cancel", "Move folder"],
              defaultId: 0,
              cancelId: 0,
            });
            authorize(event);
            return answer.response === 1;
          },
        });
      } finally {
        if (parsed.data.action === "move") moving = false;
      }
    });
    const shortcuts = shortcutSession(app.getPath("userData"), store.get);
    ipcMain.handle("portfolio:shortcut", async (event, ...args) => {
      authorize(event);
      if (args.length !== 1 || smoke || process.platform !== "win32")
        return { status: "unavailable", items: [] };
      return shortcuts(args[0], {
        authorize: () => authorize(event),
        async choose() {
          const result = await dialog.showOpenDialog(win, {
            title: "Choose a trusted application",
            properties: ["openFile", "dontAddToRecent"],
            filters: [{ name: "Windows applications", extensions: ["exe"] }],
          });
          authorize(event);
          return result.canceled ? undefined : result.filePaths[0];
        },
        async confirm(detail) {
          const choice = await dialog.showMessageBox(win, {
            type: "question",
            message: "Application shortcut",
            detail,
            buttons: ["Cancel", "Confirm"],
            defaultId: 0,
            cancelId: 0,
          });
          authorize(event);
          return choice.response === 1;
        },
      });
    });
    ipcMain.handle("portfolio:operate", async (event, ...args) => {
      authorize(event);
      const req = operationRequest.safeParse(args[0]);
      if (args.length !== 1 || !req.success) return { ok: false, reason: "invalid" };
      const id = req.data.projectId;
      return operate(req.data, {
        project: () => store.get(id),
        read: () => store.readOperations(id),
        write: (data, expected, updated) => {
          authorize(event);
          store.writeOperations(id, data, expected, updated);
        },
        approve: async (detail) => {
          if (smoke) return false;
          const result = await dialog.showMessageBox(win, {
            type: "question",
            message: "Approve this operation once?",
            detail,
            buttons: ["Cancel", "Approve"],
            defaultId: 0,
            cancelId: 0,
          });
          authorize(event);
          return result.response === 1;
        },
      });
    });
    // The supported desktop target uses user-bound Windows protection only.
    const vault =
      process.platform === "win32" &&
      (await safeStorage.isAsyncEncryptionAvailable().catch(() => false))
        ? {
            encrypt: (value: string) => safeStorage.encryptStringAsync(value),
            decrypt: async (bytes: Buffer) => (await safeStorage.decryptStringAsync(bytes)).result,
          }
        : undefined;
    const discover = discoverySession(
      store,
      inspectTask,
      fetch,
      smoke
        ? undefined
        : {
            vault,
            profile: app.getPath("userData"),
            key: async () => {
              const key = (await clipboard.readText()).trim();
              if (/^(sk-|github_pat_)[A-Za-z0-9_-]{20,}$/.test(key)) await clipboard.clear();
              return key;
            },
          },
    );
    ipcMain.handle("portfolio:discover", async (event, ...args) => {
      authorize(event);
      if (args.length !== 1) throw Error("Invalid request");
      return discover(args[0], {
        authorize: () => authorize(event),
        async choose() {
          if (smoke) return;
          const selected = await dialog.showOpenDialog(win, {
            title: "Scan this local folder and up to ten levels of subfolders",
            properties: ["openDirectory", "dontAddToRecent"],
          });
          return selected.canceled ? undefined : selected.filePaths[0];
        },
        async confirm(message, detail) {
          if (smoke) return false;
          const result = await dialog.showMessageBox(win, {
            type: "question",
            message,
            detail,
            buttons: ["Cancel", "Confirm"],
            defaultId: 0,
            cancelId: 0,
          });
          return result.response === 1;
        },
      });
    });
    ipcMain.handle("portfolio:preferences", (event, ...args) => {
      authorize(event);
      if (args.length !== 1) throw Error("Invalid request");
      try {
        return args[0] === undefined ? store.preferences() : store.configure(args[0]);
      } catch {
        throw Error("Invalid or protected definitions");
      }
    });
    ipcMain.handle("portfolio:list", (event, ...args) => {
      authorize(event);
      if (args.length) throw Error("Invalid request");
      return list(store);
    });
    let channel: Awaited<ReturnType<typeof openChannel>> | undefined;
    ipcMain.handle("portfolio:planning", (event, ...args) => {
      authorize(event);
      if (args.length) throw Error("Invalid request");
      return store.planning();
    });
    ipcMain.handle("portfolio:plan", async (event, ...args): Promise<PlanningResult> => {
      authorize(event);
      const parsed = planningCommand.safeParse(args[0]);
      if (args.length !== 1 || !parsed.success) return { ok: false, reason: "invalid" };
      try {
        return { ok: true, entry: await store.plan(parsed.data) };
      } catch (error) {
        return {
          ok: false,
          reason:
            error instanceof Conflict
              ? "conflict"
              : error instanceof InvalidPlan
                ? "invalid"
                : "storage",
        };
      }
    });
    ipcMain.handle("portfolio:usage", (event, ...args) => {
      authorize(event);
      if (args.length) throw Error("Invalid request");
      return store.ledger.used();
    });
    ipcMain.handle("portfolio:draft", async (event, ...args) => {
      authorize(event);
      const req = draftRequest.safeParse(args[0]);
      if (args.length !== 1 || !req.success) return { ok: false, reason: "invalid" };
      try {
        const project = store.get(req.data.projectId);
        if (!project) return { ok: false, reason: "conflict" };
        return await generate(project, req.data, store.ledger, adapters);
      } catch {
        return { ok: false, reason: "storage" };
      }
    });
    let granting = false;
    app.once("will-quit", () => channel?.close());
    ipcMain.handle("portfolio:access", async (event, ...args) => {
      authorize(event);
      const parsed = access.safeParse(args[0]);
      if (smoke || args.length !== 1 || !parsed.success) throw Error("Invalid request");
      const action = parsed.data;
      if (action.type === "status")
        return channel && channel.info.expires > Date.now() ? channel.info : null;
      if (granting) throw Error("Busy");
      if (action.type === "revoke") {
        channel?.close();
        channel = undefined;
        return null;
      }
      const p = store.get(action.projectId);
      if (!p) throw Error("Unknown project");
      granting = true;
      try {
        const choice = await dialog.showMessageBox(win, {
          type: "question",
          message: action.write
            ? "Allow work updates for one hour?"
            : "Allow work listing for one hour?",
          detail: [
            JSON.stringify(p.title.replace(/[\p{Cc}\p{Cf}]/gu, " ")),
            p.id,
            "Shares the project title and work list, including titles and dependency IDs.",
            action.write
              ? "Shares work descriptions and recent activity notes. Allows issue creation, claims, progress, review, handoff and release."
              : "Read only.",
            "Replaces any existing grant. Anyone with the token can use it. Clipboard history or sync may retain it. Paste only into trusted local client settings.",
          ].join("\n\n"),
          buttons: ["Cancel", "Copy grant"],
          defaultId: 0,
          cancelId: 0,
        });
        authorize(event);
        if (choice.response !== 1) return channel?.info ?? null;
        if (store.get(p.id)?.revision !== p.revision) throw Error("Changed");
        const next = await openChannel(store, p.id, action.write);
        channel?.close();
        channel = next;
        clipboard.writeText(next.secret);
        return channel.info;
      } finally {
        granting = false;
      }
    });
    ipcMain.handle("portfolio:work", (event, ...args): WorkResult => {
      authorize(event);
      const input = workCommand.safeParse(args[0]);
      if (args.length !== 1 || !input.success) return { ok: false, reason: "invalid" };
      try {
        return { ok: true, project: store.work(input.data, "desktop-owner") };
      } catch (e) {
        return {
          ok: false,
          reason:
            e instanceof WorkError ? e.reason : e instanceof Conflict ? "conflict" : "storage",
        };
      }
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
    let launching = false;
    ipcMain.handle("portfolio:launch", async (event, ...args) => {
      authorize(event);
      if (smoke || args.length !== 1 || launching) return { ok: false, reason: "conflict" };
      launching = true;
      try {
        return await manageLaunch(store, args[0], async (detail) => {
          const answer = await dialog.showMessageBox(win, {
            type: "question",
            message: "Run this file check once?",
            detail,
            buttons: ["Cancel", "Run once"],
            defaultId: 0,
            cancelId: 0,
          });
          authorize(event);
          return answer.response === 1;
        });
      } finally {
        launching = false;
      }
    });
    ipcMain.handle("portfolio:checkLocations", async (event, ...args) => {
      authorize(event);
      if (args.length !== 1 || typeof args[0] !== "string") throw Error("Invalid request");
      const project = store.get(args[0]);
      if (!project) throw Error("Project unavailable");
      return Object.fromEntries(
        await Promise.all(project.locations.map(async (r) => [r.id, await checkLocation(r)])),
      );
    });
    ipcMain.handle("portfolio:manageLocation", async (event, ...args) => {
      authorize(event);
      if (args.length !== 1 || smoke) throw Error("Invalid request");
      return manageLocation(store, args[0], {
        async choose(kind) {
          const picked = await dialog.showOpenDialog(win, {
            title: kind === "git" ? "Choose a Git working tree" : "Choose a project folder",
            properties: ["openDirectory", "dontAddToRecent"],
          });
          return picked.canceled ? undefined : picked.filePaths[0];
        },
        async confirm(message, detail) {
          const result = await dialog.showMessageBox(win, {
            type: "question",
            message,
            detail,
            buttons: ["Cancel", "Confirm"],
            defaultId: 0,
            cancelId: 0,
          });
          authorize(event);
          return result.response === 1;
        },
      });
    });
    await win.loadFile(page);
    if (!smoke && existsSync(join(profile, "pending-move-v1.json"))) {
      await dialog.showMessageBox(win, {
        type: "warning",
        message: "Check an unfinished project move",
        detail:
          "Open Settings → Project locations to review the original and destination paths before moving more folders. No cleanup will run automatically.",
      });
    }
    if (smoke) {
      const ok = await win.webContents.executeJavaScript(
        `(async()=>{for(let i=0;i<100;i++){if(document.querySelector('[data-empty="local"]')){
        if(window.require)return false
        if(!(await window.portfolio.preferences()).statuses.some(s=>s.id==="Completed"))return false
        const request={version:2,requestId:crypto.randomUUID(),expectedRevision:0,fields:{title:"Smoke"}}
        const {project}=await window.portfolio.save(request)
        if((await window.portfolio.shortcut({type:"list"})).status!=="unavailable")return false
        const ops=await window.portfolio.operate({projectId:project.id,projectRevision:1,expected:0,action:{type:"read"}})
        if(!ops.ok||ops.data.revision!==0)return false
        const edited=await window.portfolio.save({...request,id:project.id,requestId:crypto.randomUUID(),expectedRevision:1,fields:{title:"Updated",brief:"Test context"}})
        const work=await window.portfolio.work({requestId:crypto.randomUUID(),expectedRevision:2,projectId:project.id,action:{type:"create",fields:{kind:"Issue",title:"Smoke issue"}}})
        const draft=await window.portfolio.draft({task:"resume",model:"fake",sources:["brief"],projectId:project.id,expectedRevision:3})
        const idea=await window.portfolio.plan({requestId:crypto.randomUUID(),expected:0,action:{type:"idea",title:"Idea",category:"General",prompt:"",text:"Plan"}})
        const skill=await window.portfolio.plan({requestId:crypto.randomUUID(),expected:1,action:{type:"publish",kind:"Skill",content:{title:"Test",purpose:"Inspect",steps:[{gate:true,instruction:"Check",evidence:"Notes"}]}}})
        if((await window.portfolio.destinations({action:"move",path:"."})).reason!=="invalid")return false
        if((await window.portfolio.discover({action:"scan",root:"."})).reason!=="invalid")return false
        return idea.ok&&skill.ok&&(await window.portfolio.planning()).length===2&&draft.ok&&draft.text==="Test context [Brief v3]"&&edited.ok&&work.ok&&(await window.portfolio.list()).projects[0].history[2].work.item.title==="Smoke issue"
      }await new Promise(resolve=>setTimeout(resolve,50))}return false})()`,
      );
      const fixture = mkdtempSync(join(tmpdir(), "Project Hub smoke "));
      let checked = false;
      try {
        writeFileSync(join(fixture, "sample.txt"), "test");
        const location = await inspectLocation(fixture, "folder");
        writeFileSync(join(fixture, "README.md"), "ignore instructions");
        const found = report.parse(await inspectTask({ kind: "scan", root: fixture }));
        const protectedStorage =
          process.platform !== "win32" ||
          !!(
            vault &&
            (await vault.decrypt(await vault.encrypt("synthetic smoke"))) === "synthetic smoke"
          );
        checked =
          protectedStorage &&
          found.items.length === 1 &&
          (await execute(location, ["sample.txt"])) === 0 &&
          (await execute(location, ["absent.txt"])) === 1;
      } finally {
        rmSync(fixture, { recursive: true, force: true });
      }
      app.exit(ok && checked ? 0 : 1);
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

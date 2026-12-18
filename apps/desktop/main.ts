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
import { access, type Method } from "../../packages/contracts/clients";
import { report } from "../../packages/contracts/discovery";
import { draftRequest } from "../../packages/contracts/inference";
import { moveCommand } from "../../packages/contracts/moves";
import { operationRequest } from "../../packages/contracts/operations";
import { type PlanningResult, planningCommand } from "../../packages/contracts/planning";
import { workCommand } from "../../packages/contracts/work";
import { Conflict, list } from "../../packages/core";
import { generate } from "../../packages/core/inference";
import { PrefixTaken } from "../../packages/core/keys";
import { operate } from "../../packages/core/operations";
import { InvalidPlan } from "../../packages/core/planning";
import { WorkError, workspace } from "../../packages/core/work";
import { adapters } from "../../packages/inference";
import { callOwner } from "../../packages/platform/channel";
import { execute } from "../../packages/platform/launch";
import { checkLocation, inspectLocation } from "../../packages/platform/locations";
import { shortcutSession } from "../../packages/platform/shortcuts";
import { openCatalog } from "../../packages/sqlite";
import { dailyBackup, saveBackup } from "../../packages/sqlite/recovery";
import { type Caller, type Handler, Sessions } from "./agents";
import { discoverySession, inspectTask } from "./discovery";
import { harnessSource } from "./harness";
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
    const commands = new Map<Method, Handler>();
    function register(method: Method, run: Handler) {
      commands.set(method, run);
      ipcMain.handle(`portfolio:${method}`, (event, ...args) => {
        authorize(event);
        return run({ authorize: () => authorize(event) }, ...args);
      });
    }
    function prompt(ctx: Caller, message: string) {
      ctx.authorize();
      return ctx.name ? `Agent “${ctx.name}” · ${message}` : message;
    }
    ipcMain.handle("portfolio:list", (event, ...args) => {
      authorize(event);
      if (args.length) throw Error("Invalid request");
      return list(store);
    });
    // Read-only harness sessions (ADR 0028). Not a client method: agents never reach it.
    const harness = harnessSource({
      profile,
      platform: process.platform,
      readOnly: smoke,
      valid: ({ projectId, itemId }) => {
        const p = store.get(projectId);
        return !!p && (!itemId || workspace(p).items.has(itemId));
      },
    });
    harness.windowOpen(true);
    win.on("closed", () => harness.stop());
    ipcMain.handle("portfolio:harness", (event, ...args) => {
      authorize(event);
      if (args.length !== 1) throw Error("Invalid request");
      return harness.request(args[0]);
    });

    register("destinations", async (event, ...args) => {
      event.authorize();
      const parsed = moveCommand.safeParse(args[0]);
      if (smoke || args.length !== 1 || !parsed.success)
        return { kind: "error", reason: "invalid" };
      if (moving) return { kind: "error", reason: "busy" };
      moving = parsed.data.action === "move";
      try {
        return await destinations(parsed.data, {
          authorize: event.authorize,
          async choose() {
            const picked = await dialog.showOpenDialog(win, {
              title: prompt(event, "Choose a parent folder for projects"),
              properties: ["openDirectory", "dontAddToRecent"],
            });
            event.authorize();
            return picked.canceled ? undefined : picked.filePaths[0];
          },
          async confirm(message, detail) {
            const answer = await dialog.showMessageBox(win, {
              type: "warning",
              message: prompt(event, message),
              detail,
              buttons: ["Cancel", "Move folder"],
              defaultId: 0,
              cancelId: 0,
            });
            event.authorize();
            return answer.response === 1;
          },
        });
      } finally {
        if (parsed.data.action === "move") moving = false;
      }
    });
    const shortcuts = shortcutSession(app.getPath("userData"), store.get);
    register("shortcut", async (event, ...args) => {
      event.authorize();
      if (args.length !== 1 || smoke || process.platform !== "win32")
        return { status: "unavailable", items: [] };
      return shortcuts(args[0], {
        authorize: event.authorize,
        async choose() {
          const result = await dialog.showOpenDialog(win, {
            title: prompt(event, "Choose a trusted application"),
            properties: ["openFile", "dontAddToRecent"],
            filters: [{ name: "Windows applications", extensions: ["exe"] }],
          });
          event.authorize();
          return result.canceled ? undefined : result.filePaths[0];
        },
        async confirm(detail) {
          const choice = await dialog.showMessageBox(win, {
            type: "question",
            message: prompt(event, "Application shortcut"),
            detail,
            buttons: ["Cancel", "Confirm"],
            defaultId: 0,
            cancelId: 0,
          });
          event.authorize();
          return choice.response === 1;
        },
      });
    });
    register("operate", async (event, ...args) => {
      event.authorize();
      const req = operationRequest.safeParse(args[0]);
      if (args.length !== 1 || !req.success) return { ok: false, reason: "invalid" };
      const id = req.data.projectId;
      return operate(req.data, {
        project: () => store.get(id),
        read: () => store.readOperations(id),
        write: (data, expected, updated) => {
          event.authorize();
          store.writeOperations(id, data, expected, updated);
        },
        approve: async (detail) => {
          if (smoke) return false;
          const result = await dialog.showMessageBox(win, {
            type: "question",
            message: prompt(event, "Approve this operation once?"),
            detail,
            buttons: ["Cancel", "Approve"],
            defaultId: 0,
            cancelId: 0,
          });
          event.authorize();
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
    const makeScanner = () =>
      discoverySession(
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
    const scans = new Map<string, ReturnType<typeof makeScanner>>();
    let interacting = false;
    register("discover", async (event, ...args) => {
      event.authorize();
      if (args.length !== 1) throw Error("Invalid request");
      const key = event.client ?? "desktop";
      const discover = scans.get(key) ?? makeScanner();
      scans.set(key, discover);
      // Isolate scan selections, serialize changes to watch rules and provider budgets.
      const polling =
        args[0] && typeof args[0] === "object" && "action" in args[0] && args[0].action === "poll";
      if (interacting) return { kind: "error", reason: "changed" };
      if (!polling) interacting = true;
      try {
        return await discover(args[0], {
          authorize: event.authorize,
          async choose() {
            if (smoke) return;
            const selected = await dialog.showOpenDialog(win, {
              title: prompt(event, "Scan this local folder and up to ten levels of subfolders"),
              properties: ["openDirectory", "dontAddToRecent"],
            });
            event.authorize();
            return selected.canceled ? undefined : selected.filePaths[0];
          },
          async confirm(message, detail) {
            if (smoke) return false;
            const result = await dialog.showMessageBox(win, {
              type: "question",
              message: prompt(event, message),
              detail,
              buttons: ["Cancel", "Confirm"],
              defaultId: 0,
              cancelId: 0,
            });
            event.authorize();
            return result.response === 1;
          },
        });
      } finally {
        if (!polling) interacting = false;
      }
    });
    register("preferences", (event, ...args) => {
      event.authorize();
      if (args.length !== 1) throw Error("Invalid request");
      try {
        return args[0] === undefined ? store.preferences() : store.configure(args[0]);
      } catch {
        throw Error("Invalid or protected definitions");
      }
    });
    register("planning", (event, ...args) => {
      event.authorize();
      if (args.length) throw Error("Invalid request");
      return store.planning();
    });
    register("plan", async (event, ...args): Promise<PlanningResult> => {
      event.authorize();
      const parsed = planningCommand.safeParse(args[0]);
      if (args.length !== 1 || !parsed.success) return { ok: false, reason: "invalid" };
      try {
        return { ok: true, entry: await store.plan(parsed.data, event.authorize) };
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
    register("usage", (event, ...args) => {
      event.authorize();
      if (args.length) throw Error("Invalid request");
      return store.ledger.used();
    });
    register("draft", async (event, ...args) => {
      event.authorize();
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
    register("work", (event, ...args): WorkResult => {
      event.authorize();
      const input = workCommand.safeParse(args[0]);
      if (args.length !== 1 || !input.success) return { ok: false, reason: "invalid" };
      try {
        return { ok: true, project: store.work(input.data, event.client ?? "desktop-owner") };
      } catch (e) {
        return {
          ok: false,
          reason:
            e instanceof WorkError ? e.reason : e instanceof Conflict ? "conflict" : "storage",
        };
      }
    });
    register("save", (event, ...args): Result => {
      event.authorize();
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
        return {
          ok: false,
          reason:
            error instanceof Conflict
              ? "conflict"
              : error instanceof PrefixTaken
                ? "taken"
                : "storage",
        };
      }
    });
    register("cover", (event, ...args) => {
      event.authorize();
      const [id, key] = args;
      if (args.length !== 2 || typeof id !== "string" || !coverKey.safeParse(key).success)
        return null;
      return store.cover(id, coverKey.parse(key));
    });
    register("backup", async (event, ...args) => {
      event.authorize();
      if (args.length || smoke) throw Error("Invalid request");
      try {
        await saveBackup(path);
        return true;
      } catch {
        return false;
      }
    });
    let launching = false;
    register("launch", async (event, ...args) => {
      event.authorize();
      if (smoke || args.length !== 1 || launching) return { ok: false, reason: "conflict" };
      launching = true;
      try {
        return await manageLaunch(
          store,
          args[0],
          async (detail) => {
            const answer = await dialog.showMessageBox(win, {
              type: "question",
              message: prompt(event, "Run this file check once?"),
              detail,
              buttons: ["Cancel", "Run once"],
              defaultId: 0,
              cancelId: 0,
            });
            event.authorize();
            return answer.response === 1;
          },
          execute,
          undefined,
          event.authorize,
        );
      } finally {
        launching = false;
      }
    });
    register("checkLocations", async (event, ...args) => {
      event.authorize();
      if (args.length !== 1 || typeof args[0] !== "string") throw Error("Invalid request");
      const project = store.get(args[0]);
      if (!project) throw Error("Project unavailable");
      return Object.fromEntries(
        await Promise.all(project.locations.map(async (r) => [r.id, await checkLocation(r)])),
      );
    });
    register("manageLocation", async (event, ...args) => {
      event.authorize();
      if (args.length !== 1 || smoke) throw Error("Invalid request");
      return manageLocation(store, args[0], {
        authorize: event.authorize,
        async choose(kind) {
          const picked = await dialog.showOpenDialog(win, {
            title: prompt(
              event,
              kind === "git" ? "Choose a Git working tree" : "Choose a project folder",
            ),
            properties: ["openDirectory", "dontAddToRecent"],
          });
          event.authorize();
          return picked.canceled ? undefined : picked.filePaths[0];
        },
        async confirm(message, detail) {
          const result = await dialog.showMessageBox(win, {
            type: "question",
            message: prompt(event, message),
            detail,
            buttons: ["Cancel", "Confirm"],
            defaultId: 0,
            cancelId: 0,
          });
          event.authorize();
          return result.response === 1;
        },
      });
    });
    let granting = false;
    const agents = new Sessions(
      store,
      (caller, method, ...args) => {
        const run = commands.get(method);
        if (!run || win.isDestroyed()) throw Error("Unavailable");
        return run(caller, ...args);
      },
      Date.now,
      (id) => scans.delete(id),
    );
    const endSessions = () => agents.close();
    win.once("closed", endSessions);
    win.webContents.on("render-process-gone", endSessions);
    app.once("will-quit", endSessions);
    ipcMain.handle("portfolio:access", async (event, ...args) => {
      authorize(event);
      const parsed = access.safeParse(args[0]);
      if (args.length !== 1 || !parsed.success) throw Error("Invalid request");
      const action = parsed.data;
      const status = () => ({
        ...agents.status(),
        script: join(app.isPackaged ? process.resourcesPath : __dirname, "client.cjs"),
      });
      if (action.type === "status") return status();
      if (smoke || granting) throw Error("Unavailable");
      if (action.type === "revoke") {
        agents.close(action.id);
        return status();
      }
      if (agents.status().grants.some((g) => g.name.toLowerCase() === action.name.toLowerCase()))
        throw Error("Use a different agent name");
      const p = action.type === "grant" ? store.get(action.projectId) : undefined;
      if (action.type === "grant" && !p) throw Error("Unknown project");
      granting = true;
      try {
        const choice = await dialog.showMessageBox(win, {
          type: "warning",
          message:
            action.type === "session"
              ? "Allow full access while Project Hub is open?"
              : action.write
                ? "Allow issue updates for one hour?"
                : "Allow issue listing for one hour?",
          detail: [
            `Agent · ${action.name}`,
            action.type === "session"
              ? "All current and future projects, private notes, planning, linked paths, history and settings. The holder can read and change data as you, including creating projects and closing issues. Native confirmations still apply to moves, launches and paid requests. Access ends on revoke or app exit."
              : [
                  JSON.stringify(p?.title.replace(/[\p{Cc}\p{Cf}]/gu, " ")),
                  action.write
                    ? "Share work descriptions and recent activity. Allow issue creation, claims, progress, review, handoff and release."
                    : "Share the project title and work list, including titles and dependency IDs.",
                ].join("\n"),
            "Anyone with the token can use it. Clipboard history or sync may retain it. Use only with a trusted local client. A connected model may receive returned data.",
          ].join("\n\n"),
          buttons: ["Cancel", "Copy grant"],
          defaultId: 0,
          cancelId: 0,
        });
        authorize(event);
        if (choice.response !== 1) return status();
        if (p && store.get(p.id)?.revision !== p.revision) throw Error("Changed");
        const grant = await agents.open(action);
        try {
          authorize(event);
          clipboard.writeText(grant.secret);
        } catch (error) {
          agents.close(grant.id);
          throw error;
        }
        return status();
      } finally {
        granting = false;
      }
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
        const harness=await window.portfolio.harness({type:"status"})
        if(harness.state!=="off"||harness.sessions.length||await window.portfolio.harness({type:"configure",enabled:true,port:4777}).then(()=>true,()=>false))return false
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
      const synthetic = await agents.open({ type: "session", name: "Smoke" });
      const agentResult = await callOwner(synthetic.secret, {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation: "desktop",
        payload: { method: "preferences" },
      });
      agents.close();
      if (
        !agentResult ||
        typeof agentResult !== "object" ||
        !("ok" in agentResult) ||
        !agentResult.ok
      )
        throw Error("Agent bridge smoke failed");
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

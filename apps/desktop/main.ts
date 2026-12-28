import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { get } from "node:http";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  type IpcMainInvokeEvent,
  ipcMain,
  Menu,
  Notification,
  nativeImage,
  safeStorage,
  session,
  shell,
  Tray,
} from "electron";
import {
  change,
  closingEvent,
  coverKey,
  held,
  type NotesResult,
  notesRequest,
  type Result,
  type WorkResult,
} from "../../packages/contracts";
import { access, type Method } from "../../packages/contracts/clients";
import { foldersFacts } from "../../packages/contracts/commits";
import { report } from "../../packages/contracts/discovery";
import { docsIndex } from "../../packages/contracts/docs";
import { inboxRequest } from "../../packages/contracts/inbox";
import { plainName } from "../../packages/contracts/keys";
import { moveCommand } from "../../packages/contracts/moves";
import type { PlanningResult } from "../../packages/contracts/planning";
import { workCommand } from "../../packages/contracts/work";
import { list } from "../../packages/core";
import { connectSetup } from "../../packages/core/connect";
import { discussionDesk, waitingForOwner } from "../../packages/core/discussionDesk";
import { linkSessions } from "../../packages/core/harness";
import { Gate } from "../../packages/core/inbox";
import { linkPort } from "../../packages/core/issueLink";
import { calledHere } from "../../packages/core/joined";
import { itemKeys } from "../../packages/core/keys";
import { titled } from "../../packages/core/pulls";
import { requirements } from "../../packages/core/requirements";
import { listSince, newOnly } from "../../packages/core/since";
import { atOnce, closedToAgents, SyncClosed, type Through } from "../../packages/core/syncing";
import type { There } from "../../packages/core/trail";
import { workspace } from "../../packages/core/work";
import { callOwner } from "../../packages/platform/channel";
import { listenForLinks } from "../../packages/platform/links";
import { claudeEntry, localFolders, localReader } from "../../packages/platform/localSessions";
import { checkLocation, inspectLocation } from "../../packages/platform/locations";
import { shortcutSession } from "../../packages/platform/shortcuts";
import { openCatalog } from "../../packages/sqlite";
import { dailyBackup, saveBackup } from "../../packages/sqlite/recovery";
import { AgentRules } from "./agentRules";
import {
  agentName,
  ask,
  type Caller,
  definitionsReply,
  type Handler,
  planningReply,
  planReply,
  Sessions,
  workReply,
} from "./agents";
import { approvalDesk } from "./approvals";
import { background, trayPixels } from "./background";
import { commitsSource } from "./commits";
import { contextFolder } from "./context";
import { discoverySession, inspectTask } from "./discovery";
import { docsSource, readerBudgetMs } from "./docs";
import { evaluationRoot, hubHome, pictureDesk } from "./evaluation";
import { githubKeys } from "./githubKeys";
import { harnessSource } from "./harness";
import { joinedDesk } from "./joined";
import { linkDesk, linksToPage } from "./links";
import { manageLocation } from "./locations";
import { moveSession } from "./moves";
import { newsTo } from "./news";
import { placeDesk } from "./places";
import { chooseProfile, profileTitle } from "./profile";
import { projectsDesk, saveReply } from "./projects";
import { publishAsked, publishingDesk } from "./publishing";
import { pullsSource } from "./pulls";
import { rememberedApps } from "./remembered";
import { rulesHere } from "./rules";
import { agentsHere, rulesFor } from "./sharing";
import { bringDictionary, checkSpelling } from "./spelling";
import { savedStates } from "./states";
import { type SyncDesk, syncDesk } from "./sync";
import { syncSwitch } from "./syncSwitch";
import { workflowStore } from "./workflow";

const smoke = process.argv.includes("--smoke");
/** What a smoke run chooses in place of the system's window: a folder of its own (B145). */
let smokeFolder: string | undefined;
// A named profile keeps its data in its own folder (ADR 0045). This must run
// before the app is ready, and a bad name stops Hub rather than falling back.
const chosen = chooseProfile(process.argv, process.env);
const named = "name" in chosen ? chosen.name : undefined;
const title = profileTitle(named);
if ("error" in chosen) {
  dialog.showErrorBox("Project Hub didn't start", chosen.error);
  app.exit(1);
} else if (named) {
  const folder = join(app.getPath("appData"), title);
  app.setPath("userData", folder);
  app.setPath("sessionData", folder);
}
// On Windows the browser in Electron would look for a proxy on the local network as Hub starts, though
// nothing goes through it: what Hub asks of GitHub or an AI service goes through Node (B90, S01).
app.commandLine.appendSwitch("no-proxy-server");
// Electron looks for the dictionary as soon as there is a session, so it is there before that (B90).
const ownSpelling = process.platform !== "darwin";
const canSpell =
  ownSpelling && !("error" in chosen) && bringDictionary(__dirname, app.getPath("sessionData"));
// The home folder that holds `Project Hub`: a smoke run gets one of its own (B61).
const ownHome = app.getPath("home");
const home = hubHome(ownHome, smoke);
const endSmokeHome = () => {
  if (home !== ownHome) rmSync(home, { recursive: true, force: true });
};
app
  .whenReady()
  .then(async () => {
    if ("error" in chosen) return;
    if (!smoke && !app.requestSingleInstanceLock()) {
      app.quit();
      return;
    }
    const path = join(app.getPath("userData"), "catalog.sqlite");
    // Known once the agents' channels are open, further down (B63).
    let coordinator: (projectId: string) => boolean = () => false;
    let there: (projectId?: string) => There = () => [];
    // Known once there is a window, further down (B141).
    let news = () => {};
    // Runs that are reported, and what the owner switched on for agents: never in the catalog (ADR 0065).
    const workflow = workflowStore({
      profile: app.getPath("userData"),
      readOnly: smoke,
      saved: () => news(),
    });
    const store = await openCatalog(
      smoke ? ":memory:" : path,
      process.platform,
      (projectId) => coordinator(projectId),
      (projectId) => workflow.returnLimit(projectId),
      (projectId) => there(projectId),
      () => [ownHome],
    );
    if (!smoke) {
      const schedule = () =>
        dailyBackup(path, store.doubt).catch(() =>
          dialog.showErrorBox(
            "Hub couldn't make today's backup",
            "Check that there's enough free disk space and that you may write to Hub's folder. Then open Settings and choose Back up now.",
          ),
        );
      await schedule();
      setInterval(schedule, 3600000).unref();
    }
    app.once("will-quit", () => store.close());
    let spells = false;
    session.defaultSession.on("spellcheck-dictionary-initialized", () => {
      spells = true;
    });
    if (ownSpelling) checkSpelling(session.defaultSession, canSpell);
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) =>
      callback(false),
    );
    session.defaultSession.setPermissionCheckHandler(() => false);
    const page = join(__dirname, "web", "index.html");
    const win = new BrowserWindow({
      title,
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
    // Each part of Hub below tidies up once when the window closes. With Electron's own listener
    // that is more than the ten that Node takes for a leak.
    win.setMaxListeners(15);
    // The page hears that something was saved, and then reads what (B141, W21).
    news = newsTo(win.webContents);
    store.onSaved(() => news());
    // The page's own title would hide which profile this window shows.
    win.on("page-title-updated", (event) => event.preventDefault());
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
    // What changes a project that syncs goes to the owner's server first (B106, ADR 0099). That part
    // needs the computer's key and the agents, so it's made further down.
    let syncing: SyncDesk | undefined;
    const through: Through = (run) => (syncing ? syncing.through(run) : atOnce(run));
    const destinations = moveSession(store, profile, through, async (id) => {
      const closed = await syncing?.reaches(id);
      if (closed) throw new SyncClosed(id, closed);
    });
    let moving = false;
    win.on("close", (event) => {
      if (!moving) return;
      event.preventDefault();
      // A move held in the inbox ends as expired so the window can close once it unwinds.
      if (!agents.gate.list().length) return;
      agents.gate.close();
      const retry = (left: number) =>
        setTimeout(() => {
          if (win.isDestroyed()) return;
          if (!moving) win.close();
          else if (left) retry(left - 1);
        }, 50);
      retry(40);
    });
    // What the page has yet to save holds the window (B60), and closing it may leave Hub open, if
    // the owner chose that (B118). It hears of a close after the one above.
    let windowSeen = (_seen: boolean) => {};
    const stay = background({
      win,
      app,
      stayOpen: () => workflow.settings().stayOpen,
      ask: (ends) => win.webContents.send(closingEvent, ends),
      // The smoke test on Linux may have no desktop to put an icon on.
      tray: (menu) => (smoke && process.platform === "linux" ? () => {} : hubTray(title, menu)),
      seen: (visible) => windowSeen(visible),
      told: () => {
        if (smoke || !Notification.isSupported()) return;
        const where = process.platform === "darwin" ? "menu bar" : "notification area";
        const body = `Hub is still open, so your agents stay connected. You can quit it from the ${where}.`;
        new Notification({ title, body }).show();
      },
    });
    win.webContents.on("render-process-gone", () =>
      stay.hold({ saving: false, typed: false, asks: false }, false),
    );
    ipcMain.handle("portfolio:holding", (event, ...args) => {
      authorize(event);
      const [what, close, ...more] = args;
      const said = held.safeParse(what);
      if (!said.success || ![undefined, true, false].includes(close) || more.length)
        throw Error("Invalid request");
      stay.hold(said.data, close);
    });
    // A link in a chat comes to Hub's own address on this computer and opens one issue here (B128,
    // ADR 0066). Only the copy the owner uses every day listens: no preview, test or smoke run.
    const openLink = linksToPage(win.webContents, () => {
      stay.show();
      if (process.platform === "darwin") app.focus({ steal: true });
    });
    const links = linkDesk({
      profile,
      port: app.isPackaged && !smoke && !named ? linkPort : undefined,
      open: openLink,
    });
    win.once("closed", () => void links.stop());
    app.once("will-quit", () => void links.stop());
    ipcMain.handle("portfolio:links", async (event, ...args) => {
      authorize(event);
      if (args.length !== 1) throw Error("Invalid request");
      const state = await links.request(args[0]);
      authorize(event);
      return state;
    });
    const commands = new Map<Method, Handler>();
    /** What the window gets back of these is only what is new to it (B160). An agent's connector gets all. */
    const writes: ReadonlySet<Method> = new Set(["work", "save", "manageLocation"]);
    function register(method: Method, run: Handler) {
      commands.set(method, run);
      ipcMain.handle(`portfolio:${method}`, async (event, ...args) => {
        authorize(event);
        const reply = await run({ authorize: () => authorize(event) }, ...args);
        return writes.has(method) ? newOnly(reply as object, args[0]) : reply;
      });
    }
    function prompt(ctx: Caller, message: string) {
      ctx.authorize();
      return ctx.name ? `“${ctx.name}” asks: ${message}` : message;
    }
    ipcMain.handle("portfolio:list", (event, ...args) => {
      authorize(event);
      if (args.length > 1) throw Error("Invalid request");
      if (args[0] === undefined) return list(store);
      return { ...listSince(store, args[0]), checked: true };
    });
    // Agent requests for gated actions wait here, in memory only (ADR 0032).
    const gate = new Gate(Date.now, (request) => {
      if (smoke || !Notification.isSupported()) return;
      const note = new Notification({
        title,
        body: `${request.agent} is waiting for you: ${request.message}`.slice(0, 200),
      });
      note.on("click", stay.show);
      note.show();
    });
    // Claude Code permission requests join the same inbox (ADR 0036). Off until turned on.
    const claudeHome = localFolders().claude;
    const hookScript = join(app.isPackaged ? process.resourcesPath : __dirname, "hook.cjs");
    const answering = approvalDesk({
      profile,
      gate,
      readOnly: smoke,
      executable: process.execPath,
      script: hookScript,
      entry: (id) => claudeEntry(claudeHome, id),
      link: (session) => {
        const link = linkSessions([session], list(store).projects, {}, process.platform).get(
          session.id,
        );
        const p = link && store.get(link.projectId);
        return p ? { projectId: p.id, project: p.title } : null;
      },
      confirm: async ({ action, message, detail }) => {
        if (smoke || win.isDestroyed()) return false;
        const result = await dialog.showMessageBox(win, {
          type: "warning",
          message: `Allow Claude Code to use ${action}?`,
          detail: `${message}\n\n${detail}`.slice(0, 4000),
          buttons: ["Cancel", "Allow"],
          defaultId: 0,
          cancelId: 0,
        });
        return result.response === 1;
      },
    });
    await answering.open();
    win.once("closed", () => answering.close());
    app.once("will-quit", () => answering.close());
    // Read-only harness sessions (ADR 0028). Not a client method: agents never reach it.
    const harness = harnessSource({
      profile,
      platform: process.platform,
      readOnly: smoke,
      local: localReader(),
      answering,
      antigravity: { runtime: process.execPath, script: hookScript },
      valid: ({ projectId, itemId }) => {
        const p = store.get(projectId);
        return !!p && (!itemId || workspace(p).items.has(itemId));
      },
    });
    harness.windowOpen(true);
    windowSeen = (visible) => harness.windowOpen(visible);
    win.on("closed", () => harness.stop());
    // The shared context folder (ADR 0037): generated pages only, off by default.
    const lists = () => {
      const { stages, priorities, statuses } = store.preferences();
      return { stages, priorities, statuses };
    };
    const context = contextFolder({
      profile,
      home,
      name: title,
      readOnly: smoke,
      projects: () => list(store).projects,
      lists,
      // An accepted handoff note is recorded as the owner, with a revision check (ADR 0037).
      record: async (projectId, action) => {
        const requestId = crypto.randomUUID();
        const saved = await through(() => {
          const p = store.get(projectId);
          if (!p) throw Error("Unknown project");
          const expectedRevision = p.revision;
          return store.work(
            workCommand.parse({ projectId, requestId, expectedRevision, action }),
            "desktop-owner",
          );
        });
        return { event: saved.revision, at: saved.history.at(-1)?.at ?? "" };
      },
      // A page can come from a saved state that was found to differ since, and then it is wrong.
      fingerprint: () => JSON.stringify([store.revisions(), store.differs(), lists()]),
      pick: async () => {
        const chosen = await dialog.showOpenDialog(win, {
          title: "Choose a folder for the context pages",
          properties: ["openDirectory", "createDirectory"],
        });
        return chosen.canceled ? null : (chosen.filePaths[0] ?? null);
      },
    });
    context.start();
    win.once("closed", () => context.stop());
    ipcMain.handle("portfolio:context", (event, ...args) => {
      authorize(event);
      if (args.length !== 1) throw Error("Invalid request");
      return context.request(args[0]);
    });
    ipcMain.handle("portfolio:harness", (event, ...args) => {
      authorize(event);
      if (args.length !== 1) throw Error("Invalid request");
      return harness.request(args[0]);
    });
    // Docs from linked folders (ADR 0044, B66). Renderer only, not a client method,
    // so agents cannot read files through Hub. Indexes build in the inspection worker.
    const docs = docsSource({
      locations: (projectId) => store.get(projectId)?.locations,
      build: (projectId, locations, synced) =>
        inspectTask({ kind: "docs", projectId, locations, synced, milliseconds: readerBudgetMs }),
    });
    win.once("closed", () => docs.clear());
    ipcMain.handle("portfolio:docs", async (event, ...args) => {
      authorize(event);
      if (args.length !== 1) throw Error("Invalid request");
      const result = await docs.request(args[0]);
      // Text goes only to the page that asked, if it is still the bundled page.
      authorize(event);
      return result;
    });
    // Pictures agents leave in `_hub` (ADR 0044, B61). The window sees and keeps them here, by
    // place and never by path, and it is not a client method. It also reports a bug with the
    // owner's pictures here, as bytes: the desk decides their names and place, and asks again
    // whether the page is still there before it writes (B64). The cleanup runs while the window
    // is open, never in a smoke run.
    const hubRoot = evaluationRoot(home, title);
    const pictures = pictureDesk({ root: hubRoot, catalog: store, through });
    if (!smoke) pictures.start();
    win.once("closed", () => pictures.stop());
    ipcMain.handle("portfolio:images", async (event, ...args) => {
      authorize(event);
      if (args.length !== 1) throw Error("Invalid request");
      const result = await pictures.request(args[0], () => authorize(event));
      authorize(event);
      return result;
    });
    // A file an agent named in where to get its work (ADR 0069, B140). Renderer only. A smoke run
    // opens nothing and says what it would have.
    const opened: string[] = [];
    const pretend = async (path: string) => {
      opened.push(`open ${path}`);
      return "";
    };
    const places = placeDesk({
      project: store.get,
      home,
      platform: process.platform,
      open: smoke ? pretend : shell.openPath,
      show: smoke ? (path) => opened.push(`show ${path}`) : shell.showItemInFolder,
    });
    ipcMain.handle("portfolio:place", async (event, ...args) => {
      authorize(event);
      if (args.length !== 1) throw Error("Invalid request");
      const result = await places.request(args[0]);
      authorize(event);
      return result;
    });
    // Pull requests from GitHub (ADR 0044, B67). Renderer only, not a client method, so no
    // agent makes Hub connect. It asks the owner once per project and reads only when the
    // window asks. A smoke run has no permission, and fails if anything calls this request.
    let contacted = false;
    const askGithub: typeof fetch = smoke
      ? async () => {
          contacted = true;
          throw Error("A smoke run reached for the network");
        }
      : fetch;
    const pulls = pullsSource({
      profile,
      readOnly: smoke,
      project: store.get,
      projects: () => list(store).projects,
      removed: store.isRemoved,
      record: (...of) => through(() => store.recordRemote(...of)),
      // Sealed as the AI keys are, and never given to the window (B67).
      keys: githubKeys({
        profile,
        readOnly: smoke,
        vault: () => vault,
        clipboard: {
          read: async () => clipboard.readText(),
          clear: async () => clipboard.clear(),
        },
      }),
      request: askGithub,
    });
    // Permissions whose link has gone, and what was left to delete. Nothing is sent.
    pulls.tidy();
    win.once("closed", () => pulls.stop());
    win.webContents.on("render-process-gone", () => pulls.cancel());
    // The server that this computer joins (B103, ADR 0095). Hidden until there is something to sync.
    const joined = joinedDesk({
      profile,
      readOnly: smoke,
      shown: process.env.HUB_SYNC === "1",
      name: calledHere(hostname()),
      vault: () => vault,
      request: fetch,
      title: (id) => store.get(id)?.title,
      names: () => agents.status().grants.map((g) => g.name),
      changed: () => news(),
      trust: () => syncing?.trusts,
    });
    const synced = syncDesk({
      ...{ profile, store, joined: joined.here, computers: joined.computers, request: fetch },
      readOnly: smoke,
      own: {
        lists: store.preferences,
        async takes(theirs, numbered, all) {
          store.takeLists(theirs, numbered, all);
          await through(() => store.refits());
        },
        returns: () => workflow.settings().returns,
        setReturns: (returns) => workflow.limits(returns),
        paused: () => agents.isPaused,
        setPaused: (on) => agents.pause(on),
      },
      agents: () => {
        const ids = store.sync.synced().map(({ id }) => id);
        return agentsHere(agents.status().grants, ids, store.sync.aliasFor);
      },
      rules: () => rulesFor(rules.read(), (id) => !!store.sync.syncedAt(id)),
      backup: async () => void (await saveBackup(path, "manual", store.doubt)),
      removed: joined.removed,
      changed: () => news(),
      failed: (error) => console.error(error),
      isActive: () => win.isFocused() || agents.isUsed(),
    });
    syncing = synced;
    const switches = syncSwitch({
      ...{ store, desk: synced, joined: joined.here, computers: joined.computers },
      returns: () => workflow.settings().returns,
      changed: () => news(),
      failed: (error) => console.error(error),
    });
    if (!smoke) {
      synced.begins();
      win.once("closed", synced.stop);
      const lookNow = () => void joined.look().catch(() => {});
      const soon = setTimeout(lookNow, 10_000);
      const often = setInterval(lookNow, 15 * 60_000);
      win.once("closed", () => {
        for (const timer of [soon, often]) clearTimeout(timer);
        joined.stop();
      });
    }
    // Puts a project on the owner's own site (PH-113, ADR 0201). The window can only ask for it: the
    // files are picked in the system's own window, and the key is sealed as the GitHub keys are.
    const publishing = publishingDesk({
      profile,
      readOnly: smoke,
      vault: () => vault,
      clipboard: {
        read: async () => clipboard.readText(),
        clear: async () => clipboard.clear(),
      },
      project: store.get,
      review: () => store.preferences().review,
      request: smoke ? askGithub : fetch,
    });
    win.once("closed", () => publishing.close());
    ipcMain.handle("portfolio:publishing", async (event, ...args) => {
      authorize(event);
      if (args.length !== 1) throw Error("Invalid request");
      const state = await publishing.request(args[0], {
        authorize: () => authorize(event),
        confirm: async ({ message, detail, yes }) => {
          if (smoke) return false;
          const answer = await dialog.showMessageBox(win, {
            type: "question",
            message,
            detail,
            buttons: ["Cancel", yes],
            defaultId: 0,
            cancelId: 0,
          });
          return answer.response === 1;
        },
        choose: async (kind) => {
          if (smoke) return undefined;
          const picked = await dialog.showOpenDialog(win, {
            title:
              kind === "folder"
                ? "Choose the folder with the finished pages or the installers"
                : "Choose the HTML file",
            properties: [kind === "folder" ? "openDirectory" : "openFile", "dontAddToRecent"],
            ...(kind === "file"
              ? { filters: [{ name: "HTML", extensions: ["html", "htm"] }] }
              : {}),
          });
          return picked.canceled ? undefined : picked.filePaths[0];
        },
      });
      authorize(event);
      return state;
    });
    // Whether finished work is in the main branch (ADR 0081, B164). A worker reads the linked Git
    // folders, without Git and without the network, when the page or an agent asks.
    const commits = commitsSource({
      project: store.get,
      told: pulls.told,
      read: (task) => inspectTask({ kind: "commits", task }),
    });
    win.once("closed", () => commits.clear());
    ipcMain.handle("portfolio:commits", async (event, ...args) => {
      authorize(event);
      if (args.length !== 1) throw Error("Invalid request");
      const result = await commits.request(args[0]);
      authorize(event);
      return result;
    });
    for (const [channel, run] of [
      ["pulls", pulls.request],
      ["githubKeys", pulls.keys],
      ["server", joined.request],
    ] as const)
      ipcMain.handle(`portfolio:${channel}`, async (event, ...args) => {
        authorize(event);
        if (args.length !== 1) throw Error("Invalid request");
        const result = await run(args[0], async ({ message, detail, yes }) => {
          if (smoke) return false;
          const answer = await dialog.showMessageBox(win, {
            type: "question",
            message,
            detail,
            buttons: ["Cancel", yes],
            defaultId: 0,
            cancelId: 0,
          });
          authorize(event);
          return answer.response === 1;
        });
        authorize(event);
        return result;
      });

    ipcMain.handle("portfolio:sync", async (event, ...args) => {
      authorize(event);
      if (args.length !== 1) throw Error("Invalid request");
      const result = await switches.request(args[0], async ({ message, detail, answers }) => {
        if (smoke) return undefined;
        const answer = await dialog.showMessageBox(win, {
          ...{ type: "question", message, detail },
          ...{ buttons: ["Cancel", ...answers], defaultId: 0, cancelId: 0, noLink: true },
        });
        authorize(event);
        return answer.response > 0 ? answer.response - 1 : undefined;
      });
      authorize(event);
      return result;
    });
    // Discussions (ADR 0052, PH-12). Renderer only, not a client method: agents
    // have tools of their own (PH-13).
    const discuss = discussionDesk(store);
    ipcMain.handle("portfolio:discuss", (event, ...args) => {
      authorize(event);
      if (args.length !== 1) throw Error("Invalid request");
      return through(() => discuss(args[0]));
    });
    ipcMain.handle("portfolio:discussions-waiting", (event, ...args) => {
      authorize(event);
      const [sure] = args;
      if (args.length > 1 || (sure !== undefined && typeof sure !== "string"))
        throw Error("Invalid request");
      return waitingForOwner(store, store.discussedProjects(), sure);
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
              title: prompt(event, "Choose the folder to keep projects in"),
              properties: ["openDirectory", "dontAddToRecent"],
            });
            event.authorize();
            return picked.canceled ? undefined : picked.filePaths[0];
          },
          async confirm(message, detail) {
            return ask(agents.gate, event, message, detail, async () => {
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
            });
          },
        });
      } finally {
        if (parsed.data.action === "move") moving = false;
      }
    });
    const shortcuts = shortcutSession(app.getPath("userData"), store.get);
    register("shortcut", async (event, ...args) => {
      event.authorize();
      // Windows executables and macOS app bundles (ADR 0034); no other platform.
      const mac = process.platform === "darwin";
      if (args.length !== 1 || smoke || (process.platform !== "win32" && !mac))
        return { status: "unavailable", items: [] };
      return shortcuts(args[0], {
        authorize: event.authorize,
        async choose() {
          const result = await dialog.showOpenDialog(win, {
            title: prompt(event, "Choose a program you trust"),
            properties: ["openFile", "dontAddToRecent"],
            ...(mac ? { defaultPath: "/Applications" } : {}),
            filters: mac
              ? [{ name: "Applications", extensions: ["app"] }]
              : [{ name: "Windows applications", extensions: ["exe"] }],
          });
          event.authorize();
          return result.canceled ? undefined : result.filePaths[0];
        },
        async confirm(text) {
          // The question is the first line.
          const [question = "", ...rest] = text.split("\n");
          const detail = rest.join("\n");
          return ask(agents.gate, event, question, detail, async () => {
            const choice = await dialog.showMessageBox(win, {
              type: "question",
              message: prompt(event, question),
              detail,
              buttons: ["Cancel", "Allow"],
              defaultId: 0,
              cancelId: 0,
            });
            event.authorize();
            return choice.response === 1;
          });
        },
      });
    });
    // Keys use user-bound protection: DPAPI on Windows, the login Keychain on macOS (ADR 0034).
    const vault =
      (process.platform === "win32" || process.platform === "darwin") &&
      (await safeStorage.isAsyncEncryptionAvailable().catch(() => false))
        ? {
            encrypt: (value: string) => safeStorage.encryptStringAsync(value),
            decrypt: async (bytes: Buffer) => (await safeStorage.decryptStringAsync(bytes)).result,
          }
        : undefined;
    const makeScanner = (client?: string) =>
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
        (id) => projects.folder(id, client),
        through,
      );
    const scans = new Map<string, ReturnType<typeof makeScanner>>();
    let interacting = false;
    register("discover", async (event, ...args) => {
      event.authorize();
      if (args.length !== 1) throw Error("Invalid request");
      const key = event.client ?? "desktop";
      const discover = scans.get(key) ?? makeScanner(event.client);
      scans.set(key, discover);
      // Isolate scan selections, serialize changes to watch rules and provider budgets.
      const polling =
        args[0] && typeof args[0] === "object" && "action" in args[0] && args[0].action === "poll";
      if (interacting) return { kind: "error", reason: "changed" };
      if (!polling) interacting = true;
      try {
        const result = await discover(args[0], {
          authorize: event.authorize,
          async choose() {
            if (smoke) return;
            const selected = await dialog.showOpenDialog(win, {
              title: prompt(event, "Choose a folder to scan, up to ten levels deep"),
              properties: ["openDirectory", "dontAddToRecent"],
            });
            event.authorize();
            return selected.canceled ? undefined : selected.filePaths[0];
          },
          async confirm(message, detail, yes = "Allow") {
            return ask(agents.gate, event, message, detail, async () => {
              if (smoke) return false;
              const result = await dialog.showMessageBox(win, {
                type: "question",
                message: prompt(event, message),
                detail,
                buttons: ["Cancel", yes],
                defaultId: 0,
                cancelId: 0,
              });
              event.authorize();
              return result.response === 1;
            });
          },
        });
        // A repository unlinked or replaced ends its pull request permission at once (B67).
        if (result.kind === "project") pulls.tidy(result.project);
        return result;
      } finally {
        if (!polling) interacting = false;
      }
    });
    register("preferences", async (event, ...args) => {
      event.authorize();
      if (args.length !== 1) throw Error("Invalid request");
      if (args[0] === undefined) return definitionsReply(event, store, undefined);
      const reply = await through(() => definitionsReply(event, store, args[0]));
      void syncing?.look();
      return reply;
    });
    register("planning", (event, ...args) => {
      event.authorize();
      if (args.length) throw Error("Invalid request");
      return planningReply(event, store);
    });
    register("plan", async (event, ...args): Promise<PlanningResult> => {
      event.authorize();
      if (args.length !== 1) return { ok: false, reason: "invalid" };
      return planReply(event, store, args[0], through);
    });
    register("work", async (event, ...args): Promise<WorkResult> => {
      event.authorize();
      const reply = await through(() => workReply(store, event, ...args));
      const { data } = workCommand.safeParse(args[0]);
      // A note that was made an issue waits in the Inbox again once that is taken back (B166).
      if (!reply.ok || data?.action.type !== "undo") return reply;
      const note = await context.undone(data.projectId, data.action.event);
      return note ? { ...reply, note } : reply;
    });
    register("save", async (event, ...args): Promise<Result> => {
      event.authorize();
      const parsed = change.safeParse(args[0]);
      if (
        args.length !== 2 ||
        !parsed.success ||
        (args[1] !== undefined && typeof args[1] !== "string")
      )
        return { ok: false, reason: "invalid" };
      const jpeg = args[1];
      return through(() => saveReply(() => store.save(parsed.data, jpeg, agentName(event))));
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
        await saveBackup(path, "manual", store.doubt);
        return true;
      } catch {
        return false;
      }
    });
    register("publish", publishAsked(publishing));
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
      const prompts: Parameters<typeof manageLocation>[2] = {
        authorize: event.authorize,
        async choose(kind) {
          const picked = await dialog.showOpenDialog(win, {
            title: prompt(event, kind === "git" ? "Choose a Git repository" : "Choose a folder"),
            properties: ["openDirectory", "dontAddToRecent"],
          });
          event.authorize();
          return picked.canceled ? undefined : picked.filePaths[0];
        },
        async confirm(message, detail, yes = "Allow") {
          return ask(agents.gate, event, message, detail, async () => {
            const result = await dialog.showMessageBox(win, {
              type: "question",
              message: prompt(event, message),
              detail,
              buttons: ["Cancel", yes],
              defaultId: 0,
              cancelId: 0,
            });
            event.authorize();
            return result.response === 1;
          });
        },
      };
      return manageLocation(store, args[0], prompts, through);
    });
    let granting = false;
    const rules = rulesHere({ store, profile, readOnly: smoke });
    // The owner's alone (B160). The first look waits until the page has its projects.
    const states = savedStates(store);
    ipcMain.handle("portfolio:notes", (event, ...args): NotesResult => {
      authorize(event);
      if (args.length !== 1) throw Error("Invalid request");
      const { projectId, revisions } = notesRequest.parse(args[0]);
      return [...store.notes(projectId, revisions)];
    });
    ipcMain.handle("portfolio:states", (event, ...args) => {
      authorize(event);
      if (args.length !== 1) throw Error("Invalid request");
      return states.answer(args[0]);
    });
    setTimeout(() => void states.look().catch(() => {}), 10_000).unref();
    const clientScript = join(app.isPackaged ? process.resourcesPath : __dirname, "client.cjs");
    const agents = new Sessions(
      store,
      (caller, method, ...args) => {
        const run = commands.get(method);
        if (!run || win.isDestroyed()) throw Error("Unavailable");
        return run(caller, ...args);
      },
      Date.now,
      (id) => scans.delete(id),
      gate,
      pictures,
      workflow,
      links.opens,
      new AgentRules(rules, store),
      commits,
      { runtime: process.execPath, script: clientScript },
      through,
    );
    // Projects as a whole (B145, ADR 0072): one that starts from a folder, and one that goes out of
    // Hub or comes back. Renderer only, not a client method, so no agent can do or read any of it.
    // Access to a removed project ends, and its context pages go at once and not at the next look.
    // The notes that wait in the Inbox are read again, so those of a project that is back are there.
    const projects = projectsDesk({
      store,
      changed: (id, away) => {
        if (away) agents.leave(id);
        void context.sync().then(context.scan);
      },
    });
    ipcMain.handle("portfolio:projects", async (event, ...args) => {
      authorize(event);
      if (args.length !== 1) throw Error("Invalid request");
      const reply = await projects.answer(args[0], {
        authorize: () => authorize(event),
        async choose() {
          if (smoke) return smokeFolder;
          const picked = await dialog.showOpenDialog(win, {
            title: "Choose the project's folder",
            properties: ["openDirectory", "dontAddToRecent"],
          });
          return picked.canceled ? undefined : picked.filePaths[0];
        },
      });
      authorize(event);
      return reply;
    });
    // The owner's rules for agents (B156, ADR 0080). Renderer only, not a client method, so no agent
    // can write them, say yes to its own suggestion or confirm what came with a backup.
    ipcMain.handle("portfolio:rules", (event, ...args) => {
      authorize(event);
      if (args.length !== 1) throw Error("Invalid request");
      return rules.answer(args[0]);
    });
    coordinator = (projectId) => agents.coordinator(projectId);
    there = (projectId) => agents.there(projectId);
    agents.elsewhere = (projectId) => synced.elsewhere(projectId);
    agents.closed = (projectId) => {
      const why = synced.shut(projectId);
      return why && closedToAgents[why];
    };
    // So that it knows of a computer that slept (B163).
    setInterval(() => agents.tick(), 60_000).unref();
    // Remembered desktop apps reconnect at every start until revoked (ADR 0038).
    const remembered = rememberedApps(profile);
    if (!smoke)
      for (const r of remembered.restore())
        await agents.open({ type: "session", name: r.name }, remembered.kept(r)).catch(() => {});
    // The access of all others ended with Hub, so nobody goes on with what they waited for (B182).
    agents.endWaits();
    // Exit ends every held request; revocation ends a grant's own in Sessions.close.
    const endSessions = () => {
      agents.gate.close();
      agents.close();
    };
    ipcMain.handle("portfolio:inbox", async (event, ...args) => {
      authorize(event);
      const parsed = inboxRequest.safeParse(args[0]);
      if (args.length !== 1 || !parsed.success) throw Error("Invalid request");
      const request = parsed.data;
      const outcome =
        request.type === "approve"
          ? await agents.gate.approve(request.id)
          : request.type === "deny"
            ? agents.gate.deny(request.id, request.comment)
            : undefined;
      authorize(event);
      return { state: { pending: agents.gate.list() }, ...(outcome ? { outcome } : {}) };
    });
    win.once("closed", endSessions);
    win.webContents.on("render-process-gone", endSessions);
    app.once("will-quit", endSessions);
    ipcMain.handle("portfolio:access", async (event, ...args) => {
      authorize(event);
      const parsed = access.safeParse(args[0]);
      if (args.length !== 1 || !parsed.success) throw Error("Invalid request");
      const action = parsed.data;
      const script = clientScript;
      const status = () => ({
        ...agents.status(),
        saved: store.saved(),
        talks: store.talks(),
        rules: store.rulesAt(),
        script,
        runtime: process.execPath,
      });
      if (action.type === "status") return status();
      // Pause never waits on a dialog, so it works while a grant prompt is open.
      if (action.type === "pause") {
        agents.pause(action.paused);
        syncing?.wants({ paused: action.paused });
        return status();
      }
      // The owner's own switches: this is their window's channel, and agents have none (B117, B118).
      if (action.type === "workflow") {
        const { change } = action;
        if ("projectId" in change && !store.get(change.projectId)) throw Error("Unknown project");
        workflow.change(change);
        if ("projectId" in change && store.sync.syncedAt(change.projectId))
          syncing?.wants({ returns: { [change.projectId]: change.returns } });
        stay.update();
        return status();
      }
      if (smoke || granting) throw Error("Unavailable");
      if (action.type === "revoke") {
        agents.close(action.id);
        agents.endWaits();
        // Revoking a remembered app forgets it: its grant file goes and it stays off.
        workflow.forgetHeard(remembered.forget(action.id ? [action.id] : undefined));
        return status();
      }
      if (action.type === "setup") {
        const g = agents.status().grants.find((x) => x.id === action.id);
        if (!g?.grantFile) throw Error("Unknown app");
        clipboard.writeText(
          connectSetup(
            action.host,
            { runtime: process.execPath, script, grantFile: g.grantFile },
            action.reach,
          ),
        );
        return status();
      }
      const names = [...agents.status().grants.map((g) => g.name), ...joined.names()];
      if (names.some((name) => plainName(name) === plainName(action.name)))
        throw Error("Use a different agent name");
      const p = action.type === "grant" ? store.get(action.projectId) : undefined;
      if (action.type === "grant" && !p) throw Error("Unknown project");
      granting = true;
      try {
        const choice = await dialog.showMessageBox(win, {
          type: "warning",
          message:
            action.type === "session"
              ? `Give ${action.name} full access until you quit Hub?`
              : action.type === "remember"
                ? `Give ${action.name} permanent full access?`
                : action.write
                  ? `Let ${action.name} edit ${titled(p?.title ?? "")} for one hour?`
                  : `Let ${action.name} read ${titled(p?.title ?? "")} for one hour?`,
          detail: [
            ...(action.type === "grant"
              ? [
                  action.write
                    ? `${action.name} can read what the issues say, recent activity, requirements, the work session with its goals, where Hub's folder for pictures is, and discussions, including those another project shares with this one. It can add issues, take one to work on, report progress, send work for review, ask you questions, hand an issue over or give it back, suggest requirements and write in discussions.`
                    : `${action.name} can read the project's title, its list of issues with what blocks each one, the titles of requirements, the work session with its times, goals and coordinator, and discussions, including those another project shares with this one. It can't write in them.`,
                ]
              : [
                  `${action.name} can read everything in Hub, in the projects you add later too: private notes, plans, where your folders are, history, discussions and settings. It can change nearly all of that, create projects, close issues and share a discussion with another project.`,
                  "Some decisions stay with you. No agent can answer a question for you, approve a plan or change who approves work. Hub also still asks you before a folder is moved, a program is started or a paid request is sent.",
                  action.type === "session"
                    ? "The access ends when you revoke it or quit Hub."
                    : "The access lasts until you revoke it. Hub keeps it in a file in its own folder that only your user account can read, and uses that file each time Hub starts. While Hub is open, any program that runs under your account can read the file and use the access. Revoking the access deletes the file.",
                ]),
            action.type === "remember"
              ? "Only do this for an app you trust. What it reads may go to its AI model."
              : "Anyone who has the access key can use it, and the clipboard's history or sync may keep a copy. Only give it to an agent you trust on this computer. What it reads may go to its AI model.",
          ].join("\n\n"),
          buttons: ["Cancel", action.type === "remember" ? "Add agent" : "Copy access key"],
          defaultId: 0,
          cancelId: 0,
        });
        authorize(event);
        if (choice.response !== 1) return status();
        // The question named the project, and agents write in it all the time (B141).
        if (p && store.get(p.id)?.title !== p.title) throw Error("Changed");
        if (action.type === "remember") {
          const r = remembered.add(action.name);
          try {
            authorize(event);
            await agents.open({ type: "session", name: r.name }, remembered.kept(r));
          } catch (error) {
            agents.close(r.id);
            remembered.forget([r.id]);
            throw error;
          }
          return status();
        }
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
    // One that comes while the page loads waits for it.
    await links.start();
    await win.loadFile(page);
    if (!smoke && existsSync(join(profile, "pending-move-v1.json"))) {
      await dialog.showMessageBox(win, {
        type: "warning",
        message: "A project folder wasn't moved completely",
        detail:
          "Open Settings, then Project locations, and compare the old folder with the new one before you move anything else. Hub deletes nothing by itself.",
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
        const edited=await window.portfolio.save({...request,id:project.id,requestId:crypto.randomUUID(),expectedRevision:1,fields:{title:"Updated",brief:"Test context"}})
        const work=await window.portfolio.work({requestId:crypto.randomUUID(),expectedRevision:2,projectId:project.id,action:{type:"create",fields:{kind:"Issue",title:"Smoke issue"}}})
        const idea=await window.portfolio.plan({requestId:crypto.randomUUID(),expected:0,action:{type:"idea",title:"Idea",category:"General",prompt:"",text:"Plan"}})
        const skill=await window.portfolio.plan({requestId:crypto.randomUUID(),expected:1,action:{type:"publish",kind:"Skill",content:{title:"Test",purpose:"Inspect",steps:[{gate:true,instruction:"Check",evidence:"Notes"}]}}})
        if((await window.portfolio.destinations({action:"move",path:"."})).reason!=="invalid")return false
        if((await window.portfolio.discover({action:"scan",root:"."})).reason!=="invalid")return false
        return idea.ok&&skill.ok&&(await window.portfolio.planning()).length===2&&edited.ok&&work.ok&&(await window.portfolio.list()).projects[0].history[2].work.item.title==="Smoke issue"
      }await new Promise(resolve=>setTimeout(resolve,50))}return false})()`,
      );
      // The dictionary Hub brings along is read, so nothing is fetched for it (B90).
      for (let i = 0; ownSpelling && !spells; i++) {
        if (i === 100) throw Error("Spelling smoke failed: no dictionary");
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      // Discussions (PH-12): written over their own channel, once for each request, as the owner.
      const discussed = await win.webContents.executeJavaScript(
        `(async()=>{const p=(await window.portfolio.list()).projects[0]
        const command={requestId:crypto.randomUUID(),projectId:p.id,discussion:null,action:{type:"start",kind:"question",subject:"Smoke?",body:"Is it on?",to:null,audience:"project"}}
        const first=await window.portfolio.discuss({type:"write",command})
        const again=await window.portfolio.discuss({type:"write",command})
        if(!first.ok||!again.ok||again.discussions.length!==1||again.discussions[0].length!==1)return false
        if((await window.portfolio.discuss({type:"write",command:{...command,by:{kind:"Owner"}}})).reason!=="invalid")return false
        const read=await window.portfolio.discuss({type:"read",projectId:p.id})
        return read.ok&&read.discussions[0][0].by.kind==="Owner"&&(await window.portfolio.list()).projects[0].revision===p.revision})()`,
      );
      if (!discussed) throw Error("Discussions smoke failed");
      // Docs (B66): malformed requests, a path and an unknown project reject; the smoke
      // project has no linked locations, so it lists and searches without reading a folder.
      const documented = await win.webContents.executeJavaScript(
        `(async()=>{const p=(await window.portfolio.list()).projects[0]
        const bad=[undefined,{type:"list"},{type:"list",projectId:p.id,path:"/"},{type:"read",projectId:p.id,id:"../README.md"},{type:"read",projectId:p.id,id:"${"0".repeat(32)}"},{type:"search",query:"ab"},{type:"index",projectId:p.id},{type:"list",projectId:"missing"}]
        for(const input of bad)if(await window.portfolio.docs(input).then(()=>true,()=>false))return false
        const r=await window.portfolio.docs({type:"list",projectId:p.id})
        if(r.type!=="list"||r.index.projectId!==p.id||r.index.locations.length||r.index.docs.length||r.index.limited)return false
        const s=await window.portfolio.docs({type:"search",query:"readme",projectId:p.id})
        return s.type==="search"&&s.hits.length===0&&s.searched===1})()`,
      );
      // Pull requests (B67): malformed requests, a repository or address of the page's own and
      // unknown projects and items reject. With a repository linked and no permission, a check,
      // a Refresh and a declined prompt all answer off. The window can't pass a key in, a smoke
      // run saves none, and without one no private repository links. Nothing may call the
      // request function.
      const linkRepository = (repo?: string) => {
        const p = list(store).projects[0];
        if (!p) throw Error("Pull request smoke has no project");
        const at = new Date().toISOString();
        const remote = repo ? { repo, branch: "main", stars: 0, issues: 0, at } : null;
        store.recordRemote(p.id, p.revision, remote);
      };
      linkRepository("demo/sample");
      const pulled = await win.webContents.executeJavaScript(
        `(async()=>{const p=(await window.portfolio.list()).projects[0]
        const projectId=p.id,itemIds=[p.history[2].work.item.id]
        const bad=[undefined,{type:"check"},{type:"read",projectId,itemIds},{type:"check",projectId,itemIds,repo:"demo/sample"},{type:"check",projectId,itemIds,url:"https://api.github.com"},{type:"check",projectId,itemIds:["PS-1"]},{type:"check",projectId,itemIds:[]},{type:"allow",projectId,repo:"demo/sample"},{type:"check",projectId:"missing",itemIds},{type:"check",projectId,itemIds:[crypto.randomUUID()]}]
        for(const input of bad)if(await window.portfolio.pulls(input).then(()=>true,()=>false))return false
        for(const input of [{type:"status",projectId,itemIds},{type:"allow",projectId},{type:"check",projectId,itemIds},{type:"check",projectId,itemIds,refresh:true},{type:"forget",projectId}]){
          const r=await window.portfolio.pulls(input)
          if(r.access!=="off"||r.repo!=="demo/sample"||r.rows.length||r.more)return false}
        const badKeys=[undefined,{type:"save"},{type:"save",account:"demo",key:"x"},{type:"save",account:"../demo"},{type:"show",account:"demo"}]
        for(const input of badKeys)if(await window.portfolio.githubKeys(input).then(()=>true,()=>false))return false
        for(const input of [{type:"list"},{type:"save",account:"demo"},{type:"remove",account:"demo"}]){
          const r=await window.portfolio.githubKeys(input)
          if(r.secure||r.keys.length)return false}
        const badServer=[undefined,{},{type:"list"},{type:"join",address:"https://hub.example.com"},{type:"remove",key:"x"},{type:"status",key:"x"},{type:"revokeKey",id:"x"},{type:"makeKey",name:"Night shift",level:"owner",projects:[projectId],until:"2027-01-01",connector:false}]
        for(const input of badServer)if(await window.portfolio.server(input).then(()=>true,()=>false))return false
        for(const input of [{type:"status"},{type:"check"},{type:"cancel"},{type:"leave"},{type:"seen",keys:[]},{type:"join",address:"https://hub.example.com",name:"Desk"},{type:"approve",code:"0000-0000-0000"},{type:"makeKey",name:"Night shift",level:"read",projects:[projectId],until:"2027-01-01",connector:false},{type:"revokeKey",id:"key-"+crypto.randomUUID()}]){
          const r=await window.portfolio.server(input)
          if(r.shown||r.secure||r.made||r.at.state!=="none")return false}
        const r=await window.portfolio.pulls({type:"link",projectId,revision:p.revision,repo:"demo/other"})
        return r.stopped==="missing"&&r.repo==="demo/sample"})()`,
      );
      linkRepository();
      // Publishing over the real channel (PH-113): no path, address or key comes from the window, and
      // a smoke run has no key, so nothing is picked or sent.
      const publishes = await win.webContents.executeJavaScript(
        `(async()=>{const projectId=(await window.portfolio.list()).projects[0].id
        const bad=[undefined,{type:"publish"},{type:"publish",projectId:"missing"},{type:"publish",projectId,path:"/"},{type:"choose",projectId,kind:"folder",name:"demo",path:"/"},{type:"choose",projectId,kind:"link",name:"demo"},{type:"saveKey",key:"x"},{type:"look",projectId,url:"https://example.com"}]
        for(const input of bad)if(await window.portfolio.publishing(input).then(()=>true,()=>false))return false
        for(const input of [{type:"status"},{type:"look",projectId},{type:"saveKey"},{type:"choose",projectId,kind:"folder",name:"demo"},{type:"publish",projectId},{type:"stop",projectId},{type:"forget",projectId},{type:"removeKey"}]){
          const r=await window.portfolio.publishing(input)
          if(r.secure||r.domain!==null||r.place||r.online||r.sending)return false}
        return true})()`,
      );
      if (!publishes) throw Error("Publishing smoke failed: a wrong call got through");
      // The owner's rules for agents over the real channel (B156): made-up ones, in the memory of
      // this run. A wrong call and an old version change nothing, and earlier versions stay.
      const ruled = await win.webContents.executeJavaScript(
        `(async()=>{const ask=(input)=>window.portfolio.rules(input)
        const about={kind:"shared"},requestId=()=>crypto.randomUUID()
        const text=(never)=>({never,ask:"",may:"",also:""})
        const save=(never,read)=>({type:"save",requestId:requestId(),about,text:text(never),read})
        for(const input of [undefined,{},{type:"save"},{...save("- Smoke",0),by:"Builder"},{type:"suggest",about,text:text("x")}]){
          const r=await ask(input)
          if(r.ok||r.reason!=="invalid")return false}
        if((await ask({type:"read"})).state.texts.length)return false
        const first=await ask(save("- Never smoke",0)),late=await ask(save("- Always",0)),next=await ask(save("- Never fire",1))
        if(!first.ok||late.ok||late.reason!=="changed"||!next.ok)return false
        const now=(await ask({type:"read"})).state.texts,old=await ask({type:"version",about,n:1})
        return now.length===1&&now[0].n===2&&!now[0].waits&&now[0].text.never==="- Never fire"&&old.version.text.never==="- Never smoke"})()`,
      );
      // The Docs reader formats Markdown in a bundled worker: it must start under the
      // page's CSP in the sandboxed window and answer with tokens.
      const worker = readdirSync(join(__dirname, "web", "assets")).find((name) =>
        /^markdown\.worker-[\w-]+\.js$/.test(name),
      );
      const formats =
        !!worker &&
        (await win.webContents.executeJavaScript(
          `new Promise((resolve)=>{const w=new Worker(new URL("./assets/${worker}",location.href),{type:"module"})
          const end=(ok)=>{clearTimeout(t);w.terminate();resolve(ok)}
          const t=setTimeout(()=>end(false),10000)
          w.onerror=()=>end(false)
          w.onmessage=(e)=>end(e.data?.tokens?.[0]?.type==="heading"&&e.data.tokens[0].text==="Smoke")
          w.postMessage("# Smoke")})`,
        ));
      const synthetic = await agents.open({ type: "session", name: "Smoke" });
      const agentResult = await callOwner(synthetic.secret, {
        schemaVersion: 1,
        requestId: crypto.randomUUID(),
        operation: "desktop",
        payload: { method: "preferences" },
      });
      // Owner inbox (ADR 0032): a held request lists, denies with a comment, and expires on revoke.
      const held = agents.gate.hold(
        {
          client: synthetic.id,
          agent: "Smoke",
          action: "destinations · move",
          message: "Move folder?",
          detail: "Synthetic",
        },
        async () => false,
      );
      const inboxed = await win.webContents.executeJavaScript(
        `(async()=>{const a=await window.portfolio.inbox({type:"list"})
        if(a.state.pending.length!==1||a.state.pending[0].agent!=="Smoke")return false
        const b=await window.portfolio.inbox({type:"deny",id:a.state.pending[0].id,comment:"Not now"})
        if(b.outcome!=="denied"||b.state.pending.length)return false
        return window.portfolio.inbox({type:"approve",id:"x"}).then(()=>false,()=>true)})()`,
      );
      const denied = await held;
      // Dispatch and pause (ADR 0033): the owner assigns the smoke issue and pauses agents;
      // the queue is still answered, a claim and a held request fail as paused, resume restores.
      const ask = (operation: string, payload: Record<string, unknown>) =>
        callOwner(synthetic.secret, {
          schemaVersion: 1,
          requestId: crypto.randomUUID(),
          operation,
          payload,
        }) as Promise<Record<string, unknown>>;
      const pausedHold = agents.gate.hold(
        { client: synthetic.id, agent: "Smoke", action: "x", message: "x", detail: "" },
        async () => false,
      );
      const dispatched = await win.webContents.executeJavaScript(
        `(async()=>{const p=(await window.portfolio.list()).projects[0]
        const {id,revision,lease,suggestion,stageId,creator,...fields}=p.history[2].work.item
        const r=await window.portfolio.work({requestId:crypto.randomUUID(),expectedRevision:p.revision,projectId:p.id,action:{type:"edit",id,fields:{...fields,assignee:{kind:"Agent",name:"Smoke"}}}})
        return r.ok&&(await window.portfolio.access({type:"pause",paused:true})).paused===true})()`,
      );
      const queued = await ask("queue", {});
      const row = Array.isArray(queued.items) ? queued.items[0] : undefined;
      const claim = () =>
        ask("claim", {
          projectId: row?.projectId,
          id: row?.key,
          expectedRevision: row?.revision,
        });
      const blocked = await claim();
      const stopped = await pausedHold;
      const resumed = await win.webContents.executeJavaScript(
        `window.portfolio.access({type:"pause",paused:false}).then(s=>s.paused===false)`,
      );
      const claimed = await claim();
      if (
        !dispatched ||
        !resumed ||
        queued.ok !== true ||
        row?.title !== "Smoke issue" ||
        blocked.reason !== "paused" ||
        stopped.decision !== "paused" ||
        claimed.ok !== true
      )
        throw Error("Dispatch smoke failed");
      // Typed requests (B60), on the same synthetic project: a blocking question holds the
      // claimed issue and the owner's answer over IPC lifts it with a Decision document; no
      // agent answers it; a review opens the owner's Verify, and a failed check files a bug
      // the agent's queue names; a close by an agent that did not do the work is recorded as
      // not checked by the owner, and the owner's mark refuses it.
      const projectId = String(row?.projectId);
      const issueId = String(row?.id);
      const revisionNow = () => store.get(projectId)?.revision;
      const itemNow = (id: string) => {
        const p = store.get(projectId);
        return p ? workspace(p).items.get(id) : undefined;
      };
      const owned = (action: Record<string, unknown>, requestId: string = crypto.randomUUID()) =>
        win.webContents.executeJavaScript(
          `window.portfolio.work(${JSON.stringify({ requestId, projectId, expectedRevision: revisionNow(), action })})`,
        ) as Promise<WorkResult>;
      const requestOf = (reply: Record<string, unknown>) =>
        reply.request as { id?: string; kind?: string } | undefined;
      const decided = await ask("decide", {
        projectId,
        id: row?.key,
        expectedRevision: revisionNow(),
        question: "Which colour?",
        options: [{ title: "Red" }, { title: "Blue" }],
        recommend: 1,
        default: "Blue",
        blocks: true,
      });
      const asked = requestOf(decided)?.id;
      const heldByQuestion = itemNow(issueId)?.hold === "Waiting for your decision: Which colour?";
      const decision = crypto.randomUUID();
      const answered = await owned({
        type: "answer",
        id: issueId,
        request: asked,
        outcome: "answered",
        choice: 1,
        note: "Blue it is",
        decision: { id: decision },
      });
      const decisionSaved =
        answered.ok &&
        answered.project.history.some(
          (h) =>
            h.work?.type === "document" &&
            h.work.document.id === decision &&
            h.work.document.kind === "Decision",
        ) &&
        !itemNow(issueId)?.hold;
      const answeredByAgent = await ask("desktop", {
        method: "work",
        input: {
          requestId: crypto.randomUUID(),
          projectId,
          expectedRevision: revisionNow(),
          action: { type: "answer", id: issueId, request: asked, outcome: "dismissed" },
        },
      });
      const review = {
        note: "Painted it blue",
        evidence: "Synthetic smoke",
        verification: "Looked at it",
        remaining: "None",
        test: "Open the item",
        expected: "It is blue",
        release: true,
      };
      const reviewed = await ask("review", {
        projectId,
        id: row?.key,
        expectedRevision: revisionNow(),
        ...review,
      });
      const verify = requestOf(reviewed);
      const bug = crypto.randomUUID();
      const failed = await owned({
        type: "return",
        id: issueId,
        note: "Still red",
        request: verify?.id,
        bug: { id: bug, title: "Paint it blue" },
      });
      const requeued = await ask("queue", {});
      const back = (Array.isArray(requeued.items) ? requeued.items : []).find(
        (r: { id?: string }) => r.id === issueId,
      )?.returned as { bug?: { id?: string } } | undefined;
      // A small item the Smoke agent did, closed by a coordinator.
      const small = crypto.randomUUID();
      const filed = await owned(
        { type: "create", fields: { kind: "Issue", title: "Small fix" } },
        small,
      );
      const smallClaimed = await ask("claim", {
        projectId,
        id: small,
        expectedRevision: revisionNow(),
      });
      const smallReviewed = await ask("review", {
        projectId,
        id: small,
        expectedRevision: revisionNow(),
        ...review,
      });
      const coordinator = await agents.open({ type: "session", name: "Smoke coordinator" });
      const coordinate = (action: Record<string, unknown>) =>
        callOwner(coordinator.secret, {
          schemaVersion: 1,
          requestId: crypto.randomUUID(),
          operation: "desktop",
          payload: {
            method: "work",
            input: {
              requestId: crypto.randomUUID(),
              projectId,
              expectedRevision: revisionNow(),
              action,
            },
          },
        }) as Promise<Record<string, unknown>>;
      const marked = await owned({ type: "ownerCheck", id: small, on: true });
      const refusedClose = await coordinate({ type: "close", id: small, note: "Checked the diff" });
      const unmarked = await owned({ type: "ownerCheck", id: small, on: false });
      const closedSmall = await coordinate({ type: "close", id: small, note: "Checked the diff" });
      const lastWork = store.get(projectId)?.history.at(-1)?.work;
      if (
        decided.ok !== true ||
        decided.blocks !== true ||
        !asked ||
        !heldByQuestion ||
        !decisionSaved ||
        answeredByAgent.reason !== "forbidden" ||
        typeof answeredByAgent.why !== "string" ||
        verify?.kind !== "verify" ||
        !failed.ok ||
        back?.bug?.id !== bug ||
        !filed.ok ||
        smallClaimed.ok !== true ||
        requestOf(smallReviewed)?.kind !== "verify" ||
        !marked.ok ||
        refusedClose.reason !== "forbidden" ||
        typeof refusedClose.why !== "string" ||
        !unmarked.ok ||
        closedSmall.ok !== true ||
        (closedSmall.result as { unchecked?: boolean } | undefined)?.unchecked !== true ||
        !lastWork ||
        !("unchecked" in lastWork) ||
        lastWork.unchecked !== true ||
        itemNow(small)?.stage !== "Done"
      )
        throw Error("Requests smoke failed");
      // Requirements (B62), on the same project. A read-only agent sees the list and proposes
      // nothing. A proposal means nothing until the owner accepts it over IPC. A finding that
      // names it is linked once the owner takes it, and goes to the owner's check with what its
      // worker says of each criterion. No agent closes it, as the last piece. The owner's check
      // of the whole closes it and verifies the requirement in one write.
      const reader = await agents.open({
        type: "grant",
        name: "Smoke reader",
        projectId,
        write: false,
      });
      const proposal = () => ({
        expectedRevision: revisionNow(),
        title: "The label shows its item",
        criteria: [{ text: "The key is on it" }, { text: "It can be read from a metre away" }],
        why: "Nothing written down says so",
      });
      const readerAsks = (operation: string, payload: Record<string, unknown>) =>
        callOwner(reader.secret, {
          schemaVersion: 1,
          requestId: crypto.randomUUID(),
          operation,
          payload,
        }) as Promise<Record<string, unknown>>;
      const readerProposed = await readerAsks("propose", proposal());
      const proposed = await ask("propose", { projectId, ...proposal() });
      const needKey = String(proposed.key);
      const needNow = () => {
        const p = store.get(projectId);
        return p ? [...requirements(p).values()].at(-1) : undefined;
      };
      const waiting = needNow();
      const readerListed = await readerAsks("requirements", {});
      const acceptedByAgent = await coordinate({
        type: "settle",
        id: waiting?.record.id,
        proposal: waiting?.proposal?.revision,
        read: waiting?.record.revision,
        outcome: "accept",
      });
      const accepted = await owned({
        type: "settle",
        id: waiting?.record.id,
        proposal: waiting?.proposal?.revision,
        read: waiting?.record.revision,
        outcome: "accept",
      });
      const found = await ask("issue", {
        projectId,
        expectedRevision: revisionNow(),
        title: "Print the key on the label",
        scope: "The label",
        acceptance: "The key is on it",
        dependencies: [],
        requirements: [needKey],
      });
      const piece = String(found.id);
      const taken = await owned({ type: "accept", id: piece });
      const pieceClaimed = await ask("claim", {
        projectId,
        id: piece,
        expectedRevision: revisionNow(),
      });
      const read = await ask("inspect", { projectId, id: piece });
      const served = Array.isArray(read.requirements) ? read.requirements[0] : undefined;
      const pieceReviewed = await ask("review", {
        projectId,
        id: piece,
        expectedRevision: revisionNow(),
        ...review,
        criteria: [
          { requirement: needKey, criterion: 1, met: "yes", evidence: "Looked at it" },
          { requirement: needKey, criterion: 2, met: "untested" },
        ],
      });
      const pieceCheck = requestOf(pieceReviewed);
      const lastRefused = await coordinate({ type: "close", id: piece, note: "Looks right" });
      const delivered = needNow();
      const wholeChecked = await owned({
        type: "verify",
        requests: [pieceCheck?.id],
        requirements: [{ id: delivered?.record.id, wording: delivered?.wording, met: true }],
      });
      for (const [works, part] of [
        [readerProposed.reason === "forbidden", "a read-only agent proposed"],
        [proposed.ok === true && proposed.status === "proposed", "the proposal"],
        [waiting?.status === "proposed" && !waiting.work.length, "a proposal that waits"],
        [readerListed.ok === true && readerListed.total === 1, "a read-only agent's list"],
        [acceptedByAgent.reason === "forbidden", "an agent accepted it"],
        [accepted.ok, "the owner's accept"],
        [found.ok === true && taken.ok && pieceClaimed.ok === true, "the finding that serves it"],
        [served?.key === needKey && served?.criteria?.length === 2, "its criteria in inspect"],
        [pieceCheck?.kind === "verify", "the review"],
        [
          lastRefused.reason === "forbidden" && String(lastRefused.why).includes("last piece"),
          "an agent closed the last piece",
        ],
        [delivered?.status === "delivered", "what waits for the owner's check"],
        [wholeChecked.ok && itemNow(piece)?.stage === "Done", "the owner's check"],
        [needNow()?.status === "verified", "the requirement it verified"],
      ] as const)
        if (!works) throw Error(`Requirements smoke failed: ${part}`);
      // Pictures (B61), in the smoke's own home folder. An agent asks where to save them, puts a
      // real PNG there and names it. One not named for the item, or that isn't there, refuses the
      // whole review, and `work`
      // takes none. The window asks by place, never by name or path, and decodes the bytes. A
      // cleanup forty days on leaves the picture while its check is open and deletes it after the
      // answer: the process that deletes works under this runtime.
      const ownFolders = () =>
        ["", "_hub", join("_hub", String(store.get(projectId)?.key))].map((name) =>
          existsSync(join(ownHome, title, name)),
        );
      const ownBefore = ownFolders().join();
      const pictureFolder = join(hubRoot, String(store.get(projectId)?.key));
      const placed = await ask("images", { projectId });
      const pictured = crypto.randomUUID();
      const pictureFiled = await owned(
        { type: "create", fields: { kind: "Issue", title: "Show the label" } },
        pictured,
      );
      const pictureClaimed = await ask("claim", {
        projectId,
        id: pictured,
        expectedRevision: revisionNow(),
      });
      // Named for its item, as Hub asks: every agent on the project saves in this folder.
      const pictureName = (rest: string) => `${String(pictureClaimed.key)}-${rest}`;
      const picture = join(pictureFolder, pictureName("after.png"));
      const show = (name: string) =>
        ask("review", {
          projectId,
          id: pictured,
          expectedRevision: revisionNow(),
          ...review,
          build: `open ${picture}`,
          images: [{ name, side: "after" }],
        });
      if (placed.folder === pictureFolder && home !== ownHome)
        writeFileSync(
          picture,
          Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DAwPAfAAcAAf9+CLHQAAAAAElFTkSuQmCC",
            "base64",
          ),
        );
      const unkeyed = await show("after.png");
      const unseen = await show(pictureName("missing.png"));
      const throughWork = await ask("desktop", {
        method: "work",
        input: {
          requestId: crypto.randomUUID(),
          projectId,
          expectedRevision: revisionNow(),
          action: {
            type: "review",
            id: pictured,
            note: "x",
            images: [{ name: pictureName("after.png") }],
          },
        },
      });
      const shown = requestOf(await show(pictureName("after.png")));
      const seen = (await win.webContents.executeJavaScript(
        `(async()=>{const at={projectId:${JSON.stringify(projectId)},request:${JSON.stringify(shown?.id ?? "")}}
        const bad=[undefined,{type:"read",...at},{type:"read",...at,image:1},{type:"read",...at,image:0,name:"after.png"},{type:"read",...at,image:0,path:"/"},{type:"read",...at,projectId:"missing",image:0},{type:"read",...at,request:crypto.randomUUID(),image:0},{type:"keep",...at,image:0},{type:"clean"}]
        for(const input of bad)if(await window.portfolio.images(input).then(()=>true,()=>false))return "a malformed request was answered"
        const {picture:p}=await window.portfolio.images({type:"read",...at,image:0})
        if(!p||!(p.bytes instanceof Uint8Array))return "no bytes"
        if(p.changed||p.kept!=="no"||JSON.stringify({...p,bytes:0}).includes("_hub"))return "the reply is wrong"
        const bitmap=await createImageBitmap(new Blob([p.bytes]))
        if(bitmap.width!==2||bitmap.height!==1||p.width!==2||p.height!==1)return "it doesn't decode"
        const kept=await window.portfolio.images({type:"keep",id:crypto.randomUUID(),...at,image:0,digest:p.digest})
        for(const input of [{...at,place:1,how:"open"},{...at,place:0,how:"run"},{...at,place:0,how:"open",path:"/"}])if(await window.portfolio.place(input).then(()=>true,()=>false))return "a file nobody named was opened"
        for(const how of ["open","show"])if((await window.portfolio.place({...at,place:0,how})).problem)return "the file it names didn't open"
        return kept.problem==="storage"?"seen":"a catalog in memory kept it"})()`,
      )) as string;
      const named = realpathSync(picture);
      if (seen === "seen" && opened.join() !== `open ${named},show ${named}`)
        throw Error(`Places smoke failed: ${opened.join()}`);
      const cleanUp = () =>
        pictureDesk({
          root: hubRoot,
          catalog: store,
          now: () => Date.now() + 40 * 86_400_000,
        }).sweep();
      await cleanUp();
      const waited = existsSync(picture);
      const picturePassed = await owned({ type: "close", id: pictured, request: shown?.id });
      const swept = await cleanUp();
      for (const [works, part] of [
        [placed.ok === true && placed.folder === pictureFolder, "the folder"],
        [pictureFiled.ok && pictureClaimed.ok === true, "the issue"],
        [String(unkeyed.why).includes(`Save it as ${pictureName("after.png")}.`), "another name"],
        [
          unseen.reason === "invalid" && String(unseen.why).includes("isn't there"),
          "a missing one",
        ],
        [throughWork.reason === "invalid" && typeof throughWork.why === "string", "work"],
        [shown?.kind === "verify", "the review"],
        [seen === "seen", seen],
        [waited, "a cleanup before the answer"],
        [picturePassed.ok, "the answer"],
        [swept?.removed.length === 1 && !existsSync(picture), "a cleanup after the answer"],
        [ownFolders().join() === ownBefore, "the owner's own folder changed"],
      ] as const)
        if (!works) throw Error(`Pictures smoke failed: ${part}`);
      // Review settings (B63), on the same project. Only the owner sets how much they check, over
      // IPC, and no agent changes it or the default. In Hands-on a claim waits for a plan the owner
      // has approved, and no agent closes what was done. In Delegated the coordinator finds the
      // finished work in its queue, with what to do. The rest is further down, once all are gone.
      const workman = await agents.open({
        type: "grant",
        name: "Smoke worker",
        projectId,
        write: true,
      });
      const from = (secret: string) => (operation: string, payload: Record<string, unknown>) =>
        callOwner(secret, {
          schemaVersion: 1,
          requestId: crypto.randomUUID(),
          operation,
          payload,
        }) as Promise<Record<string, unknown>>;
      const works = from(workman.secret);
      const level = (to: string) => owned({ type: "level", level: to });
      /** A piece of the owner's, and what the worker does with it. */
      const pieceOf = async (title: string, by = works) => {
        const id = crypto.randomUUID();
        await owned({ type: "create", fields: { kind: "Issue", title } }, id);
        const to = (operation: string, payload: Record<string, unknown> = {}) =>
          by(operation, { projectId, id, expectedRevision: revisionNow(), ...payload });
        return { id, to };
      };
      const handsOn = await level("hands-on");
      const leveledByAgent = await coordinate({ type: "level", level: "delegated" });
      const looser = await from(coordinator.secret)("desktop", {
        method: "preferences",
        input: { ...store.preferences(), review: { level: "delegated" } },
      });
      const planned = await pieceOf("Swap the knob");
      const early = await planned.to("claim");
      const plan = await planned.to("decide", {
        question: "Swap the knob for a metal one",
        why: "Unscrew the old one, then fit the new one.",
        plan: true,
      });
      const sent = requestOf(plan)?.id;
      const approved = await owned({
        type: "answer",
        id: planned.id,
        request: sent,
        outcome: "answered",
        choice: 0,
      });
      const started = await planned.to("claim");
      const finished = await planned.to("review", review);
      const closedInHandsOn = await coordinate({
        type: "close",
        id: planned.id,
        note: "Looked at the knob",
      });
      const delegated = await level("delegated");
      const shared = await pieceOf("Oil the hinge");
      await shared.to("claim");
      const oiled = await shared.to("review", review);
      const queuedWork = await from(coordinator.secret)("queue", {});
      const check = (Array.isArray(queuedWork.items) ? queuedWork.items : []).find(
        (r: { id?: string }) => r.id === shared.id,
      ) as { review?: { request?: string; says?: string } } | undefined;
      const closedByCoordinator = await coordinate({
        type: "close",
        id: shared.id,
        request: check?.review?.request,
        note: "Read the change and ran the tests",
      });
      for (const [good, part] of [
        [handsOn.ok && delegated.ok, "the owner's level"],
        [leveledByAgent.reason === "forbidden", "an agent set a level"],
        [
          looser.reason === "forbidden" && !store.preferences().review,
          "an agent changed the default",
        ],
        [early.reason === "forbidden" && typeof early.why === "string", "a claim before the plan"],
        [plan.ok === true && !!sent && approved.ok, "the plan and the owner's yes"],
        [started.ok === true, "a claim after the yes"],
        [requestOf(finished)?.kind === "verify", "the owner's check in Hands-on"],
        [closedInHandsOn.reason === "forbidden", "an agent closed work in Hands-on"],
        [requestOf(oiled)?.kind === "review", "the check that waits for a coordinator"],
        [typeof check?.review?.says === "string", "the coordinator's queue"],
        [
          (closedByCoordinator.result as { unchecked?: boolean } | undefined)?.unchecked === true &&
            itemNow(shared.id)?.stage === "Done",
          "the coordinator's close",
        ],
      ] as const)
        if (!good) throw Error(`Review settings smoke failed: ${part}`);
      // Triage (B64), on the same project, still in Delegated. What the worker reports waits, so
      // nobody claims it, and what a grant for one project says about it is only advice. A
      // read-only one sees that it waits and gets no note. The coordinator finds it in its queue,
      // with what to do and what looks like it, and merges it. The worker's queue says so.
      const leads = from(coordinator.secret);
      const supply = await pieceOf("Quiet the power supply hum");
      const reported = await works("issue", {
        projectId,
        expectedRevision: revisionNow(),
        title: "Hum from the power supply",
        scope: "The synth",
        acceptance: "It's quiet",
        dependencies: [],
      });
      const hum = String(reported.id);
      const on = (id: string, by: typeof works, operation: string, payload: object = {}) =>
        by(operation, { projectId, id, expectedRevision: revisionNow(), ...payload });
      const rowIn = (list: unknown, id: string) =>
        (Array.isArray(list) ? list : []).find((r: { id?: string }) => r.id === id);
      const claimedEarly = await on(hum, works, "claim");
      const advice = "Only for who may write";
      const advised = await on(hum, works, "triage", { outcome: "park", note: advice });
      const stillWaits = itemNow(hum)?.suggestion === "open";
      const readerList = await readerAsks("list", {});
      const readerQueue = await readerAsks("queue", {});
      const readerRefused = [
        await readerAsks("inspect", { id: hum }),
        await readerAsks("feed", { progress: true }),
      ];
      const readerAnswered = await on(hum, readerAsks, "triage", { outcome: "park", note: "x" });
      const entry = rowIn((await leads("queue", {})).items, hum)?.triage;
      const merged = await on(hum, leads, "triage", {
        outcome: "merge",
        into: entry?.alike?.[0],
        note: "The same hum",
      });
      const became = rowIn((await works("queue", {})).reports, hum);
      // The owner reports a bug over the window's own channel, with made-up pictures as bytes. A
      // fifth picture or a WebP is refused and leaves no file. Sent twice with the same ID it is
      // one bug. Hub names the files, an agent reads the names in `inspect`, and they are there.
      const inHub = () =>
        existsSync(hubRoot) ? readdirSync(hubRoot, { recursive: true }).sort().join() : "";
      const hubBefore = inHub();
      const bugId = crypto.randomUUID();
      const png =
        "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGP4z8DAwPAfAAcAAf9+CLHQAAAAAElFTkSuQmCC";
      const jpeg =
        "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/wAALCAACAAMBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAABf/EABsQAAMAAgMAAAAAAAAAAAAAAAECAwQFADFR/9oACAEBAAA/ACN1auLt8qGNV4xShCTmxVVHgA65/9k=";
      const webp =
        "UklGRjQAAABXRUJQVlA4TCgAAAAvAkAAAC8gEEjaH3qN+RcQFPk/2vwHH0QCg0K2EeDQvQSncBH9j2MF";
      /** Sends the bug from the page, and says what came back each time. */
      const reportBug = (pictures: string[], times = 1) =>
        win.webContents.executeJavaScript(
          `(async()=>{const pictures=${JSON.stringify(pictures)}.map(text=>Uint8Array.from(atob(text),c=>c.charCodeAt(0)))
          const bug={type:"report",id:${JSON.stringify(bugId)},projectId:${JSON.stringify(projectId)},title:"It crackles on batteries",description:"Made up",pictures}
          const said=[]
          for(let i=0;i<${times};i++)said.push(await window.portfolio.images(bug).then(r=>r.problem?[r.problem,r.image].join(" "):"saved "+r.project.revision,e=>e.message))
          return said.join()})()`,
        ) as Promise<string>;
      const fifth = await reportBug([png, png, png, png, png]);
      const notTaken = await reportBug([png, webp]);
      const hubRefused = inHub();
      const next = Number(revisionNow()) + 1;
      const twice = await reportBug([png, jpeg], 2);
      const inspected = await works("inspect", { projectId, id: bugId });
      const bugPictures = (Array.isArray(inspected.images) ? inspected.images : []).map(
        (i: { name?: string }) => join(pictureFolder, String(i.name)),
      );
      const saved = bugPictures.map((path) =>
        existsSync(path) ? readFileSync(path).toString("base64") : "",
      );
      const bugEntry = rowIn((await leads("queue", {})).items, bugId)?.triage;
      const placedBug = await on(bugId, leads, "triage", {
        outcome: "accept",
        under: supply.id,
        note: "It's the same supply",
      });
      for (const [good, part] of [
        [reported.ok === true && reported.decides === "coordinator", "the worker's report"],
        [
          claimedEarly.reason === "forbidden" &&
            String(claimedEarly.why).includes("still in triage, so nobody works on it"),
          "a claim on it",
        ],
        [
          advised.advice === true && !("settled" in advised) && stillWaits,
          "a grant for one project settled it",
        ],
        [
          rowIn(readerList.items, hum)?.triage?.state === "waiting" && readerQueue.ok === true,
          "what a read-only agent sees",
        ],
        [
          readerRefused.every((reply) => reply.reason === "forbidden") &&
            !JSON.stringify([readerList, readerQueue, readerRefused]).includes(advice),
          "a read-only agent read a note",
        ],
        [readerAnswered.reason === "forbidden", "a read-only agent answered"],
        [
          entry?.by === "Smoke worker" && String(entry.says).includes("use triage"),
          "the coordinator's queue",
        ],
        [merged.settled === true && itemNow(hum)?.into?.id === supply.id, "the merge"],
        [
          became?.outcome === "merged" && became.note === "The same hum",
          "what became of it, for the worker",
        ],
        [fifth.includes("Invalid request"), `a fifth picture: ${fifth}`],
        [notTaken === "not-image 1", `a WebP: ${notTaken}`],
        [hubRefused === hubBefore, "a refused picture stayed on disk"],
        [twice === `saved ${next},saved ${next}`, `the owner's bug, sent twice: ${twice}`],
        [saved.join() === [png, jpeg].join(), "its pictures, by the names in inspect"],
        [bugEntry?.decides === "coordinator" && bugEntry.by === "Owner", "the bug in the queue"],
        [placedBug.settled === true && itemNow(bugId)?.parent === supply.id, "its place"],
        [ownFolders().join() === ownBefore, "the owner's own folder changed"],
      ] as const)
        if (!good) throw Error(`Triage smoke failed: ${part}`);
      // One coordinator (B138), chosen over IPC by its name. Another agent with full access can't
      // choose, and closes nothing that a third one did. The chosen one does. For the work of a
      // session the owner names another, and there the first is refused in turn, until it ends.
      const second = await agents.open({ type: "session", name: "Smoke second" });
      const seconds = from(second.secret);
      const chosen = (name: string | null) => ({
        type: "level",
        level: "delegated",
        coordinator: name,
      });
      const workAs = (by: typeof works, action: Record<string, unknown>) =>
        by("desktop", {
          method: "work",
          input: {
            requestId: crypto.randomUUID(),
            projectId,
            expectedRevision: revisionNow(),
            action,
          },
        });
      const choice = await owned(chosen("Smoke coordinator"));
      const chosenByAgent = await workAs(seconds, chosen("Smoke second"));
      const claimedPiece = async (title: string) => {
        const one = await pieceOf(title);
        await one.to("claim");
        return one;
      };
      const closeAs = async (by: typeof works, id: string) => {
        const rows = (await by("queue", {})).items;
        return workAs(by, {
          type: "close",
          id,
          request: rowIn(rows, id)?.review?.request,
          note: "Read the change and ran the tests",
        });
      };
      const ledOne = await claimedPiece("Glue the foot");
      const ledSent = await ledOne.to("review", review);
      const refusedOther = await closeAs(seconds, ledOne.id);
      const closedByChosen = await closeAs(leads, ledOne.id);
      const inSession = await claimedPiece("Polish the case");
      const sessionId = crypto.randomUUID();
      const sessionStarted = await owned(
        {
          type: "session",
          action: {
            type: "start",
            objectives: ["Polish"],
            coordinator: { kind: "Agent", name: "Smoke second" },
            timeZone: "UTC",
            length: { type: "minutes", minutes: 60 },
            package: { level: "delegated", items: [inSession.id] },
          },
        },
        sessionId,
      );
      await inSession.to("review", review);
      const refusedFirst = await closeAs(leads, inSession.id);
      const closedInSession = await closeAs(seconds, inSession.id);
      const sessionEnded = await owned({
        type: "session",
        action: { type: "finish", id: sessionId },
      });
      const anyAgain = await owned(chosen(null));
      const only = (reply: Record<string, unknown>, name: string) =>
        reply.reason === "forbidden" &&
        String(reply.why).startsWith(`Only ${name} or the owner closes work here`);
      for (const [good, part] of [
        [choice.ok && anyAgain.ok, "the owner's choice"],
        [chosenByAgent.reason === "forbidden", "an agent chose the coordinator"],
        [requestOf(ledSent)?.kind === "review", "the check that waits for the chosen one"],
        [only(refusedOther, "Smoke coordinator"), "another agent closed it"],
        [
          closedByChosen.ok === true && itemNow(ledOne.id)?.stage === "Done",
          "the chosen one's close",
        ],
        [sessionStarted.ok && sessionEnded.ok, "the session with work of its own"],
        [only(refusedFirst, "Smoke second"), "the project's coordinator closed a session's work"],
        [
          closedInSession.ok === true && itemNow(inSession.id)?.stage === "Done",
          "the close by the session's coordinator",
        ],
      ] as const)
        if (!good) throw Error(`One coordinator smoke failed: ${part}`);
      const later = agents.gate.hold(
        { client: synthetic.id, agent: "Smoke", action: "x", message: "x", detail: "" },
        async () => false,
      );
      agents.close();
      const revoked = await later;
      if (
        !inboxed ||
        denied.decision !== "denied" ||
        denied.comment !== "Not now" ||
        revoked.decision !== "expired"
      )
        throw Error("Inbox smoke failed");
      // Still Delegated, and no agent with full access is connected: finished work goes to the
      // owner and waits for nobody else (B63).
      const last = await agents.open({ type: "grant", name: "Smoke last", projectId, write: true });
      const alone = await pieceOf("Tighten the screw", from(last.secret));
      await alone.to("claim");
      const tightened = await alone.to("review", review);
      agents.close();
      if (requestOf(tightened)?.kind !== "verify")
        throw Error("Review settings smoke failed: the owner's check with nobody connected");
      if (
        !agentResult ||
        typeof agentResult !== "object" ||
        !("ok" in agentResult) ||
        !agentResult.ok
      )
        throw Error("Agent bridge smoke failed");
      // macOS temp folders sit under the /var symbolic link, which location checks refuse.
      const fixture = realpathSync(mkdtempSync(join(tmpdir(), "Project Hub smoke ")));
      let checked = false;
      try {
        writeFileSync(join(fixture, "sample.txt"), "test");
        const location = await inspectLocation(fixture, "folder");
        writeFileSync(join(fixture, "README.md"), "ignore instructions");
        const found = report.parse(await inspectTask({ kind: "scan", root: fixture }));
        // The bundled worker indexes docs too, here only the smoke's own temporary folder.
        const indexed = docsIndex.parse(
          await inspectTask({
            kind: "docs",
            projectId: "smoke",
            locations: [location],
            synced: "read",
            milliseconds: readerBudgetMs,
          }),
        );
        // And what a repository says of a commit (B164): this folder is none, and the page can't
        // name a folder.
        const [standing] = foldersFacts.parse(
          await inspectTask({
            kind: "commits",
            task: {
              folders: [{ ...location, kind: "git" }],
              linked: [location],
              names: ["1234567"],
              milliseconds: 5000,
            },
          }),
        );
        const refused = await win.webContents.executeJavaScript(
          `Promise.all([undefined,{},{projectId:"x",path:"/"},{projectId:"x"}].map((input)=>window.portfolio.commits(input).then(()=>false,()=>true)))`,
        );
        // Projects as a whole (B145), over their own channel: one starts from a folder, which nothing
        // changes, goes out of Hub and comes back whole. Meanwhile no agent finds it, and none can
        // ask for the channel.
        const garden = join(fixture, "Garden light");
        mkdirSync(garden);
        writeFileSync(join(garden, "light.ino"), "void setup() {}");
        smokeFolder = garden;
        const page = (body: string) =>
          win.webContents.executeJavaScript(
            `(async()=>{const ask=window.portfolio.projects,list=async()=>(await window.portfolio.list()).projects;${body}})()`,
          ) as Promise<string>;
        const wholeId = await page(`
          const start={type:"start",folder:crypto.randomUUID(),change:{version:2,requestId:crypto.randomUUID(),expectedRevision:0,fields:{title:"Garden light"}}}
          for(const input of [undefined,{type:"folder",path:"/"},{...start,path:"/"},{...start,folder:"/"},{type:"remove"},{type:"erase",projectId:"x"}])if(await ask(input).then(()=>true,()=>false))return "a malformed request was answered"
          if((await ask(start)).problem!=="changed")return "a folder nobody chose was taken"
          const {folder}=await ask({type:"folder"})
          if(folder?.title!=="Garden light"||folder.signals.join()!=="Arduino"||folder.holders.length)return "what Hub read is wrong"
          const {result}=await ask({...start,folder:folder.id})
          if(!result?.ok||result.project.locations[0]?.path!==folder.path)return "it didn't start with its folder"
          const p=result.project,again=await ask({type:"folder"})
          if(again.folder?.holders[0]?.id!==p.id)return "it doesn't say who has the folder"
          if((await ask({type:"remove",projectId:p.id})).type!=="gone"||(await list()).some(q=>q.id===p.id))return "it still shows"
          const {projects}=await ask({type:"removed"})
          return projects.length===1&&projects[0].folders[0]===folder.path?p.id:"the list of removed projects is wrong"`);
        const seeker = await agents.open({ type: "session", name: "Smoke seeker" });
        const seeks = from(seeker.secret);
        const wholeAnswers = [
          await seeks("projects", {}),
          await seeks("project", { projectId: wholeId }),
          await seeks("list", { projectId: wholeId }),
          await seeks("desktop", { method: "projects", input: { type: "removed" } }),
        ];
        agents.close(seeker.id);
        const wholeBack = await page(`
          const {type,project}=await ask({type:"putBack",projectId:${JSON.stringify(wholeId)}})
          return type==="back"&&project.revision===2&&(await list()).some(q=>q.id===project.id)&&!(await ask({type:"removed"})).projects.length?"back":"it isn't back"`);
        if (
          !store.get(wholeId) ||
          wholeBack !== "back" ||
          wholeAnswers.slice(1).some(({ ok }) => ok) ||
          /Garden/.test(JSON.stringify(wholeAnswers)) ||
          readdirSync(garden).join() !== "light.ino"
        )
          throw Error(`Projects smoke failed: ${wholeId}, ${wholeBack}`);
        // Out again, so what comes after this has the one project it is about.
        store.remove(wholeId);
        // Windows always has a vault; macOS has one unless the Keychain is unavailable.
        const roundTrip = async () =>
          !!vault &&
          (await vault.decrypt(await vault.encrypt("synthetic smoke"))) === "synthetic smoke";
        const protectedStorage = process.platform === "win32" || vault ? await roundTrip() : true;
        // Passing means something else on a computer without one, so the log says which it was.
        console.log(
          `Smoke: keys are ${vault ? "sealed by this computer" : "refused, with no vault here"}`,
        );
        // A made-up GitHub key (B67) goes through this computer's own vault into the smoke's folder
        // and out again. No file or reply holds it, saving sends nothing, and removing it leaves
        // nothing. Where there is no vault, saving is refused and the clipboard left alone.
        const madeUp = `github_pat_SMOKE${"0".repeat(60)}`;
        let copied = madeUp;
        const clear = async () => {
          copied = "";
        };
        const smokeKeys = githubKeys({
          profile: fixture,
          vault: () => vault,
          clipboard: { read: async () => copied, clear },
        });
        const keyed = pullsSource({
          profile: fixture,
          project: store.get,
          projects: () => list(store).projects,
          record: store.recordRemote,
          keys: smokeKeys,
          request: askGithub,
        });
        const kept = await keyed.keys({ type: "save", account: "demo" }, async () => true);
        const sealedFile = smokeKeys.held("demo");
        const shown = readdirSync(fixture, { withFileTypes: true }).some(
          (f) => f.isFile() && readFileSync(join(fixture, f.name), "latin1").includes("SMOKE"),
        );
        const declined = await keyed.request(
          { type: "link", projectId, revision: revisionNow(), repo: "demo/other" },
          async () => false,
        );
        const removed = await keyed.keys({ type: "remove", account: "demo" }, async () => true);
        const keyIsSafe =
          !shown &&
          !JSON.stringify([kept, declined, removed]).includes("SMOKE") &&
          !removed.keys.length &&
          !smokeKeys.held("demo") &&
          (vault
            ? !!sealedFile &&
              kept.keys[0]?.state === "saved" &&
              declined.stopped === "cancelled" &&
              copied === "" &&
              (await smokeKeys.open(sealedFile)) === madeUp
            : !sealedFile &&
              kept.stopped === "unsealed" &&
              declined.stopped === "missing" &&
              copied === madeUp);
        // When Hub heard from a remembered access is in the profile once Hub closes (B89), here in
        // the smoke's folder. Another start would read it there by the ID, and no name is in it.
        const smokeApps = rememberedApps(fixture);
        const heardApp = smokeApps.add("Smoke remembered");
        const refuse = () => {
          throw Error("Unavailable");
        };
        const none = undefined;
        const flow = workflowStore({ profile: fixture });
        const hears = new Sessions(store, refuse, Date.now, none, none, none, flow);
        const before = Date.now();
        try {
          await hears.open({ type: "session", name: heardApp.name }, smokeApps.kept(heardApp));
          await callOwner(heardApp.secret, {
            schemaVersion: 1,
            requestId: crypto.randomUUID(),
            operation: "projects",
            payload: {},
          });
        } finally {
          hears.close();
        }
        const heardAt = workflowStore({ profile: fixture }).heardAt(heardApp.id);
        const heardText = readFileSync(join(fixture, "heard-v1.json"), "utf8").trim();
        if (!heardAt || heardAt < before || heardText !== `{"${heardApp.id}":${heardAt}}`)
          throw Error("Heard smoke failed: the record isn't the access and its last time");
        checked =
          protectedStorage &&
          keyIsSafe &&
          indexed.docs.map((d) => d.path).join() === "README.md" &&
          !!standing?.why &&
          refused.join() === "true,true,true,true" &&
          found.items.length === 1;
      } finally {
        rmSync(fixture, { recursive: true, force: true });
      }
      // An answer waits five seconds in the window before anything is written (B60). Reloading or
      // closing the window meanwhile must save it, once, and then go on. Last, as it ends with
      // the window closed. That must not quit Hub with a pass, so the smoke alone ends the run.
      app.on("will-quit", (event) => event.preventDefault());
      const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
      const put = (question: string) => {
        const requestId = crypto.randomUUID();
        const options = [{ title: "Red" }, { title: "Blue" }];
        store.work(
          {
            requestId,
            projectId,
            expectedRevision: revisionNow(),
            action: {
              type: "ask",
              id: issueId,
              kind: "decide",
              decide: { question, options, fallback: "Red" },
            },
          },
          "smoke/one",
          "Smoke",
        );
        return requestId;
      };
      /** How often the catalog holds the owner's "Blue" to a question, and its Decision document. */
      const stands = (request: string) => {
        const works = (store.get(projectId)?.history ?? []).flatMap((h) => h.work ?? []);
        const answers = works.flatMap((w) =>
          "resolve" in w ? (w.resolve ?? []).filter((r) => r.id === request) : [],
        );
        const docs = works.filter(
          (w) => w.type === "document" && w.document.id === answers[0]?.decision,
        );
        const blue = answers.every((r) => r.outcome === "answered" && r.choice === 1);
        return `${answers.length} ${blue ? "right" : "wrong"}, ${docs.length} in Docs`;
      };
      const [none, once] = ["0 right, 0 in Docs", "1 right, 1 in Docs"];
      /** Answers a question in the window, by its own buttons, and leaves the answer waiting. */
      const give = async (question: string) => {
        const loaded = new Promise<void>((resolve) =>
          win.webContents.once("did-finish-load", () => resolve()),
        );
        win.webContents.reload();
        await loaded;
        // As a click would: a page nobody has touched may not hold its window.
        return win.webContents.executeJavaScript(
          `(async()=>{
          const find=async(pick)=>{for(let i=0;i<100;i++){const el=pick();if(el)return el
          await new Promise(resolve=>setTimeout(resolve,50))}return null}
          const all=(css)=>[...document.querySelectorAll(css)]
          const asks=(el)=>el.textContent.includes(${JSON.stringify(question)})
          const row=await find(()=>all('.inbox-row[data-word="Decision"]').find(asks))
          if(!row)return "the Inbox doesn't show the question"
          row.click()
          const blue=await find(()=>all('.inbox-detail :is(h2,.sheet-ask)').some(asks)&&all('.ip-option input')[1])
          if(!blue)return "the question shows no choices"
          blue.click()
          const answer=await find(()=>all('.inbox-detail .ip-bar button[type=submit]').find(b=>!b.disabled))
          if(!answer)return "Answer stays off"
          answer.click()
          return await find(()=>all('.answer[data-state="waiting"]')[0])?"waiting":"no answer waits"})()`,
          true,
        ) as Promise<string>;
      };
      const broke = (why: string) => Error(`Answers smoke failed: ${why}`);
      // Hub stays open without its window while the owner wants that, and grants with it (B118).
      const grantsOpen = agents.status().grants.length;
      workflow.change({ stayOpen: true });
      stay.update();
      win.close();
      await wait(200);
      if (win.isDestroyed()) throw Error("Staying open smoke failed: the window closed");
      if (agents.status().grants.length !== grantsOpen)
        throw Error("Staying open smoke failed: an agent lost its access");
      // A link in a chat (B128). This run doesn't listen, and the window can't change that. On a
      // port of its own, what a browser sends brings the hidden window back with the issue open.
      const linkKey = itemKeys(store.get(projectId) ?? { history: [] }).get(issueId);
      const quiet = await win.webContents.executeJavaScript(
        `(async()=>{const state=await window.portfolio.links({type:"status"})
        for(const input of [undefined,{},{type:"status",port:47800},{type:"open"},{type:"open",on:true}])
          if(await window.portfolio.links(input).then(()=>true,()=>false))return false
        return !state.on&&state.state==="elsewhere"})()`,
      );
      if (!quiet || links.opens() || !linkKey) throw Error("Links smoke failed: it listens");
      const linked = await listenForLinks({ port: 0, open: openLink });
      const linkPage = await new Promise<string>((resolve, reject) => {
        const headers = {
          Host: `localhost:${linked.port}`,
          "Sec-Fetch-Site": "none",
          "Sec-Fetch-Mode": "navigate",
          "Sec-Fetch-Dest": "document",
        };
        get({ host: "127.0.0.1", port: linked.port, path: `/${linkKey}`, headers }, (response) => {
          let text = "";
          response.on("data", (part) => {
            text += part;
          });
          response.on("end", () => resolve(text));
        }).on("error", reject);
      });
      const linkShown = await win.webContents.executeJavaScript(
        `(async()=>{for(let i=0;i<100;i++){if([...document.querySelectorAll(".issue-panel h2")].some(h=>h.textContent==="Smoke issue"))return true
        await new Promise(resolve=>setTimeout(resolve,50))}return document.querySelector(".link-line")?.textContent??"no issue"})()`,
      );
      await linked.close();
      if (!linkPage.includes(`Hub is opening ${linkKey}.`)) throw Error("Links smoke failed: page");
      if (linkShown !== true) throw Error(`Links smoke failed: ${linkShown}`);
      if (!win.isVisible()) throw Error("Links smoke failed: the window stayed hidden");
      // The page hears that something was saved and nothing of it, reads what is new, and shows it
      // in the open panel (B141). It says what it has, and gets nothing else for that.
      const reads = await win.webContents.executeJavaScript(
        `(async()=>{const {projects:[p],order}=await window.portfolio.list({})
        for(const input of [null,1,"all",[1],{[p.id]:0},{[p.id]:"1"}])
          if(await window.portfolio.list(input).then(()=>true,()=>false))return "takes "+JSON.stringify(input)
        const same=await window.portfolio.list({[p.id]:p.revision})
        if(order.length!==1||same.projects.length||same.order[0]!==p.id)return "reads what it has"
        const last=(await window.portfolio.list({[p.id]:p.revision-1})).projects[0].history
        if(last.length!==1||last[0].revision!==p.revision)return "reads more than is new"
        window.addEventListener("portfolio:changed",e=>{window.smokeTold=e instanceof CustomEvent?"with a detail":"told"},{once:true})
        return true})()`,
      );
      if (reads !== true) throw Error(`Keeping up smoke failed: ${reads}`);
      const savedBefore = store.saved();
      const holds = (action: object) =>
        store.work(
          {
            requestId: crypto.randomUUID(),
            projectId,
            expectedRevision: revisionNow(),
            action: { id: issueId, ...action },
          },
          "desktop-owner",
        );
      holds({ type: "hold", reason: "Kept up" });
      if (store.saved() !== savedBefore + 1) throw Error("Keeping up smoke failed: not counted");
      const keptUp = await win.webContents.executeJavaScript(
        `(async()=>{for(let i=0;i<30;i++){if(window.smokeTold==="told"&&document.querySelector(".issue-panel")?.textContent.includes("Kept up"))return true
        await new Promise(resolve=>setTimeout(resolve,50))}return window.smokeTold??"nothing told"})()`,
      );
      if (keptUp !== true) throw Error(`Keeping up smoke failed: ${keptUp}`);
      holds({ type: "unhold" });
      // Also with an answer that still waits: it is saved, and the window hides (B118).
      const [kept, reloaded, closing] = [
        put("Keep which?"),
        put("Reload which?"),
        put("Close which?"),
      ];
      const stays = await give("Keep which?");
      if (stays !== "waiting") throw broke(stays);
      win.close();
      for (let i = 0; i < 100 && !win.isDestroyed() && stands(kept) === none; i++) await wait(100);
      await wait(300);
      if (win.isDestroyed()) throw broke("staying open closed the window");
      if (stands(kept) !== once) throw broke(`staying open left ${stands(kept)}`);
      if (win.isVisible()) throw broke("staying open left the window there");
      stay.show();
      workflow.change({ stayOpen: false });
      stay.update();
      let step = await give("Reload which?");
      if (step !== "waiting") throw broke(step);
      if (stands(reloaded) !== none) throw broke("an answer was written without waiting");
      win.webContents.reload();
      for (let i = 0; i < 100 && !win.isDestroyed() && stands(reloaded) === none; i++)
        await wait(100);
      if (win.isDestroyed()) throw broke("reloading closed the window");
      if (stands(reloaded) !== once) throw broke(`reloading left ${stands(reloaded)}`);
      const again = await win.webContents.executeJavaScript(
        `(async()=>{for(let i=0;i<100;i++){if(document.querySelector(".ip")&&!document.querySelector(".answer"))return true
        await new Promise(resolve=>setTimeout(resolve,50))}return false})()`,
      );
      if (!again) throw broke("the window didn't come back after reloading");
      step = await give("Close which?");
      if (step !== "waiting") throw broke(step);
      if (stands(closing) !== none) throw broke("an answer was written without waiting");
      // Read as the window goes: Hub closes the catalog right after its last window.
      const closed = new Promise<string[]>((resolve) =>
        win.once("closed", () => resolve([closing, reloaded].map(stands))),
      );
      // A page too busy to object must not lose the answer: this is longer than Chromium waits.
      win.webContents
        .executeJavaScript("{const t=Date.now();while(Date.now()-t<2500);}")
        .catch(() => undefined);
      await wait(100);
      // Twice, as a double click on the close button does.
      win.close();
      win.close();
      const left = await Promise.race([closed, wait(15000).then(() => ["the window open"])]);
      if (left[0] !== once) throw broke(`closing left ${left[0]}`);
      if (left[1] !== once) throw broke(`closing changed the first answer to ${left[1]}`);
      endSmokeHome();
      app.exit(ok && documented && pulled && ruled && !contacted && formats && checked ? 0 : 1);
    }
  })
  .catch((error) => {
    console.error(error);
    endSmokeHome();
    if (!smoke)
      dialog.showErrorBox(
        "Hub couldn't open your projects",
        "Check that there's enough free disk space, that you may write to Hub's folder, and that this isn't an older version of Hub than the one you used last.",
      );
    app.exit(1);
  });
app.on("window-all-closed", () => app.quit());
/** Hub in the menu bar, or the notification area, while the owner wants it to stay open (B118). */
function hubTray(title: string, menu: { open: () => void; quit: () => void }) {
  const mac = process.platform === "darwin";
  const size = 36;
  const icon = nativeImage.createFromBitmap(trayPixels(size, mac ? [0, 0, 0] : [47, 160, 134]), {
    width: size,
    height: size,
    scaleFactor: 2,
  });
  // The menu bar colours it to suit.
  if (mac) icon.setTemplateImage(true);
  const tray = new Tray(icon);
  tray.setToolTip(title);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: `Open ${title}`, click: menu.open },
      { type: "separator" },
      { label: `Quit ${title}`, click: menu.quit },
    ]),
  );
  // A click opens the menu on a Mac. Elsewhere it opens the window, as other programs do.
  if (!mac) tray.on("click", menu.open);
  return () => tray.destroy();
}

import type { HarnessSession } from "../../packages/contracts/harness";
import type { Action, PlanningEntry } from "../../packages/contracts/planning";
import { defaults } from "../../packages/contracts/preferences";
import { withLabels } from "../../packages/core/preferences";
import { AnswerBar, Answers, useAnswers } from "./Answers";
import { useChatLinks } from "./ChatLinks";
import { ClientAccess, useActivity } from "./ClientAccess";
import { ControlRoom, controlCount } from "./Control";
import { DiscoveryView } from "./Discovery";
import { docsBridge, searchDocs } from "./Docs";
import { Harness, needsYouCount, useHarnessSource, useHoldsByProject } from "./Harness";
import { Inbox, tabFor, useInbox, useOwnerRows } from "./Inbox";
import { IssuePanel, Main } from "./IssuePanel";
import { Issues, useIssues } from "./Issues";
import { useKeys } from "./KeyText";
import { Menu, type MenuNote, type MoreItem } from "./Menu";
import { Messages, useMessages } from "./Messages";
import { MoveDialog } from "./Moves";
import { AgentsDemo, chosenData, Now, useDiscussionsWaiting, useNowData } from "./Now";
import { PictureHost } from "./Pictures";
import { type Destination, Planning } from "./Planning";
import { Portfolio, usePortfolio } from "./Portfolio";
import { ProjectPage } from "./Project";
import { GitHubPlace, type OpenGitHub } from "./Pulls";
import { setPaused } from "./pause";
import { Queue } from "./Queue";
import { ReportDialog } from "./Report";
import { formPlace, useSendAny } from "./Requirements";
import { RefreshHold, useRefreshHolds } from "./refreshHold";
import { Changes } from "./SessionBoard";
import { Config, Settings, settings } from "./Settings";
import {
  type Crumb,
  Crumbs,
  type MenuPage,
  type Page,
  Palette,
  type PaletteCommand,
  type ProjectView,
  useNavigation,
} from "./Shell";
import { useRank } from "./Table";
import { type IssueKind, LeftOutLine, TopBar } from "./TopBar";
import { useNow } from "./useNow";
import { Connected } from "./Waiting";
import { Watch } from "./Watches";
import "@fontsource-variable/inter/index.css";
import "./style.css";
import "./work.css";
import "./planning.css";
import "./import.css";
import "./focus.css";
import "./shell.css";
import "./frame.css";
import "./panel.css";
import "./table.css";
import "./cards.css";
import "./inbox.css";
import "./control.css";
import "./now.css";
import "./project.css";
import "./pictures.css";
import "./pulls.css";
import "./docs.css";
import "./discussions.css";
import "./requirements.css";
import "./levels.css";
import "./release.css";
import "./report.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Project } from "../../packages/contracts";
import { freshest } from "../../packages/core/answers";
import { rowOf } from "../../packages/core/checks";
import {
  type Choice,
  chosenOnly,
  type LeftOut,
  leftOutWords,
  nothingMore,
} from "../../packages/core/choice";
import type { LeftWaiting } from "../../packages/core/coordinatorPage";
import { longest, PlanIds, sendPlan } from "../../packages/core/ideaPage";
import { knownKeys } from "../../packages/core/keyText";
import { freshMessages } from "../../packages/core/messages";
import { agentsWorking, type NeedRow } from "../../packages/core/now";
import {
  type ReportKind,
  type SavedReport,
  savedAs,
  savedFree,
  saveLabel,
  undoFree,
  undoReport,
} from "../../packages/core/report";
import { requests } from "../../packages/core/requests";
import { type EntryRow, nameOf, triageId } from "../../packages/core/triagePage";
import { demo, load, loadPlanning, storePlan } from "./catalog";
import { Editor } from "./Editor";

/** Catalog definitions, harness sessions, the owner's answers and the way to GitHub's settings. */
function Providers({
  prefs,
  harness,
  answers,
  github,
  coordinator,
  hold,
  children,
}: {
  prefs: ReturnType<typeof withLabels>;
  harness: ReturnType<typeof useHarnessSource>;
  answers: ReturnType<typeof useAnswers>;
  github: OpenGitHub;
  coordinator: boolean | undefined;
  /** How a form asks the refresh to wait. */
  hold: () => () => void;
  children: React.ReactNode;
}) {
  return (
    <Config.Provider value={prefs}>
      <Harness.Provider value={harness}>
        <Answers.Provider value={answers}>
          <GitHubPlace.Provider value={github}>
            <Connected.Provider value={coordinator}>
              <RefreshHold.Provider value={hold}>
                <PictureHost>{children}</PictureHost>
              </RefreshHold.Provider>
            </Connected.Provider>
          </GitHubPlace.Provider>
        </Answers.Provider>
      </Harness.Provider>
    </Config.Provider>
  );
}

function App() {
  const [projects, setProjects] = useState<Project[]>();
  /** The catalog as this window last saw it, there at once for an answer being sent (B60). */
  const latest = useRef<Project[]>([]);
  useLayoutEffect(() => {
    latest.current = projects ?? [];
  }, [projects]);
  /**
   * Show what a read of the catalog gave, except where this window has a newer
   * copy. Every page hands its projects over here or to `put`: a read or a reply
   * that comes late must not bring back what the owner has answered since (B60).
   */
  const adopt = useCallback((read: Project[]) => {
    latest.current = freshest(read, latest.current);
    setProjects((old) => freshest(read, old));
  }, []);
  /** The same for projects a write left. */
  const put = useCallback((...saved: Project[]) => {
    const byId = new Map(saved.map((p) => [p.id, p]));
    const rows = (had: Project[]) =>
      freshest(
        had.map((p) => byId.get(p.id) ?? p),
        had,
      );
    latest.current = rows(latest.current);
    setProjects((old) => old && rows(old));
  }, []);
  const [config, setConfig] = useState(defaults);
  const prefs = useMemo(() => withLabels(config, projects ?? []), [config, projects]);
  const nav = useNavigation();
  const { page } = nav;
  // Each opening is a fresh palette, so a late close event from the last one cannot close it.
  const [palette, setPalette] = useState(0);
  const openings = useRef(0);
  const showPalette = useCallback(
    (open: boolean) => setPalette((current) => (open ? current || ++openings.current : 0)),
    [],
  );
  const [preferences, showSettings] = useState(false);
  const [entries, setEntries] = useState<PlanningEntry[]>();
  /** Shows what a read or a write of the journal gave, and never one that is older (B65). */
  const showEntries = useCallback(
    (read: PlanningEntry[]) => setEntries((had) => longest(read, had)),
    [],
  );
  const [planning, showPlanning] = useState<Destination>();
  const [discovering, showDiscovery] = useState<boolean | string>(false);
  const [queue, showQueue] = useState(false);
  const [failed, setFailed] = useState(false);
  /** The projects the owner chose in the top bar: none at every launch, which means all (W21). */
  const [picked, choose] = useState<Choice>(new Set<string>());
  const choice = useMemo(
    () => new Set((projects ?? []).filter((p) => picked.has(p.id)).map((p) => p.id)),
    [projects, picked],
  );
  /** Shows a project the owner makes, or goes to the rows of, although others were chosen. */
  const include = (id: string) =>
    choose((had) => (had.size && !had.has(id) ? new Set([...had, id]) : had));
  const showAll = () => choose(new Set());
  const [suggestMove, suggest] = useState<Project>();
  const [editing, setEditing] = useState<false | "new" | "current">(false);
  /** The form for a bug or an idea, and the project it is for (B64). */
  const [reporting, report] = useState<{ project?: string | undefined; kind: ReportKind }>();
  /** What the owner wants to make before they have said in which project. */
  const [asking, ask] = useState<"bug" | "task">();
  const sendsFor = useSendAny(projects ?? [], put);
  /**
   * Show agent work, one switch for the whole app (B59): off at every launch,
   * kept while the app is open, and passed to every page that lists work.
   */
  const [agentWork, showAgentWork] = useState(false);
  /** Create project… from an unlinked harness session: its name, then a manual link. */
  const [fromSession, setFromSession] = useState<HarnessSession>();
  const activity = useActivity(page.kind === "agents");
  const harness = useHarnessSource(projects);
  const inbox = useInbox();
  const ownerRows = useOwnerRows(projects);
  /** One clock for the menu and the pages, so their counts agree. */
  const tick = useNow();
  const bridge = !demo && !!window.portfolio?.access;
  const settingsButton = useRef<HTMLButtonElement>(null);
  const current =
    page.kind === "project" ? projects?.find((item) => item.id === page.id) : undefined;
  useEffect(() => {
    Promise.all([load(), loadPlanning(), settings()])
      .then(([projects, records, stored]) => {
        setConfig(stored);
        setProjects(projects);
        showEntries(records);
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);
  const changes = activity.state.changes;
  const synced = useRef(0);
  /** Asked for by a form that is typed in or open for editing. Nothing else on a page holds it. */
  const { held, take } = useRefreshHolds();
  const blocked = !!(
    held ||
    editing ||
    preferences ||
    discovering ||
    planning ||
    queue ||
    suggestMove
  );
  useEffect(() => {
    if (blocked || changes === synced.current) return;
    let live = true;
    Promise.all([load(), loadPlanning(), settings()])
      .then(([rows, records, stored]) => {
        if (!live) return;
        setConfig(stored);
        adopt(rows);
        showEntries(records);
        setFailed(false);
        synced.current = changes;
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [changes, blocked, adopt]);
  const input = useRef<HTMLInputElement>(null);
  const rank = useRank(prefs);
  const agentView = (page.kind === "agents" && page.view) || "control";
  const holds = useHoldsByProject(harness);
  // Needs you, Moving and Landed once for the menu, the Inbox and project pages (B58).
  const discussions = useDiscussionsWaiting(projects, changes);
  const nowData = useNowData({
    projects,
    inbox,
    owner: ownerRows,
    now: tick,
    harness,
    holds,
    discussions,
    standard: prefs.review,
    coordinator: activity.coordinator,
  });
  const messages = useMessages(projects, changes, page.kind === "messages");
  const issues = useIssues();
  const portfolio = usePortfolio({
    projects,
    prefs,
    holds,
    needs: nowData.needs,
    clock: harness.now,
    choice,
  });
  // What the Inbox, Agents and Messages show of the chosen projects, and what that leaves out.
  const chosen = useMemo(
    () => (projects ?? []).filter((p) => !choice.size || choice.has(p.id)),
    [projects, choice],
  );
  const inboxData = useMemo(
    () => chosenData(nowData, chosen, choice, tick),
    [nowData, chosen, choice, tick],
  );
  const asked = chosenOnly(inbox.pending, choice, (r) => r.projectId);
  const seen = chosenOnly(
    harness.state?.sessions ?? [],
    choice,
    (s) => harness.links.get(s.id)?.projectId,
  );
  const said = chosenOnly(
    messages.rows,
    choice,
    (row) => row.projects.find((id) => choice.has(id)) ?? row.project.id,
  );
  /** A project's page. An issue opens in the panel instead, beside whatever page is open (B127). */
  function open(p: Project, view?: ProjectView, item?: string) {
    if (item) nav.show({ project: p.id, item });
    else nav.go({ kind: "project", id: p.id, view });
  }
  const openProject = useCallback((p: Project) => open(p), [nav.go]);
  const openItem = useCallback((p: Project, item: string) => open(p, "work", item), [nav.go]);
  const keysOf = useKeys(projects, openItem);
  // The palette opens a doc or a note on the project's Docs page, as one Back step (B66).
  const openDoc = useCallback(
    (p: Project, doc: string) => nav.go({ kind: "project", id: p.id, view: "docs", doc }),
    [nav.go],
  );
  const openNote = useCallback(
    (p: Project, note: string) => nav.go({ kind: "project", id: p.id, view: "docs", note }),
    [nav.go],
  );
  // A requirement opens in its panel on the project's page (B62).
  const openRequirement = useCallback(
    (p: Project, requirement: string) => nav.go({ kind: "project", id: p.id, requirement }),
    [nav.go],
  );
  // What a check's pull requests still need is set up in the project's Details (B67).
  const openGitHub = useCallback<OpenGitHub>(
    (id, github) => nav.go({ kind: "project", id, view: "details", github }),
    [nav.go],
  );
  const openMenu = (to: MenuPage) => nav.open(to);
  // A request opens where Requests has it: agents' reviews and spot checks in tabs of their own,
  // since they are not in All.
  const openRequest = (p: Project, request: string) => {
    const id = rowOf(p, request);
    const tab = tabFor(requests(p).get(request));
    include(p.id);
    if (page.kind === "inbox") nav.replace({ kind: "inbox", tab, id, again: Date.now() });
    else nav.go({ kind: "inbox", tab, id });
  };
  /** Finished work nobody came for is among the agents' reviews, oldest first (B63). */
  const openLeft = ({ project, request }: LeftWaiting) => openRequest(project, request.id);
  /** Triage, on one report or idea, or on those of one project (B64). */
  const openTriage = (at: { id?: string; project?: string }, of = at.project) => {
    if (of) include(of);
    if (page.kind === "inbox")
      nav.replace({ kind: "inbox", tab: "triage", ...at, again: Date.now() });
    else nav.go({ kind: "inbox", tab: "triage", ...at });
  };
  const openEntry = ({ id, project }: EntryRow) => openTriage({ id }, project.id);
  // The owner's answers, with five seconds to undo each, on every page (B60).
  const answers = useAnswers({
    project: (id) => latest.current.find((p) => p.id === id),
    reload: async () => adopt(await load()),
    saved: put,
    open: (projectId, target) => {
      if ("idea" in target) return showPlanning({ tab: "Ideas", id: target.idea });
      const p = latest.current.find((item) => item.id === projectId);
      if (!p) return;
      if ("doc" in target) openNote(p, target.doc);
      else if ("item" in target) {
        // The bar also names a form whose save failed once the owner had left it (B62).
        const form = formPlace(p, target.item);
        if (form) nav.go({ kind: "project", id: p.id, ...form });
        else openItem(p, target.item);
      } else if ("requirement" in target) openRequirement(p, target.requirement);
      else if ("entry" in target) openTriage({ id: triageId(p, target.entry) }, p.id);
      else if ("requirementFrom" in target)
        nav.go({ kind: "project", id: p.id, write: { entry: target.requirementFrom } });
      else openRequest(p, target.request);
    },
    restart: start,
  });
  /**
   * One of the owner's writes to the journal of ideas (B65). Agents write there too, so what it
   * leaves is what the window shows from then on, also when it was refused.
   */
  const journal = useRef(entries);
  journal.current = entries;
  const [ids] = useState(() => new PlanIds());
  async function plan(action: Action, own?: string) {
    const read = () => loadPlanning().catch(() => undefined);
    const id = own ?? ids.of(action);
    const done = await sendPlan({ store: storePlan, read }, journal.current ?? [], action, id);
    ids.heard(action, id, done);
    journal.current = longest(done.entries, journal.current);
    showEntries(done.entries);
    // It is in the project's list from now on, and the original says where it went.
    const moved = done.ok && action.type === "move" && (await load().catch(() => undefined));
    if (moved) adopt(moved);
    return done;
  }
  /**
   * Opens the form for the open project, or for the only one chosen or there. Else the owner is asked
   * which, and an idea belongs to no project until they choose one in the form.
   */
  function startReport(kind: IssueKind) {
    const p = current ?? (chosen.length === 1 ? chosen[0] : undefined);
    if (!p && kind !== "idea") ask(kind);
    else if (kind !== "task") report({ project: p?.id, kind });
    else if (p) nav.show({ project: p.id });
  }
  /** The same for an idea that belongs to no project. In the window with ideas it opens there. */
  function keptFree({ id, title }: { id: string; title: string }) {
    if (planning) showPlanning({ tab: "Ideas", id });
    const line = { id, projectId: "", open: { idea: id, label: "Open" } };
    const undo = async () => {
      answers.say({ ...line, text: "Taking it back…", busy: true });
      const { text, again } = await undoFree(plan, journal.current ?? [], id);
      answers.say({ ...line, text, ...(again ? { undo: () => void undo() } : {}) });
    };
    answers.say({ ...line, text: savedFree(title), undo: () => void undo() });
  }
  /** Says in the bar what was saved, on whichever page the owner is, with Undo for as long as that shows. */
  function reported({ project, id }: SavedReport, kind: ReportKind) {
    put(project);
    const name = nameOf(project, id);
    const line = { id, projectId: project.id, open: { item: id, label: `Open ${name}` } };
    const undo = async () => {
      answers.say({ ...line, text: `Taking back ${name}…`, busy: true });
      const { text, again } = await undoReport(sendsFor(project), id);
      answers.say({ ...line, text, ...(again ? { undo: () => void undo() } : {}) });
    };
    answers.say({ ...line, text: savedAs(project, id, kind), undo: () => void undo() });
  }
  /** Opens the issue a link in a chat names, as the palette does. False when nothing has the key (B128). */
  async function openKey(key: string) {
    let rows = latest.current;
    let to = knownKeys(rows)(key);
    if (!to) {
      // An agent may have filed it a moment ago.
      rows = await load();
      to = knownKeys(rows)(key);
      if (to) adopt(rows);
    }
    const p = rows.find((one) => one.id === to?.project);
    if (p && to) openItem(p, to.item);
    return !!to;
  }
  const chatLink = useChatLinks({
    ready: !!projects,
    held,
    known: (key) => !!keysOf.known(key),
    openKey,
  });
  const reportOn = projects?.find((p) => p.id === reporting?.project);
  // Docs search covers the projects indexed this session and the open one, never every project.
  const openProjectId = page.kind === "project" ? page.id : undefined;
  const findDocs = useMemo(
    () => (docsBridge() ? (query: string) => searchDocs(query, openProjectId) : undefined),
    [openProjectId],
  );
  /**
   * A row in the Inbox opens its request: sessions on Sessions, proposed requirements in their project,
   * the rest in Requests, with reports and ideas under Triage.
   */
  function openNeed(row: NeedRow) {
    if (row.projectId) include(row.projectId);
    if (row.kind === "session") nav.go({ kind: "agents", view: "sessions" });
    else if (row.kind === "triage") {
      const p = projects?.find((item) => item.id === row.projectId);
      if (p && row.requirement) openRequirement(p, row.requirement);
      else if (p) openTriage(row.itemId ? { id: row.id } : { project: p.id }, p.id);
    } else if (row.message && row.projectId) {
      const { discussion, id: message } = row.message;
      nav.go({ kind: "project", id: row.projectId, view: "discussions", discussion, message });
    } else nav.go({ kind: "inbox", tab: "all", id: row.id });
  }
  // Ctrl+K opens the palette, / focuses the search on Projects or else opens the palette, and
  // Escape goes Back (ADR 0031, B58).
  const keys = useRef({ nav, page, editing, queue, planning, discovering });
  keys.current = { nav, page, editing, queue, planning, discovering };
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      const k = keys.current;
      if (e.isComposing || document.querySelector("dialog[open]")) return;
      if (k.editing || k.queue || k.planning || k.discovering) return;
      const target = e.target as HTMLElement | null;
      const typing = !!target?.closest?.("input, textarea, select, [contenteditable=true]");
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        showPalette(true);
      } else if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (k.page.kind === "portfolio" && input.current) {
          input.current.focus();
          input.current.select();
        } else showPalette(true);
      } else if (e.key === "Escape" && !e.defaultPrevented && !typing && k.nav.canGoBack) {
        e.preventDefault();
        k.nav.back();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const crumb = (label: string, to: MenuPage): Crumb => ({ label, onClick: () => nav.open(to) });
  const projectPath = [crumb("Projects", "portfolio")];
  /** A page of the menu is its name and nothing before it (W21). */
  const plain = (name: string) => <Crumbs path={[]} current={name} />;
  const leftOut = (left: LeftOut) =>
    choice.size > 0 && <LeftOutLine words={leftOutWords(left) || nothingMore} all={showAll} />;
  /** Settings opens a page in its place; Back returns to the Settings button. */
  function fromSettings(next: Page) {
    showSettings(false);
    nav.go(next, settingsButton.current);
  }
  const more: MoreItem[] = [
    ...(entries
      ? [
          { label: "Ideas", run: () => showPlanning({ tab: "Ideas" }) },
          { label: "Workflows", run: () => showPlanning({ tab: "Workflows" }) },
        ]
      : []),
    ...(projects?.length ? [{ label: "Revisit queue", run: () => showQueue(true) }] : []),
    ...(bridge
      ? [
          {
            label: "Running work with agents",
            run: () => nav.go({ kind: "agents" as const, view: "running" as const }),
          },
        ]
      : []),
  ];
  const waits = nowData.needs.length;
  const working = agentsWorking(nowData.moves, nowData.sessions, activity.state.events);
  const fresh = freshMessages(messages.rows);
  const agentsNote: MenuNote | undefined = !bridge
    ? undefined
    : activity.error
      ? { text: "Unavailable", short: "?", says: "status unavailable" }
      : activity.state.paused
        ? { text: "Paused", short: "Paused", says: "paused" }
        : working
          ? { text: `${working} working`, short: `${working}`, says: `${working} working` }
          : undefined;
  const notes = {
    // Of every project, whatever is chosen.
    now: waits
      ? {
          text: `${waits}`,
          short: `${waits}`,
          says: `${waits} ${waits === 1 ? "needs" : "need"} you`,
          waits: true,
        }
      : undefined,
    agents: agentsNote,
    messages: fresh ? { text: `${fresh} new`, short: `${fresh}`, says: `${fresh} new` } : undefined,
  };
  const reports: ReportKind[] = projects?.length ? ["bug", "idea"] : entries ? ["idea"] : [];
  const creates: IssueKind[] = projects?.length ? ["task", ...reports] : reports;
  const commands: PaletteCommand[] = projects
    ? [
        { label: "New project", run: () => setEditing("new") },
        ...(projects.length ? [{ label: "New task", run: () => startReport("task") }] : []),
        ...reports.map((kind) => ({ label: saveLabel[kind], run: () => startReport(kind) })),
        // The names these pages had before still find them.
        { label: "Inbox", also: "now home", run: () => openMenu("now") },
        { label: "Projects", also: "portfolio", run: () => openMenu("portfolio") },
        { label: "Needs you", run: () => nav.open("now", "needs") },
        // Approvals, reviews, handoffs and revisits with their keys; the Inbox's rows open it too.
        { label: "Requests", run: () => nav.go({ kind: "inbox" }) },
        { label: "Issues", also: "all work", run: () => openMenu("issues") },
        { label: "Messages", also: "discussions", run: () => openMenu("messages") },
        { label: "Agents", also: "moving", run: () => openMenu("agents") },
        ...(!bridge
          ? []
          : [
              {
                label: "Control room",
                run: () => nav.open({ kind: "agents", view: "control" }),
              },
              {
                label: activity.state.paused ? "Resume agents" : "Pause all agents",
                run: () => void setPaused(!activity.state.paused, activity.update),
              },
            ]),
        {
          label: agentWork ? "Hide agent work" : "Show agent work",
          run: () => showAgentWork(!agentWork),
        },
        { label: "Discover projects", run: () => showDiscovery(true) },
        ...(entries
          ? [
              { label: "Ideas", run: () => showPlanning({ tab: "Ideas" }) },
              { label: "Workflows", run: () => showPlanning({ tab: "Workflows" }) },
            ]
          : []),
        ...(projects.length ? [{ label: "Revisit queue", run: () => showQueue(true) }] : []),
        { label: "Settings", run: () => showSettings(true) },
        // Near the end, so that what people already type still finds the same command first.
        ...(bridge
          ? [
              {
                label: "Running work with agents",
                run: () => nav.go({ kind: "agents" as const, view: "running" as const }),
              },
            ]
          : []),
        ...(nav.canGoBack ? [{ label: "Go back", run: nav.back }] : []),
      ]
    : [];
  return (
    <Providers
      prefs={prefs}
      harness={harness}
      answers={answers}
      github={openGitHub}
      coordinator={activity.coordinator}
      hold={take}
    >
      <Menu
        loaded={!!projects}
        nav={nav}
        open={openMenu}
        notes={notes}
        more={more}
        settings={() => showSettings(true)}
        settingsRef={settingsButton}
        demo={demo}
      />
      {projects ? (
        <TopBar
          projects={projects}
          choice={choice}
          choose={choose}
          search={() => showPalette(true)}
          create={startReport}
          creates={creates}
        />
      ) : (
        <header className="topbar" />
      )}
      <Main keys={keysOf} covered={nav.beside.length > 0}>
        {/* Watched folders poll on every page: in full on Projects, new matches in the Inbox. */}
        {!demo && !discovering && !preferences && (
          <div hidden={page.kind !== "portfolio" && page.kind !== "now"}>
            <Watch open={showDiscovery} fresh={page.kind === "now"} />
          </div>
        )}
        {failed && (!projects || page.kind === "now") && (
          <p role="alert">
            Could not open the local catalog. Check the database version and permissions.
          </p>
        )}
        {!projects ? (
          !failed && <p>Loading projects…</p>
        ) : page.kind === "project" ? (
          current ? (
            <Changes.Provider value={changes}>
              <ProjectPage
                key={page.id}
                page={page}
                nav={nav}
                path={projectPath}
                needs={nowData.needs}
                triage={nowData.triage}
                left={nowData.left}
                late={nowData.late}
                now={tick}
                openNeed={openNeed}
                openLeft={openLeft}
                openTriage={(row) => (row ? openEntry(row) : openTriage({ project: current.id }))}
                openItem={(item) => openItem(current, item)}
                openNeeds={() => {
                  include(current.id);
                  nav.go({ kind: "now" });
                }}
                projects={projects}
                sync={
                  // Asked every four seconds, so half a minute without an answer is not chance.
                  bridge
                    ? {
                        at: activity.at,
                        stale:
                          failed ||
                          activity.error ||
                          (!!activity.asked && tick - activity.asked > 30_000),
                      }
                    : undefined
                }
                agentWork={agentWork}
                showAgentWork={showAgentWork}
                agents={() => nav.go({ kind: "agents", projectId: current.id, view: "access" })}
                promotion={entries?.find((e) => e.projectId === current.id)}
                showPlanning={showPlanning}
                project={current}
                update={put}
                edit={() => setEditing("current")}
                report={startReport}
                access={activity.state}
              />
            </Changes.Provider>
          ) : (
            <section className="page" aria-label="Project not found">
              <Crumbs path={projectPath} current="Project not found" back={nav.back} />
              <p>This project is no longer in the catalog.</p>
            </section>
          )
        ) : page.kind === "issues" ? (
          <Issues
            state={issues}
            choice={choice}
            showAll={showAll}
            projects={projects}
            refresh={adopt}
            open={openProject}
            beside={nav.beside.at(-1)}
            openItem={openItem}
            agentWork={agentWork}
            showAgentWork={showAgentWork}
            crumbs={plain("Issues")}
          />
        ) : page.kind === "inbox" ? (
          <>
            {leftOut(inboxData.left)}
            <Inbox
              // Another choice of projects is another list.
              key={[...choice].join()}
              projects={chosen}
              inbox={{
                ...inbox,
                pending: asked.rows,
                drops: chosenOnly(inbox.drops, choice, (note) => note.projectId).rows,
              }}
              rows={chosenOnly(ownerRows, choice, (row) => row.project.id).rows}
              triage={inboxData.data.triage}
              left={inboxData.data.left}
              refresh={(rows) => (choice.size ? put(...rows) : adopt(rows))}
              update={put}
              open={(p, item) => open(p, item ? "work" : undefined, item)}
              openRequirement={openRequirement}
              openSessions={() => nav.go({ kind: "agents", view: "sessions" })}
              sessionsWaiting={
                demo ? 0 : needsYouCount(harness, choice.size ? seen.rows : undefined)
              }
              tab={page.tab ?? "all"}
              id={page.id}
              again={page.again}
              only={page.project}
              keep={(id) => nav.keep({ ...page, id })}
              choose={(tab, project) => nav.replace({ kind: "inbox", tab, project })}
              crumbs={<Crumbs path={[crumb("Inbox", "now")]} current="Requests" back={nav.back} />}
            />
          </>
        ) : page.kind === "now" ? (
          <>
            {leftOut(inboxData.left)}
            <Now
              projects={chosen}
              data={inboxData.data}
              now={tick}
              // A running request doesn't say which project it is for.
              activity={
                choice.size ? { ...activity, state: { ...activity.state, events: [] } } : activity
              }
              agents={bridge}
              filter={page.filter ?? "all"}
              choose={(filter) => nav.replace({ kind: "now", filter })}
              crumbs={plain("Inbox")}
              openNeed={openNeed}
              openLeft={openLeft}
              openEntry={openEntry}
              openProject={openProject}
              openItem={openItem}
              openRequirement={openRequirement}
              openRequest={openRequest}
              openControl={() => nav.go({ kind: "agents", view: "control" })}
              newProject={() => setEditing("new")}
              allWork={() => nav.go({ kind: "issues" })}
            />
          </>
        ) : page.kind === "messages" ? (
          <>
            {leftOut(said.left)}
            <Messages
              rows={said.rows}
              waiting={new Set(discussions.map((d) => d.discussion))}
              loading={messages.loading}
              failed={messages.failed}
              again={() => void messages.refresh()}
              now={tick}
              crumbs={plain("Messages")}
              open={({ id, project }) =>
                nav.go({ kind: "project", id: project.id, view: "discussions", discussion: id })
              }
            />
          </>
        ) : page.kind === "agents" && !bridge ? (
          <>
            {leftOut(chosenOnly(nowData.moves, choice, (r) => r.project.id).left)}
            <AgentsDemo
              rows={inboxData.data.moves}
              now={tick}
              open={openItem}
              crumbs={plain("Agents")}
            />
          </>
        ) : page.kind === "agents" ? (
          <>
            {agentView === "control" &&
              leftOut({
                others:
                  asked.left.others +
                  controlCount(
                    projects.filter((p) => !choice.has(p.id)),
                    holds,
                    rank,
                    tick,
                  ),
                none: asked.left.none,
              })}
            {agentView === "sessions" && leftOut(seen.left)}
            <Harness.Provider
              value={
                agentView === "sessions" && choice.size && harness.state
                  ? { ...harness, state: { ...harness.state, sessions: seen.rows } }
                  : harness
              }
            >
              <ClientAccess
                projects={projects}
                project={projects.find((p) => p.id === page.projectId)}
                activity={activity}
                crumbs={
                  page.projectId ? (
                    <Crumbs
                      path={[
                        ...projectPath,
                        {
                          label: projects.find((p) => p.id === page.projectId)?.title ?? "Project",
                        },
                      ]}
                      current="Agents"
                      back={nav.back}
                    />
                  ) : (
                    plain("Agents")
                  )
                }
                view={agentView}
                choose={(view) => nav.replace({ ...page, view })}
                openLinked={(link) => {
                  const p = projects.find((item) => item.id === link.projectId);
                  if (p) open(p, link.itemId ? "work" : undefined, link.itemId);
                }}
                createProject={(session) => {
                  setFromSession(session);
                  setEditing("new");
                }}
                control={
                  <ControlRoom
                    projects={chosen}
                    refresh={(rows) => put(...rows)}
                    access={activity.state}
                    update={activity.update}
                    pending={asked.rows}
                    holds={holds}
                    agentWork={agentWork}
                    showAgentWork={showAgentWork}
                    open={(p, item) => open(p, item ? "work" : undefined, item)}
                  />
                }
              />
            </Harness.Provider>
          </>
        ) : (
          <>
            {leftOut({ others: portfolio.left, none: 0 })}
            <Portfolio
              state={portfolio}
              projects={projects}
              failed={failed}
              plans={!!entries}
              crumbs={plain("Projects")}
              input={input}
              open={openProject}
              put={put}
              suggest={suggest}
              newProject={() => setEditing("new")}
              discover={() => showDiscovery(true)}
              ideas={() => showPlanning({ tab: "Ideas" })}
              workflows={() => showPlanning({ tab: "Workflows" })}
              revisits={() => showQueue(true)}
            />
          </>
        )}
      </Main>
      {projects && (
        <IssuePanel
          projects={projects}
          nav={nav}
          keys={keysOf}
          changes={changes}
          put={put}
          needs={nowData.needs}
          openNeed={openNeed}
          openProject={openProject}
        />
      )}
      {projects && <AnswerBar projects={projects} />}
      {chatLink}
      {palette > 0 && projects && (
        <Palette
          key={palette}
          projects={projects}
          commands={commands}
          agentWork={agentWork}
          close={() => showPalette(false)}
          openProject={openProject}
          openItem={openItem}
          searchDocs={findDocs}
          openDoc={openDoc}
          openNote={openNote}
          openRequirement={openRequirement}
        />
      )}
      {asking && projects && (
        <Palette
          projects={[]}
          commands={projects.map((p) => ({
            label: p.title,
            hint: p.key ?? "",
            run: () =>
              asking === "bug"
                ? report({ project: p.id, kind: "bug" })
                : nav.show({ project: p.id }),
          }))}
          ask={asking === "bug" ? "Which project has the bug?" : "Which project is the task for?"}
          agentWork={agentWork}
          close={() => ask(undefined)}
          openProject={openProject}
          openItem={openItem}
        />
      )}
      {preferences && projects && (
        <Settings
          review={(id) => {
            showSettings(false);
            showDiscovery(id);
          }}
          projects={projects}
          saved={(p, updated) => {
            adopt(updated);
            portfolio.reset();
            setConfig(p);
          }}
          close={() => showSettings(false)}
          agents={bridge}
          open={(target) => {
            if (target !== "discover") return fromSettings({ kind: "agents", view: target });
            showSettings(false);
            showDiscovery(true);
          }}
        />
      )}
      {discovering && (
        <DiscoveryView
          watched={typeof discovering === "string" ? discovering : undefined}
          close={() => showDiscovery(false)}
          add={(project) => {
            portfolio.reset();
            include(project.id);
            setProjects((old) => [project, ...(old ?? [])]);
          }}
        />
      )}
      {planning && entries && (
        <Planning
          start={planning}
          entries={entries}
          projects={projects ?? []}
          plan={plan}
          close={() => showPlanning(undefined)}
          openItem={(p, item) => {
            showPlanning(undefined);
            openItem(p, item);
          }}
          openTriage={(project) => {
            showPlanning(undefined);
            openTriage({ project });
          }}
          add={(project) => report({ project, kind: "idea" })}
          open={async (id) => {
            const latest = await load();
            const p = latest.find((item) => item.id === id);
            if (!p) throw Error();
            adopt(latest);
            showPlanning(undefined);
            portfolio.reset();
            open(p);
          }}
        />
      )}
      {/* After the window with ideas, since it opens over that one too. */}
      {reporting && projects && (reportOn || reporting.kind === "idea") && (
        <ReportDialog
          start={reportOn}
          kind={reporting.kind}
          projects={projects}
          entries={entries ?? []}
          // The demo has no agents, and never hears who is connected.
          places={{ standard: prefs.review, coordinator: demo ? false : activity.coordinator }}
          sendsFor={sendsFor}
          plan={plan}
          close={() => report(undefined)}
          saved={(done) => ("project" in done ? reported(done, reporting.kind) : keptFree(done))}
          open={({ id, project }) => {
            const p = projects.find((one) => one.id === project);
            if (!p) return showPlanning({ tab: "Ideas", id });
            showPlanning(undefined);
            openItem(p, id);
          }}
        />
      )}
      {queue && projects && (
        <Queue
          projects={projects}
          open={(p) => {
            showQueue(false);
            open(p);
          }}
          close={() => showQueue(false)}
          refresh={adopt}
        />
      )}
      {suggestMove && (
        <MoveDialog project={suggestMove} close={() => suggest(undefined)} update={put} />
      )}
      {editing && (
        <Editor
          project={editing === "current" ? current : undefined}
          title={editing === "new" ? fromSession?.name : undefined}
          close={() => {
            setEditing(false);
            setFromSession(undefined);
          }}
          saved={(p) => {
            if (fromSession && editing === "new")
              void harness.send({
                type: "link",
                sessionId: fromSession.id,
                link: { projectId: p.id },
              });
            setFromSession(undefined);
            const before = editing === "current" ? current : undefined;
            if (!demo && before && before.status !== p.status && p.locations.length) suggest(p);
            setProjects((old) =>
              freshest([p, ...(old ?? []).filter((item) => item.id !== p.id)], old),
            );
            portfolio.reset();
            include(p.id);
            setEditing(false);
          }}
        />
      )}
    </Providers>
  );
}
const box = document.getElementById("root");
let root: Root | undefined;
/**
 * Start the window's page, or start it afresh. After a reload that waited for an
 * answer Hub starts over here: the page may not navigate itself, not even to
 * where it is (B60).
 */
function start() {
  if (!box) return;
  // Hub opens at the top, and puts the owner back where they were itself (W21).
  history.scrollRestoration = "manual";
  root?.unmount();
  root = createRoot(box);
  root.render(<App />);
}
start();

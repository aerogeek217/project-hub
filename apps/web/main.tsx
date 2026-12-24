import type { HarnessSession } from "../../packages/contracts/harness";
import type { Action, PlanningEntry } from "../../packages/contracts/planning";
import { defaults } from "../../packages/contracts/preferences";
import { withLabels } from "../../packages/core/preferences";
import { AgentsPage } from "./AgentsPage";
import { AnswerBar, Answers, useAnswers } from "./Answers";
import { type Becoming, BecomingOf, useBecoming } from "./Becoming";
import { useChatLinks } from "./ChatLinks";
import { type AgentView, agentViews, ClientAccess, useActivity } from "./ClientAccess";
import { DiscoveryView } from "./Discovery";
import { docsBridge, searchDocs } from "./Docs";
import { checksFold } from "./Fold";
import { Harness, useHarnessSource, useHoldsByProject } from "./Harness";
import { InboxPage } from "./InboxPage";
import { useIssueMoves } from "./IssueMoves";
import { IssuePanel, Main } from "./IssuePanel";
import { Issues, useIssues } from "./Issues";
import { type IssuesView, issueViews } from "./IssuesHead";
import { useDiscussionsWaiting, useInbox, useNowData, useOwnerRows } from "./inboxData";
import { useKeys } from "./KeyText";
import { LooseIdea } from "./LooseIdea";
import { Menu, type MenuNote, type MoreItem } from "./Menu";
import { Messages, useMessages } from "./Messages";
import { MoveDialog } from "./Moves";
import { PictureHost } from "./Pictures";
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
import { useCrew } from "./useCrew";
import { useNow } from "./useNow";
import { Checked, Connected } from "./Waiting";
import { Watch } from "./Watches";
import { Workflows } from "./Workflows";
import "@fontsource-variable/inter/index.css";
import "./style.css";
import "./work.css";
import "./planning.css";
import "./import.css";
import "./focus.css";
import "./shell.css";
import "./frame.css";
import "./panel.css";
import "./picture.css";
import "./table.css";
import "./cards.css";
import "./inbox.css";
import "./project.css";
import "./pictures.css";
import "./pulls.css";
import "./docs.css";
import "./discussions.css";
import "./requirements.css";
import "./levels.css";
import "./release.css";
import "./report.css";
import "./inboxPage.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Project } from "../../packages/contracts";
import { agentsView, menuWords } from "../../packages/core/agentsPage";
import { freshest } from "../../packages/core/answers";
import { rowOf } from "../../packages/core/checks";
import {
  type Choice,
  chosenOnly,
  type LeftOut,
  leftOutWords,
  nothingMore,
} from "../../packages/core/choice";
import { longest, PlanIds, sendPlan } from "../../packages/core/ideaPage";
import { checkRow } from "../../packages/core/issuesBoard";
import { noFilters } from "../../packages/core/issuesPage";
import { knownKeys } from "../../packages/core/keyText";
import { freshMessages } from "../../packages/core/messages";
import { amount } from "../../packages/core/now";
import {
  type ReportKind,
  type SavedReport,
  savedAs,
  savedFree,
  saveLabel,
  undoFree,
  undoReport,
} from "../../packages/core/report";
import type { There } from "../../packages/core/trail";
import { nameOf, triageId, waitsForOwner } from "../../packages/core/triagePage";
import { workspace } from "../../packages/core/work";
import { demo, load, loadPlanning, storePlan } from "./catalog";
import { Editor } from "./Editor";

/** Catalog definitions, harness sessions, the owner's answers and the way to GitHub's settings. */
function Providers({
  prefs,
  harness,
  answers,
  becoming,
  github,
  coordinator,
  there,
  hold,
  children,
}: {
  prefs: ReturnType<typeof withLabels>;
  harness: ReturnType<typeof useHarnessSource>;
  answers: ReturnType<typeof useAnswers>;
  becoming: Becoming;
  github: OpenGitHub;
  coordinator: boolean | undefined;
  there: There | undefined;
  /** How a form asks the refresh to wait. */
  hold: () => () => void;
  children: React.ReactNode;
}) {
  return (
    <Config.Provider value={prefs}>
      <Harness.Provider value={harness}>
        <Answers.Provider value={answers}>
          <GitHubPlace.Provider value={github}>
            <Checked.Provider value={coordinator}>
              <Connected.Provider value={there}>
                <RefreshHold.Provider value={hold}>
                  <PictureHost>
                    <BecomingOf value={becoming}>{children}</BecomingOf>
                  </PictureHost>
                </RefreshHold.Provider>
              </Connected.Provider>
            </Checked.Provider>
          </GitHubPlace.Provider>
        </Answers.Provider>
      </Harness.Provider>
    </Config.Provider>
  );
}

/** What else finds a view of Issues. */
const alsoCalled = {
  picture: "ideas epics roadmap goals plan",
  board: "status to do doing review done",
  backlog: "up next order priority",
};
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
  /** The window with workflows, and the one to open first. */
  const [planning, showPlanning] = useState<{ id?: string }>();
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
  const holds = useHoldsByProject(harness);
  // What needs the owner and who does what, once for the menu and the pages.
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
    there: activity.there,
  });
  const crew = useCrew(projects, activity.state, inbox.pending, tick);
  const everyone = useMemo(
    () => (bridge ? agentsView(crew, nowData.sessions ?? [], new Set()).all : []),
    [crew, nowData.sessions, bridge],
  );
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
  // What Agents and Messages show of the chosen projects, and what that leaves out.
  const chosen = useMemo(
    () => (projects ?? []).filter((p) => !choice.size || choice.has(p.id)),
    [projects, choice],
  );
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
  const openItem = useCallback((p: Project, item: string) => open(p, undefined, item), [nav.go]);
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
  /** What is set up for agents: a page with the way back to where it was opened. */
  const openAgentView = (view: AgentView) => nav.go({ kind: "agents", view });
  /** An idea that belongs to no project, in the panel as an issue (B132). */
  const openIdea = (idea: string) => nav.show({ project: "", idea });
  /** Issues in one of its views, of one project or of what is chosen. */
  const openIssues = (view: IssuesView, of?: string) => {
    if (of) choose(new Set([of]));
    // The link to the list says how many aren't done, so nothing else narrows it down.
    if (view === "list") issues.filter(noFilters);
    issues.show(view);
    nav.go({ kind: "issues" });
  };
  const showInbox = (id: string | undefined) => {
    if (page.kind === "inbox") nav.replace({ kind: "inbox", id, again: Date.now() });
    else nav.go({ kind: "inbox", id });
  };
  /** The Inbox on one row, whatever kind it is. One of no project shows only among all of them. */
  const openInbox = (id: string, of: string | null) => {
    if (of) include(of);
    else showAll();
    showInbox(id);
  };
  const openRequest = (p: Project, request: string) => openInbox(rowOf(p, request), p.id);
  /** The check that some work waits for: in the Inbox, or in its panel where it isn't there. */
  function openCheck(p: Project, id: string) {
    const item = workspace(p).items.get(id);
    const row = item && checkRow(p, item);
    const need = nowData.needs.find((one) => one.projectId === p.id && one.itemId === id);
    if (row) return openInbox(row, p.id);
    if (need) return openInbox(need.id, need.projectId);
    nav.show({ project: p.id, item: id, fold: checksFold });
  }
  /** The project an idea became, which this window doesn't have yet. */
  async function openMade(id: string) {
    const rows = await load();
    const p = rows.find((item) => item.id === id);
    if (!p) throw Error();
    adopt(rows);
    include(id);
    portfolio.reset();
    open(p);
  }
  /** The Inbox with one project alone, or all of them, on the first of its reports and ideas (B64). */
  const openTriage = (of?: string) => {
    const rows = nowData.triage.filter((r) => r.kind === "entry" && (!of || r.project.id === of));
    choose(new Set(of ? [of] : []));
    showInbox((rows.find(waitsForOwner) ?? rows[0])?.id);
  };
  // The owner's answers, with five seconds to undo each, on every page (B60).
  const answers = useAnswers({
    project: (id) => latest.current.find((p) => p.id === id),
    reload: async () => adopt(await load()),
    saved: put,
    open: (projectId, target) => {
      if ("idea" in target) return openIdea(target.idea);
      const p = latest.current.find((item) => item.id === projectId);
      if (!p) return;
      if ("doc" in target) openNote(p, target.doc);
      else if ("item" in target) {
        // The bar also names a form whose save failed once the owner had left it (B62).
        const form = formPlace(p, target.item);
        if (form) nav.go({ kind: "project", id: p.id, ...form });
        else openItem(p, target.item);
      } else if ("requirement" in target) openRequirement(p, target.requirement);
      else if ("entry" in target) openInbox(triageId(p, target.entry), p.id);
      else if ("check" in target) openCheck(p, target.check);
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
  /** The same for an idea that belongs to no project. */
  function keptFree({ id, title }: { id: string; title: string }) {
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
  const becoming = useBecoming({
    project: (id) => latest.current.find((p) => p.id === id),
    sendsFor,
    say: answers.say,
    waitFor: answers.waitFor,
    lanes: prefs.lanes,
  });
  const moves = useIssueMoves({
    project: (id) => latest.current.find((p) => p.id === id),
    sendsFor,
    say: answers.say,
    waitFor: answers.waitFor,
    prefs,
    openCheck,
  });
  const reportOn = projects?.find((p) => p.id === reporting?.project);
  // Docs search covers the projects indexed this session and the open one, never every project.
  const openProjectId = page.kind === "project" ? page.id : undefined;
  const findDocs = useMemo(
    () => (docsBridge() ? (query: string) => searchDocs(query, openProjectId) : undefined),
    [openProjectId],
  );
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
  /** A page of the menu is its name (W21), with a way back when something on another page led to it. */
  const plain = (name: string) => (
    <Crumbs path={[]} current={name} {...(nav.canGoBack ? { back: nav.back } : {})} />
  );
  const leftOut = (left: LeftOut) =>
    choice.size > 0 && <LeftOutLine words={leftOutWords(left) || nothingMore} all={showAll} />;
  /** Settings opens a page in its place; Back returns to the Settings button. */
  function fromSettings(next: Page) {
    showSettings(false);
    nav.go(next, settingsButton.current);
  }
  const more: MoreItem[] = [
    ...(entries ? [{ label: "Workflows", run: () => showPlanning({}) }] : []),
    ...(projects?.length
      ? [{ label: "Projects to come back to", run: () => showQueue(true) }]
      : []),
    ...(bridge
      ? [
          {
            label: "Running work with agents",
            run: () => openAgentView("running"),
          },
        ]
      : []),
  ];
  const waits = amount(nowData.needs);
  const fresh = freshMessages(messages.rows);
  const agentsNote: MenuNote | undefined = !bridge
    ? undefined
    : activity.error
      ? { text: "Unknown", short: "?", says: "Hub can't tell how they're doing" }
      : activity.state.paused
        ? { text: "Paused", short: "II", says: "paused" }
        : menuWords(everyone, activity.state.events);
  const notes = {
    // Of every project, whatever is chosen.
    inbox: waits
      ? {
          text: `${waits}`,
          short: `${waits}`,
          says: `${waits} waiting for you`,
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
        {
          label: "Inbox",
          also: "now home needs you waiting requests triage",
          run: () => openMenu("inbox"),
        },
        { label: "Projects", also: "portfolio", run: () => openMenu("portfolio") },
        { label: "Issues", also: "all work", run: () => openMenu("issues") },
        ...(["picture", "board", "backlog"] as const).map((view) => ({
          label: issueViews[view],
          also: alsoCalled[view],
          run: () => {
            issues.show(view);
            openMenu("issues");
          },
        })),
        { label: "Messages", also: "discussions", run: () => openMenu("messages") },
        { label: "Agents", also: "moving control room", run: () => openMenu("agents") },
        ...(!bridge
          ? []
          : [
              {
                label: activity.state.paused ? "Resume agents" : "Pause all agents",
                run: () => void setPaused(!activity.state.paused, activity.update),
              },
            ]),
        {
          label: agentWork ? "Hide agents' own issues" : "Show agents' own issues",
          also: "agent work tasks steps",
          run: () => showAgentWork(!agentWork),
        },
        {
          label: "Find projects on this computer",
          also: "discover import",
          run: () => showDiscovery(true),
        },
        ...(entries ? [{ label: "Workflows", run: () => showPlanning({}) }] : []),
        ...(projects.length
          ? [
              {
                label: "Projects to come back to",
                also: "revisit queue",
                run: () => showQueue(true),
              },
            ]
          : []),
        { label: "Settings", run: () => showSettings(true) },
        // Near the end, so that what people already type still finds the same command first.
        ...(bridge
          ? [
              {
                label: "Running work with agents",
                run: () => openAgentView("running"),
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
      becoming={becoming}
      github={openGitHub}
      coordinator={activity.coordinator}
      there={activity.there}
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
        {/* Watched folders poll on every page, and show on Projects. */}
        {!demo && !discovering && !preferences && (
          <div hidden={page.kind !== "portfolio"}>
            <Watch open={showDiscovery} />
          </div>
        )}
        {failed && (!projects || page.kind === "inbox") && (
          <p role="alert">
            Hub couldn't open your projects. Quit Hub and start it again. If that doesn't help,
            check that you have the latest version and some free disk space.
          </p>
        )}
        {!projects ? (
          !failed && <p>Loading your projects…</p>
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
                openNeed={(row) => openInbox(row.id, row.projectId)}
                openLeft={({ project, request }) => openRequest(project, request.id)}
                openTriage={(row) => (row ? openInbox(row.id, current.id) : openTriage(current.id))}
                openItem={(item) => openItem(current, item)}
                openNeeds={() => {
                  include(current.id);
                  nav.go({ kind: "inbox" });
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
                agents={() => nav.go({ kind: "agents", projectId: current.id, view: "access" })}
                promotion={entries?.find((e) => e.projectId === current.id)}
                openIdea={openIdea}
                openWorkflow={(id) => showPlanning({ id })}
                openPicture={() => openIssues("picture", current.id)}
                openIssues={() => openIssues("list", current.id)}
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
              <p>This project isn't in Hub any more.</p>
            </section>
          )
        ) : page.kind === "issues" ? (
          <Issues
            state={issues}
            choice={choice}
            showAll={showAll}
            projects={projects}
            refresh={adopt}
            beside={nav.beside.at(-1)}
            openItem={openItem}
            agentWork={agentWork}
            showAgentWork={showAgentWork}
            moves={moves}
            update={put}
            holds={holds}
            now={tick}
            picture={{
              entries,
              needs: nowData.needs,
              triage: nowData.triage,
              moves: nowData.moves,
              openIdea,
              openRequirement,
              plan,
              sendsFor,
              added: (project, id) => reported({ project, id }, "idea"),
              addedFree: keptFree,
            }}
            crumbs={plain("Issues")}
          />
        ) : page.kind === "inbox" ? (
          <InboxPage
            crumbs={plain("Inbox")}
            projects={projects}
            owner={ownerRows}
            triage={nowData.triage}
            pending={inbox.available ? inbox.pending : undefined}
            drops={inbox.drops}
            sessions={nowData.sessions}
            discussions={discussions}
            left={nowData.left}
            standard={prefs.review}
            inbox={inbox}
            choice={choice}
            showAll={showAll}
            refresh={adopt}
            update={put}
            open={(p, item) => open(p, undefined, item)}
            openRequirement={openRequirement}
            openDiscussion={(id, discussion, message) =>
              nav.go({ kind: "project", id, view: "discussions", discussion, message })
            }
            openSessions={() => openAgentView("sessions")}
            openAgents={() => openMenu("agents")}
            newProject={() => setEditing("new")}
            keep={(id) => nav.keep({ kind: "inbox", id })}
            start={!!page.start}
            id={page.id}
            again={page.again}
          />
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
        ) : page.kind === "agents" && !(bridge && page.view) ? (
          <AgentsPage
            crumbs={plain("Agents")}
            projects={projects}
            choice={choice}
            showAll={showAll}
            access={bridge ? activity : undefined}
            crew={crew}
            pending={inbox.pending}
            sessions={nowData.sessions}
            rank={rank}
            priorities={prefs.priorities}
            now={tick}
            agentWork={agentWork}
            showAgentWork={showAgentWork}
            update={put}
            open={openItem}
            openRequest={openRequest}
            openInbox={openInbox}
            openMessages={() => nav.go({ kind: "messages" })}
            openSettings={openAgentView}
            keep={(id) => nav.keep({ kind: "agents", id })}
            id={page.id}
          />
        ) : page.kind === "agents" && page.view ? (
          <>
            {page.view === "sessions" && leftOut(seen.left)}
            <Harness.Provider
              value={
                page.view === "sessions" && choice.size && harness.state
                  ? { ...harness, state: { ...harness.state, sessions: seen.rows } }
                  : harness
              }
            >
              <ClientAccess
                projects={projects}
                project={projects.find((p) => p.id === page.projectId)}
                activity={activity}
                crumbs={
                  <Crumbs
                    path={
                      page.projectId
                        ? [
                            ...projectPath,
                            {
                              label:
                                projects.find((p) => p.id === page.projectId)?.title ?? "Project",
                            },
                          ]
                        : [crumb("Agents", "agents")]
                    }
                    current={agentViews[page.view]}
                    {...(nav.canGoBack ? { back: nav.back } : {})}
                  />
                }
                view={page.view}
                go={(view) => nav.go({ ...page, view })}
                openLinked={(link) => {
                  const p = projects.find((item) => item.id === link.projectId);
                  if (p) open(p, undefined, link.itemId);
                }}
                createProject={(session) => {
                  setFromSession(session);
                  setEditing("new");
                }}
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
              picture={() => openIssues("picture")}
              workflows={() => showPlanning({})}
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
          openNeed={(row) => openInbox(row.id, row.projectId)}
          openProject={openProject}
          over={page.kind === "issues" && (issues.view === "picture" || issues.view === "board")}
          covers={issues.view === "picture" ? "list" : issues.view}
          idea={(id) =>
            entries?.some((e) => e.requestId === id && e.action.type === "idea") && (
              <LooseIdea
                id={id}
                entries={entries}
                projects={projects}
                now={tick}
                plan={plan}
                openMade={openMade}
                openProject={openProject}
                openItem={openItem}
              />
            )
          }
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
        <Workflows
          start={planning.id}
          entries={entries}
          plan={plan}
          close={() => showPlanning(undefined)}
        />
      )}
      {reporting && projects && (reportOn || reporting.kind === "idea") && (
        <ReportDialog
          start={reportOn}
          kind={reporting.kind}
          projects={projects}
          entries={entries ?? []}
          // The demo has no agents, and never hears who is there.
          places={{ standard: prefs.review, there: demo ? [] : activity.there }}
          sendsFor={sendsFor}
          plan={plan}
          close={() => report(undefined)}
          saved={(done) => ("project" in done ? reported(done, reporting.kind) : keptFree(done))}
          open={({ id, project }) => {
            const p = projects.find((one) => one.id === project);
            if (p) openItem(p, id);
            else openIdea(id);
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

import type { HarnessSession } from "../../packages/contracts/harness";
import type { Action, PlanningEntry } from "../../packages/contracts/planning";
import { defaults, display } from "../../packages/contracts/preferences";
import { withLabels } from "../../packages/core/preferences";
import { AnswerBar, Answers, useAnswers } from "./Answers";
import { Board, BulkBar, type CardActions, CardGrid, DensityPicker, useDensity } from "./Cards";
import { ClientAccess, useActivity } from "./ClientAccess";
import { ControlRoom, setPaused } from "./Control";
import { DiscoveryView } from "./Discovery";
import { docsBridge, searchDocs } from "./Docs";
import { Harness, needsYouCount, useHarnessSource, useHoldsByProject } from "./Harness";
import { Header, type MoreItem } from "./Header";
import { Inbox, tabFor, useInbox, useOwnerRows } from "./Inbox";
import { Issues } from "./Issues";
import { MoveDialog } from "./Moves";
import { Now, useDiscussionsWaiting, useNow, useNowData } from "./Now";
import { PictureHost } from "./Pictures";
import { type Destination, Planning } from "./Planning";
import { ProjectPage } from "./Project";
import { GitHubPlace, type OpenGitHub } from "./Pulls";
import { Queue } from "./Queue";
import { ReportDialog } from "./Report";
import { formPlace, useSendAny } from "./Requirements";
import { Changes } from "./SessionBoard";
import { Config, Options, Settings, settings } from "./Settings";
import {
  type Crumb,
  Crumbs,
  type Page,
  Palette,
  type PaletteCommand,
  type ProjectView,
  useNavigation,
} from "./Shell";
import {
  type Filters,
  PeekArea,
  PortfolioTable,
  rowsFor,
  SavedViews,
  type Sort,
  useHealth,
  usePeek,
  useRank,
  ViewBar,
} from "./Table";
import { Connected } from "./Waiting";
import { Watch } from "./Watches";
import "@fontsource-variable/inter/index.css";
import "./style.css";
import "./work.css";
import "./planning.css";
import "./import.css";
import "./focus.css";
import "./shell.css";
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
import { Boxes, Columns3, LayoutGrid, List, Plus, Search } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Project } from "../../packages/contracts";
import { type Facets, indexPortfolio } from "../../packages/core";
import { freshest } from "../../packages/core/answers";
import { changeFor, type Patch, runBulk } from "../../packages/core/bulk";
import { rowOf } from "../../packages/core/checks";
import type { LeftWaiting } from "../../packages/core/coordinatorPage";
import { longest, PlanIds, sendPlan } from "../../packages/core/ideaPage";
import { type NeedRow, needsByProject } from "../../packages/core/now";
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
import { type BuiltInView, viewRows } from "../../packages/core/table";
import { type EntryRow, nameOf, triageId } from "../../packages/core/triagePage";
import { demo, load, loadPlanning, storePlan, submit } from "./catalog";
import { Editor } from "./Editor";

/** Catalog definitions, harness sessions, the owner's answers and the way to GitHub's settings. */
function Providers({
  prefs,
  harness,
  answers,
  github,
  coordinator,
  children,
}: {
  prefs: ReturnType<typeof withLabels>;
  harness: ReturnType<typeof useHarnessSource>;
  answers: ReturnType<typeof useAnswers>;
  github: OpenGitHub;
  coordinator: boolean | undefined;
  children: React.ReactNode;
}) {
  return (
    <Config.Provider value={prefs}>
      <Harness.Provider value={harness}>
        <Answers.Provider value={answers}>
          <GitHubPlace.Provider value={github}>
            <Connected.Provider value={coordinator}>
              <PictureHost>{children}</PictureHost>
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
  const [query, search] = useState("");
  const [status, filter] = useState("All");
  const [layout, setLayout] = useState<"grid" | "table" | "board">("grid");
  const [density, setDensity] = useDensity();
  const peek = usePeek();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [moved, setMoved] = useState<{ text: string; alert?: boolean }>();
  const [view, setView] = useState<BuiltInView>("all");
  const [sort, setSort] = useState<Sort>(null);
  const [suggestMove, suggest] = useState<Project>();
  const [editing, setEditing] = useState<false | "new" | "current">(false);
  /** The form for a bug or an idea, and the project it is for (B64). */
  const [reporting, report] = useState<{ project?: string | undefined; kind: ReportKind }>();
  /** The form for a bug before the owner has said in which project. */
  const [asking, ask] = useState(false);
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
  /** One clock for the header, Now and project pages, so their counts agree. */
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
  const blocked = !!(
    editing ||
    preferences ||
    page.kind === "issues" ||
    // A project's overview refreshes like Now; its sub-pages hold their own edits. The
    // forms in Discussions keep what is typed, and show work that was linked meanwhile.
    // Release notes keep what is typed too (B68).
    (page.kind === "project" &&
      !!page.view &&
      page.view !== "discussions" &&
      page.view !== "release") ||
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
  const [facets, setFacets] = useState<Facets>({});
  const [limit, setLimit] = useState(24);
  const index = useMemo(() => indexPortfolio(projects ?? [], prefs), [projects, prefs]);
  const matches = useMemo(() => index.search(query, facets), [index, query, facets]);
  // Rows, views and location health for the table and cards (ADR 0031, B32).
  const rank = useRank(prefs);
  const holds = useHoldsByProject(harness);
  // Needs you, Moving and Landed once for the header, Now and project pages (B58).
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
  const [health, setShown] = useHealth();
  // The clock moves with each catalog, view or harness change, so a new day shows up.
  const now = useMemo(() => new Date(), [projects, view, harness.now]);
  const rows = useMemo(
    () => rowsFor(matches, holds, health, rank, now, needsByProject(nowData.needs)),
    [matches, holds, health, rank, now, nowData.needs],
  );
  const viewed = useMemo(() => viewRows(rows, view, now), [rows, view, now]);
  const visibleRows = status === "All" ? viewed : viewed.filter((r) => r.project.status === status);
  const visible = visibleRows.map((r) => r.project);
  const shown = visible.slice(0, limit);
  useEffect(() => setShown(shown), [shown.map((p) => p.id).join(","), projects]);
  // Board moves save one project with the revision shown, then offer the editor's folder move.
  async function moveStatus(p: Project, status: string) {
    const planned = changeFor(p, { field: "status", value: status }, crypto.randomUUID());
    if ("skip" in planned) return;
    const name = display(prefs.statuses, status);
    try {
      const response = await submit(planned.change);
      if (response.ok) {
        put(response.project);
        setMoved({ text: `Moved ${p.title} to ${name}.` });
        if (!demo && response.project.locations.length) suggest(response.project);
      } else if (response.reason === "conflict")
        setMoved({
          text: `${p.title} changed elsewhere. Reload, then move it again.`,
          alert: true,
        });
      else setMoved({ text: `Could not move ${p.title}. Check available storage.`, alert: true });
    } catch {
      setMoved({ text: `Could not confirm the move of ${p.title}. Reload to check.`, alert: true });
    }
  }
  // Bulk changes save each project on its own and never offer folder moves.
  async function bulk(patch: Patch) {
    const chosen = (projects ?? []).filter((p) => selected.has(p.id));
    const outcomes = await runBulk(chosen, patch, submit);
    put(...outcomes.flatMap((o) => o.project ?? []));
    return outcomes;
  }
  const actions: CardActions = {
    open: (p) => open(p),
    peek,
    selected,
    select: (id) =>
      setSelected((old) => {
        const next = new Set(old);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
  };
  const narrowed =
    query || status !== "All" || view !== "all" || Object.values(facets).some(Boolean);
  function reset() {
    search("");
    filter("All");
    setView("all");
    setFacets({});
    setLimit(24);
  }
  const filters: Filters = { view, query, status, ...facets };
  function applyFilters(next: Filters) {
    setView(next.view);
    search(next.query);
    filter(next.status);
    setFacets({ category: next.category, tag: next.tag, priority: next.priority });
    setLimit(24);
  }
  function open(p: Project, view?: ProjectView, item?: string) {
    nav.go({ kind: "project", id: p.id, view, item });
  }
  const openProject = useCallback((p: Project) => open(p), [nav.go]);
  const openItem = useCallback((p: Project, item: string) => open(p, "work", item), [nav.go]);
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
  // A request opens where Requests has it: agents' reviews and spot checks in tabs of their own,
  // since they are not in All.
  const openRequest = (p: Project, request: string) => {
    const id = rowOf(p, request);
    const tab = tabFor(requests(p).get(request));
    if (page.kind === "inbox") nav.replace({ kind: "inbox", tab, id, again: Date.now() });
    else nav.go({ kind: "inbox", tab, id });
  };
  /** Finished work nobody came for is among the agents' reviews, oldest first (B63). */
  const openLeft = ({ project, request }: LeftWaiting) => openRequest(project, request.id);
  /** Triage, on one report or idea, or on those of one project (B64). */
  const openTriage = (at: { id?: string; project?: string }) => {
    if (page.kind === "inbox")
      nav.replace({ kind: "inbox", tab: "triage", ...at, again: Date.now() });
    else nav.go({ kind: "inbox", tab: "triage", ...at });
  };
  const openEntry = ({ id }: EntryRow) => openTriage({ id });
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
      else if ("entry" in target) openTriage({ id: triageId(p, target.entry) });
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
   * Opens the form for the open project, or for the only one there is. Else the owner is asked
   * where a bug is, and an idea belongs to no project until they choose one in the form.
   */
  function startReport(kind: ReportKind) {
    const p = current ?? (projects?.length === 1 ? projects[0] : undefined);
    if (p || kind === "idea") report({ project: p?.id, kind });
    else ask(true);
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
  const reportOn = projects?.find((p) => p.id === reporting?.project);
  // Docs search covers the projects indexed this session and the open one, never every project.
  const openProjectId = page.kind === "project" ? page.id : undefined;
  const findDocs = useMemo(
    () => (docsBridge() ? (query: string) => searchDocs(query, openProjectId) : undefined),
    [openProjectId],
  );
  /**
   * A Now row opens its request: sessions on Sessions, proposed requirements in their project,
   * the rest in Requests, with reports and ideas under Triage.
   */
  function openNeed(row: NeedRow) {
    if (row.kind === "session") nav.go({ kind: "agents", view: "sessions" });
    else if (row.kind === "triage") {
      const p = projects?.find((item) => item.id === row.projectId);
      if (p && row.requirement) openRequirement(p, row.requirement);
      else if (p) openTriage(row.itemId ? { id: row.id } : { project: p.id });
    } else if (row.message && row.projectId) {
      const { discussion, id: message } = row.message;
      nav.go({ kind: "project", id: row.projectId, view: "discussions", discussion, message });
    } else nav.go({ kind: "inbox", tab: "all", id: row.id });
  }
  // Ctrl+K opens the palette, / focuses the portfolio filter or else opens the palette, and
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
  const selectors = [
    ["category", "categories", prefs.categories],
    ["tag", "tags", prefs.tags],
    ["priority", "priorities", prefs.priorities],
  ] as const;
  const home: Crumb = { label: "Now", onClick: () => nav.home() };
  // The category is plain text: the portfolio that filtered by it is now under More (B58).
  const projectPath = (p: Project): Crumb[] => {
    const category = p.categories[0];
    return category ? [home, { label: display(prefs.categories, category) }] : [home];
  };
  /** Settings opens a page in its place; Back returns to the Settings button. */
  function fromSettings(next: Page) {
    showSettings(false);
    nav.go(next, settingsButton.current);
  }
  const more: MoreItem[] = [
    { label: "Portfolio", run: () => nav.go({ kind: "portfolio" }) },
    ...(bridge
      ? [
          { label: "Control room", run: () => nav.go({ kind: "agents", view: "control" }) },
          {
            label: "Running work with agents",
            run: () => nav.go({ kind: "agents", view: "running" }),
          },
        ]
      : []),
    ...(entries
      ? [
          { label: "Ideas", run: () => showPlanning({ tab: "Ideas" }) },
          { label: "Workflows", run: () => showPlanning({ tab: "Workflows" }) },
        ]
      : []),
    ...(projects?.length ? [{ label: "Revisit queue", run: () => showQueue(true) }] : []),
  ];
  const commands: PaletteCommand[] = projects
    ? [
        { label: "New project", run: () => setEditing("new") },
        ...(["bug", "idea"] as const).flatMap((kind) =>
          projects.length || (kind === "idea" && entries)
            ? [{ label: saveLabel[kind], run: () => startReport(kind) }]
            : [],
        ),
        { label: "Now", run: () => nav.home() },
        { label: "Projects", run: () => nav.home("projects") },
        { label: "Needs you", run: () => nav.home("needs") },
        // Approvals, reviews, handoffs and revisits with their keys; Now's rows open it too.
        { label: "Requests", run: () => nav.go({ kind: "inbox" }) },
        // The label keeps "issues" so the old name still finds it.
        { label: "All work (issues)", run: () => nav.go({ kind: "issues" }) },
        { label: "Portfolio", run: () => nav.go({ kind: "portfolio" }) },
        ...(!bridge
          ? []
          : [
              { label: "Agents", run: () => nav.go({ kind: "agents" }) },
              {
                label: "Control room",
                run: () => nav.go({ kind: "agents", view: "control" }),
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
  const portfolio = (
    <section className="portfolio" aria-label="Portfolio">
      <div className="row">
        <Crumbs path={[home]} current="Portfolio" back={nav.back} />
        <label className="search">
          <Search size={18} />
          <input
            type="search"
            ref={input}
            maxLength={240}
            placeholder="Search projects…"
            aria-label="Search projects"
            value={query}
            onChange={(e) => {
              search(e.target.value);
              setLimit(24);
            }}
          />
          <kbd>Ctrl K</kbd>
        </label>
        {projects && (
          <button className="primary" type="button" onClick={() => setEditing("new")}>
            <Plus size={17} />
            New project
          </button>
        )}
      </div>
      <div className="row bar">
        <nav aria-label="Project status">
          {["All", ...prefs.statuses.map((r) => r.id)].map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={status === s}
              onClick={() => {
                filter(s);
                setLimit(24);
              }}
            >
              {display(prefs.statuses, s)}{" "}
              <span>
                {s === "All" ? viewed.length : viewed.filter((r) => r.project.status === s).length}
              </span>
            </button>
          ))}
        </nav>
        <div className="actions">
          {projects && (
            <button type="button" onClick={() => showDiscovery(true)}>
              Discover
            </button>
          )}
          {entries && (
            <>
              <button type="button" onClick={() => showPlanning({ tab: "Ideas" })}>
                Ideas
              </button>
              <button type="button" onClick={() => showPlanning({ tab: "Workflows" })}>
                Workflows
              </button>
            </>
          )}
          {projects && projects.length > 0 && (
            <button type="button" onClick={() => showQueue(true)}>
              Revisit queue
            </button>
          )}
          <div className="views">
            <button
              type="button"
              aria-label="Grid view"
              aria-pressed={layout === "grid"}
              onClick={() => setLayout("grid")}
            >
              <LayoutGrid size={18} />
            </button>
            <button
              type="button"
              aria-label="Table view"
              aria-pressed={layout === "table"}
              onClick={() => setLayout("table")}
            >
              <List size={19} />
            </button>
            <button
              type="button"
              aria-label="Board view"
              aria-pressed={layout === "board"}
              onClick={() => setLayout("board")}
            >
              <Columns3 size={18} />
            </button>
          </div>
        </div>
      </div>
      {projects && projects.length > 0 && (
        <ViewBar
          rows={rows}
          now={now}
          view={view}
          choose={(v) => {
            setView(v);
            setLimit(24);
          }}
        />
      )}
      {projects && projects.length > 0 && (
        <div className="facets">
          {selectors.map(([key, plural, options]) => (
            <select
              key={key}
              aria-label={key[0]?.toUpperCase() + key.slice(1)}
              value={facets[key] ?? ""}
              onChange={(event) => {
                setFacets({ ...facets, [key]: event.target.value });
                setLimit(24);
              }}
            >
              <option value="">All {plural}</option>
              <Options rows={options} />
            </select>
          ))}
          {narrowed && (
            <button
              type="button"
              onClick={() => {
                reset();
                input.current?.focus();
              }}
            >
              Clear filters
            </button>
          )}
          <small aria-live="polite">
            {visible.length} {visible.length === 1 ? "project" : "projects"}
          </small>
          {layout !== "table" && <DensityPicker density={density} set={setDensity} />}
          <SavedViews current={filters} apply={applyFilters} />
        </div>
      )}
      {selected.size > 0 && (
        <BulkBar
          projects={(projects ?? []).filter((p) => selected.has(p.id))}
          apply={bulk}
          clear={() => setSelected(new Set())}
        />
      )}
      {moved && (
        <p className="moved" role={moved.alert ? "alert" : "status"}>
          {moved.text}
        </p>
      )}
      {failed ? (
        <p role="alert">
          Could not open the local catalog. Check the database version and permissions.
        </p>
      ) : !projects ? (
        <p>Loading projects…</p>
      ) : !projects.length ? (
        <div className="empty" data-empty="local">
          <Boxes size={44} />
          <h2>No projects yet</h2>Create a project with just a title. You can add the details later.
        </div>
      ) : !visible.length ? (
        <div className="empty">No matching projects. Try another keyword or clear the filters.</div>
      ) : (
        <PeekArea rows={visibleRows} state={peek} open={(p) => open(p)} health={health}>
          {layout === "table" ? (
            <PortfolioTable
              rows={visibleRows.slice(0, limit)}
              now={now}
              sort={sort}
              setSort={setSort}
              open={(p) => open(p)}
              peek={peek}
            />
          ) : layout === "board" ? (
            <Board
              rows={visibleRows.slice(0, limit)}
              density={density}
              actions={actions}
              move={moveStatus}
            />
          ) : (
            <CardGrid rows={visibleRows.slice(0, limit)} density={density} actions={actions} />
          )}
        </PeekArea>
      )}
      {visible.length > limit && (
        <button type="button" className="more" onClick={() => setLimit(limit + 24)}>
          Show more ({visible.length - limit} remaining)
        </button>
      )}
    </section>
  );
  return (
    <Providers
      prefs={prefs}
      harness={harness}
      answers={answers}
      github={openGitHub}
      coordinator={activity.coordinator}
    >
      <Header
        loaded={!!projects}
        data={nowData}
        activity={activity}
        agents={bridge}
        nav={nav}
        demo={demo}
        search={() => showPalette(true)}
        settings={() => showSettings(true)}
        settingsRef={settingsButton}
        more={more}
      />
      <main className={page.kind === "portfolio" ? "wrap" : "wrap paged"}>
        {/* Watched folders poll on every page: in full on Portfolio, new matches on Now. */}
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
                path={projectPath(current)}
                needs={nowData.needs}
                triage={nowData.triage}
                left={nowData.left}
                late={nowData.late}
                now={tick}
                openNeed={openNeed}
                openLeft={openLeft}
                openTriage={(row) => (row ? openEntry(row) : openTriage({ project: current.id }))}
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
                agents={() => nav.go({ kind: "agents", projectId: current.id })}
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
              <Crumbs path={[home]} current="Project not found" back={nav.back} />
              <p>This project is no longer in the catalog.</p>
            </section>
          )
        ) : page.kind === "issues" ? (
          <Issues
            projects={projects}
            refresh={adopt}
            open={openProject}
            openDiscussion={(id, discussion) =>
              nav.go({ kind: "project", id, view: "discussions", discussion })
            }
            agentWork={agentWork}
            showAgentWork={showAgentWork}
            crumbs={<Crumbs path={[home]} current="All work" back={nav.back} />}
          />
        ) : page.kind === "inbox" ? (
          <Inbox
            projects={projects}
            inbox={inbox}
            rows={ownerRows}
            triage={nowData.triage}
            left={nowData.left}
            refresh={adopt}
            update={put}
            open={(p, item) => open(p, item ? "work" : undefined, item)}
            openRequirement={openRequirement}
            openSessions={() => nav.go({ kind: "agents", view: "sessions" })}
            sessionsWaiting={demo ? 0 : needsYouCount(harness)}
            tab={page.tab ?? "all"}
            id={page.id}
            again={page.again}
            only={page.project}
            keep={(id) => nav.keep({ ...page, id })}
            choose={(tab, project) => nav.replace({ kind: "inbox", tab, project })}
            crumbs={<Crumbs path={[home]} current="Requests" back={nav.back} />}
          />
        ) : page.kind === "now" ? (
          <Now
            projects={projects}
            data={nowData}
            now={tick}
            activity={activity}
            agents={bridge}
            filter={page.filter ?? "all"}
            choose={(filter) => nav.replace({ kind: "now", filter })}
            crumbs={<Crumbs path={[]} current="Now" back={nav.canGoBack ? nav.back : undefined} />}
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
        ) : page.kind === "agents" ? (
          <ClientAccess
            projects={projects}
            project={projects.find((p) => p.id === page.projectId)}
            activity={activity}
            crumbs={<Crumbs path={[home]} current="Agents" back={nav.back} />}
            view={page.view ?? "access"}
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
                projects={projects}
                refresh={adopt}
                access={activity.state}
                update={activity.update}
                pending={inbox.pending}
                holds={holds}
                agentWork={agentWork}
                showAgentWork={showAgentWork}
                open={(p, item) => open(p, item ? "work" : undefined, item)}
              />
            }
          />
        ) : (
          portfolio
        )}
      </main>
      {projects && <AnswerBar projects={projects} />}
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
            run: () => report({ project: p.id, kind: "bug" }),
          }))}
          ask="Which project has the bug?"
          agentWork={agentWork}
          close={() => ask(false)}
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
            reset();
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
            reset();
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
            reset();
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
            reset();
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
  root?.unmount();
  root = createRoot(box);
  root.render(<App />);
}
start();

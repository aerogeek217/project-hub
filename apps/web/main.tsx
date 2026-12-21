import { Activity, Settings as Gear, Inbox as InboxIcon, ListChecks } from "lucide-react";
import { useContext } from "react";
import type { HarnessSession } from "../../packages/contracts/harness";
import type { PlanningEntry } from "../../packages/contracts/planning";
import { defaults, display, historical } from "../../packages/contracts/preferences";
import { withLabels } from "../../packages/core/preferences";
import { issueStandard } from "../../packages/core/standard";
import { Board, BulkBar, type CardActions, CardGrid, DensityPicker, useDensity } from "./Cards";
import { AgentButton, ClientAccess, useActivity } from "./ClientAccess";
import { ControlRoom, setPaused } from "./Control";
import { CoverDesigner, DiscoveryView, Repository } from "./Discovery";
import { Draft } from "./Draft";
import { FocusView, PlanView, useFocus } from "./Focus";
import {
  Harness,
  needsYouCount,
  useHarnessSource,
  useHoldsByProject,
  workingCount,
} from "./Harness";
import { Inbox, useInbox, useOwnerRows } from "./Inbox";
import { Issues } from "./Issues";
import { summary } from "./Knowledge";
import { describeLaunch, Launches } from "./Launches";
import { MoveDialog } from "./Moves";
import { Now } from "./Now";
import { OperationsView } from "./Operations";
import { type Destination, Planning } from "./Planning";
import { Queue } from "./Queue";
import { Config, Mark, Options, Settings, settings } from "./Settings";
import {
  Counts,
  type Crumb,
  Crumbs,
  type Page,
  Palette,
  type PaletteCommand,
  type ProjectTab,
  projectTabs,
  Sidebar,
  SidebarToggle,
  useNavigation,
  useWide,
} from "./Shell";
import { Shortcuts } from "./Shortcuts";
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
import { Watch } from "./Watches";
import { Workspace } from "./Workspace";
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
import { Boxes, Columns3, Database, LayoutGrid, List, Plus, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Project } from "../../packages/contracts";
import { author, type Facets, indexPortfolio } from "../../packages/core";
import { changeFor, type Patch, runBulk } from "../../packages/core/bulk";
import type { NeedRow } from "../../packages/core/now";
import { type BuiltInView, viewRows } from "../../packages/core/table";
import { Artwork } from "./Artwork";
import { demo, load, loadPlanning, submit } from "./catalog";
import { Editor } from "./Editor";
import { Locations } from "./Locations";
import { Markdown } from "./Markdown";

function Detail({
  project,
  start,
  back,
  path,
  edit,
  update,
  promotion,
  agents,
  showPlanning,
}: {
  project: Project;
  start: Extract<Page, { kind: "project" }>;
  back: () => void;
  path: Crumb[];
  agents: () => void;
  promotion?: PlanningEntry;
  showPlanning: (dest: Destination) => void;
  edit: () => void;
  update: (item: Project) => void;
}) {
  const prefs = useContext(Config);
  const [tab, setTab] = useState<ProjectTab>(start.tab ?? "Focus");
  const [area, setArea] = useState<string | null>(null);
  const [item, setItem] = useState<string | undefined>(start.item);
  const openItem = (id: string) => {
    setItem(id);
    setTab("Work");
  };
  const { waiting, sessionsWaiting } = useFocus(project);
  return (
    <section className="project-view page" aria-label={project.title}>
      <div className="project-bar">
        <Crumbs path={path} current={project.title} back={back}>
          {project.key && <small className="prefix">{project.key}</small>}
        </Crumbs>
        <nav aria-label="Project views">
          {projectTabs.map((t) => (
            <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </nav>
        {waiting > 0 && (
          <span className="needs">
            {waiting} waiting on {waiting === 1 ? "a person" : "people"}
          </span>
        )}
        {sessionsWaiting > 0 && (
          <span className="needs">
            {sessionsWaiting} {sessionsWaiting === 1 ? "session needs" : "sessions need"} you
          </span>
        )}
      </div>
      {tab === "Focus" ? (
        <FocusView
          project={project}
          area={area}
          setArea={setArea}
          update={update}
          openItem={openItem}
        />
      ) : tab === "Plan" ? (
        <PlanView
          project={project}
          openItem={openItem}
          openArea={(id) => {
            setArea(id);
            setTab("Focus");
          }}
        />
      ) : tab === "Tools & runs" ? (
        <OperationsView update={update} project={project} back={() => setTab("Details")} />
      ) : tab === "Work" || tab === "Knowledge" ? (
        <Workspace
          key={`${tab}-${item ?? ""}`}
          project={project}
          initial={tab}
          selected={tab === "Work" ? item : undefined}
          update={update}
        />
      ) : (
        <>
          <Artwork id={project.id} title={project.title} cover={project.cover} />
          <section>
            <small className="classification">
              {project.categories.length
                ? project.categories.map((id) => (
                    <span key={id}>
                      <Mark rows={prefs.categories} id={id} />
                    </span>
                  ))
                : "Uncategorized"}
              <span>
                <Mark rows={prefs.statuses} id={project.status} />
              </span>
              <span>
                <Mark rows={prefs.priorities} id={project.priority} /> priority
              </span>
            </small>
            <h2>{project.title}</h2>
            {project.brief ? (
              <Markdown className="brief" text={project.brief} />
            ) : (
              <p>No status brief yet.</p>
            )}
            {project.tags.length > 0 && (
              <p className="classification">
                {project.tags.map((id) => (
                  <span key={id}>
                    <Mark rows={prefs.tags} id={id} prefix="#" />
                  </span>
                ))}
              </p>
            )}
            {project.nextAction && (
              <p>
                <b>Next action</b> <Markdown inline text={project.nextAction} />
              </p>
            )}
            {project.resumeConditions && (
              <p>
                <b>Resume when</b> {project.resumeConditions}
              </p>
            )}
            {project.revisitDate && (
              <p>
                <b>Revisit</b> {project.revisitDate}
              </p>
            )}
            {promotion && promotion.action.type === "promote" && (
              <div className="actions origin">
                <button
                  type="button"
                  onClick={() => {
                    if (promotion.action.type === "promote")
                      showPlanning({ tab: "Ideas", id: promotion.action.ideaId });
                  }}
                >
                  Source idea
                </button>
                <button
                  type="button"
                  onClick={() => showPlanning({ tab: "Workflows", id: promotion.requestId })}
                >
                  Project workflow
                </button>
              </div>
            )}
            <Draft key={project.revision} project={project} update={update} />
            {!demo && <Shortcuts project={project} />}
            {!demo && <CoverDesigner project={project} update={update} />}
            <Locations project={project} update={update} />
            <Launches project={project} update={update} />
            <Repository key={JSON.stringify(project.locations)} project={project} update={update} />
            <details className="locations">
              <summary>Agent issue standard</summary>
              <ol>
                {issueStandard.split("\n").map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ol>
            </details>
            {!demo && (
              <button type="button" className="text-link" onClick={agents}>
                CLI and MCP access
              </button>
            )}
            {!!project.history.length && (
              <details>
                <summary>Change history ({project.history.length})</summary>
                {project.history
                  .slice()
                  .reverse()
                  .map((item) => (
                    <article key={item.revision}>
                      <small>
                        {author(item)} · {new Date(item.at).toLocaleString()} · v{item.revision}
                      </small>
                      {item.github !== undefined && (
                        <p>{item.github ? `GitHub · ${item.github.repo}` : "GitHub unlinked"}</p>
                      )}
                      {item.work && <p>{summary(item)}</p>}
                      {item.after.key && item.before?.key !== item.after.key && (
                        <p>
                          Key prefix ·{" "}
                          {[item.before?.key, item.after.key].filter(Boolean).join(" → ")}
                        </p>
                      )}
                      {item.launch && <p>{describeLaunch(item.launch)}</p>}
                      {item.location && (
                        <p>
                          {item.location.before
                            ? item.location.after
                              ? "Relinked"
                              : "Detached"
                            : "Attached"}{" "}
                          ·{" "}
                          {[item.location.before?.path, item.location.after?.path]
                            .filter(Boolean)
                            .join(" → ")}
                        </p>
                      )}
                      <p>
                        {item.after.title} · {historical(prefs, "statuses", item.after.status)} ·{" "}
                        {historical(prefs, "priorities", item.after.priority)}
                      </p>
                      <p>
                        {[
                          item.after.brief,
                          item.after.nextAction,
                          item.after.resumeConditions,
                          item.after.revisitDate,
                          ...item.after.categories.map((x) => display(prefs.categories, x)),
                          ...item.after.tags.map((x) => display(prefs.tags, x)),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </article>
                  ))}
              </details>
            )}
            <button className="primary" type="button" onClick={edit}>
              Edit project
            </button>
          </section>
        </>
      )}
    </section>
  );
}
/** Catalog definitions and harness sessions for every view. */
function Providers({
  prefs,
  harness,
  children,
}: {
  prefs: ReturnType<typeof withLabels>;
  harness: ReturnType<typeof useHarnessSource>;
  children: React.ReactNode;
}) {
  return (
    <Config.Provider value={prefs}>
      <Harness.Provider value={harness}>{children}</Harness.Provider>
    </Config.Provider>
  );
}

function App() {
  const [projects, setProjects] = useState<Project[]>();
  const [config, setConfig] = useState(defaults);
  const prefs = useMemo(() => withLabels(config, projects ?? []), [config, projects]);
  const nav = useNavigation();
  const { page } = nav;
  const wide = useWide();
  const [collapsed, collapse] = useState(false);
  const [drawer, setDrawer] = useState(false);
  // Each opening is a fresh palette, so a late close event from the last one cannot close it.
  const [palette, setPalette] = useState(0);
  const openings = useRef(0);
  const showPalette = useCallback(
    (open: boolean) => setPalette((current) => (open ? current || ++openings.current : 0)),
    [],
  );
  const [preferences, showSettings] = useState(false);
  const [entries, setEntries] = useState<PlanningEntry[]>();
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
  /** Create project… from an unlinked harness session: its name, then a manual link. */
  const [fromSession, setFromSession] = useState<HarnessSession>();
  const activity = useActivity(page.kind === "agents");
  const harness = useHarnessSource(projects);
  const inbox = useInbox();
  const ownerRows = useOwnerRows(projects);
  const inboxCount = inbox.pending.length + inbox.drops.length + ownerRows.length;
  const [backup, setBackup] = useState("");
  const current =
    page.kind === "project" ? projects?.find((item) => item.id === page.id) : undefined;
  useEffect(() => {
    Promise.all([load(), loadPlanning(), settings()])
      .then(([projects, records, stored]) => {
        setConfig(stored);
        setProjects(projects);
        setEntries(records);
      })
      .catch(() => setFailed(true));
  }, []);
  const changes = activity.state.changes;
  const synced = useRef(0);
  const blocked = !!(
    editing ||
    preferences ||
    page.kind === "issues" ||
    page.kind === "project" ||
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
        setProjects(rows);
        setEntries(records);
        synced.current = changes;
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [changes, blocked]);
  const input = useRef<HTMLInputElement>(null);
  const [facets, setFacets] = useState<Facets>({});
  const [limit, setLimit] = useState(24);
  const index = useMemo(() => indexPortfolio(projects ?? [], prefs), [projects, prefs]);
  const matches = useMemo(() => index.search(query, facets), [index, query, facets]);
  // Rows, views and location health for the table and cards (ADR 0031, B32).
  const rank = useRank(prefs);
  const holds = useHoldsByProject(harness);
  const [health, setShown] = useHealth();
  // The clock moves with each catalog, view or harness change, so a new day shows up.
  const now = useMemo(() => new Date(), [projects, view, harness.now]);
  const rows = useMemo(
    () => rowsFor(matches, holds, health, rank, now),
    [matches, holds, health, rank, now],
  );
  const viewed = useMemo(() => viewRows(rows, view, now), [rows, view, now]);
  const visibleRows = status === "All" ? viewed : viewed.filter((r) => r.project.status === status);
  const visible = visibleRows.map((r) => r.project);
  const shown = visible.slice(0, limit);
  useEffect(() => setShown(shown), [shown.map((p) => p.id).join(","), projects]);
  const replace = (saved: Project[]) =>
    setProjects((old) => {
      const byId = new Map(saved.map((p) => [p.id, p]));
      return old?.map((p) => byId.get(p.id) ?? p);
    });
  // Board moves save one project with the revision shown, then offer the editor's folder move.
  async function moveStatus(p: Project, status: string) {
    const planned = changeFor(p, { field: "status", value: status }, crypto.randomUUID());
    if ("skip" in planned) return;
    const name = display(prefs.statuses, status);
    try {
      const response = await submit(planned.change);
      if (response.ok) {
        replace([response.project]);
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
    replace(outcomes.flatMap((o) => o.project ?? []));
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
  function open(p: Project, tab?: ProjectTab, item?: string) {
    setDrawer(false);
    nav.go({ kind: "project", id: p.id, tab, item });
  }
  const openProject = useCallback((p: Project) => open(p), [nav.go]);
  const openItem = useCallback((p: Project, item: string) => open(p, "Work", item), [nav.go]);
  /** A Now row opens its request: sessions on Sessions, ideas in their project, the rest in the inbox. */
  function openNeed(row: NeedRow) {
    if (row.kind === "session") nav.go({ kind: "agents", view: "sessions" });
    else if (row.kind === "triage") {
      const p = projects?.find((item) => item.id === row.projectId);
      if (p) open(p);
    } else nav.go({ kind: "inbox", tab: "all", id: row.id });
  }
  // Ctrl+K opens the palette, / focuses the portfolio filter and Escape goes Back (ADR 0031).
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
      } else if (e.key === "/" && !typing && k.page.kind === "portfolio") {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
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
  const home: Crumb = { label: "Projects", onClick: nav.home };
  const projectPath = (p: Project): Crumb[] => {
    const category = p.categories[0];
    return category
      ? [
          home,
          {
            label: display(prefs.categories, category),
            onClick: () => {
              reset();
              setFacets({ category });
              nav.home();
            },
          },
        ]
      : [home];
  };
  const commands: PaletteCommand[] = projects
    ? [
        { label: "New project", run: () => setEditing("new") },
        { label: "Now", run: () => nav.go({ kind: "now" }) },
        { label: "Issues", run: () => nav.go({ kind: "issues" }) },
        { label: "Inbox", run: () => nav.go({ kind: "inbox" }) },
        ...(demo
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
        { label: "Discover projects", run: () => showDiscovery(true) },
        ...(entries
          ? [
              { label: "Ideas", run: () => showPlanning({ tab: "Ideas" }) },
              { label: "Workflows", run: () => showPlanning({ tab: "Workflows" }) },
            ]
          : []),
        ...(projects.length ? [{ label: "Revisit queue", run: () => showQueue(true) }] : []),
        { label: "Settings", run: () => showSettings(true) },
        { label: "Projects", run: nav.home },
        ...(nav.canGoBack ? [{ label: "Go back", run: nav.back }] : []),
      ]
    : [];
  const sidebarShown = wide ? !collapsed : drawer;
  const portfolio = (
    <>
      <div className="row">
        <h1>Projects</h1>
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
              open={(p, tab) => open(p, tab)}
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
    </>
  );
  return (
    <Providers prefs={prefs} harness={harness}>
      <header>
        <div className="wrap">
          {projects && (
            <SidebarToggle
              shown={sidebarShown}
              toggle={() => (wide ? collapse(!collapsed) : setDrawer(!drawer))}
            />
          )}
          <span className="logo">
            <Boxes size={24} />
          </span>
          <span className="brand">Project Hub</span>
          {projects && (
            <>
              {/* Beside today's shell until Now becomes home (B58). */}
              <button className="soft" type="button" onClick={() => nav.go({ kind: "now" })}>
                <Activity size={16} />
                Now
              </button>
              <button className="soft" type="button" onClick={() => nav.go({ kind: "issues" })}>
                <ListChecks size={16} />
                Issues
              </button>
              <button
                className={inbox.pending.length ? "soft inbox-button wait" : "soft inbox-button"}
                type="button"
                aria-label={`Inbox, ${inboxCount} waiting`}
                onClick={() =>
                  nav.go({ kind: "inbox", tab: inbox.pending.length ? "approvals" : "all" })
                }
              >
                <InboxIcon size={16} />
                Inbox <span>{inboxCount}</span>
              </button>
              {!demo && <AgentButton activity={activity} open={() => nav.go({ kind: "agents" })} />}
              {!demo && (
                <Counts
                  waiting={needsYouCount(harness)}
                  working={
                    activity.state.events.filter((e) => e.status === "Running").length +
                    workingCount(harness)
                  }
                  open={() => nav.go({ kind: "agents", view: "sessions" })}
                />
              )}
              <button
                className="soft palette-button"
                type="button"
                aria-label="Command palette"
                title="Command palette (Ctrl K)"
                onClick={() => showPalette(true)}
              >
                <kbd>Ctrl K</kbd>
              </button>
              <button className="soft" type="button" onClick={() => showSettings(true)}>
                <Gear size={16} />
                Settings
              </button>
            </>
          )}
          {!demo && (
            <button
              className="backup"
              type="button"
              disabled={!projects || backup === "Saving…"}
              onClick={async () => {
                setBackup("Saving…");
                try {
                  setBackup((await window.portfolio?.backup()) ? "Backup saved" : "Backup failed");
                } catch {
                  setBackup("Backup failed");
                }
              }}
            >
              Back up
            </button>
          )}
          <small role="status">{backup}</small>
          <span className="badge">
            <Database size={14} />
            {demo ? "Demo workspace" : "Local workspace"}
          </span>
        </div>
      </header>
      <div className="shell" data-sidebar={projects && sidebarShown ? "shown" : "hidden"}>
        {projects && (sidebarShown || !wide) && (
          <Sidebar
            projects={projects}
            current={current?.id}
            open={openProject}
            drawer={!wide && drawer}
            close={() => setDrawer(false)}
          />
        )}
        <main className={page.kind === "portfolio" ? "wrap" : "wrap paged"}>
          {!demo && !discovering && !preferences && (
            <div hidden={page.kind !== "portfolio"}>
              <Watch open={showDiscovery} />
            </div>
          )}
          {page.kind === "project" ? (
            current ? (
              <Detail
                key={JSON.stringify(page)}
                start={page}
                back={nav.back}
                path={projectPath(current)}
                agents={() => nav.go({ kind: "agents", projectId: current.id })}
                promotion={entries?.find((e) => e.projectId === current.id)}
                showPlanning={showPlanning}
                project={current}
                update={(p) =>
                  setProjects((old) => old?.map((item) => (item.id === p.id ? p : item)))
                }
                edit={() => setEditing("current")}
              />
            ) : (
              <section className="page" aria-label="Project not found">
                <Crumbs path={[home]} current="Project not found" back={nav.back} />
                <p>This project is no longer in the catalog.</p>
              </section>
            )
          ) : page.kind === "issues" && projects ? (
            <Issues
              projects={projects}
              refresh={setProjects}
              open={openProject}
              crumbs={<Crumbs path={[home]} current="Issues" back={nav.back} />}
            />
          ) : page.kind === "inbox" && projects ? (
            <Inbox
              projects={projects}
              inbox={inbox}
              rows={ownerRows}
              refresh={setProjects}
              open={(p, item) => open(p, item ? "Work" : undefined, item)}
              openSessions={() => nav.go({ kind: "agents", view: "sessions" })}
              sessionsWaiting={demo ? 0 : needsYouCount(harness)}
              tab={page.tab ?? "all"}
              id={page.id}
              choose={(tab) => nav.replace({ kind: "inbox", tab })}
              crumbs={<Crumbs path={[home]} current="Inbox" back={nav.back} />}
            />
          ) : page.kind === "now" && projects ? (
            <Now
              projects={projects}
              inbox={inbox}
              owner={ownerRows}
              activity={activity}
              agents={!demo && !!window.portfolio?.access}
              filter={page.filter ?? "all"}
              choose={(filter) => nav.replace({ kind: "now", filter })}
              crumbs={<Crumbs path={[home]} current="Now" back={nav.back} />}
              openNeed={openNeed}
              openProject={openProject}
              openItem={openItem}
              openControl={() => nav.go({ kind: "agents", view: "control" })}
              newProject={() => setEditing("new")}
              allWork={() => nav.go({ kind: "issues" })}
            />
          ) : page.kind === "agents" && projects ? (
            <ClientAccess
              projects={projects}
              project={projects.find((p) => p.id === page.projectId)}
              activity={activity}
              crumbs={<Crumbs path={[home]} current="Agents" back={nav.back} />}
              view={page.view ?? "access"}
              choose={(view) => nav.replace({ ...page, view })}
              openLinked={(link) => {
                const p = projects.find((item) => item.id === link.projectId);
                if (p) open(p, link.itemId ? "Work" : undefined, link.itemId);
              }}
              createProject={(session) => {
                setFromSession(session);
                setEditing("new");
              }}
              control={
                <ControlRoom
                  projects={projects}
                  refresh={setProjects}
                  access={activity.state}
                  update={activity.update}
                  pending={inbox.pending}
                  holds={holds}
                  open={(p, item) => open(p, item ? "Work" : undefined, item)}
                />
              }
            />
          ) : (
            portfolio
          )}
        </main>
      </div>
      {palette > 0 && projects && (
        <Palette
          key={palette}
          projects={projects}
          commands={commands}
          close={() => showPalette(false)}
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
            setProjects(updated);
            reset();
            setConfig(p);
          }}
          close={() => showSettings(false)}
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
          update={setEntries}
          close={() => showPlanning(undefined)}
          open={async (id) => {
            const latest = await load();
            const p = latest.find((item) => item.id === id);
            if (!p) throw Error();
            setProjects(latest);
            showPlanning(undefined);
            reset();
            open(p);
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
          refresh={setProjects}
        />
      )}
      {suggestMove && (
        <MoveDialog
          project={suggestMove}
          close={() => suggest(undefined)}
          update={(p) => setProjects((old) => old?.map((item) => (item.id === p.id ? p : item)))}
        />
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
            setProjects((old) => [p, ...(old ?? []).filter((item) => item.id !== p.id)]);
            reset();
            setEditing(false);
          }}
        />
      )}
    </Providers>
  );
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);

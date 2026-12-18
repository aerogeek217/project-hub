import { Settings as Gear, ListChecks } from "lucide-react";
import { useContext } from "react";
import type { PlanningEntry } from "../../packages/contracts/planning";
import { defaults, display, historical } from "../../packages/contracts/preferences";
import { withLabels } from "../../packages/core/preferences";
import { issueStandard } from "../../packages/core/standard";
import { AgentButton, ClientAccess, useActivity } from "./ClientAccess";
import { CoverDesigner, DiscoveryView, Repository } from "./Discovery";
import { Draft } from "./Draft";
import { FocusView, PlanView, useFocus } from "./Focus";
import { Harness, needsYouCount, useHarnessSource } from "./Harness";
import { Issues } from "./Issues";
import { summary } from "./Knowledge";
import { describeLaunch, Launches } from "./Launches";
import { MoveDialog } from "./Moves";
import { OperationsView } from "./Operations";
import { type Destination, Planning } from "./Planning";
import { Queue } from "./Queue";
import { Config, Mark, Options, Settings, settings } from "./Settings";
import { Shortcuts } from "./Shortcuts";
import { Watch } from "./Watches";
import { Workspace } from "./Workspace";
import "@fontsource-variable/inter/index.css";
import "./style.css";
import "./work.css";
import "./planning.css";
import "./import.css";
import "./focus.css";
import { ArrowUpRight, Boxes, Database, LayoutGrid, List, Plus, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Project } from "../../packages/contracts";
import { type Facets, indexPortfolio } from "../../packages/core";
import { Artwork } from "./Artwork";
import { demo, load, loadPlanning } from "./catalog";
import { Editor } from "./Editor";
import { Locations } from "./Locations";

const projectTabs = ["Focus", "Plan", "Work", "Knowledge", "Tools & runs", "Details"] as const;
type ProjectTab = (typeof projectTabs)[number];
function Detail({
  project,
  close,
  edit,
  update,
  promotion,
  agents,
  showPlanning,
}: {
  project: Project;
  agents: () => void;
  promotion?: PlanningEntry;
  showPlanning: (dest: Destination) => void;
  close: () => void;
  edit: () => void;
  update: (item: Project) => void;
}) {
  const prefs = useContext(Config);
  const [tab, setTab] = useState<ProjectTab>("Focus");
  const [area, setArea] = useState<string | null>(null);
  const [item, setItem] = useState<string>();
  const openItem = (id: string) => {
    setItem(id);
    setTab("Work");
  };
  const { waiting, sessionsWaiting } = useFocus(project);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.setAttribute("closedby", "any");
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      className="project-view"
      ref={ref}
      onClose={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      aria-label={project.title}
    >
      <div className="project-close">
        <button
          type="button"
          className="close"
          aria-label="Close"
          onClick={() => ref.current?.close()}
        >
          <X />
        </button>
      </div>
      <div className="project-bar">
        <h2>{project.title}</h2>
        {project.key && <small className="prefix">{project.key}</small>}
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
            <p>{project.brief || "No status brief yet."}</p>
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
                <b>Next action</b> {project.nextAction}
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
                        {item.actor} · {new Date(item.at).toLocaleString()} · v{item.revision}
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
    </dialog>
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
  const [preferences, showSettings] = useState(false);
  const [issues, showIssues] = useState(false);
  const [entries, setEntries] = useState<PlanningEntry[]>();
  const [planning, showPlanning] = useState<Destination>();
  const [discovering, showDiscovery] = useState<boolean | string>(false);
  const [queue, showQueue] = useState(false);
  const [failed, setFailed] = useState(false);
  const [query, search] = useState("");
  const [status, filter] = useState("All");
  const [grid, setGrid] = useState(true);
  const [suggestMove, suggest] = useState<Project>();
  const [editing, setEditing] = useState(false);
  const [agents, showAgents] = useState(false);
  const activity = useActivity(agents);
  const harness = useHarnessSource(projects);
  const [backup, setBackup] = useState("");
  function close() {
    setEditing(false);
    select(undefined);
  }
  const [selected, select] = useState<Project>();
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
    issues ||
    discovering ||
    planning ||
    queue ||
    selected ||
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
  const visible = status === "All" ? matches : matches.filter((p) => p.status === status);
  const narrowed = query || status !== "All" || Object.values(facets).some(Boolean);
  function reset() {
    search("");
    filter("All");
    setFacets({});
    setLimit(24);
  }
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (
        document.querySelector("dialog[open]") ||
        selected ||
        editing ||
        queue ||
        planning ||
        discovering ||
        e.isComposing
      )
        return;
      if (
        ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") ||
        (e.key === "/" && e.target !== input.current)
      ) {
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [selected, editing, queue, planning, discovering]);
  const selectors = [
    ["category", "categories", prefs.categories],
    ["tag", "tags", prefs.tags],
    ["priority", "priorities", prefs.priorities],
  ] as const;
  return (
    <Providers prefs={prefs} harness={harness}>
      <header>
        <div className="wrap">
          <span className="logo">
            <Boxes size={24} />
          </span>
          Project Hub
          {projects && (
            <>
              <button className="soft" type="button" onClick={() => showIssues(true)}>
                <ListChecks size={16} />
                Issues
              </button>
              {!demo && (
                <AgentButton
                  activity={activity}
                  needsYou={needsYouCount(harness)}
                  open={() => showAgents(true)}
                />
              )}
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
      <main className="wrap">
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
            <button className="primary" type="button" onClick={() => setEditing(true)}>
              <Plus size={17} />
              New project
            </button>
          )}
        </div>
        {!demo && !discovering && !preferences && <Watch open={showDiscovery} />}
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
                  {s === "All" ? matches.length : matches.filter((p) => p.status === s).length}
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
                aria-pressed={grid}
                onClick={() => setGrid(true)}
              >
                <LayoutGrid size={18} />
              </button>
              <button
                type="button"
                aria-label="List view"
                aria-pressed={!grid}
                onClick={() => setGrid(false)}
              >
                <List size={19} />
              </button>
            </div>
          </div>
        </div>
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
          </div>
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
            <h2>No projects yet</h2>Create a project with just a title. You can add the details
            later.
          </div>
        ) : !visible.length ? (
          <div className="empty">
            No matching projects. Try another keyword or clear the filters.
          </div>
        ) : (
          <div className={grid ? "grid" : "list"}>
            {visible.slice(0, limit).map((p) => (
              <button type="button" className="card" key={p.id} onClick={() => select(p)}>
                <Artwork id={p.id} title={p.title} cover={p.cover} />
                <div className="info">
                  <small>
                    {p.categories.map((id) => display(prefs.categories, id)).join(" · ") ||
                      "Uncategorized"}
                  </small>
                  <strong>{p.title}</strong>
                </div>
                <span className="state">
                  <Mark rows={prefs.statuses} id={p.status} />
                </span>
                <ArrowUpRight className="arrow" size={18} />
              </button>
            ))}
          </div>
        )}
        {visible.length > limit && (
          <button type="button" className="more" onClick={() => setLimit(limit + 24)}>
            Show more ({visible.length - limit} remaining)
          </button>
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
        {issues && projects && (
          <Issues
            projects={projects}
            refresh={setProjects}
            open={(p) => {
              showIssues(false);
              select(p);
            }}
            close={() => showIssues(false)}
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
              select(p);
            }}
          />
        )}
        {queue && projects && (
          <Queue
            projects={projects}
            open={(p) => {
              showQueue(false);
              select(p);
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
        {agents && projects && (
          <ClientAccess
            projects={projects}
            project={selected}
            activity={activity}
            close={() => showAgents(false)}
          />
        )}
        {editing ? (
          <Editor
            project={selected}
            close={close}
            saved={(p) => {
              if (!demo && selected && selected.status !== p.status && p.locations.length)
                suggest(p);
              setProjects((old) => [p, ...(old ?? []).filter((item) => item.id !== p.id)]);
              reset();
              close();
            }}
          />
        ) : (
          selected && (
            <Detail
              agents={() => showAgents(true)}
              promotion={entries?.find((e) => e.projectId === selected.id)}
              showPlanning={(dest) => {
                close();
                showPlanning(dest);
              }}
              project={selected}
              update={(p) => {
                setProjects((old) => old?.map((item) => (item.id === p.id ? p : item)));
                select(p);
              }}
              close={close}
              edit={() => setEditing(true)}
            />
          )
        )}
      </main>
    </Providers>
  );
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);

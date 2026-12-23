import { Boxes, Columns3, LayoutGrid, List, Plus, Search } from "lucide-react";
import { type ReactNode, type RefObject, useContext, useEffect, useMemo, useState } from "react";
import type { Project } from "../../packages/contracts";
import { display } from "../../packages/contracts/preferences";
import { type Facets, indexPortfolio } from "../../packages/core";
import { changeFor, type Patch, runBulk } from "../../packages/core/bulk";
import { type Choice, chosenOnly } from "../../packages/core/choice";
import type { SessionHold } from "../../packages/core/harness";
import { type NeedRow, needsByProject } from "../../packages/core/now";
import type { withLabels } from "../../packages/core/preferences";
import { type BuiltInView, viewRows } from "../../packages/core/table";
import { Board, BulkBar, type CardActions, CardGrid, DensityPicker, useDensity } from "./Cards";
import { demo, submit } from "./catalog";
import { Config, Options } from "./Settings";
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

const pageSize = 24;

/** What the owner set on the Projects page. The app keeps it, so the page comes back as they left it. */
export function usePortfolio({
  projects,
  prefs,
  holds,
  needs,
  clock,
  choice,
}: {
  projects: Project[] | undefined;
  prefs: ReturnType<typeof withLabels>;
  holds: Map<string, SessionHold[]>;
  needs: NeedRow[];
  /** Moves with the harness, so that a new day shows up. */
  clock: number;
  choice: Choice;
}) {
  const [query, search] = useState("");
  const [status, filter] = useState("All");
  const [facets, setFacets] = useState<Facets>({});
  const [view, setView] = useState<BuiltInView>("all");
  const [sort, setSort] = useState<Sort>(null);
  const [layout, setLayout] = useState<"grid" | "table" | "board">("grid");
  const [density, setDensity] = useDensity();
  const [limit, setLimit] = useState(pageSize);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [moved, setMoved] = useState<{ text: string; alert?: boolean }>();
  const peek = usePeek();
  const rank = useRank(prefs);
  const [health, setShown] = useHealth();
  const index = useMemo(() => indexPortfolio(projects ?? [], prefs), [projects, prefs]);
  const matches = useMemo(() => index.search(query, facets), [index, query, facets]);
  const now = useMemo(() => new Date(), [projects, view, clock]);
  const all = useMemo(
    () => rowsFor(matches, holds, health, rank, now, needsByProject(needs)),
    [matches, holds, health, rank, now, needs],
  );
  const rows = useMemo(() => chosenOnly(all, choice, (r) => r.project.id).rows, [all, choice]);
  const viewed = useMemo(() => viewRows(rows, view, now), [rows, view, now]);
  const inStatus = (r: (typeof rows)[number]) => status === "All" || r.project.status === status;
  const visibleRows = viewed.filter(inStatus);
  const left = useMemo(
    () => viewRows(all, view, now).filter(inStatus).length - visibleRows.length,
    [all, view, now, status, visibleRows.length],
  );
  const shown = visibleRows.slice(0, limit).map((r) => r.project);
  useEffect(() => setShown(shown), [shown.map((p) => p.id).join(","), projects]);
  function reset() {
    search("");
    filter("All");
    setView("all");
    setFacets({});
    setLimit(pageSize);
  }
  return {
    query,
    search,
    status,
    filter,
    facets,
    setFacets,
    view,
    setView,
    sort,
    setSort,
    layout,
    setLayout,
    density,
    setDensity,
    limit,
    setLimit,
    selected,
    setSelected,
    moved,
    setMoved,
    peek,
    health,
    now,
    rows,
    viewed,
    visibleRows,
    /** How many more projects would show here if all were chosen. */
    left,
    reset,
  };
}

/** Projects: the catalog as a grid, a table or a board (ADR 0031). */
export function Portfolio({
  state,
  projects,
  failed,
  plans,
  crumbs,
  input,
  open,
  put,
  suggest,
  newProject,
  discover,
  picture,
  workflows,
  revisits,
}: {
  state: ReturnType<typeof usePortfolio>;
  projects: Project[] | undefined;
  failed: boolean;
  /** The journal of ideas has loaded. */
  plans: boolean;
  crumbs: ReactNode;
  /** The search field, which / goes to. */
  input: RefObject<HTMLInputElement | null>;
  open: (p: Project) => void;
  put: (...saved: Project[]) => void;
  /** Offers to move the folder of a project whose status changed. */
  suggest: (p: Project) => void;
  newProject: () => void;
  discover: () => void;
  /** Issues, with the ideas and what each project is heading for (B132). */
  picture: () => void;
  workflows: () => void;
  revisits: () => void;
}) {
  const prefs = useContext(Config);
  const {
    query,
    search,
    status,
    filter,
    facets,
    setFacets,
    view,
    setView,
    sort,
    setSort,
    layout,
    setLayout,
    density,
    setDensity,
    limit,
    setLimit,
    selected,
    setSelected,
    moved,
    setMoved,
    peek,
    health,
    now,
    rows,
    viewed,
    visibleRows,
    reset,
  } = state;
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
    open,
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
  const filters: Filters = { view, query, status, ...facets };
  function applyFilters(next: Filters) {
    setView(next.view);
    search(next.query);
    filter(next.status);
    setFacets({ category: next.category, tag: next.tag, priority: next.priority });
    setLimit(pageSize);
  }
  const selectors = [
    ["category", "categories", prefs.categories],
    ["tag", "tags", prefs.tags],
    ["priority", "priorities", prefs.priorities],
  ] as const;
  const count = visibleRows.length;
  return (
    <section className="portfolio" aria-label="Projects">
      <div className="row">
        {crumbs}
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
              setLimit(pageSize);
            }}
          />
          <kbd>/</kbd>
        </label>
        {projects && (
          <button className="primary" type="button" onClick={newProject}>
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
                setLimit(pageSize);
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
            <button type="button" onClick={discover}>
              Discover
            </button>
          )}
          {projects && (
            <button type="button" onClick={picture}>
              Big picture
            </button>
          )}
          {plans && (
            <button type="button" onClick={workflows}>
              Workflows
            </button>
          )}
          {projects && projects.length > 0 && (
            <button type="button" onClick={revisits}>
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
            setLimit(pageSize);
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
                setLimit(pageSize);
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
            {count} {count === 1 ? "project" : "projects"}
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
      ) : !count ? (
        <div className="empty">No matching projects. Try another keyword or clear the filters.</div>
      ) : (
        <PeekArea rows={visibleRows} state={peek} open={open} health={health}>
          {layout === "table" ? (
            <PortfolioTable
              rows={visibleRows.slice(0, limit)}
              now={now}
              sort={sort}
              setSort={setSort}
              open={open}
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
      {count > limit && (
        <button type="button" className="more" onClick={() => setLimit(limit + pageSize)}>
          Show more ({count - limit} remaining)
        </button>
      )}
    </section>
  );
}

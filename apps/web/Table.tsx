import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { z } from "zod";
import type { Project } from "../../packages/contracts";
import { type Availability, checks } from "../../packages/contracts/locations";
import { display, historical, type Preferences } from "../../packages/contracts/preferences";
import { nextHold } from "../../packages/core/focus";
import type { SessionHold } from "../../packages/core/harness";
import {
  attentionLabel,
  type BuiltInView,
  builtInViews,
  type PortfolioRow,
  portfolioRow,
  reviveView,
  type SavedView,
  type SortKey,
  sortRows,
  viewRows,
} from "../../packages/core/table";
import { demo } from "./catalog";
import { HoldMark } from "./Hold";
import { Markdown } from "./Markdown";
import { Config, Mark } from "./Settings";

/** How often one visible row's locations are checked again (ADR 0031). */
const healthEveryMs = 60_000;

/** The ranking Next up uses, from the priority order in settings. */
export function useRank(prefs: Preferences) {
  return useMemo(() => {
    const order = prefs.priorities.map((r) => r.id);
    return (id: string) => {
      const i = order.indexOf(id);
      return i < 0 ? order.length : i;
    };
  }, [prefs.priorities]);
}

/**
 * Location health for the rows on screen only, each project at most once a
 * minute, through the existing per-project check. The demo has no folders to
 * check, so it reports every location available.
 */
export function useHealth() {
  const [shown, setShown] = useState<Project[]>([]);
  const [health, setHealth] = useState<Record<string, Availability>>({});
  const checked = useRef(new Map<string, number>());
  const running = useRef(new Set<string>());
  const ids = shown
    .filter((p) => p.locations.length)
    .map((p) => p.id)
    .join(",");
  useEffect(() => {
    if (!ids) return;
    let live = true;
    const list = ids.split(",");
    async function check(id: string) {
      const last = checked.current.get(id);
      if (running.current.has(id) || (last && Date.now() - last < healthEveryMs)) return;
      checked.current.set(id, Date.now());
      running.current.add(id);
      try {
        const data = demo ? null : checks.parse(await window.portfolio?.checkLocations(id));
        if (live && data) setHealth((h) => ({ ...h, ...data }));
      } catch {
        // A failed check leaves the row at Checking…; the project page shows why.
      } finally {
        running.current.delete(id);
      }
    }
    const sweep = () => {
      for (const id of list) void check(id);
    };
    sweep();
    const timer = setInterval(sweep, healthEveryMs);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [ids]);
  const value = useMemo(() => {
    if (!demo) return health;
    return Object.fromEntries(
      shown.flatMap((p) => p.locations.map((l) => [l.id, "available" as Availability])),
    );
  }, [health, shown]);
  return [value, setShown] as const;
}

export function rowsFor(
  projects: Project[],
  holds: Map<string, SessionHold[]>,
  health: Record<string, Availability>,
  rank: (id: string) => number,
  now: Date,
  needs: Map<string, number>,
) {
  return projects.map((p) =>
    portfolioRow(p, { now, rank, holds: holds.get(p.id), health, needs: needs.get(p.id) }),
  );
}

const storageKey = "hub.views.v1";
const stored = z
  .object({
    name: z.string().trim().min(1).max(80),
    view: z.enum(builtInViews.map((v) => v.id) as [BuiltInView, ...BuiltInView[]]),
    query: z.string().max(240),
    status: z.string().max(80),
    category: z.string().max(80).optional(),
    tag: z.string().max(80).optional(),
    priority: z.string().max(80).optional(),
  })
  .array()
  .max(50);

/** Saved views live in this browser only, never in the catalog, backups or exports. */
export function useSavedViews() {
  const [views, setViews] = useState<SavedView[]>(() => {
    try {
      return stored.parse(JSON.parse(localStorage.getItem(storageKey) ?? "[]"));
    } catch {
      return [];
    }
  });
  const write = (next: SavedView[]) => {
    setViews(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Storage full or blocked: the views last until the window closes.
    }
  };
  return {
    views,
    save: (view: SavedView) => write([...views.filter((v) => v.name !== view.name), view]),
    remove: (name: string) => write(views.filter((v) => v.name !== name)),
  };
}

export type Filters = Omit<SavedView, "name">;

export function SavedViews({
  current,
  apply,
}: {
  current: Filters;
  apply: (filters: Filters) => void;
}) {
  const prefs = useContext(Config);
  const { views, save, remove } = useSavedViews();
  const [chosen, choose] = useState("");
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  function use(viewName: string) {
    choose(viewName);
    const saved = views.find((v) => v.name === viewName);
    if (!saved) return;
    const { view, dropped } = reviveView(saved, prefs);
    apply(view);
    const what = dropped.map(({ group, id }) =>
      group === "statuses" || group === "priorities"
        ? `${group === "statuses" ? "status" : "priority"} “${historical(prefs, group, id)}”`
        : `a ${group === "categories" ? "category" : "tag"} that no longer exists`,
    );
    setMessage(
      what.length
        ? `${saved.name}: dropped the ${what.join(" and the ")} filter, which is retired.`
        : "",
    );
  }
  return (
    <div className="saved-views">
      <select aria-label="Saved views" value={chosen} onChange={(event) => use(event.target.value)}>
        <option value="">Saved views</option>
        {views.map((v) => (
          <option key={v.name} value={v.name}>
            {v.name}
          </option>
        ))}
      </select>
      {naming ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const clean = name.trim().slice(0, 80);
            if (!clean) return;
            save({ ...current, name: clean });
            choose(clean);
            setNaming(false);
            setName("");
            setMessage(`Saved view ${clean} on this device.`);
          }}
        >
          <input
            aria-label="View name"
            maxLength={80}
            // biome-ignore lint/a11y/noAutofocus: the field opens on request.
            autoFocus
            value={name}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                setNaming(false);
              }
            }}
          />
          <button type="submit" disabled={!name.trim()}>
            Save
          </button>
          <button type="button" onClick={() => setNaming(false)}>
            Cancel
          </button>
        </form>
      ) : (
        <button type="button" onClick={() => setNaming(true)}>
          Save view
        </button>
      )}
      {chosen && !naming && (
        <button
          type="button"
          onClick={() => {
            remove(chosen);
            setMessage(`Deleted view ${chosen}.`);
            choose("");
          }}
        >
          Delete view
        </button>
      )}
      <small role="status">{message}</small>
    </div>
  );
}

/**
 * Missing locations counts only confirmed misses; rows not checked yet stay in
 * the view and show as a trailing plus until they are on screen and checked.
 */
function viewCount(rows: PortfolioRow[], view: BuiltInView, now: Date) {
  const kept = viewRows(rows, view, now);
  if (view !== "missing") return String(kept.length);
  const unknown = kept.filter((r) => r.missing === null).length;
  return `${kept.length - unknown}${unknown ? "+" : ""}`;
}

export function ViewBar({
  rows,
  now,
  view,
  choose,
}: {
  rows: PortfolioRow[];
  now: Date;
  view: BuiltInView;
  choose: (view: BuiltInView) => void;
}) {
  return (
    <nav className="view-bar" aria-label="Portfolio views">
      {builtInViews.map((v) => (
        <button key={v.id} type="button" aria-pressed={view === v.id} onClick={() => choose(v.id)}>
          {v.label} <span>{viewCount(rows, v.id, now)}</span>
        </button>
      ))}
    </nav>
  );
}

export function touchedLabel(at: string | null, now: Date) {
  if (!at) return "—";
  const then = new Date(at);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(then)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  return then.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function health(row: PortfolioRow) {
  if (!row.project.locations.length) return "—";
  if (row.missing === null) return "Checking…";
  return row.missing ? `${row.missing} missing` : "OK";
}

const columns: { key: SortKey; label: string }[] = [
  { key: "project", label: "Project" },
  { key: "next", label: "Next action" },
  { key: "open", label: "Open / blocked" },
  { key: "work", label: "At work" },
  { key: "health", label: "Locations" },
  { key: "touched", label: "Last touched" },
];

export type Sort = { key: SortKey; descending: boolean } | null;

export type PeekState = {
  peek: string | null;
  toggle: (id: string, from: HTMLElement) => void;
  close: () => void;
};
/** One peek at a time for the table, grid and board, with focus returned on close. */
export function usePeek(): PeekState {
  const [peek, setPeek] = useState<string | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  return useMemo(
    () => ({
      peek,
      toggle: (id, from) => {
        opener.current = from;
        setPeek((now) => (now === id ? null : id));
      },
      close: () => {
        setPeek(null);
        opener.current?.focus();
      },
    }),
    [peek],
  );
}

/** The list beside the peek pane; Escape closes the peek before it reaches Back. */
export function PeekArea({
  rows,
  state,
  open,
  health: availability,
  children,
}: {
  rows: PortfolioRow[];
  state: PeekState;
  open: (p: Project) => void;
  health: Record<string, Availability>;
  children: React.ReactNode;
}) {
  const peeked = rows.find((r) => r.project.id === state.peek);
  const closing = useRef(state.close);
  closing.current = state.close;
  useEffect(() => {
    if (state.peek && !peeked) closing.current();
  }, [state.peek, peeked]);
  useEffect(() => {
    if (!peeked) return;
    function onEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      closing.current();
    }
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, [peeked]);
  return (
    <div className="table-area" data-peek={peeked ? "open" : "closed"}>
      {children}
      {peeked && <Peek row={peeked} health={availability} open={open} close={state.close} />}
    </div>
  );
}

export function PortfolioTable({
  rows,
  now,
  sort,
  setSort,
  open,
  peek,
}: {
  rows: PortfolioRow[];
  now: Date;
  sort: Sort;
  setSort: (sort: Sort) => void;
  open: (p: Project) => void;
  peek: PeekState;
}) {
  const prefs = useContext(Config);
  const sorted = sort ? sortRows(rows, sort.key, sort.descending) : rows;
  const order = prefs.statuses.map((s) => s.id);
  const groups = [...new Set(sorted.map((r) => r.project.status))].sort(
    (a, b) => order.indexOf(a) - order.indexOf(b),
  );
  return (
    <div className="table-scroll">
      <table className="portfolio-table">
        <thead>
          <tr>
            {columns.map((c) => {
              const active = sort?.key === c.key;
              return (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={active ? (sort.descending ? "descending" : "ascending") : "none"}
                >
                  <button
                    type="button"
                    onClick={() =>
                      setSort(
                        !active
                          ? { key: c.key, descending: false }
                          : sort.descending
                            ? null
                            : { key: c.key, descending: true },
                      )
                    }
                  >
                    {c.label}
                    {active && (sort.descending ? <ArrowDown size={13} /> : <ArrowUp size={13} />)}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        {groups.map((status) => {
          const members = sorted.filter((r) => r.project.status === status);
          return (
            <tbody key={status}>
              <tr className="group">
                <th colSpan={columns.length} scope="colgroup">
                  <Mark rows={prefs.statuses} id={status} /> <span>{members.length}</span>
                </th>
              </tr>
              {members.map((r) => (
                <Row
                  key={r.project.id}
                  row={r}
                  now={now}
                  peeked={peek.peek === r.project.id}
                  open={open}
                  peek={(button) => peek.toggle(r.project.id, button)}
                />
              ))}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}

function Row({
  row,
  now,
  peeked,
  open,
  peek,
}: {
  row: PortfolioRow;
  now: Date;
  peeked: boolean;
  open: (p: Project) => void;
  peek: (button: HTMLButtonElement) => void;
}) {
  const prefs = useContext(Config);
  const p = row.project;
  const categories = p.categories.map((id) => display(prefs.categories, id)).join(" · ");
  return (
    <tr data-attention={row.attention.length ? "yes" : undefined}>
      <td>
        <button
          type="button"
          className="row-open"
          data-nav={`card:${p.id}`}
          aria-expanded={peeked}
          aria-description="Enter opens, Space peeks"
          onClick={() => open(p)}
          onKeyDown={(event) => {
            if (event.key === " ") {
              event.preventDefault();
              peek(event.currentTarget);
            }
          }}
          onKeyUp={(event) => {
            if (event.key === " ") event.preventDefault();
          }}
        >
          <strong>{p.title}</strong>
        </button>
        <small>{categories || "Uncategorized"}</small>
        {row.attention.length > 0 && (
          <ul className="reasons" aria-label="Needs attention">
            {row.attention.map((a) => (
              <li key={a} data-reason={a}>
                {attentionLabel(row, a)}
              </li>
            ))}
          </ul>
        )}
      </td>
      <td className="next">
        {row.next ? (
          <>
            {row.next.key && <span className="key">{row.next.key}</span>} {row.next.text}
            <HoldMark hold={nextHold(row.next)} />
          </>
        ) : (
          <span className="none">
            No next action{" "}
            <button type="button" className="link" onClick={() => open(p)}>
              Add
            </button>
          </span>
        )}
      </td>
      <td>
        {row.open} open
        {row.blocked.length > 0 && <span className="warn"> · {row.blocked.length} blocked</span>}
      </td>
      <td>
        {row.agents || row.sessions
          ? [
              row.agents && `${row.agents} ${row.agents === 1 ? "agent" : "agents"}`,
              row.sessions && `${row.sessions} ${row.sessions === 1 ? "session" : "sessions"}`,
            ]
              .filter(Boolean)
              .join(" · ")
          : "—"}
      </td>
      <td className={row.missing ? "warn" : undefined}>{health(row)}</td>
      <td>
        <time dateTime={row.touched ?? undefined}>{touchedLabel(row.touched, now)}</time>
      </td>
    </tr>
  );
}

const states: Record<Availability, string> = {
  available: "Available",
  missing: "Folder missing",
  offline: "Drive offline",
  changed: "Identity changed",
  inaccessible: "Access unavailable",
  unsafe: "Unsafe path",
  "invalid-git": "Git root missing",
};

function Peek({
  row,
  health: availability,
  open,
  close,
}: {
  row: PortfolioRow;
  health: Record<string, Availability>;
  open: (p: Project) => void;
  close: () => void;
}) {
  const p = row.project;
  return (
    <aside className="peek" aria-label={`Peek · ${p.title}`}>
      <div className="peek-head">
        <h2>{p.title}</h2>
        <button type="button" aria-label="Close peek" onClick={close}>
          <X size={16} />
        </button>
      </div>
      {p.brief ? <Markdown className="brief" text={p.brief} /> : <p>No brief yet.</p>}
      <h3>Next action</h3>
      <p>
        {row.next
          ? `${row.next.key ? `${row.next.key} · ` : ""}${row.next.text}`
          : "No next action"}
        {row.next && <HoldMark hold={nextHold(row.next)} />}
      </p>
      {row.blocked.length > 0 && (
        <>
          <h3>Blocked</h3>
          <ul>
            {row.blocked.slice(0, 5).map((b) => (
              <li key={b.key}>
                {b.key} · {b.title}
              </li>
            ))}
            {row.blocked.length > 5 && <li>{row.blocked.length - 5} more</li>}
          </ul>
        </>
      )}
      {row.decision && (
        <>
          <h3>Latest decision</h3>
          <p>{row.decision}</p>
        </>
      )}
      <h3>Locations</h3>
      {p.locations.length ? (
        <ul>
          {p.locations.map((l) => (
            <li key={l.id}>
              {l.kind} · {l.path} ·{" "}
              {availability[l.id] ? states[availability[l.id] as Availability] : "Checking…"}
            </li>
          ))}
        </ul>
      ) : (
        <p>No locations</p>
      )}
      <div className="actions">
        <button type="button" className="primary" onClick={() => open(p)}>
          Open project
        </button>
        <button type="button" onClick={close}>
          Close
        </button>
      </div>
    </aside>
  );
}

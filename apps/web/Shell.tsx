import { ArrowLeft, Command, FolderKanban, PanelLeft } from "lucide-react";
import { type ReactNode, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { display } from "../../packages/contracts/preferences";
import type { NeedFilter } from "../../packages/core/now";
import { type PaletteHit, paletteSearch, sidebarGroups } from "../../packages/core/shell";
import { Config } from "./Settings";

/** A project's sub-pages, under its one-page overview (B58). */
export type ProjectView = "work" | "docs" | "history" | "details" | "plan" | "tools";

/** Pages in the main pane (ADR 0031). Settings and confirmations stay dialogs. */
export type Page =
  | { kind: "portfolio" }
  | {
      kind: "project";
      id: string;
      /** A sub-page; none is the overview. */
      view?: ProjectView;
      /** The chosen work: a chip on the overview, or the item All work selects. */
      item?: string;
      /** The chosen area on the overview. */
      area?: string;
    }
  | { kind: "issues" }
  | { kind: "agents"; projectId?: string; view?: "control" | "access" | "sessions" | "sources" }
  | {
      kind: "inbox";
      tab?: "approvals" | "reviews" | "handoffs" | "revisits" | "all";
      /** A row to open selected and focused, as Now opens a request (B58). */
      id?: string;
    }
  | { kind: "now"; filter?: NeedFilter };

type Entry = { page: Page; opener: Element | null; nav: string | null; scroll: number };
const same = (a: Page, b: Page) => JSON.stringify(a) === JSON.stringify(b);

/**
 * In-memory Back stack. No URL routes, so the desktop navigation lock is unchanged.
 * Going back restores the scroll position and focuses the control that opened the page.
 */
export function useNavigation() {
  const [page, setPage] = useState<Page>({ kind: "portfolio" });
  const trail = useRef<Entry[]>([]);
  const restore = useRef<Entry | null>(null);
  const [depth, setDepth] = useState(0);
  /** A change within the page, such as a tab: no Back entry and no focus move. */
  const still = useRef(false);
  function replace(next: Page) {
    still.current = true;
    setPage(next);
  }
  function go(next: Page) {
    if (same(next, page)) return;
    const opener = document.activeElement;
    trail.current.push({
      page,
      opener,
      nav: opener?.closest("[data-nav]")?.getAttribute("data-nav") ?? null,
      scroll: window.scrollY,
    });
    restore.current = null;
    setDepth(trail.current.length);
    setPage(next);
  }
  function back() {
    const entry = trail.current.pop();
    if (!entry) return;
    restore.current = entry;
    setDepth(trail.current.length);
    setPage(entry.page);
  }
  /** The Projects crumb: back to the portfolio the owner started from. */
  function home() {
    const first = trail.current.find((e) => e.page.kind === "portfolio");
    trail.current = [];
    restore.current = first ?? null;
    setDepth(0);
    setPage({ kind: "portfolio" });
  }
  useEffect(() => {
    if (still.current) {
      still.current = false;
      return;
    }
    const entry = restore.current;
    restore.current = null;
    if (entry) {
      window.scrollTo(0, entry.scroll);
      const target =
        entry.opener?.isConnected && entry.opener instanceof HTMLElement
          ? entry.opener
          : entry.nav
            ? document.querySelector<HTMLElement>(`[data-nav="${CSS.escape(entry.nav)}"]`)
            : null;
      (target ?? document.querySelector<HTMLElement>("[data-page-focus]"))?.focus({
        preventScroll: true,
      });
      return;
    }
    if (page.kind === "portfolio") return;
    window.scrollTo(0, 0);
    // A page may name what takes focus first, such as the request Now opened; else its heading.
    const first = document.querySelector<HTMLElement>("[data-initial-focus]");
    if (first) first.focus();
    else document.querySelector<HTMLElement>("[data-page-focus]")?.focus({ preventScroll: true });
  }, [page]);
  /** The page Back would return to. */
  const previous = () => trail.current.at(-1)?.page;
  return { page, go, replace, back, home, previous, canGoBack: depth > 0 };
}
export type Navigation = ReturnType<typeof useNavigation>;

/** True at the sidebar breakpoint, 1100 CSS pixels. */
export function useWide() {
  const query = "(min-width: 1100px)";
  const [wide, set] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const change = () => set(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return wide;
}

export type Crumb = { label: string; onClick?: () => void };
/** Back, then the path to the current page, which is the page heading. */
export function Crumbs({
  path,
  current,
  back,
  children,
}: {
  path: Crumb[];
  current: string;
  back?: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="crumbs">
      {back && (
        <button type="button" className="back" aria-label="Back" title="Back (Esc)" onClick={back}>
          <ArrowLeft size={17} />
        </button>
      )}
      <nav aria-label="Breadcrumb">
        <ol>
          {path.map((c) => (
            <li key={c.label}>
              {c.onClick ? (
                <button type="button" className="text-link" onClick={c.onClick}>
                  {c.label}
                </button>
              ) : (
                c.label
              )}
            </li>
          ))}
          <li aria-current="page">
            <h1 tabIndex={-1} data-page-focus>
              {current}
            </h1>
          </li>
        </ol>
      </nav>
      {children}
    </div>
  );
}

/** Projects grouped by status with key and open-work count (ADR 0031). */
export function Sidebar({
  projects,
  current,
  open,
  drawer,
  close,
}: {
  projects: Project[];
  current?: string;
  open: (p: Project) => void;
  drawer: boolean;
  close: () => void;
}) {
  const prefs = useContext(Config);
  const groups = useMemo(
    () =>
      sidebarGroups(
        projects,
        prefs.statuses.map((s) => s.id),
      ),
    [projects, prefs.statuses],
  );
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!drawer) return;
    ref.current?.querySelector<HTMLElement>("[aria-current=page], button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [drawer, close]);
  return (
    <>
      {drawer && (
        <button type="button" className="scrim" aria-label="Close projects" onClick={close} />
      )}
      <aside id="sidebar" className={drawer ? "sidebar drawer" : "sidebar"} ref={ref}>
        <nav aria-label="Projects by status">
          {groups.map((g, i) => (
            <details
              key={g.status}
              open={i === 0 || g.projects.some((x) => x.project.id === current)}
            >
              <summary>
                {display(prefs.statuses, g.status)} <span>{g.projects.length}</span>
              </summary>
              <ul>
                {g.projects.map(({ project, open: count }) => (
                  <li key={project.id}>
                    {/* biome-ignore lint/a11y/useSemanticElements: navigates in memory, with no URL */}
                    <button
                      type="button"
                      role="link"
                      aria-current={project.id === current ? "page" : undefined}
                      onClick={() => open(project)}
                    >
                      <span className="side-title">{project.title}</span>
                      {project.key && <small className="prefix">{project.key}</small>}
                      {count > 0 && (
                        <small className="open" title={`${count} open`}>
                          {count}
                        </small>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </nav>
      </aside>
    </>
  );
}

export function SidebarToggle({ shown, toggle }: { shown: boolean; toggle: () => void }) {
  return (
    <button
      type="button"
      className="soft sidebar-toggle"
      aria-label="Project list"
      aria-expanded={shown}
      aria-controls="sidebar"
      onClick={toggle}
    >
      <PanelLeft size={17} />
    </button>
  );
}

/** What waits on the owner and what is at work. Each count opens its page. */
export function Counts({
  waiting,
  working,
  open,
}: {
  waiting: number;
  working: number;
  open: () => void;
}) {
  return (
    <span className="counts">
      <button type="button" className={waiting ? "count wait" : "count"} onClick={open}>
        {waiting} waiting on you
      </button>
      <button type="button" className="count" onClick={open}>
        {working} at work
      </button>
    </span>
  );
}

export type PaletteCommand = { label: string; run: () => void };
/**
 * Ctrl+K palette over projects, items by key or title, and safe commands. A command does only
 * what its button does; delete, move, launch and grant actions are never offered here.
 */
export function Palette({
  projects,
  commands,
  close,
  openProject,
  openItem,
}: {
  projects: Project[];
  commands: PaletteCommand[];
  close: () => void;
  openProject: (p: Project) => void;
  openItem: (p: Project, item: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  useEffect(() => {
    ref.current?.setAttribute("closedby", "any");
    ref.current?.showModal();
  }, []);
  type Row = { id: string; label: string; hint: string; run: () => void };
  const rows = useMemo<Row[]>(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = paletteSearch(projects, query).map((h: PaletteHit, i) =>
      h.kind === "project"
        ? {
            id: `p${i}`,
            label: h.project.title,
            hint: h.project.key ? `Project · ${h.project.key}` : "Project",
            run: () => openProject(h.project),
          }
        : {
            id: `i${i}`,
            label: `${h.key} ${h.item.title}`,
            hint: h.project.title,
            run: () => openItem(h.project, h.item.id),
          },
    );
    const matching = commands
      .filter((c) => words.every((w) => c.label.toLowerCase().includes(w)))
      .map((c, i) => ({ id: `c${i}`, label: c.label, hint: "Command", run: c.run }));
    return [...hits, ...matching];
  }, [projects, commands, query, openProject, openItem]);
  const current = Math.min(active, rows.length - 1);
  function choose(row: Row | undefined) {
    if (!row) return;
    // Close now: the dialog's close event arrives later, after a quick Ctrl+K may reopen.
    close();
    ref.current?.close();
    row.run();
  }
  return (
    <dialog ref={ref} className="palette" aria-label="Command palette" onClose={close}>
      <label className="palette-input">
        <Command size={16} />
        <input
          role="combobox"
          aria-expanded={rows.length > 0}
          aria-controls={`${id}-list`}
          aria-activedescendant={rows[current] ? `${id}-${rows[current].id}` : undefined}
          aria-autocomplete="list"
          aria-label="Search projects, items and commands"
          placeholder="Search projects, items by key, or commands…"
          maxLength={240}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const step = e.key === "ArrowDown" ? 1 : -1;
              setActive((current + step + rows.length) % Math.max(rows.length, 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              choose(rows[current]);
            }
          }}
        />
      </label>
      <div className="palette-list" role="listbox" id={`${id}-list`} aria-label="Results">
        {rows.map((row, i) => (
          <button
            key={row.id}
            id={`${id}-${row.id}`}
            type="button"
            tabIndex={-1}
            role="option"
            aria-selected={i === current}
            onMouseMove={() => setActive(i)}
            onClick={() => choose(row)}
          >
            {row.hint === "Command" ? <Command size={14} /> : <FolderKanban size={14} />}
            <span>{row.label}</span>
            <small>{row.hint}</small>
          </button>
        ))}
        {!rows.length && <small className="empty-row">No matches</small>}
      </div>
    </dialog>
  );
}

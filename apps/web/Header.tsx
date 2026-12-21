import { Boxes, ChevronDown, Database, Settings as Gear, Search } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { OwnerRow } from "../../packages/core/attention";
import { agentsWorking, moving } from "../../packages/core/now";
import type { useActivity } from "./ClientAccess";
import type { useInbox } from "./Inbox";
import { useNeeds } from "./Now";
import type { Navigation } from "./Shell";

export type MoreItem = { label: string; run: () => void };

/**
 * The header for every page (B58): Now with what needs you, Projects, search,
 * agents at work, Settings and More. Amber marks only a count above zero that
 * waits on the owner; paused agents are a plain state. It wraps to two rows on
 * narrow screens.
 */
export function Header({
  projects,
  inbox,
  owner,
  now,
  activity,
  agents,
  nav,
  demo,
  search,
  settings,
  settingsRef,
  more,
}: {
  /** The catalog, once loaded; until then only the brand and badge show. */
  projects?: Project[];
  inbox: ReturnType<typeof useInbox>;
  owner: OwnerRow[];
  now: number;
  activity: ReturnType<typeof useActivity>;
  /** The desktop reports agent activity. */
  agents: boolean;
  nav: Navigation;
  demo: boolean;
  search: () => void;
  settings: () => void;
  settingsRef: React.RefObject<HTMLButtonElement | null>;
  more: MoreItem[];
}) {
  return (
    <header className="app-header">
      <div className="wrap">
        <span className="logo">
          <Boxes size={24} />
        </span>
        <span className="brand">Project Hub</span>
        {projects && (
          <>
            <Links
              projects={projects}
              inbox={inbox}
              owner={owner}
              now={now}
              activity={activity}
              agents={agents}
              nav={nav}
              search={search}
            />
            <button className="soft" type="button" ref={settingsRef} onClick={settings}>
              <Gear size={16} />
              <span className="header-label">Settings</span>
            </button>
            <More items={more} />
          </>
        )}
        <span className="badge">
          <Database size={14} />
          {demo ? "Demo workspace" : "Local workspace"}
        </span>
      </div>
    </header>
  );
}

/** Now with the needs-you count, Projects, search and, on the desktop, agents at work. */
function Links({
  projects,
  inbox,
  owner,
  now,
  activity,
  agents,
  nav,
  search,
}: {
  projects: Project[];
  inbox: ReturnType<typeof useInbox>;
  owner: OwnerRow[];
  now: number;
  activity: ReturnType<typeof useActivity>;
  agents: boolean;
  nav: Navigation;
  search: () => void;
}) {
  // The same rule and clock as Needs you on Now and each project's strip.
  const { needs, sessions } = useNeeds(projects, inbox, owner, now);
  const moves = useMemo(() => moving(projects, now), [projects, now]);
  const working = agentsWorking(moves, sessions, agents ? activity.state.events : []);
  const waiting = needs.length;
  const paused = !!activity.state.paused;
  return (
    <>
      <nav className="header-links" aria-label="Main">
        {/* biome-ignore lint/a11y/useSemanticElements: navigates in memory, with no URL */}
        <button
          type="button"
          role="link"
          aria-current={nav.page.kind === "now" ? "page" : undefined}
          aria-label={`Now, ${waiting} ${waiting === 1 ? "needs" : "need"} you`}
          onClick={() => nav.home()}
        >
          Now{" "}
          <span className="header-count" data-tone={waiting ? "wait" : undefined}>
            {waiting}
          </span>
        </button>
        {/* biome-ignore lint/a11y/useSemanticElements: navigates in memory, with no URL */}
        <button type="button" role="link" onClick={() => nav.home("projects")}>
          Projects
        </button>
      </nav>
      <button
        type="button"
        className="header-search"
        aria-label="Search"
        title="Search projects, items and commands (Ctrl K)"
        onClick={search}
      >
        <Search size={15} />
        <span>Search…</span>
        <kbd>Ctrl K</kbd>
      </button>
      {agents && (
        <button
          type="button"
          className="soft header-agents"
          title="What agents are moving, on Now"
          onClick={() => nav.home("moving")}
        >
          {activity.error
            ? "Agent status unavailable"
            : paused
              ? "Agents paused"
              : working
                ? `${working} ${working === 1 ? "agent" : "agents"} working`
                : "No agents working"}
        </button>
      )}
    </>
  );
}

/** Pages and tools that left the main row: the old portfolio, planning and the control room. */
function More({ items }: { items: MoreItem[] }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const id = useId();
  // While open: a click or focus outside closes it, and Escape closes it without going Back.
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setOpen(false);
      toggle.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", dismiss);
    };
  }, [open]);
  return (
    <div className="header-more" ref={box}>
      <button
        ref={toggle}
        type="button"
        className="soft"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        More <ChevronDown size={14} />
      </button>
      <ul id={id} className="header-menu" hidden={!open}>
        {items.map((item) => (
          <li key={item.label}>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                // Back from what this opens returns to More.
                toggle.current?.focus();
                item.run();
              }}
            >
              {item.label}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

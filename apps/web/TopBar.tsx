import { ChevronDown, Search, X } from "lucide-react";
import { useId, useRef } from "react";
import type { Project } from "../../packages/contracts";
import { type Choice, projectColor } from "../../packages/core/choice";
import type { ReportKind } from "../../packages/core/report";
import { usePopup } from "./usePopup";

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
export type IssueKind = "task" | ReportKind;
const kinds: { kind: IssueKind; label: string }[] = [
  { kind: "task", label: "Task" },
  { kind: "bug", label: "Bug" },
  { kind: "idea", label: "Idea" },
];

/** A project's color beside its name, which says the same in words. */
export function ProjectDot({ id }: { id: string }) {
  return (
    <span className="project-dot" style={{ background: projectColor(id) }} aria-hidden="true" />
  );
}

/**
 * Above every page (W21): which projects it is about, search, and a new issue. A page of one
 * project names it there instead, since the choice makes no difference to it.
 */
export function TopBar({
  projects,
  choice,
  choose,
  only,
  search,
  create,
  creates,
}: {
  projects: Project[];
  choice: Choice;
  /** The project the page is about alone, whatever is chosen. */
  only: Project | undefined;
  choose: (choice: Choice) => void;
  search: () => void;
  create: (kind: IssueKind) => void;
  /** The kinds that have somewhere to go: all but an idea need a project. */
  creates: readonly IssueKind[];
}) {
  return (
    <header className="topbar">
      {only ? (
        <p className="choice only" title={only.title}>
          <ProjectDot id={only.id} />
          <span>Only {only.title}</span>
        </p>
      ) : (
        <ProjectChoice projects={projects} choice={choice} choose={choose} />
      )}
      <button
        type="button"
        className="topbar-search"
        aria-label="Search"
        aria-keyshortcuts={mac ? "Meta+K" : "Control+K"}
        title="Search projects, issues, documents and commands"
        onClick={search}
      >
        <Search size={15} aria-hidden="true" />
        <span>Find an issue, such as PH-48</span>
        <kbd>{mac ? "⌘K" : "Ctrl K"}</kbd>
      </button>
      <NewIssue create={create} creates={creates} />
    </header>
  );
}

function ProjectChoice({
  projects,
  choice,
  choose,
}: {
  projects: Project[];
  choice: Choice;
  choose: (choice: Choice) => void;
}) {
  const { open, setOpen, box, toggle } = usePopup();
  const id = useId();
  const chips = useRef<HTMLUListElement>(null);
  const chosen = projects.filter((p) => choice.has(p.id));
  function change(project: string, on: boolean) {
    const next = new Set(choice);
    if (on) next.add(project);
    else next.delete(project);
    choose(next);
  }
  /** The chip that had the focus goes, so the next one takes it, or else the button. */
  function remove(project: string, at: number) {
    change(project, false);
    requestAnimationFrame(() => {
      const left = [...(chips.current?.querySelectorAll("button") ?? [])];
      (left[Math.min(at, left.length - 1)] ?? toggle.current)?.focus();
    });
  }
  return (
    <div className="choice">
      <div className="choice-box" ref={box}>
        <button
          ref={toggle}
          type="button"
          className="topbar-button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          {chosen.length ? "Projects" : "All projects"} <ChevronDown size={14} aria-hidden="true" />
        </button>
        <fieldset id={id} className="popup choice-list" hidden={!open}>
          <legend className="sr-only">Projects to show</legend>
          {projects.map((p) => (
            <label key={p.id}>
              <input
                type="checkbox"
                checked={choice.has(p.id)}
                onChange={(e) => change(p.id, e.target.checked)}
              />
              <ProjectDot id={p.id} />
              <span>{p.title}</span>
            </label>
          ))}
          <button
            type="button"
            disabled={!chosen.length}
            onClick={() => {
              choose(new Set());
              setOpen(false);
              toggle.current?.focus();
            }}
          >
            Show all projects
          </button>
        </fieldset>
      </div>
      {chosen.length > 0 && (
        <ul className="chosen-chips" aria-label="Chosen projects" ref={chips}>
          {chosen.map((p, i) => (
            <li key={p.id}>
              <ProjectDot id={p.id} />
              <span>{p.title}</span>
              <button
                type="button"
                aria-label={`Remove ${p.title}`}
                onClick={() => remove(p.id, i)}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function NewIssue({
  create,
  creates,
}: {
  create: (kind: IssueKind) => void;
  creates: readonly IssueKind[];
}) {
  const { open, setOpen, box, toggle, pick } = usePopup();
  const id = useId();
  return (
    <div className="new-issue" ref={box}>
      <button
        ref={toggle}
        type="button"
        className="topbar-main"
        aria-expanded={open}
        aria-controls={id}
        disabled={!creates.length}
        onClick={() => setOpen(!open)}
      >
        New issue
      </button>
      <ul id={id} className="popup" hidden={!open}>
        {kinds
          .filter(({ kind }) => creates.includes(kind))
          .map(({ kind, label }) => (
            <li key={kind}>
              <button
                type="button"
                aria-haspopup={kind === "task" ? undefined : "dialog"}
                onClick={() => pick(() => create(kind))}
              >
                {label}
              </button>
            </li>
          ))}
      </ul>
    </div>
  );
}

/** What a page leaves out because of the choice, with the way to all of it. */
export function LeftOutLine({ words, all }: { words: string; all: () => void }) {
  return (
    <p className="left-out">
      <span role="status">{words}.</span>{" "}
      <button type="button" className="text-link" onClick={all}>
        Show all projects
      </button>
    </p>
  );
}

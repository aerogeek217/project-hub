import { BookOpen, Lightbulb, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Action, PlanningEntry } from "../../packages/contracts/planning";
import type { Planned } from "../../packages/core/ideaPage";
import { definitions } from "../../packages/core/planning";
import { Ideas } from "./Ideas";
import { Library, type SavePlan } from "./Library";

export type Destination = { tab: "Ideas" | "Workflows"; id?: string };
export function Planning({
  start,
  entries,
  projects,
  plan,
  close,
  open,
  openItem,
  openTriage,
  add,
}: {
  start: Destination;
  entries: PlanningEntry[];
  projects: readonly Project[];
  /** Saves one of the owner's writes to the journal of ideas, and shows what it left. */
  plan: (action: Action) => Promise<Planned>;
  close: () => void;
  open: (id: string) => Promise<void>;
  openItem: (p: Project, item: string) => void;
  openTriage: (project?: string) => void;
  add: (project?: string) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState(start.tab);
  const [idea, selectIdea] = useState(start.tab === "Ideas" ? start.id : undefined);
  const [definition, selectDefinition] = useState(start.tab === "Workflows" ? start.id : undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  // The form for a new idea opens over this window, which then shows what it saved.
  useEffect(() => {
    if (start.tab === "Ideas" && start.id) selectIdea(start.id);
  }, [start]);
  const save: SavePlan = async (action) => {
    setBusy(true);
    try {
      const saved = await plan(action);
      setError(saved.ok ? "" : saved.text);
      return saved.ok ? saved.entry : undefined;
    } finally {
      setBusy(false);
    }
  };
  async function openProject(id: string) {
    try {
      await open(id);
    } catch {
      setError("Project unavailable. Reload the catalog to check the saved link.");
    }
  }
  return (
    <dialog
      className="wide studio work"
      aria-label="Planning"
      ref={ref}
      onClose={close}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
    >
      <div className="studio-head">
        <div className="row">
          <nav aria-label="Planning views">
            {(["Ideas", "Workflows"] as const).map((name) => (
              <button
                key={name}
                type="button"
                disabled={busy}
                aria-pressed={tab === name}
                onClick={() => {
                  setTab(name);
                  setError("");
                }}
              >
                {name === "Ideas" ? <Lightbulb size={17} /> : <BookOpen size={17} />}
                {name}
              </button>
            ))}
          </nav>
          <button
            className="soft"
            type="button"
            disabled={busy}
            aria-label="Close planning"
            onClick={close}
          >
            <X size={18} />
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
      </div>
      <fieldset className="workspace-body" disabled={busy}>
        {tab === "Ideas" ? (
          <Ideas
            entries={entries}
            projects={projects}
            selected={idea}
            select={(id) => {
              selectIdea(id);
              setError("");
            }}
            openProject={openProject}
            openItem={openItem}
            openTriage={openTriage}
            add={add}
            save={save}
          />
        ) : (
          <Library
            all={definitions(entries)}
            selected={definition}
            select={selectDefinition}
            save={save}
          />
        )}
      </fieldset>
    </dialog>
  );
}

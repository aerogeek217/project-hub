import { BookOpen, Lightbulb, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { PlanningEntry } from "../../packages/contracts/planning";
import { definitions } from "../../packages/core/planning";
import { storePlan } from "./catalog";
import { Ideas } from "./Ideas";
import { Library, type SavePlan } from "./Library";

export type Destination = { tab: "Ideas" | "Workflows"; id?: string };
export function Planning({
  start,
  entries,
  update,
  close,
  open,
}: {
  start: Destination;
  entries: PlanningEntry[];
  update: (entries: PlanningEntry[]) => void;
  close: () => void;
  open: (id: string) => Promise<void>;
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
  const save: SavePlan = async (action) => {
    setBusy(true);
    try {
      const result = await storePlan(entries, action);
      if (!result.ok) {
        setError(
          {
            invalid: "Check the required fields, citations and pinned versions.",
            conflict: "Planning history changed. Reload before saving again.",
            storage: "Unable to verify the save. Check storage and reload.",
            // Only an agent is refused this, never the window (B63).
            forbidden: result.why ?? "That isn't allowed.",
          }[result.reason],
        );
        return;
      }
      update([...entries, result.entry]);
      setError("");
      return result.entry;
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
      <div className="row studio-head">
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
      <fieldset className="workspace-body" disabled={busy}>
        {tab === "Ideas" ? (
          <Ideas
            entries={entries}
            selected={idea}
            select={selectIdea}
            open={openProject}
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

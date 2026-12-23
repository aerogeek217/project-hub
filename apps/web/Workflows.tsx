import { X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { Action, PlanningEntry } from "../../packages/contracts/planning";
import type { Planned } from "../../packages/core/ideaPage";
import { definitions } from "../../packages/core/planning";
import { Library, type SavePlan } from "./Library";

/** The written workflows and skills, over the page they were opened from. */
export function Workflows({
  start,
  entries,
  plan,
  close,
}: {
  /** The one to open first. */
  start: string | undefined;
  entries: PlanningEntry[];
  /** Saves one of the owner's writes to the journal, and shows what it left. */
  plan: (action: Action) => Promise<Planned>;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [selected, select] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    ref.current?.showModal();
  }, []);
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
  return (
    <dialog
      className="wide studio work"
      aria-labelledby={title}
      ref={ref}
      onClose={close}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
    >
      <div className="studio-head">
        <div className="row">
          <h2 id={title}>Workflows</h2>
          <button
            className="soft"
            type="button"
            disabled={busy}
            aria-label="Close workflows"
            onClick={close}
          >
            <X size={18} />
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
      </div>
      <fieldset className="workspace-body" disabled={busy}>
        <Library all={definitions(entries)} selected={selected} select={select} save={save} />
      </fieldset>
    </dialog>
  );
}

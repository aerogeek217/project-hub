import { useState } from "react";
import type { Project } from "../../packages/contracts";
import type { WorkInput } from "../../packages/contracts/work";
import { load, openedAt, submitWork } from "./catalog";
import { Knowledge } from "./Knowledge";
import { messages, refusedWith } from "./refusals";

/** Hub's own notes on a project's Docs, with what they send and what went wrong with it. */
export function Workspace({
  project,
  drawn,
  update,
  selected,
  requirement,
}: {
  project: Project;
  /** The project as the page draws it. */
  drawn: Project;
  update: (p: Project) => void;
  /** Issues has the work, so the notes are all there is here (B133). */
  initial: "Knowledge";
  /** The note to select (B66). */
  selected?: string;
  /** Opens the form for a requirement from this note, or one made from it (B62). */
  requirement?: (note: string, made?: string) => void;
}) {
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function send(action: WorkInput, opened?: number) {
    setBusy(true);
    const result = await submitWork(openedAt(project, opened), action);
    setBusy(false);
    if (!result.ok) {
      setError(refusedWith(action, result));
      return false;
    }
    update(result.project);
    setError("");
    return true;
  }
  return (
    <section className="work">
      {error && (
        <p role="alert">
          {error}{" "}
          <button
            type="button"
            className="text-link"
            onClick={async () => {
              try {
                const p = (await load()).find((p) => p.id === project.id);
                if (!p) throw Error();
                update(p);
                setReload((v) => v + 1);
                setError("");
              } catch {
                setError(messages.storage);
              }
            }}
          >
            Reload work
          </button>
        </p>
      )}
      <fieldset className="workspace-body" disabled={busy}>
        <Knowledge
          project={project}
          drawn={drawn}
          send={send}
          selected={selected}
          requirement={requirement}
          reloads={reload}
          seen={() => setError("")}
        />
      </fieldset>
    </section>
  );
}

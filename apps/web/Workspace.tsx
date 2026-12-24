import { useState } from "react";
import type { Project } from "../../packages/contracts";
import type { WorkInput } from "../../packages/contracts/work";
import type { DocField, DocFields } from "../../packages/core/onNewest";
import { Knowledge } from "./Knowledge";
import { useWrite } from "./useWrite";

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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const write = useWrite([project], update);
  async function send(action: WorkInput, opened: DocFields | undefined) {
    setBusy(true);
    const sent = await write(project, action, opened);
    setBusy(false);
    const clash = !sent.ok && sent.clash;
    setError(sent.ok || clash ? "" : sent.text);
    return sent.ok || (clash ? { names: clash as DocField[], project: sent.project } : false);
  }
  return (
    <section className="work">
      {error && <p role="alert">{error}</p>}
      <fieldset className="workspace-body" disabled={busy}>
        <Knowledge
          project={project}
          drawn={drawn}
          send={send}
          selected={selected}
          requirement={requirement}
        />
      </fieldset>
    </section>
  );
}

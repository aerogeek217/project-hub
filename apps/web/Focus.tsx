import { useState } from "react";
import type { Project } from "../../packages/contracts";
import type { WorkInput } from "../../packages/contracts/work";
import { useSend } from "./Requirements";

/**
 * Sends one change to a project, as it is by then (B141). `gone` is what `alert` says when the
 * project as it is has nothing to change any more. It also says why one was refused.
 */
export function useAct(project: Project, update: (p: Project) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sends = useSend(project, update);
  async function act(of: (p: Project) => WorkInput | undefined, gone = "") {
    if (!of(project)) return setError(gone);
    setBusy(true);
    const sent = await sends.send(
      (p) => {
        const action = of(p);
        return action && { action };
      },
      (p) => !!of(p),
    );
    setBusy(false);
    setError(sent.ok ? "" : of(sent.project) ? sent.text : gone);
  }
  const alert = error ? (
    <p role="alert" className="focus-alert">
      {error}
    </p>
  ) : null;
  return { act, busy, alert };
}
export type Act = ReturnType<typeof useAct>;

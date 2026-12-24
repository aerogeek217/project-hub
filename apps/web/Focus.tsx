import { useState } from "react";
import type { Project } from "../../packages/contracts";
import type { WorkInput } from "../../packages/contracts/work";
import { load, submitWork } from "./catalog";
import { messages } from "./refusals";

/** Sends one change to work. When it fails, `alert` says why and offers to reload. */
export function useAct(project: Project, update: (p: Project) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function act(action: WorkInput) {
    setBusy(true);
    const result = await submitWork(project, action);
    setBusy(false);
    if (!result.ok) {
      setError((action.type === "groom" && result.why) || messages[result.reason]);
      return false;
    }
    update(result.project);
    setError("");
    return true;
  }
  const alert = error ? (
    <p role="alert" className="focus-alert">
      {error}{" "}
      <button
        type="button"
        className="text-link"
        onClick={async () => {
          try {
            const p = (await load()).find((row) => row.id === project.id);
            if (!p) throw Error();
            update(p);
            setError("");
          } catch {
            setError(messages.storage);
          }
        }}
      >
        Reload
      </button>
    </p>
  ) : null;
  return { act, busy, alert, fail: setError };
}
export type Act = ReturnType<typeof useAct>;

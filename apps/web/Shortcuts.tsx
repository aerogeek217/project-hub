import { useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  type Shortcut,
  type ShortcutResult,
  shortcutResult,
} from "../../packages/contracts/shortcuts";
export function Shortcuts({ project }: { project: Project }) {
  const [items, set] = useState<ShortcutResult["items"]>([]);
  const [folder, choose] = useState("");
  const [busy, wait] = useState(false);
  const [message, show] = useState("");
  async function send(cmd: Shortcut) {
    wait(true);
    try {
      const result = shortcutResult.parse(await window.portfolio?.shortcut(cmd));
      if (result.status !== "unavailable") set(result.items);
      show(
        {
          ok: "",
          opened: "Application started.",
          cancelled: "Cancelled.",
          invalid: "Invalid request.",
          unavailable:
            "Unavailable. Check the folder or remove and add the application again after an update.",
        }[result.status],
      );
    } catch {
      show("Shortcuts require the Windows or macOS desktop app.");
    } finally {
      wait(false);
    }
  }
  return (
    <details
      className="locations launches"
      onToggle={(e) => {
        if (e.currentTarget.open) void send({ type: "list" });
      }}
    >
      <summary>Application shortcuts</summary>
      <p>
        Pick a trusted application: a program on Windows or an app on macOS. Each launch requires
        approval.
      </p>
      <fieldset className="workspace-body" disabled={busy}>
        <button type="button" onClick={() => send({ type: "add" })}>
          Add application
        </button>
        <form>
          <label>
            Folder to open
            <select value={folder} onChange={(e) => choose(e.target.value)}>
              <option value="">Start without a folder</option>
              {project.locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.path}
                </option>
              ))}
            </select>
          </label>
        </form>
        {items.map((i) => (
          <article key={i.id}>
            <p>{i.path}</p>
            <div className="actions">
              <button
                type="button"
                onClick={() =>
                  send({
                    type: "open",
                    id: i.id,
                    projectId: project.id,
                    revision: project.revision,
                    locationId: folder || undefined,
                  })
                }
              >
                Review launch
              </button>
              <button type="button" onClick={() => send({ type: "remove", id: i.id })}>
                Remove shortcut
              </button>
            </div>
          </article>
        ))}
      </fieldset>
      <p role="status">{message}</p>
    </details>
  );
}

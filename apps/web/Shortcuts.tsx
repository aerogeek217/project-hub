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
          opened: "The program has started.",
          cancelled: "Nothing was changed or started.",
          invalid: "Hub couldn't do that. Try again.",
          unavailable:
            "Hub can't start this program. Check that the folder is still there. If the program was updated, remove it here and add it again.",
        }[result.status],
      );
    } catch {
      show("Shortcuts only work in the desktop app, on Windows and macOS.");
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
      <summary>Program shortcuts</summary>
      <p>
        Add a program you trust, then open it from here. Hub asks you each time before it starts
        one.
      </p>
      <fieldset className="workspace-body" disabled={busy}>
        <button type="button" onClick={() => send({ type: "add" })}>
          Add a program
        </button>
        <form>
          <label>
            Folder it opens
            <select value={folder} onChange={(e) => choose(e.target.value)}>
              <option value="">No folder</option>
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
                Open…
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

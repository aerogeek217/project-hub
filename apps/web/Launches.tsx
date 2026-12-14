import { useState } from "react";
import type { Project } from "../../packages/contracts";
import type { LaunchAction, LaunchEvent } from "../../packages/contracts/launches";
import { launches } from "../../packages/core/launches";
import { changeLaunch, demo } from "./catalog";

export function describeLaunch(e: LaunchEvent) {
  if (e.action === "add")
    return `Added · ${e.origin} · ${e.data.launches.map((d) => d.name).join(", ")}`;
  if (e.action === "remove") return `Removed · ${e.name}`;
  return `${e.name} · ${e.exit === 0 ? "All files present" : e.exit === 1 ? "File missing or unavailable" : "Check failed"} · Exit ${e.exit}`;
}
const errors = {
  conflict: "Approval expired or project changed. Reopen the project and review again.",
  cancelled: "Cancelled. No process started.",
  invalid: "Check version 1, unique names, relative paths and file names. Maximum 64 checks.",
  unavailable: "Directory missing or changed. Review the linked location.",
  storage: "Unable to save the launch.",
  unrecorded: "The check may have run but its result could not be saved. Reload the project.",
};
export function Launches({ project, update }: { project: Project; update: (p: Project) => void }) {
  const [mode, setMode] = useState<"local" | "manifest">();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [source, setSource] = useState("");
  const target = { projectId: project.id, expectedRevision: project.revision };
  const entries = [...launches(project).values()];
  async function submit(action: LaunchAction) {
    setBusy(true);
    setMessage("");
    try {
      const result = await changeLaunch(action);
      if (!result.ok) return setMessage(errors[result.reason]);
      update(result.project);
      setMode(undefined);
      setSource("");
      const event = result.project.history.at(-1)?.launch;
      if (event) setMessage(describeLaunch(event));
    } catch {
      setMessage("Could not verify the result. Reload before retrying.");
    } finally {
      setBusy(false);
    }
  }
  if (!project.locations.length && !entries.length) return null;
  return (
    <section className="locations launches">
      <h3>Named launches</h3>
      <p>
        Check for required files in a linked directory.{" "}
        {demo ? "Demo previews only." : "Review each check before it runs."}
      </p>
      {entries.map((item) => {
        const root = project.locations.find((r) => r.id === item.locationId);
        return (
          <article key={item.name}>
            <b>{item.name}</b> · {item.origin}
            <p>
              {root?.path ?? "Detached location"}
              {item.cwd !== "." && ` / ${item.cwd}`}
            </p>
            <code>{JSON.stringify(item.argv)}</code>
            <div className="row">
              {!demo && (
                <button
                  type="button"
                  disabled={busy || !root}
                  onClick={() => submit({ ...target, action: "run", name: item.name })}
                >
                  Review and run
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => submit({ ...target, action: "remove", name: item.name })}
              >
                Remove launch
              </button>
            </div>
          </article>
        );
      })}
      {project.locations.length > 0 &&
        (mode ? (
          <form
            key={mode}
            onSubmit={(e) => {
              e.preventDefault();
              const fields = new FormData(e.currentTarget);
              const value = (key: string) => String(fields.get(key) ?? "").trim();
              void submit({
                ...target,
                action: "add",
                origin: mode,
                locationId: value("location"),
                source:
                  mode === "manifest"
                    ? source
                    : JSON.stringify({
                        schemaVersion: 1,
                        launches: [
                          {
                            adapter: "builtin.check-files",
                            name: value("name"),
                            cwd: value("cwd"),
                            argv: value("files")
                              .split("\n")
                              .map((x) => x.trim()),
                          },
                        ],
                      }),
              });
            }}
          >
            <label>
              Linked root
              <select name="location">
                {project.locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.path}
                  </option>
                ))}
              </select>
            </label>
            {mode === "local" ? (
              <>
                <label>
                  Launch name
                  <input name="name" maxLength={64} required placeholder="Check documentation" />
                </label>
                <label>
                  Working directory
                  <input name="cwd" defaultValue="." required />
                </label>
                <label>
                  File names, one per line
                  <textarea required name="files" placeholder="README.md" />
                </label>
              </>
            ) : (
              <>
                <label>
                  Open JSON manifest
                  <input
                    type="file"
                    accept=".json"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      setSource("");
                      try {
                        if (file.size > 32768) throw Error();
                        setSource(await file.text());
                        setMessage("");
                      } catch {
                        setMessage("Choose a readable JSON file up to 32 KiB.");
                      }
                    }}
                  />
                </label>
                <label>
                  Manifest JSON
                  <textarea
                    required
                    value={source}
                    maxLength={32768}
                    onChange={(e) => setSource(e.target.value)}
                    placeholder='{"schemaVersion":1,"launches":[…]}'
                  />
                </label>
              </>
            )}
            <footer>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setMode(undefined);
                  setMessage("");
                  setSource("");
                }}
              >
                Cancel
              </button>
              <button className="primary" disabled={busy} type="submit">
                {mode === "local" ? "Save launch" : "Import checks"}
              </button>
            </footer>
          </form>
        ) : (
          <div className="row">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMode("local");
                setMessage("");
              }}
            >
              Add launch
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMode("manifest");
                setMessage("");
              }}
            >
              Import manifest
            </button>
          </div>
        ))}
      <div role="status">{message}</div>
    </section>
  );
}

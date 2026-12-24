import { Folder, GitFork, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  type Availability,
  checks,
  type Location,
  type LocationAction,
} from "../../packages/contracts/locations";
import { changeLocation, demo } from "./catalog";
import { Help } from "./Help";
import { MoveDialog } from "./Moves";

const states: Record<Availability, string> = {
  available: "available",
  missing: "not found",
  offline: "its drive isn't connected",
  changed: "a different one is there now",
  inaccessible: "Hub can't open it",
  unsafe: "Hub can't use this path",
  "invalid-git": "not a Git repository any more",
};
const messages = {
  available: "",
  cancelled: "",
  missing: "Hub can't find that folder.",
  offline: "The drive isn't connected.",
  inaccessible: "Hub can't open that folder.",
  conflict: "This project has just changed, so nothing was saved. Try again.",
  duplicate: "This folder is linked already.",
  storage: "Nothing was saved. Check that there's enough free disk space, then try again.",
  limit: "A project can have up to 64 folders and repositories.",
  invalid: "Hub couldn't do that. Try again.",
  "invalid-git": "Choose the main folder of a Git repository, the one with its own .git folder.",
  unsafe:
    "Choose a folder on this computer. Hub can't use symbolic links, junctions or network shares.",
  changed: "The folder has changed since you chose it. Choose it again.",
};

const samples = [
  ["Design", "D", "folder"],
  ["Photos", "E", "folder"],
  ["Drawings", "D", "folder"],
  ["Firmware", "E", "git"],
  ["Controller", "D", "git"],
  ["Firmware copy", "D", "git"],
] as const;
type Props = { project: Project; update: (project: Project) => void };
export function Locations({ project, update }: Props) {
  const [statuses, setStatuses] = useState<Record<string, Availability>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [online, setOnline] = useState(true);
  const [pending, setPending] = useState<LocationAction>();
  const [moving, move] = useState<string>();
  const [choice, setChoice] = useState("");
  const target = { projectId: project.id, expectedRevision: project.revision };
  const old =
    pending && pending.action !== "attach"
      ? project.locations.find((r) => r.id === pending.locationId)
      : undefined;
  const kind = pending?.action === "attach" ? pending.kind : old?.kind;
  const sample = samples.find(([name]) => name === choice);
  const path = sample ? `${sample[1]}:\\Studio\\${sample[0]}` : "";
  // Any other change to the project says nothing of its folders, which stay as they were found.
  const linked = JSON.stringify(project.locations);
  useEffect(() => {
    if (demo || !project.locations.length) return;
    let active = true;
    let running = false;
    async function check() {
      if (running) return;
      running = true;
      try {
        const data = checks.parse(await window.portfolio?.checkLocations(project.id));
        if (active) setStatuses(data);
      } catch {
        if (active)
          setStatuses(Object.fromEntries(project.locations.map((r) => [r.id, "inaccessible"])));
      } finally {
        running = false;
      }
    }
    setStatuses({});
    void check();
    const timer = setInterval(check, 30000);
    window.addEventListener("focus", check);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [project.id, linked, refresh]);
  async function submit(action: LocationAction, location?: Location) {
    setError("");
    setBusy(true);
    try {
      const result = await changeLocation(action, location);
      if (result.ok) {
        update(result.project);
        setPending(undefined);
      } else setError(messages[result.reason]);
    } catch {
      setError("Hub couldn't confirm the change. Open the project again to see what's linked.");
    } finally {
      setBusy(false);
    }
  }
  function begin(action: LocationAction) {
    setError("");
    if (demo) {
      setPending(action);
      setChoice("");
    } else void submit(action);
  }
  function confirmSample() {
    if (!pending) return;
    if (pending.action === "detach") return void submit(pending);
    if (!sample || (!online && sample[1] === "E")) return;
    void submit(pending, {
      path,
      id: crypto.randomUUID(),
      platform: "win32",
      fileId: sample[0],
      device: sample[1],
      rootDevice: sample[1],
      kind: sample[2],
    });
  }
  function status(r: Location) {
    if (demo) return !online && r.device === "E" ? "offline" : "available";
    return statuses[r.id];
  }
  return (
    <div className="locations">
      {moving && (
        <MoveDialog
          project={project}
          locationId={moving}
          update={update}
          close={() => move(undefined)}
        />
      )}
      <div className="row">
        <h3>
          Folders and repositories{" "}
          <Help label="About folders and repositories">
            Link the folders and Git repositories this project lives in. Your files stay where they
            are, whether you link or unlink them.
          </Help>
        </h3>
        {!demo && project.locations.length > 0 && (
          <button
            type="button"
            aria-label="Check the folders again"
            onClick={() => setRefresh(refresh + 1)}
          >
            <RefreshCw size={16} />
          </button>
        )}
      </div>
      {project.locations.map((r) => {
        const Icon = r.kind === "git" ? GitFork : Folder;
        const state = status(r);
        return (
          <div className="location-row" key={r.id}>
            <Icon size={17} />
            <div>
              <bdi>{r.path}</bdi>
              <small>
                {r.kind === "git" ? "Git repository" : "Folder"},{" "}
                <span className={state === "available" ? "online" : "unavailable"}>
                  {state ? states[state] : "checking…"}
                </span>
              </small>
            </div>
            <div className="link-actions">
              {!demo && (
                <button type="button" disabled={busy || !!pending} onClick={() => move(r.id)}>
                  Move
                </button>
              )}
              <button
                type="button"
                disabled={busy || !!pending}
                onClick={() => begin({ ...target, action: "relink", locationId: r.id })}
              >
                Change link
              </button>
              <button
                type="button"
                disabled={busy || !!pending}
                onClick={() => begin({ ...target, action: "detach", locationId: r.id })}
              >
                Remove link
              </button>
            </div>
          </div>
        );
      })}
      {pending ? (
        <div className="sample-picker">
          <b>
            {pending.action === "detach"
              ? "Remove this link?"
              : pending.action === "relink"
                ? "Link a different folder"
                : "Link a sample folder"}
          </b>
          {old && <p>{old.path}</p>}
          {pending.action === "detach" ? (
            <p>Only the link goes. Your files stay where they are.</p>
          ) : (
            <>
              <label>
                Sample folder
                <select value={choice} onChange={(e) => setChoice(e.target.value)}>
                  <option value="">Choose a folder</option>
                  {samples
                    .filter((s) => s[2] === kind)
                    .map(([name, drive]) => (
                      <option key={name} disabled={!online && drive === "E"}>
                        {name}
                      </option>
                    ))}
                </select>
              </label>
              {sample && <p>{path}</p>}
              {old && sample && sample[0] !== old.fileId && (
                <p>This isn't the folder that was linked. Only go on if you know this one.</p>
              )}
            </>
          )}
          <footer>
            <button
              type="button"
              onClick={() => {
                setPending(undefined);
                setError("");
              }}
            >
              Cancel
            </button>
            <button
              className="primary"
              type="button"
              disabled={busy || (pending.action !== "detach" && !choice)}
              onClick={confirmSample}
            >
              {pending.action === "detach" ? "Remove link" : "Link this folder"}
            </button>
          </footer>
        </div>
      ) : (
        <>
          <div className="add-links">
            <button
              type="button"
              disabled={busy}
              onClick={() => begin({ ...target, action: "attach", kind: "folder" })}
            >
              <Folder size={15} />
              Add folder
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => begin({ ...target, action: "attach", kind: "git" })}
            >
              <GitFork size={15} />
              Add repository
            </button>
          </div>
          {demo && project.locations.some((r) => r.device === "E") && (
            <label className="drive">
              <input
                type="checkbox"
                checked={online}
                onChange={(e) => setOnline(e.target.checked)}
              />
              Demo drive E: connected
            </label>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

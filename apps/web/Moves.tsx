import { ArrowDown, FolderInput, HardDrive, Plus } from "lucide-react";
import { useContext, useEffect, useRef, useState } from "react";
import { type MoveResult, moveResult, type Project } from "../../packages/contracts";
import type { Listing, MoveCommand, MoveError, PlaceInfo } from "../../packages/contracts/moves";
import { display } from "../../packages/contracts/preferences";
import { Config } from "./Settings";
import { showDialog } from "./showDialog";
import "./moves.css";

const messages: Record<MoveError, string> = {
  cancelled: "Cancelled. No folder moved.",
  invalid: "Check the location name and selected statuses.",
  busy: "Another location change is in progress.",
  changed: "The project or location changed. Reload and check both paths.",
  duplicate: "Use a unique name and folder. You can save up to 64 locations.",
  storage: "Could not complete the operation. Check permissions and disk space.",
  unavailable: "A drive is offline or the folder identity changed. Check both locations.",
  overlap: "Another linked folder, watch or saved location overlaps this move. Resolve it first.",
  unsafe:
    "Choose an ordinary project folder without links, junctions, special files or nested mounts.",
  collision: "That folder name already exists at the destination. Nothing was overwritten.",
  space: "There is insufficient free space on the destination disk.",
  recovery: "Review an unfinished move in Settings → Project locations before moving more files.",
};
async function request(input: MoveCommand): Promise<MoveResult> {
  try {
    return moveResult.parse(await window.portfolio?.destinations(input));
  } catch {
    return { kind: "error", reason: "storage" };
  }
}
function capacity(place: PlaceInfo) {
  return place.free === null
    ? "Unavailable"
    : `${(place.free / 1000 ** 3).toLocaleString(undefined, { maximumFractionDigits: 1 })} GB free`;
}
function PlaceForm({
  place,
  run,
  close,
}: {
  place?: PlaceInfo;
  run: (cmd: MoveCommand) => Promise<void>;
  close: () => void;
}) {
  const prefs = useContext(Config);
  return (
    <form
      className="place-form"
      data-fields
      onSubmit={(e) => {
        e.preventDefault();
        const fields = new FormData(e.currentTarget);
        const values = {
          name: String(fields.get("name")),
          statuses: fields.getAll("status").map(String),
        };
        void run(
          place
            ? { action: "edit", id: place.location.id, ...values }
            : { action: "add", ...values },
        );
      }}
    >
      <label>
        Location name
        <input
          required
          name="name"
          maxLength={80}
          placeholder="Working SSD"
          defaultValue={place?.name}
        />
      </label>
      {place && <small>{place.location.path}</small>}
      <fieldset>
        <legend>Suggest this location when a project changes to</legend>
        <div className="place-options">
          {prefs.statuses.map((s) => (
            <label className="gate" key={s.id}>
              <input
                type="checkbox"
                name="status"
                value={s.id}
                defaultChecked={place?.statuses.includes(s.id)}
              />
              {s.name}
            </label>
          ))}
        </div>
      </fieldset>
      <small>Leave all statuses unchecked for manual moves only.</small>
      <footer>
        <button type="button" onClick={close}>
          Cancel
        </button>
        <button className="primary" type="submit">
          {place ? "Save location" : "Choose folder"}
        </button>
      </footer>
    </form>
  );
}

export function PlaceSettings() {
  const prefs = useContext(Config);
  const [data, set] = useState<Listing>();
  const [busy, wait] = useState(false);
  const [message, say] = useState("");
  const [edit, choose] = useState<string>();
  async function run(cmd: MoveCommand) {
    wait(true);
    say("");
    const result = await request(cmd);
    if (result.kind === "places") {
      set(result);
      choose(undefined);
    }
    if (result.kind === "error") say(messages[result.reason]);
    wait(false);
  }
  useEffect(() => {
    void run({ action: "list" });
  }, []);
  const notice = data?.notice;
  return (
    <fieldset disabled={busy} className="workspace-body reading places">
      <div className="row">
        <h3>Project locations</h3>
        <button className="soft" type="button" disabled={!!edit} onClick={() => choose("add")}>
          <Plus size={15} /> Add location
        </button>
      </div>
      <p>
        Choose parent folders for your projects. Several locations can share a status. Each move
        needs your confirmation.
      </p>
      {notice && (
        <article role="alert">
          <b>Check an unfinished move</b>
          <p>Original · {notice.source}</p>
          <p>Destination · {notice.destination}</p>
          <p>
            Compare both folders and check the project link. Relink to the complete folder if
            needed. Dismissing this notice leaves files untouched.
          </p>
          <button
            type="button"
            className="soft"
            onClick={() => void run({ action: "dismiss", id: notice.id })}
          >
            I checked both paths
          </button>
        </article>
      )}
      {message && <p role="alert">{message}</p>}
      {edit === "add" && (
        <article>
          <PlaceForm run={run} close={() => choose(undefined)} />
        </article>
      )}
      {data?.places.map((place) => (
        <article key={place.location.id}>
          {edit === place.location.id ? (
            <PlaceForm place={place} run={run} close={() => choose(undefined)} />
          ) : (
            <>
              <div className="row">
                <b>
                  <HardDrive size={17} /> {place.name}
                </b>
                <small>{capacity(place)}</small>
              </div>
              <p>{place.location.path}</p>
              <div className="place-options">
                {prefs.statuses
                  .filter((s) => place.statuses.includes(s.id))
                  .map((s) => (
                    <span key={s.id}>
                      <i style={{ background: s.color }} />
                      {s.name}
                    </span>
                  ))}
                {!prefs.statuses.some((s) => place.statuses.includes(s.id)) && (
                  <small>Manual moves only</small>
                )}
              </div>
              <footer>
                <button type="button" disabled={!!edit} onClick={() => choose(place.location.id)}>
                  Edit location
                </button>
                <button
                  type="button"
                  disabled={!!edit}
                  onClick={() => void run({ action: "remove", id: place.location.id })}
                >
                  Remove location
                </button>
              </footer>
            </>
          )}
        </article>
      ))}
      {data && (
        <p>
          <small>
            Use Move under a project’s linked locations to move it at any time. Removing a location
            here only forgets the destination.
          </small>
        </p>
      )}
    </fieldset>
  );
}
function pathFor(source: string, root: string) {
  const separator = root.startsWith("/") ? "/" : "\\";
  return (root.endsWith(separator) ? root : root + separator) + source.split(separator).at(-1);
}
function alreadyThere(path: string, place: PlaceInfo) {
  const root = place.location.path;
  const normalize = (s: string) => (place.location.platform === "win32" ? s.toLowerCase() : s);
  return normalize(path) === normalize(pathFor(path, root));
}
export function MoveDialog({
  project,
  locationId,
  update,
  close,
}: {
  project: Project;
  locationId?: string;
  update: (p: Project) => void;
  close: () => void;
}) {
  const prefs = useContext(Config);
  const ref = useRef<HTMLDialogElement>(null);
  const [data, set] = useState<Listing>();
  const [error, say] = useState("");
  const [busy, wait] = useState(false);
  const [sourceId, from] = useState(locationId ?? "");
  const [targetId, to] = useState("");
  const [done, complete] = useState("");
  const suggested = !locationId;
  const status = display(prefs.statuses, project.status);
  useEffect(() => {
    let active = true;
    void request({ action: "list" }).then((result) => {
      if (!active) return;
      if (result.kind === "places") {
        const places = result.places.filter(
          (place) => locationId || place.statuses.includes(project.status),
        );
        const first = project.locations.find((link) =>
          locationId
            ? link.id === locationId
            : !places.some((place) => alreadyThere(link.path, place)),
        );
        if (!locationId && (!places.length || !first)) return close();
        set({ ...result, places });
        from(first?.id ?? "");
      } else if (result.kind === "error") say(messages[result.reason]);
      showDialog(ref.current);
    });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!busy) return;
    // Before the browser hears it: pressed again and again, it would close this while the folder
    // moves. The button that was pressed is switched off, so the focus isn't in here any more.
    const stay = (e: KeyboardEvent) => e.key === "Escape" && e.preventDefault();
    document.addEventListener("keydown", stay, true);
    return () => document.removeEventListener("keydown", stay, true);
  }, [busy]);
  const source = project.locations.find((l) => l.id === sourceId);
  const options = data?.places.filter((p) => source && !alreadyThere(source.path, p)) ?? [];
  const target = targetId
    ? options.find((p) => p.location.id === targetId)
    : (options.find((p) => p.free !== null) ?? options[0]);
  const path = target && source ? pathFor(source.path, target.location.path) : "";
  async function move() {
    if (!target || !source) return;
    wait(true);
    say("");
    const result = await request({
      action: "move",
      projectId: project.id,
      locationId: source.id,
      expectedRevision: project.revision,
      id: target.location.id,
    });
    if (result.kind === "moved") {
      update(result.project);
      complete(path);
      if (result.cleanupPending)
        say(
          "The project link was updated. Check both folders in Settings → Project locations. Cleanup is incomplete.",
        );
    } else if (result.kind === "error") say(messages[result.reason]);
    wait(false);
  }
  return (
    <dialog
      ref={ref}
      className="move-dialog"
      aria-label="Move project folder"
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
      onClose={(e) => {
        e.stopPropagation();
        close();
      }}
    >
      <section>
        <small>
          {project.title} · {status}
        </small>
        <h2>
          {done
            ? "Project folder moved"
            : suggested
              ? "Move to a suggested location?"
              : "Move project folder"}
        </h2>
        {done ? (
          <p>{done}</p>
        ) : (
          <>
            {suggested && <p>Status saved. You can keep the folder where it is.</p>}
            {source && (
              <div className="move-route">
                <label>
                  From
                  <select
                    disabled={busy || !suggested || project.locations.length === 1}
                    value={source.id}
                    onChange={(e) => {
                      from(e.target.value);
                      to("");
                      say("");
                    }}
                  >
                    {project.locations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.path}
                      </option>
                    ))}
                  </select>
                </label>
                <ArrowDown size={16} />
                {target ? (
                  <>
                    <label>
                      Destination
                      <select
                        disabled={busy}
                        value={target.location.id}
                        onChange={(e) => {
                          to(e.target.value);
                          say("");
                        }}
                      >
                        {options.map((p) => (
                          <option
                            key={p.location.id}
                            value={p.location.id}
                            disabled={p.free === null}
                          >
                            {p.name} · {capacity(p)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <bdi>{path}</bdi>
                    <small>
                      {source.device === target.location.device
                        ? "Same disk · Rename folder"
                        : "Different disks · Copy, verify and remove original files"}
                    </small>
                  </>
                ) : (
                  <p>Set up another destination in Settings → Project locations.</p>
                )}
              </div>
            )}
            {data?.notice && <p role="alert">{messages.recovery}</p>}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        {busy && <p role="status">Checking and moving files… Keep both drives connected.</p>}
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            {done ? "Done" : suggested ? "Keep here" : "Cancel"}
          </button>
          {!done && target && (
            <button
              type="button"
              className="primary"
              disabled={busy || !!data?.notice || target.free === null}
              onClick={() => void move()}
            >
              <FolderInput size={16} /> Review move
            </button>
          )}
        </footer>
      </section>
    </dialog>
  );
}

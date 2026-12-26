import { FolderSearch, X } from "lucide-react";
import { useContext, useEffect, useRef, useState } from "react";
import type { DiscoveryResult, Project } from "../../packages/contracts";
import type {
  AIState,
  Candidate,
  Discovery,
  Provider,
  Report,
  Status,
} from "../../packages/contracts/discovery";
import { display } from "../../packages/contracts/preferences";
import { details } from "../../packages/core";
import { atTime } from "../../packages/core/dates";
import { cached, classify } from "../../packages/core/discovery";
import { setupWords } from "../../packages/core/githubKey";
import { repositoryNamed } from "../../packages/core/pulls";
import { Artwork, type DraftCover, prepareCover } from "./Artwork";
import { type Assignment, Attributes, Collection, metadata } from "./Collection";
import { demo, discover } from "./catalog";
import { useKept } from "./DiscussionForm";
import { useFold } from "./Fold";
import { PullSettings, useGitHub } from "./PullSettings";
import { Config } from "./Settings";
import { SureDialog } from "./SureDialog";
import { saveFields } from "./saveFields";
import { holdsUnsaved, showDialog } from "./showDialog";

const messages = {
  disabled: "Switch this on first, in Settings under AI providers.",
  quota: "You've reached the limit for today. The next day starts at midnight UTC.",
  provider:
    "The AI provider refused this. Check your key, whether it can use this model, and your balance there.",
  credential: "Copy the API key or a fine-grained GitHub token first, then try again.",
  cancelled: "Nothing was changed.",
  denied: "GitHub won't show this repository. Only public ones work here.",
  limited: "Hub has asked GitHub too often. Try again later.",
  offline: "Hub can't reach GitHub. Check your connection, then try again.",
  unsafe: "Hub couldn't check or save this. Check the folder or file, then open this page again.",
  changed: "This has changed in the meantime. Scan the folder again, or open the project again.",
  invalid: "Hub can't use this. Check what you entered.",
};
/** How a folder with Git stands. */
const stateWords: Record<Status["state"], string> = {
  Clean: "with no changes",
  Changes: "with changes that aren't committed",
  Unknown: "but Hub can't tell whether anything changed",
};
/** Whether it has what GitHub has, before "when Hub looked". */
const resultWords = {
  "Up to date": "The same as on GitHub",
  "Out of sync": "Not the same as on GitHub",
  Unavailable: "GitHub didn't show this branch",
} as const;
function failure(result: DiscoveryResult) {
  return result.kind === "error"
    ? messages[result.reason]
    : "That didn't work, and Hub can't tell why. Try again.";
}
export function DiscoveryView({
  close,
  add,
  watched,
}: {
  watched?: string;
  close: () => void;
  add: (p: Project) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const initialWatch = useRef(watched);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [report, setReport] = useState<Report>();
  const [watchMode, setWatchMode] = useState(false);
  function imported(ids: Set<string>) {
    if (!report) return;
    setReport({
      ...report,
      items: report.items.filter((i) => !ids.has(i.location.id)),
      directories: report.directories?.map((d) =>
        ids.has(d.location.id) ? { ...d, linked: true, state: "Linked" } : d,
      ),
    });
  }
  async function adjust(cmd: Discovery) {
    setBusy(true);
    try {
      const result = await discover(cmd);
      if (result.kind !== "scan") {
        setMessage(failure(result));
        return;
      }
      setReport(result.report);
      setSelected(undefined);
      setMessage(
        cmd.action === "arrange"
          ? ""
          : cmd.action === "resetBoundaries"
            ? "The corrections are cleared."
            : cmd.action === "boundary" && cmd.remember
              ? cmd.role === "Auto"
                ? "The correction is cleared."
                : "Hub will remember this correction on this computer."
              : "The list is updated. Nothing is added until you say so.",
      );
      return result.report;
    } finally {
      setBusy(false);
    }
  }
  const [selected, setSelected] = useState<Candidate>();
  useEffect(() => {
    showDialog(ref.current);
    if (initialWatch.current) void scan("watched");
    return () => {
      void discover({ action: "discard" });
    };
  }, []);

  const [asks, ask] = useState("");
  /** Closes it, and asks first while projects are selected or filled in and not added yet (B168). */
  function leave() {
    if (!holdsUnsaved(ref.current)) close();
    else if (ref.current?.querySelector("[data-unsaved=ticked]"))
      ask("The projects you selected aren't added yet. Discard changes?");
    else ask("The project you changed isn't added yet. Discard changes?");
  }
  async function scan(action: "scan" | "watched" = "scan") {
    setBusy(true);
    setSelected(undefined);
    setWatchMode(action !== "scan");
    setReport(undefined);
    setMessage("");
    const result = await discover(
      action === "watched" ? { action, id: initialWatch.current } : { action },
    );
    if (result.kind === "scan") setReport(result.report);
    else if (result.kind === "watch")
      setMessage(
        result.path ? "Hub can't open the watched folder." : "Choose a folder to watch first.",
      );
    else setMessage(failure(result));
    setBusy(false);
  }
  return (
    <dialog
      className="wide work studio discovery"
      ref={ref}
      aria-label="Import projects"
      onClose={(e) => e.target === e.currentTarget && close()}
      onCancel={(e) => {
        if (e.target !== e.currentTarget || (!busy && !holdsUnsaved(ref.current))) return;
        e.preventDefault();
        if (!busy) leave();
      }}
      onKeyDown={(e) => {
        // The browser closes a dialog for good when Escape is pressed again, whatever it was told.
        if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing || asks) return;
        if (!busy && !holdsUnsaved(ref.current)) return;
        e.preventDefault();
        if (!busy) leave();
      }}
    >
      <div className="row studio-head">
        <h2>Import projects</h2>
        <button type="button" disabled={busy} className="soft" aria-label="Close" onClick={leave}>
          <X size={18} />
        </button>
      </div>
      <fieldset className="workspace-body" disabled={busy}>
        <div className="row scan-source">
          <small title={report?.directories?.[0]?.location.path}>
            {report?.directories?.[0]?.location.path ??
              (demo
                ? "These folders are made up. Hub doesn't look at your own files here."
                : "Choose a folder you trust on this computer. Hub reads the names of what's in it, up to ten levels deep, and follows no links.")}
            {report?.skipped
              ? `. Hub skipped ${report.skipped} ${report.skipped === 1 ? "thing" : "things"} in it, such as links and folders that are in Hub already.`
              : ""}
          </small>
          <div className="actions">
            <button className="soft" type="button" onClick={() => scan()}>
              <FolderSearch size={15} /> {demo ? "Scan sample folders" : "Choose a folder"}
            </button>
            {watched && (
              <button type="button" onClick={() => scan("watched")}>
                Rescan
              </button>
            )}
          </div>
        </div>
        <div className="scan-message" role="status">
          {busy ? "Working…" : message}
        </div>
        {report ? (
          <>
            {report.limited && (
              <p className="warning">
                This folder has more in it than Hub can scan at once. Add the projects you want from
                here, then choose a smaller folder.
              </p>
            )}
            <Collection
              rows={report.directories ?? []}
              watched={watchMode}
              update={adjust}
              items={report.items}
              focus={selected}
              select={setSelected}
              failure={failure}
              imported={(ids, projects) => {
                projects.forEach(add);
                imported(ids);
              }}
              ai={(run) => <ProviderChoice run={run} label="Categorize selection" />}
              busy={setBusy}
              message={setMessage}
              review={(values, assign, checked, done) =>
                selected ? (
                  <Review
                    checked={checked}
                    values={values}
                    assign={assign}
                    key={selected.location.id}
                    item={selected}
                    busy={setBusy}
                    message={setMessage}
                    add={(p) => {
                      done();
                      add(p);
                      imported(new Set([selected.location.id]));
                      setSelected(undefined);
                      setMessage(`${p.title} is in Hub now. Its files stay where they are.`);
                    }}
                  />
                ) : (
                  <p>
                    {report.items.length
                      ? "Choose a project to see its folder and the pictures in it."
                      : "There's nothing left to add. Folders that are in Hub already aren't listed."}
                  </p>
                )
              }
            />
          </>
        ) : (
          <div className="blank">
            <h2>Bring your projects into Hub</h2>
            <p>
              Hub looks for folders that seem to be projects, and you choose which ones to add. It
              never runs or changes anything in them.
            </p>
          </div>
        )}
      </fieldset>
      {asks && (
        <SureDialog
          text={asks}
          yes="Discard changes"
          no="Go back"
          answer={(sure) => {
            ask("");
            if (sure) close();
          }}
        />
      )}
    </dialog>
  );
}
function Review({
  checked,
  values,
  assign,
  item,
  busy,
  message,
  add,
}: {
  checked: boolean;
  values: Assignment;
  assign: (v: Assignment) => void;
  item: Candidate;
  busy: (value: boolean) => void;
  message: (text: string) => void;
  add: (p: Project) => void;
}) {
  const [title, setTitle] = useState(item.title);
  const prefs = useContext(Config);

  const [suggestion, suggest] = useState("");
  const [cover, setCover] = useState<DraftCover>();
  async function preview(image: Candidate["images"][number]) {
    busy(true);
    message("");
    try {
      const result = await discover({
        action: "image",
        candidateId: item.location.id,
        imageId: image.id,
        approveRender: image.kind === "Render",
      });
      if (result.kind !== "image") return message(failure(result));
      setCover(await prepareCover(new File([new Uint8Array(result.bytes)], image.name)));
    } catch {
      message(
        "Hub can't use this picture. It may be damaged or too large. The cover stays as it was.",
      );
    } finally {
      busy(false);
    }
  }
  return (
    <form
      className="single-import"
      data-unsaved={title !== item.title || undefined}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!checked) return;
        busy(true);
        const result = await discover({
          action: "import",
          candidateId: item.location.id,
          selection: { title, ...metadata(prefs, values), cover },
        });
        if (result.kind === "project") add(result.project);
        else message(failure(result));
        busy(false);
      }}
    >
      <div>
        <small>{item.location.kind === "git" ? "Git repository" : "Folder"}</small>
        <p>{item.location.path}</p>
      </div>
      <label>
        Project title
        <input required maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <Attributes single values={values} change={(patch) => assign({ ...values, ...patch })} />
      <div className="actions">
        <button
          type="button"
          onClick={() => suggest(display(prefs.categories, classify(item.signals)))}
        >
          Suggest category
        </button>
        {suggestion && (
          <button type="button" onClick={() => assign({ ...values, categories: suggestion })}>
            Use {suggestion}
          </button>
        )}
      </div>
      <small>
        Hub works this out on your computer, only from what it found: {item.signals.join(", ")}.
      </small>
      <h3>Cover</h3>
      {cover && (
        <>
          <Artwork draft={cover} title={title} />
          <button type="button" className="soft" onClick={() => setCover(undefined)}>
            Remove preview
          </button>
        </>
      )}
      <div className="actions">
        {item.images.map((i) => (
          <button type="button" key={i.id} onClick={() => preview(i)}>
            {i.kind === "Render" ? "Show the rendering" : "Show"} {i.name}
          </button>
        ))}
      </div>
      <small>
        {item.images.length
          ? "These pictures are in the folder. Show one to use it as the cover."
          : "Hub found no pictures it can use in the folder."}{" "}
        You can change the cover later under Edit project.
      </small>
      <footer>
        <button className="primary" type="submit" disabled={!checked}>
          Add this project
        </button>
      </footer>
    </form>
  );
}
export function Repository({
  project,
  opened,
  update: changed,
}: {
  project: Project;
  /** Come here for this: `key` for private repositories and their keys (B67). */
  opened?: "open" | "key";
  update: (p: Project) => void;
}) {
  const saved = cached(project);
  /** What the owner has typed since the last answer. It is still there after another page. */
  const [typed, setTyped] = useKept<string | undefined>(`repository:${project.id}`, undefined);
  const [fold, unfold] = useFold("Git and GitHub", opened !== undefined);
  useEffect(() => {
    if (opened) unfold(true);
  }, [opened]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [states, setStates] = useState<Record<string, Status>>({});
  const target = { revision: project.revision, projectId: project.id };
  function update(p: Project) {
    setTyped(undefined);
    changed(p);
  }
  const github = useGitHub(project, update);
  // A private repository is read with its key and never in the field for public ones.
  const hidden = saved && github?.result?.key ? saved.repo : undefined;
  const shown = typed ?? (hidden ? "" : (saved?.repo ?? ""));
  /** Hub never reads a private repository without its key, so say where that is done. */
  const why = (result: DiscoveryResult) =>
    github && result.kind === "error" && result.reason === "denied"
      ? "GitHub won't show this repository. If it's private, add a key under Pull requests below."
      : failure(result);
  async function request(cmd: Discovery) {
    setBusy(true);
    setError("");
    const result = await discover(cmd);
    if (result.kind === "project") update(result.project);
    else if (result.kind === "status" && (cmd.action === "status" || cmd.action === "compare"))
      setStates({ ...states, [cmd.locationId]: result.status });
    else setError(why(result));
    setBusy(false);
  }
  async function refreshPrivate(name: string) {
    setBusy(true);
    setError("");
    const now = await github?.link(name);
    setError(
      now ? (now.stopped ? setupWords(now.stopped) : "") : "Hub couldn't finish that. Try again.",
    );
    setBusy(false);
  }
  const unlink = saved && (
    <button
      type="button"
      aria-label={`Unlink ${saved.repo}`}
      onClick={() => request({ ...target, action: "unlink" })}
    >
      Unlink
    </button>
  );
  return (
    <details className="locations launches" {...fold}>
      <summary data-initial-focus={opened === "open" || undefined}>Git and GitHub</summary>
      <fieldset disabled={busy} className="workspace-body">
        {demo && <p>These results are simulated. Nothing goes over the network.</p>}
        {project.locations
          .filter((l) => l.kind === "git")
          .map((l) => {
            const state = states[l.id];
            return (
              <div key={l.id}>
                <p>{l.path}</p>
                <button
                  type="button"
                  onClick={() => request({ ...target, action: "status", locationId: l.id })}
                >
                  Check for changes
                </button>
                {state && (
                  <p>
                    {state.branch}, {stateWords[state.state]}
                    <br />
                    {state.tracking
                      ? `It follows ${[state.tracking.name, state.tracking.repo, state.tracking.branch].filter(Boolean).join(" ")}.`
                      : "Hub doesn't know which branch it follows."}
                    {state.tracking?.repo && state.tracking.branch && state.tracking.tip && (
                      <span>
                        <button
                          type="button"
                          onClick={() =>
                            request({ ...target, action: "compare", locationId: l.id })
                          }
                        >
                          Compare with GitHub
                        </button>
                        {!demo && (
                          <button
                            type="button"
                            onClick={() =>
                              request({
                                ...target,
                                action: "compare",
                                token: true,
                                locationId: l.id,
                              })
                            }
                          >
                            Compare using token
                          </button>
                        )}
                      </span>
                    )}
                    {state.tracking?.result && (
                      <b>
                        {" "}
                        {resultWords[state.tracking.result]}
                        {state.tracking.at && ` when Hub looked ${atTime(state.tracking.at)}`}.
                      </b>
                    )}
                  </p>
                )}
              </div>
            );
          })}
        <p>Files that the project tells Git to ignore don't count as changes here.</p>
        {saved && (
          <article>
            <b>{saved.repo}</b>
            <p>
              Default branch: {saved.branch}
              <br />
              {saved.stars} {saved.stars === 1 ? "star" : "stars"}, {saved.issues} open{" "}
              {saved.issues === 1 ? "issue or pull request" : "issues and pull requests"}
            </p>
            <small>
              {hidden && "Private. "}Hub read this from GitHub {atTime(saved.at)}.
            </small>
            {hidden && (
              <div className="actions">
                <button
                  type="button"
                  aria-label={`Refresh ${hidden}`}
                  onClick={() => void refreshPrivate(hidden)}
                >
                  Refresh
                </button>
                {unlink}
              </div>
            )}
          </article>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const repo = repositoryNamed(shown);
            if (!repo) return setError("Enter a public repository as owner/name.");
            void request({ ...target, action: "sync", repo });
          }}
        >
          <label>
            Public GitHub repository
            <input
              required
              placeholder="owner/name"
              maxLength={300}
              value={shown}
              onChange={(e) => setTyped(e.target.value)}
            />
          </label>
          <small>Only the repository name is sent to GitHub, and you confirm it each time.</small>
          <div className="actions">
            <button
              type="submit"
              aria-label={saved?.repo === shown ? `Refresh ${saved.repo}` : undefined}
            >
              {saved?.repo === shown ? "Refresh" : "Link this repository"}
            </button>
            {!hidden && unlink}
          </div>
        </form>
        <p role="status">{busy ? "Checking…" : error}</p>
      </fieldset>
      {github && (
        <PullSettings
          github={github}
          start={opened === "key"}
          linkPublic={async (name) => {
            const result = await discover({ ...target, action: "sync", repo: name });
            if (result.kind !== "project") return why(result);
            update(result.project);
            return undefined;
          }}
        />
      )}
    </details>
  );
}

function ProviderChoice({
  run,
  label,
}: {
  run: (provider: Provider, feature?: "categories" | "tags") => Promise<void>;
  label: string;
}) {
  const [provider, select] = useState<Provider>("OpenAI");
  const [info, set] = useState<AIState>();
  useEffect(() => {
    void discover({ action: "ai" }).then((value) => {
      if (value.kind === "ai") {
        set(value);
        select(value.settings.preferred);
      }
    });
  }, []);
  if (
    !info?.settings.enabled ||
    !(label === "Preview cover"
      ? info.settings.covers
      : info.settings.categories || info.settings.tags)
  )
    return null;
  return (
    <details>
      <summary>{label} with AI</summary>
      <p>
        This uses {info.settings[provider].model}{" "}
        {info.stored[provider]
          ? "with your saved key."
          : "with a key you copy first. Hub clears a key it knows from the clipboard, but the clipboard's history may keep a copy."}{" "}
        Hub shows you what it sends before it sends anything. {provider} may charge you for it.
      </p>
      <select
        aria-label="Provider"
        value={provider}
        onChange={(e) => select(e.target.value === "Claude" ? "Claude" : "OpenAI")}
      >
        <option>OpenAI</option>
        <option>Claude</option>
      </select>
      <div className="actions">
        {label === "Preview cover" ? (
          <button type="button" onClick={() => run(provider)}>
            {label}
          </button>
        ) : (
          <>
            {info.settings.categories && (
              <button type="button" onClick={() => run(provider, "categories")}>
                Suggest categories
              </button>
            )}
            {info.settings.tags && (
              <button type="button" onClick={() => run(provider, "tags")}>
                Suggest tags
              </button>
            )}
          </>
        )}
      </div>
    </details>
  );
}

export function CoverDesigner({
  project,
  update,
}: {
  project: Project;
  update: (p: Project) => void;
}) {
  const [draft, set] = useState<DraftCover>();
  const [busy, start] = useState(false);
  const [message, say] = useState("");
  return (
    <details className="locations launches">
      <summary>Design a cover</summary>
      <fieldset className="workspace-body" disabled={busy}>
        <p>
          An AI model suggests colors and a pattern from the project's title, and Hub draws the
          cover. Nothing but the title is sent.
        </p>
        <ProviderChoice
          label="Preview cover"
          run={async (provider) => {
            start(true);
            say("");
            try {
              const result = await discover({
                action: "design",
                provider,
                projectId: project.id,
                revision: project.revision,
              });
              if (result.kind !== "design") return say(failure(result));
              const { tone, shape } = result.design;
              const canvas = document.createElement("canvas");
              canvas.width = 960;
              canvas.height = 480;
              const ctx = canvas.getContext("2d");
              if (!ctx) throw Error();
              ctx.fillStyle = { marine: "#132853", forest: "#123e35", sunset: "#672639" }[tone];
              ctx.fillRect(0, 0, 960, 480);
              ctx.translate(480, 240);
              ctx.strokeStyle = { marine: "#82dcfb", forest: "#8fdfb7", sunset: "#ffc184" }[tone];
              ctx.lineWidth = 3;
              for (let i = 0; i < 16; i++) {
                ctx.beginPath();
                if (shape === "wave") {
                  ctx.moveTo(-480, i * 16 - 120);
                  ctx.bezierCurveTo(-150, -490 + i * 22, 120, 500 - i * 19, 480, i * 16 - 120);
                } else {
                  ctx.rotate(Math.PI / 16);
                  if (shape === "grid") ctx.rect(-170, -170, 340, 340);
                  else ctx.ellipse(0, 0, 215, 72, 0, 0, Math.PI * 2);
                }
                ctx.stroke();
              }
              const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
              if (!blob) throw Error();
              set(await prepareCover(new File([blob], "pattern.png")));
            } catch {
              say("Hub couldn't draw a cover. Try again.");
            } finally {
              start(false);
            }
          }}
        />
        {draft && (
          <>
            <Artwork title={project.title} draft={draft} />
            <button
              type="button"
              onClick={async () => {
                start(true);
                try {
                  const { digest: cover, jpeg } = draft;
                  const result = await saveFields(details(project), project, { cover }, jpeg);
                  if (!result.ok) throw Error();
                  update(result.project);
                  set(undefined);
                  say("The cover is saved.");
                } catch {
                  say("Hub couldn't save the cover. Try again.");
                } finally {
                  start(false);
                }
              }}
            >
              Use this cover
            </button>
            <button type="button" onClick={() => set(undefined)}>
              Discard
            </button>
          </>
        )}
        <p role="status">{busy ? "Working…" : message}</p>
      </fieldset>
    </details>
  );
}

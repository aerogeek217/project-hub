import { FolderSearch, X } from "lucide-react";
import { useContext, useEffect, useRef, useState } from "react";
import type { DiscoveryResult, Project } from "../../packages/contracts";
import { change } from "../../packages/contracts";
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
import { cached, classify } from "../../packages/core/discovery";
import { setupWords } from "../../packages/core/githubKey";
import { repositoryNamed } from "../../packages/core/pulls";
import { Artwork, type DraftCover, prepareCover } from "./Artwork";
import { type Assignment, Attributes, Collection, metadata } from "./Collection";
import { demo, discover, submit } from "./catalog";
import { PullSettings, useGitHub } from "./PullSettings";
import { Config } from "./Settings";

const messages = {
  disabled: "Enable this feature in Settings → AI providers.",
  quota: "Daily limit reached. Try again tomorrow (UTC).",
  provider: "Provider rejected the request. Check the key, model access and balance.",
  credential: "Copy a matching API key or a fine-grained GitHub token first.",
  cancelled: "Cancelled. Nothing changed.",
  denied: "Access denied or repository unavailable. Only public repositories are supported.",
  limited: "GitHub rate limit reached. Try again later.",
  offline: "GitHub unavailable. Check your connection and try again.",
  unsafe: "Unable to verify or save the selection. Check the source and reload.",
  changed: "The selection expired or changed. Reload or scan again.",
  invalid: "Check the supplied values.",
};
function failure(result: DiscoveryResult) {
  return result.kind === "error" ? messages[result.reason] : "Unexpected response.";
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
            ? "Root decisions reset."
            : cmd.action === "boundary" && cmd.remember
              ? cmd.role === "Auto"
                ? "Folder reset."
                : "Decision saved on this device."
              : "Review updated. Import still requires approval.",
      );
      return result.report;
    } finally {
      setBusy(false);
    }
  }
  const [selected, setSelected] = useState<Candidate>();
  useEffect(() => {
    ref.current?.showModal();
    if (initialWatch.current) void scan("watched");
    return () => {
      void discover({ action: "discard" });
    };
  }, []);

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
      setMessage(result.path ? "Watched folder unavailable." : "Choose a folder to watch first.");
    else setMessage(failure(result));
    setBusy(false);
  }
  return (
    <dialog
      className="wide work studio discovery"
      ref={ref}
      aria-label="Project discovery"
      onClose={close}
      onCancel={(e) => {
        if (busy) e.preventDefault();
      }}
    >
      <div className="row studio-head">
        <h2>Project discovery</h2>
        <button
          type="button"
          disabled={busy}
          className="soft"
          aria-label="Close discovery"
          onClick={close}
        >
          <X size={18} />
        </button>
      </div>
      <fieldset className="workspace-body" disabled={busy}>
        <div className="row scan-source">
          <small title={report?.directories?.[0]?.location.path}>
            {report?.directories?.[0]?.location.path ??
              (demo
                ? "Synthetic folders only. Your files stay private."
                : "Choose a trusted local folder. Scans names up to ten levels deep and skips links.")}
            {report?.skipped ? ` · ${report.skipped} skipped during scan` : ""}
          </small>
          <div className="actions">
            <button className="soft" type="button" onClick={() => scan()}>
              <FolderSearch size={15} /> {demo ? "Scan sample folders" : "Choose folder to scan"}
            </button>
            {watched && (
              <button type="button" onClick={() => scan("watched")}>
                Rescan watched folder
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
                Scan limit reached. Review checked projects, then rescan or choose a smaller branch.
              </p>
            )}
            <Collection
              rows={report.directories ?? []}
              watched={watchMode}
              update={adjust}
              items={report.items}
              focus={selected}
              select={setSelected}
              imported={(ids, projects) => {
                projects.forEach(add);
                imported(ids);
              }}
              ai={(run) => <ProviderChoice run={run} label="Organize selection" />}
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
                      setMessage(`Imported ${p.title}. The original files stay in place.`);
                    }}
                  />
                ) : (
                  <p>
                    {report.items.length
                      ? "Select a match to review the folder and cover options."
                      : "No remaining matches. Already linked folders are excluded."}
                  </p>
                )
              }
            />
          </>
        ) : (
          <div className="blank">
            <h2>Find projects to bring into your portfolio</h2>
            <p>
              Review each match before creating a project. Scanning never runs scripts or changes
              source files.
            </p>
          </div>
        )}
      </fieldset>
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
      message("Invalid or oversized image. The current cover is unchanged.");
    } finally {
      busy(false);
    }
  }
  return (
    <form
      className="single-import"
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
        <small>{item.location.kind === "git" ? "Git working tree" : "Folder"}</small>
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
          Suggest category offline
        </button>
        {suggestion && (
          <button type="button" onClick={() => assign({ ...values, categories: suggestion })}>
            Use {suggestion}
          </button>
        )}
      </div>
      <small>
        Local classifier uses only {item.signals.join(", ")} markers. Suggestions are optional.
      </small>
      <h3>Cover options</h3>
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
            {i.kind === "Render" ? "Approve render" : "Preview"} · {i.name}
          </button>
        ))}
      </div>
      <small>
        {item.images.length
          ? "Ranked local images. Preview one to use it as the cover."
          : "No supported images found."}{" "}
        You can replace the cover later in Edit project.
      </small>
      <footer>
        <button className="primary" type="submit" disabled={!checked}>
          Import selected project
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
  /** What the owner has typed since the last answer. */
  const [typed, setTyped] = useState<string>();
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
      ? "GitHub won't show this repository. If it is private, use a key: see Pull requests below."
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
    setError(now ? (now.stopped ? setupWords(now.stopped) : "") : "Hub couldn't finish that.");
    setBusy(false);
  }
  const unlink = saved && (
    <button type="button" onClick={() => request({ ...target, action: "unlink" })}>
      Unlink GitHub
    </button>
  );
  return (
    <details className="locations launches" open={opened !== undefined}>
      <summary data-initial-focus={opened === "open" || undefined}>Git and GitHub</summary>
      <fieldset disabled={busy} className="workspace-body">
        {demo && <p>Simulated results only. No network access.</p>}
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
                  Check local status
                </button>
                {state && (
                  <p>
                    {state.branch} · {state.state}
                    <br />
                    Remote · {state.tracking?.name ?? "Unknown"} {state.tracking?.repo}{" "}
                    {state.tracking?.branch}
                    {state.tracking?.repo && state.tracking.branch && state.tracking.tip && (
                      <span>
                        <button
                          type="button"
                          onClick={() =>
                            request({ ...target, action: "compare", locationId: l.id })
                          }
                        >
                          Compare GitHub branch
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
                            Compare with clipboard token
                          </button>
                        )}
                      </span>
                    )}
                    {state.tracking?.result && (
                      <b>
                        {" "}
                        {state.tracking.result}{" "}
                        {state.tracking.at && new Date(state.tracking.at).toLocaleString()}
                      </b>
                    )}
                  </p>
                )}
              </div>
            );
          })}
        <p>Local comparison includes ignored files. Unsupported repositories show Unknown.</p>
        {saved && (
          <article>
            <b>{saved.repo}</b>
            <p>
              Default branch · {saved.branch}
              <br />
              {saved.stars} stars · {saved.issues} open issues and PRs
            </p>
            <small>
              {hidden && "Private · "}Cached · {new Date(saved.at).toLocaleString()}
            </small>
            {hidden && (
              <div className="actions">
                <button type="button" onClick={() => void refreshPrivate(hidden)}>
                  Refresh GitHub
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
            <button type="submit">
              {saved?.repo === shown ? "Refresh GitHub" : "Link GitHub"}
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
      <summary>Optional AI · {label}</summary>
      <p>
        {info.settings[provider].model} ·{" "}
        {info.stored[provider]
          ? "Uses your saved key."
          : "Copy a matching API key first. Hub clears recognized keys, but clipboard history may retain a copy."}{" "}
        Confirmation sends the reviewed input and may incur charges.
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
          Share only the project title to suggest a palette and pattern. Hub draws the preview
          locally.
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
              say("Preview unavailable.");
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
                  const result = await submit(
                    change.parse({
                      version: 2,
                      id: project.id,
                      requestId: crypto.randomUUID(),
                      expectedRevision: project.revision,
                      fields: { ...details(project), cover: draft.digest },
                    }),
                    draft.jpeg,
                  );
                  if (!result.ok) throw Error();
                  update(result.project);
                  set(undefined);
                  say("Cover saved.");
                } catch {
                  say("Unable to save. Reload the project.");
                } finally {
                  start(false);
                }
              }}
            >
              Replace cover
            </button>
            <button type="button" onClick={() => set(undefined)}>
              Discard preview
            </button>
          </>
        )}
        <p role="status">{busy ? "Working…" : message}</p>
      </fieldset>
    </details>
  );
}

import { FolderSearch, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { DiscoveryResult, Project } from "../../packages/contracts";
import { change } from "../../packages/contracts";
import type { Provider } from "../../packages/contracts/discovery";
import {
  type Candidate,
  type Discovery,
  type Report,
  repoName,
  type Status,
} from "../../packages/contracts/discovery";
import { details } from "../../packages/core";
import { cached, classify } from "../../packages/core/discovery";
import { Artwork, type DraftCover, prepareCover } from "./Artwork";
import { demo, discover, submit } from "./catalog";

const messages = {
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
  watched: boolean;
  close: () => void;
  add: (p: Project) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const initialWatch = useRef(watched);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [report, setReport] = useState<Report>();
  const [selected, setSelected] = useState<Candidate>();
  useEffect(() => {
    ref.current?.showModal();
    if (initialWatch.current) void scan("watched");
    return () => {
      void discover({ action: "discard" });
    };
  }, []);
  const [rows, pick] = useState<{ id: string; category: string }[]>([]);
  async function scan(action: "scan" | "watch" | "watched" = "scan") {
    pick([]);
    setBusy(true);
    setSelected(undefined);
    setReport(undefined);
    setMessage("");
    const result = await discover({ action });
    if (result.kind === "scan") setReport(result.report);
    else if (result.kind === "watch")
      setMessage(result.path ? "Watched folder unavailable." : "Choose a folder to watch first.");
    else setMessage(failure(result));
    setBusy(false);
  }
  return (
    <dialog
      className="wide work studio"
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
        <div className="row">
          <small>
            {demo
              ? "Synthetic folders only. Your files stay private."
              : "Choose a trusted local folder. Scans names up to five levels deep and skips links."}
          </small>
          <button className="soft" type="button" onClick={() => scan()}>
            <FolderSearch size={15} /> {demo ? "Scan sample folders" : "Choose folder to scan"}
          </button>
        </div>
        {!demo && (
          <div className="actions">
            <button type="button" onClick={() => scan("watch")}>
              Watch a folder
            </button>
            <button type="button" onClick={() => scan("watched")}>
              Scan watched folder
            </button>
          </div>
        )}
        <p role="status">{busy ? "Working…" : message}</p>
        {report ? (
          <>
            <p>
              {report.items.length} new matches · {report.skipped} skipped{" "}
              {report.limited && "· Scan limit reached. Choose a smaller folder for more results."}
            </p>
            {report.items.length > 0 && (
              <div className="actions">
                <button
                  type="button"
                  onClick={() => {
                    setSelected(undefined);
                    pick(
                      rows.length
                        ? []
                        : report.items
                            .slice(0, 25)
                            .map((i) => ({ id: i.location.id, category: classify(i.signals) })),
                    );
                  }}
                >
                  {rows.length ? "Clear selection" : "Select up to 25"}
                </button>
                {rows.length > 0 && (
                  <button
                    type="button"
                    disabled={
                      !rows.every((r) => /^[A-Za-z0-9][A-Za-z0-9 &-]{0,39}$/.test(r.category))
                    }
                    onClick={async () => {
                      setBusy(true);
                      const result = await discover({ action: "batch", rows });
                      if (result.kind === "batch") {
                        result.projects.forEach(add);
                        setReport({
                          ...report,
                          items: report.items.filter(
                            (i) => !rows.some((r) => r.id === i.location.id),
                          ),
                        });
                        pick([]);
                        setMessage(
                          `Imported ${result.projects.length} projects. Source files stay in place.`,
                        );
                      } else setMessage(failure(result));
                      setBusy(false);
                    }}
                  >
                    Import {rows.length} without covers
                  </button>
                )}
              </div>
            )}
            <div className="plan-split">
              <div className="plan-index">
                {report.items.map((item) => (
                  <div key={item.location.id} className="actions">
                    <input
                      type="checkbox"
                      aria-label={`Select ${item.title}`}
                      checked={rows.some((r) => r.id === item.location.id)}
                      disabled={rows.length >= 25 && !rows.some((r) => r.id === item.location.id)}
                      onChange={(e) => {
                        setSelected(undefined);
                        pick(
                          e.target.checked
                            ? [...rows, { id: item.location.id, category: classify(item.signals) }]
                            : rows.filter((r) => r.id !== item.location.id),
                        );
                      }}
                    />
                    <button
                      type="button"
                      className="ticket"
                      aria-pressed={item === selected}
                      onClick={() => {
                        pick([]);
                        setSelected(item);
                        setMessage("");
                      }}
                    >
                      <b>{item.title}</b>
                      <small>{item.signals.join(" · ")}</small>
                    </button>
                  </div>
                ))}
              </div>
              {rows.length ? (
                <section>
                  <h3>Review categories</h3>
                  <p>Local suggestions use folder markers. Edit them before importing.</p>
                  {!demo && (
                    <ProviderChoice
                      run={async (provider) => {
                        setBusy(true);
                        const result = await discover({
                          action: "group",
                          ids: rows.map((r) => r.id),
                          provider,
                        });
                        if (result.kind === "group") {
                          pick(
                            rows.map((r, i) => ({
                              ...r,
                              category: result.categories[i] ?? r.category,
                            })),
                          );
                          setMessage("Review AI suggestions before importing.");
                        } else setMessage(failure(result));
                        setBusy(false);
                      }}
                      label="Suggest categories"
                    />
                  )}
                  {rows.map((row) => (
                    <label key={row.id}>
                      {report.items.find((i) => i.location.id === row.id)?.location.path}
                      <input
                        value={row.category}
                        maxLength={40}
                        pattern="[A-Za-z0-9][A-Za-z0-9 &\-]{0,39}"
                        onChange={(e) =>
                          pick(
                            rows.map((r) => (r === row ? { ...r, category: e.target.value } : r)),
                          )
                        }
                      />
                    </label>
                  ))}
                </section>
              ) : selected ? (
                <Review
                  key={selected.location.id}
                  item={selected}
                  busy={setBusy}
                  message={setMessage}
                  add={(p) => {
                    add(p);
                    setReport({ ...report, items: report.items.filter((i) => i !== selected) });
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
              )}
            </div>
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
  item,
  busy,
  message,
  add,
}: {
  item: Candidate;
  busy: (value: boolean) => void;
  message: (text: string) => void;
  add: (p: Project) => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [category, setCategory] = useState("");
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
        busy(true);
        const result = await discover({
          action: "import",
          candidateId: item.location.id,
          selection: { title, category: category.trim() || undefined, cover },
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
      <label>
        Category
        <input maxLength={80} value={category} onChange={(e) => setCategory(e.target.value)} />
      </label>
      <div className="actions">
        <button type="button" onClick={() => suggest(classify(item.signals))}>
          Suggest category offline
        </button>
        {suggestion && (
          <button type="button" onClick={() => setCategory(suggestion)}>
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
        <button className="primary" type="submit">
          Import selected project
        </button>
      </footer>
    </form>
  );
}
export function Repository({
  project,
  update,
}: {
  project: Project;
  update: (p: Project) => void;
}) {
  const saved = cached(project);
  const [repo, setRepo] = useState(saved?.repo ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [states, setStates] = useState<Record<string, Status>>({});
  const target = { revision: project.revision, projectId: project.id };
  async function request(cmd: Discovery) {
    setBusy(true);
    setError("");
    const result = await discover(cmd);
    if (result.kind === "project") {
      setRepo(cached(result.project)?.repo ?? "");
      update(result.project);
    } else if (result.kind === "status" && (cmd.action === "status" || cmd.action === "compare"))
      setStates({ ...states, [cmd.locationId]: result.status });
    else setError(failure(result));
    setBusy(false);
  }
  return (
    <details className="locations launches">
      <summary>Git and GitHub</summary>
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
            <small>Cached · {new Date(saved.at).toLocaleString()}</small>
          </article>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!repoName.safeParse(repo).success)
              return setError("Enter a public repository as owner/name.");
            void request({ ...target, action: "sync", repo });
          }}
        >
          <label>
            Public GitHub repository
            <input
              required
              placeholder="owner/name"
              maxLength={140}
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
            />
          </label>
          <small>
            Only the repository name is sent to GitHub on confirmation. Each refresh is manual.
          </small>
          <div className="actions">
            <button type="submit">{saved?.repo === repo ? "Refresh GitHub" : "Link GitHub"}</button>
            {saved && (
              <button type="button" onClick={() => request({ ...target, action: "unlink" })}>
                Unlink GitHub
              </button>
            )}
          </div>
        </form>
        <p role="status">{busy ? "Checking…" : error}</p>
      </fieldset>
    </details>
  );
}

export function Watch({ open }: { open: () => void }) {
  const [info, set] = useState<Extract<DiscoveryResult, { kind: "watch" }>>();
  const [error, warn] = useState(false);
  useEffect(() => {
    let active = true;
    async function poll() {
      const result = await discover({ action: "poll" });
      if (!active) return;
      if (result.kind === "watch") {
        set(result);
        warn(false);
      } else if (result.kind === "error" && result.reason !== "changed") warn(true);
    }
    void poll();
    const timer = setInterval(poll, 300000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  if (!info?.path && !error) return null;
  return (
    <div className="actions">
      <small>
        Watching {info?.path} ·{" "}
        {error || !info?.available ? "Unavailable" : `${info.count} new matches`}{" "}
        {info?.limited && "· Scan limited"}
      </small>
      <button type="button" onClick={open}>
        Review matches
      </button>
      <button
        type="button"
        onClick={async () => {
          const result = await discover({ action: "unwatch" });
          if (result.kind === "watch") {
            set(result);
            warn(false);
          } else warn(true);
        }}
      >
        Stop watching
      </button>
    </div>
  );
}

function ProviderChoice({
  run,
  label,
}: {
  run: (provider: Provider) => Promise<void>;
  label: string;
}) {
  const [provider, select] = useState<Provider>("OpenAI");
  return (
    <details>
      <summary>Optional AI · {label}</summary>
      <p>
        Copy your API key first. Confirmation sends the displayed input, reads and clears your
        clipboard and may incur charges. Clipboard history may retain the key.
      </p>
      <select
        aria-label="Provider"
        value={provider}
        onChange={(e) => select(e.target.value === "Claude" ? "Claude" : "OpenAI")}
      >
        <option>OpenAI</option>
        <option>Claude</option>
      </select>
      <button type="button" onClick={() => run(provider)}>
        {label}
      </button>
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

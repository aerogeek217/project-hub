import { FolderSearch, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { DiscoveryResult, Project } from "../../packages/contracts";
import {
  type Candidate,
  type Discovery,
  type Report,
  repoName,
  type Status,
} from "../../packages/contracts/discovery";
import { cached, classify } from "../../packages/core/discovery";
import { Artwork, type DraftCover, prepareCover } from "./Artwork";
import { demo, discover } from "./catalog";

const messages = {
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
export function DiscoveryView({ close, add }: { close: () => void; add: (p: Project) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [report, setReport] = useState<Report>();
  const [selected, setSelected] = useState<Candidate>();
  useEffect(() => {
    ref.current?.showModal();
    return () => {
      void discover({ action: "discard" });
    };
  }, []);
  async function scan() {
    setBusy(true);
    setSelected(undefined);
    setReport(undefined);
    setMessage("");
    const result = await discover({ action: "scan" });
    if (result.kind === "scan") setReport(result.report);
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
          <button className="soft" type="button" onClick={scan}>
            <FolderSearch size={15} /> {demo ? "Scan sample folders" : "Choose folder to scan"}
          </button>
        </div>
        <p role="status">{busy ? "Working…" : message}</p>
        {report ? (
          <>
            <p>
              {report.items.length} new matches · {report.skipped} skipped{" "}
              {report.limited && "· Scan limit reached. Choose a smaller folder for more results."}
            </p>
            <div className="plan-split">
              <div className="plan-index">
                {report.items.map((item) => (
                  <button
                    key={item.location.id}
                    type="button"
                    className="ticket"
                    aria-pressed={item === selected}
                    onClick={() => {
                      setSelected(item);
                      setMessage("");
                    }}
                  >
                    <b>{item.title}</b>
                    <small>{item.signals.join(" · ")}</small>
                  </button>
                ))}
              </div>
              {selected ? (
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
    } else if (result.kind === "status" && cmd.action === "status")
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

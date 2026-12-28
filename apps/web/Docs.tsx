import { RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  type DocEntry,
  type DocHit,
  type DocLocation,
  type DocProblem,
  type DocRefusal,
  type DocsIndex,
  type DocsRequest,
  docLimits,
  docsResult,
} from "../../packages/contracts/docs";
import { docGroups } from "../../packages/core/docs";
import { demo } from "./catalog";
import { FormattedMarkdown, RenderGuard } from "./Markdown";
import { type Formatted, isFormatted } from "./markdownLex";
import type { Navigation } from "./Shell";
import { agoFrom } from "./time";
import { Workspace } from "./Workspace";

/**
 * The project's Docs (B66, ADR 0044): Markdown read from its linked folders,
 * then Hub's own notes. Only the desktop app reads folders, and only when this
 * page opens or Refresh is pressed. The renderer sends project and document
 * IDs, never a path, and shows text through the inert Markdown component.
 */

/** Whether this window can read docs from linked folders: the desktop bridge only. */
export const docsBridge = () => !demo && typeof window.portfolio?.docs === "function";

async function ask(request: DocsRequest) {
  const docs = window.portfolio?.docs;
  if (!docs) throw Error("Unavailable");
  return docsResult.parse(await docs(request));
}

/**
 * Palette search: the projects whose Docs were opened this session, plus the
 * open project. Never a scan of every project.
 */
export async function searchDocs(query: string, projectId?: string): Promise<DocHit[]> {
  const r = await ask({ type: "search", query, ...(projectId ? { projectId } : {}) });
  return r.type === "search" ? r.hits : [];
}

const notRead = (words: string) => `${words}, so no docs are shown.`;
const stateWords: Record<DocLocation["state"], string> = {
  available: "",
  missing: notRead("Hub can't find this folder"),
  offline: notRead("The drive isn't connected"),
  changed: notRead("There's a different folder in its place now"),
  inaccessible: notRead("Hub can't open this folder"),
  unsafe: notRead("Hub can't use this path"),
  "invalid-git": notRead("This is no longer a Git repository"),
  slow: "Reading took too long, so some docs may be missing here.",
  synced: "Hub only reads this folder when you open Docs, because reading it can download files.",
};
const refusalWords: Record<DocRefusal, string> = {
  link: "a link",
  "not-plain": "not a plain file",
  name: "skipped because of its name",
  "other-device": "on another drive",
  unreadable: "couldn't be read",
};
const problemWords: Record<DocProblem, string> = {
  gone: "This document is no longer available, or its folder link has changed. Refresh to update the list.",
  "too-large": "Too large to show here. Open it in your editor.",
  unavailable: "Hub can't open this document's folder right now.",
  refused: "Hub won't open this file. It may now be a link, on another drive or not a plain file.",
};
const bytes = (n: number) => (n < 1024 ? `${n} bytes` : `${Math.round(n / 1024)} KiB`);
const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** "project-hub · Git repository", with the parent folder when two links share a name. */
function locationLabels(project: Project) {
  const parts = project.locations.map((l) => l.path.split(/[\\/]/).filter(Boolean));
  const names = parts.map((p, i) => p.at(-1) ?? project.locations[i]?.path ?? "");
  return new Map(
    project.locations.map((l, i) => {
      const name = names[i] ?? "";
      const shared = names.filter((n) => n === name).length > 1;
      const parent = parts[i]?.at(-2);
      const label = shared && parent ? `${parent}/${name}` : name;
      return [l.id, `${label} · ${l.kind === "git" ? "Git repository" : "Folder"}`];
    }),
  );
}

/**
 * How long formatting one document may take before it is shown as written.
 * A test may set `hubFormatMs` on the window to shorten it, never to lengthen it.
 */
const formatMs = () => {
  const set = (window as Window & { hubFormatMs?: unknown }).hubFormatMs;
  return typeof set === "number" && set > 0 && set < 2000 ? set : 2000;
};

/**
 * Formats a document in a worker, so one that is slow to format cannot freeze
 * the window. The worker is stopped after about 2 seconds, and then the document is
 * shown as written. Undefined until there is an answer.
 */
function useFormatted(text: string | undefined) {
  const [done, setDone] = useState<{ text: string; result: Formatted | "slow" }>();
  useEffect(() => {
    if (text === undefined) return;
    let worker: Worker | undefined;
    const finish = (result: Formatted | "slow") => {
      clearTimeout(timer);
      worker?.terminate();
      setDone({ text, result });
    };
    const timer = setTimeout(() => finish("slow"), formatMs());
    try {
      worker = new Worker(new URL("./markdown.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event) => finish(isFormatted(event.data) ? event.data : { failed: true });
      worker.onmessageerror = () => finish({ failed: true });
      worker.onerror = () => finish({ failed: true });
      worker.postMessage(text);
    } catch {
      finish({ failed: true });
    }
    return () => {
      clearTimeout(timer);
      worker?.terminate();
    };
  }, [text]);
  return done && done.text === text ? done.result : undefined;
}

/** One document, read only. Links and images stay inert, as everywhere in Hub (ADR 0040). */
function Reader({ doc, projectId, place }: { doc?: DocEntry; projectId: string; place: string }) {
  const [read, setRead] = useState<{ id: string; text?: string; problem?: DocProblem }>();
  const heading = useRef<HTMLHeadingElement>(null);
  const id = doc?.id;
  const tooLarge = !!doc?.tooLarge;
  useEffect(() => {
    if (id) heading.current?.focus();
  }, [id]);
  useEffect(() => {
    setRead(undefined);
    if (!id || tooLarge) return;
    let live = true;
    ask({ type: "read", projectId, id }).then(
      (r) => {
        if (!live || r.type !== "read") return;
        setRead(r.doc ? { id, text: r.doc.text } : { id, problem: r.problem ?? "gone" });
      },
      () => live && setRead({ id, problem: "gone" }),
    );
    return () => {
      live = false;
    };
  }, [projectId, id, tooLarge]);
  const shown = id && read?.id === id ? read : undefined;
  const text = shown?.text;
  const format = useFormatted(text);
  if (!doc)
    return (
      <article className="doc-reader" aria-label="Document">
        <p className="doc-state" role="alert">
          {problemWords.gone}
        </p>
      </article>
    );
  return (
    <article className="doc-reader" aria-labelledby={`doc-${doc.id}`}>
      <h3 id={`doc-${doc.id}`} ref={heading} tabIndex={-1} data-initial-focus>
        {doc.title}
      </h3>
      <small className="doc-meta">
        <bdi>{doc.path}</bdi> · {bytes(doc.size)} · changed {agoFrom(doc.modifiedAt, Date.now())} ·{" "}
        {place}
      </small>
      {doc.tooLarge ? (
        <p className="doc-state">
          Too large to show here ({bytes(doc.size)}). Open it in your editor.
        </p>
      ) : shown?.problem ? (
        <p className="doc-state" role="alert">
          {problemWords[shown.problem]}
        </p>
      ) : text === undefined || !format ? (
        <p className="doc-state" role="status">
          Opening…
        </p>
      ) : format === "slow" ? (
        <>
          <p className="doc-state">
            This document took too long to format, so it's shown as plain text.
          </p>
          <pre className="doc-plain">{text}</pre>
        </>
      ) : (
        <RenderGuard key={doc.id} text={text}>
          <FormattedMarkdown formatted={format} text={text} className="doc-text" />
        </RenderGuard>
      )}
    </article>
  );
}

/** Docs read from the project's linked folders, grouped by location and folder. */
function LinkedDocs({ project, open, nav }: { project: Project; open?: string; nav: Navigation }) {
  const [index, setIndex] = useState<DocsIndex>();
  const [busy, setBusy] = useState(true);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState({ refresh: false });
  const labels = useMemo(() => locationLabels(project), [project]);
  // Reading again when a location is attached, relinked or detached.
  const links = project.locations.map((l) => `${l.id}:${l.path}:${l.fileId}`).join("|");
  const projectId = project.id;
  useEffect(() => {
    let live = true;
    setBusy(true);
    setFailed(false);
    ask({ type: "list", projectId, ...(asked.refresh ? { refresh: true } : {}) })
      .then(
        (r) => live && r.type === "list" && setIndex(r.index),
        () => live && setFailed(true),
      )
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
  }, [projectId, links, asked]);
  const groups = useMemo(() => (index ? docGroups(index) : []), [index]);
  const current = open ? index?.docs.find((d) => d.id === open) : undefined;
  const found = !!index?.docs.length;
  return (
    <>
      <div className="docs-bar">
        <p>
          Hub reads these files but never changes them.
          {index && ` Last read ${agoFrom(index.builtAt, Date.now())}.`}
        </p>
        <button
          type="button"
          className="soft"
          disabled={busy}
          onClick={() => setAsked({ refresh: true })}
        >
          <RefreshCw size={14} /> Refresh
        </button>
      </div>
      {busy && (
        <p className="doc-state" role="status">
          Reading docs from linked folders…
        </p>
      )}
      {failed && (
        <p className="doc-state" role="alert">
          Hub couldn't read the docs. Try Refresh.
        </p>
      )}
      {index?.limited && (
        <p className="doc-state">
          {index.docs.length >= docLimits.documents
            ? `Showing the first ${docLimits.documents} documents.`
            : "Some folders are too large to read in full, so some documents are left out or listed without headings."}
        </p>
      )}
      {index && !found && index.locations.some((l) => l.state === "available") && (
        <p className="doc-state">
          No docs found. Hub looks for Markdown files at the top of each linked folder, READMEs up
          to two folders down, and files in folders such as docs and adr.
        </p>
      )}
      <div className="docs-reading" data-open={open ? "" : undefined}>
        <div className="doc-locations">
          {groups.map(({ location, folders }) => {
            const label = labels.get(location.locationId) ?? "Linked folder";
            return (
              <section key={location.locationId} className="doc-location" aria-label={label}>
                <h3>{label}</h3>
                {stateWords[location.state] && (
                  <p className="doc-state" data-state={location.state}>
                    {stateWords[location.state]}
                  </p>
                )}
                {location.synced && location.state !== "synced" && (
                  <p className="doc-state">
                    This folder is in {location.synced}. Hub only reads it when you open Docs,
                    because that can download files.
                  </p>
                )}
                {folders.map(({ folder, docs }) => (
                  <div key={folder}>
                    <h4>{folder || "Top level"}</h4>
                    <ul className="doc-list">
                      {docs.map((d) => (
                        <li key={d.id}>
                          <button
                            type="button"
                            className="doc-row"
                            aria-current={d.id === open ? "true" : undefined}
                            data-nav={`doc:${d.id}`}
                            onClick={(e) =>
                              nav.go(
                                { kind: "project", id: project.id, view: "docs", doc: d.id },
                                e.currentTarget,
                              )
                            }
                          >
                            <b>{d.title}</b>
                            <small>
                              <bdi>{fileName(d.path)}</bdi>
                              {d.tooLarge && " · too large to show"}
                            </small>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                {location.refused.length > 0 && (
                  <details className="doc-left-out">
                    <summary>Left out ({location.refused.length})</summary>
                    <ul>
                      {location.refused.map((r) => (
                        <li key={`${r.path}:${r.reason}`}>
                          <bdi>{r.path}</bdi> · {refusalWords[r.reason]}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </section>
            );
          })}
        </div>
        {open && index && (
          <Reader
            doc={current}
            projectId={project.id}
            place={(current && labels.get(current.locationId)) ?? ""}
          />
        )}
      </div>
    </>
  );
}

/**
 * Docs from linked folders and Hub's own notes, each under a plain heading. A
 * project without linked folders, or a window without the desktop app, shows
 * the notes as before; the browser demo says the desktop app reads folders.
 */
export function DocsPage({
  project,
  drawn,
  doc,
  note,
  nav,
  update,
}: {
  project: Project;
  /** The project as the page draws it, while the owner reads there. */
  drawn: Project;
  /** The linked-folder document open in the reader, by its opaque ID. */
  doc?: string;
  /** Hub's own note to select. */
  note?: string;
  nav: Navigation;
  update: (p: Project) => void;
}) {
  const notes = (
    <Workspace
      key={`notes:${note ?? ""}`}
      project={project}
      drawn={drawn}
      initial="Knowledge"
      selected={note}
      update={update}
      requirement={(note, made) => {
        const at = { kind: "project" as const, id: project.id };
        const next = made ? { requirement: made } : { write: { note } };
        nav.go({ ...at, ...next }, null, { ...at, view: "docs", note });
      }}
    />
  );
  const bridge = docsBridge();
  if (!project.locations.length || (!bridge && !demo)) return notes;
  return (
    <div className="docs-page">
      <section className="work docs-linked" aria-labelledby="docs-linked">
        <h2 id="docs-linked">From linked folders</h2>
        {bridge ? (
          <LinkedDocs project={project} open={doc} nav={nav} />
        ) : (
          <p className="doc-state">Docs from linked folders only show up in the desktop app.</p>
        )}
      </section>
      <section className="docs-notes" aria-labelledby="docs-notes">
        <h2 id="docs-notes">Notes in Hub</h2>
        {notes}
      </section>
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { LaunchEvent } from "../../packages/contracts/launches";
import {
  type DocumentEntry,
  type Item,
  topics,
  type WorkInput,
} from "../../packages/contracts/work";
import { asWritten, namesIn, whoDid, workSaid } from "../../packages/core/activity";
import { moment } from "../../packages/core/dates";
import { noteOn } from "../../packages/core/notes";
import type { DocField, DocFields } from "../../packages/core/onNewest";
import { quoted } from "../../packages/core/requests";
import { madeFrom } from "../../packages/core/requirementPage";
import { requirementKey } from "../../packages/core/requirements";
import { workspace } from "../../packages/core/work";
import { Markdown } from "./Markdown";
import { Named } from "./Said";
import { useStatusOf } from "./Settings";
import { useNotes } from "./useNotes";

type Entry = Project["history"][number];
/** What a named launch left in the history: a check that files were there. Hub has none now (ADR 0067). */
function launchLine(e: LaunchEvent) {
  if (e.action === "remove") return `Removed the file check ${quoted(e.name)}`;
  if (e.action === "add") {
    const names = e.data.launches.map(({ name }) => quoted(name));
    const last = names.pop();
    return `Added the file check${names.length ? `s ${names.join(", ")} and` : ""} ${last}`;
  }
  if (e.exit === 0) return `Ran the file check ${quoted(e.name)} and found every file`;
  if (e.exit === 1) return `Ran the file check ${quoted(e.name)} and didn't find every file`;
  return `Started the file check ${quoted(e.name)}, but it didn't finish`;
}
/** What a change did, in a sentence, with the titles at hand (B63, B64). */
export function entryLine(e: Entry, items: ReadonlyMap<string, Item>, project?: Project) {
  const said = workSaid(e, items, project);
  if (said) return said;
  if (e.launch) return launchLine(e.launch);
  if (e.computer === "launch") return `${whoDid(e)} changed or ran a file check`;
  if (e.location || e.computer)
    return `${whoDid(e)} changed a folder or repository of this project`;
  return `${whoDid(e)} changed the details of this project`;
}
function Source({ entry, project }: { entry?: Entry; project: Project }) {
  const row = entry && { revision: entry.revision, note: noteOn(entry) };
  const noteOf = useNotes(project.id, row ? [row] : []);
  const statusOf = useStatusOf();
  if (!entry) return <p>Hub doesn't know which change this is about.</p>;
  const w = asWritten(entry).work;
  const { items } = workspace(project);
  return (
    <details>
      <summary>
        About a change: <Named text={entryLine(entry, items, project)} name={namesIn(entry)} />
      </summary>
      <small>{moment(entry.at)}</small>
      <p>
        {w?.type === "document"
          ? w.document.body
          : w && "item" in w
            ? [
                w.item.description,
                statusOf(w.item),
                noteOf({ revision: entry.revision, note: w.note }),
                w.attachment?.content,
              ]
                .filter(Boolean)
                .join("\n")
            : w?.type === "session"
              ? [...w.session.objectives, w.note].filter(Boolean).join("\n")
              : w?.type === "requirement"
                ? [
                    w.requirement.statement,
                    ...w.requirement.criteria.map((c) => `${c.n}. ${c.text}`),
                  ]
                    .filter(Boolean)
                    .join("\n")
                : entry.after.brief}
      </p>
    </details>
  );
}
const docFieldNames: Record<DocField, string> = {
  title: "Title",
  kind: "Type",
  body: "Text",
  source: "The change it's about",
};
export function Knowledge({
  project,
  drawn,
  send,
  selected: initial,
  requirement,
}: {
  project: Project;
  /** The project by which each document was put in its place in the list. */
  drawn: Project;
  /** Whether it was saved, or which parts say something else by now. */
  send: (
    action: WorkInput,
    opened: DocFields | undefined,
  ) => Promise<boolean | { names: DocField[]; project: Project }>;
  /** A note to show first, as the palette opens one (B66). */
  selected?: string;
  /** Opens the form for a requirement from this note, or one that was made from it (B62). */
  requirement?: (note: string, made?: string) => void;
}) {
  const { items, documents } = workspace(project);
  const placed = [...workspace(drawn).documents.keys()].reverse();
  const [query, setQuery] = useState("");
  const [selected, select] = useState<string | undefined>(initial);
  /** The one on top as the page opened: one an agent adds meanwhile doesn't take its place. */
  const [first, setFirst] = useState(() => placed[0]);
  // An edit keeps the document as it was when it opened: only what the owner changed since is
  // written, on what it says then (B60, B141).
  const [mode, setMode] = useState<"create" | { doc: DocumentEntry }>();
  /** The same part says something else by now, so the owner decides. */
  const [clash, setClash] = useState<{ names: DocField[]; project: Project }>();
  const question = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (clash) question.current?.focus();
  }, [clash]);
  const editing = mode === "create" ? undefined : mode;
  const before = editing?.doc;
  /** The document as someone else saved it while the owner writes in it (B141). */
  const newer = before && workspace(project).documents.get(before.id);
  const changed = before && newer && newer.revision > before.revision ? newer : undefined;
  const now = before && clash ? workspace(clash.project).documents.get(before.id) : undefined;
  const leave = () => {
    setMode(undefined);
    setClash(undefined);
  };
  const words = query.trim().toLowerCase().split(/\s+/);
  const docs = placed
    .flatMap((id) => documents.get(id) ?? [])
    .filter((doc) =>
      words.every((q) => [doc.kind, doc.title, doc.body].join(" ").toLowerCase().includes(q)),
    );
  const doc =
    docs.find((d) => d.id === selected) ??
    (query ? undefined : docs.find((d) => d.id === first)) ??
    docs[0];
  const history = project.history.slice().reverse();
  const saved = history.find((e) => e.revision === changed?.revision);
  const by = saved ? whoDid(saved) : "Someone";
  const docSays = (name: DocField, says: DocumentEntry) => {
    const about = name === "source" && history.find((e) => e.revision === says.source);
    return about ? entryLine(about, items, project) : String(says[name]);
  };
  function takeTheirs() {
    for (const name of clash?.names ?? []) {
      const field = form.current?.elements.namedItem(name);
      if (field && "value" in field && now) field.value = String(now[name]);
    }
    if (before && now)
      setMode({
        doc: {
          ...before,
          ...Object.fromEntries((clash?.names ?? []).map((name) => [name, now[name]])),
        },
      });
    setClash(undefined);
    form.current?.querySelector<HTMLElement>("button[type=submit]")?.focus();
  }
  if (mode)
    return (
      <form
        className="work-form"
        ref={form}
        onSubmit={async (e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          const kind = topics.find((t) => t === data.get("kind")) ?? "Decision";
          const fields = {
            kind,
            title: String(data.get("title")),
            body: String(data.get("body")),
            source: Number(data.get("source")),
          };
          const opened = before && {
            ...before,
            // They have seen what these say now, and want theirs.
            ...Object.fromEntries((clash?.names ?? []).map((name) => [name, now?.[name]])),
          };
          const sent = await send({ type: "document", id: before?.id, fields }, opened);
          if (typeof sent === "object") return setClash(sent);
          if (sent) {
            leave();
            setQuery("");
            select(before?.id);
            setFirst(undefined);
          }
        }}
      >
        <h2>{before ? "Edit document" : "New document"}</h2>
        <label>
          Title
          <input name="title" required maxLength={160} defaultValue={before?.title} />
        </label>
        <label>
          Type
          <select name="kind" defaultValue={before?.kind}>
            {topics.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label>
          Text
          <textarea name="body" rows={8} required maxLength={16000} defaultValue={before?.body} />
        </label>
        <label>
          The change it's about
          <select name="source" required defaultValue={before?.source}>
            {history.map((e) => (
              <option value={e.revision} key={e.revision}>
                {entryLine(e, items, project)}, {moment(e.at)}
              </option>
            ))}
          </select>
        </label>
        {clash && now && (
          <div role="alert" className="editor-clash" tabIndex={-1} ref={question}>
            <p>
              {clash.names.length === 1 ? "This has" : "These have"} changed while you were editing,
              so nothing is saved yet. What you typed is still here.
            </p>
            <dl>
              {clash.names.map((name) => (
                <div key={name}>
                  <dt>{docFieldNames[name]}</dt>
                  <dd>
                    Now: <bdi>{docSays(name, now)}</bdi>
                  </dd>
                </div>
              ))}
            </dl>
            <button type="button" className="soft" onClick={takeTheirs}>
              Use latest version
            </button>
          </div>
        )}
        <footer>
          <button type="button" onClick={leave}>
            Cancel
          </button>
          <button type="submit" className="primary">
            {clash ? "Keep my version" : "Save"}
          </button>
        </footer>
        {/* Below what they type in, so that nothing of it moves. */}
        <div role="status" className="document-news">
          {changed && !clash && (
            <>
              <p>
                <Named text={`${by} changed this while you were writing. Now it says:`} name={by} />
              </p>
              <div className="md">
                <blockquote>
                  <b>{changed.title}</b>
                  <Markdown text={changed.body} />
                </blockquote>
              </div>
            </>
          )}
        </div>
      </form>
    );
  return (
    <>
      <div className="row">
        <label className="knowledge-search">
          Search docs
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Title, type or text"
          />
        </label>
        <button type="button" className="primary" onClick={() => setMode("create")}>
          New document
        </button>
      </div>
      {doc ? (
        <div className="docs">
          <div>
            {docs.map((d) => (
              <button
                type="button"
                key={d.id}
                className="ticket"
                data-keeps
                aria-pressed={doc.id === d.id}
                onClick={() => select(d.id)}
              >
                <small>{d.kind}</small>
                <b>{d.title}</b>
              </button>
            ))}
          </div>
          <aside key={doc.id} className="inspector">
            <div className="row">
              <small>{doc.kind}</small>
              <button
                type="button"
                className="soft"
                onClick={() => setMode({ doc: workspace(project).documents.get(doc.id) ?? doc })}
              >
                Edit
              </button>
            </div>
            <h2 data-keeps>{doc.title}</h2>
            {requirement && doc.kind === "Requirement" && (
              <div className="note-requirements" data-keeps>
                <button
                  type="button"
                  className="soft"
                  data-nav={`note-requirement:${doc.id}`}
                  onClick={() => requirement(doc.id)}
                >
                  Create requirement
                </button>
                {madeFrom(project, doc.id).map((view) => (
                  <button
                    type="button"
                    className="text-link"
                    key={view.record.id}
                    data-nav={`note-made:${view.record.id}`}
                    onClick={() => requirement(doc.id, view.record.id)}
                  >
                    <span className="key">{requirementKey(project, view)}</span>{" "}
                    <bdi>{view.record.title}</bdi>
                  </button>
                ))}
              </div>
            )}
            <div className="doc-body" data-keeps>
              <Markdown text={doc.body} />
            </div>
            <Source entry={history.find((e) => e.revision === doc.source)} project={project} />
            <h3>Who changed it</h3>
            {history
              .filter((e) => e.work?.type === "document" && e.work.document.id === doc.id)
              .map((e) => (
                <p key={e.revision}>
                  <bdi>{whoDid(e)}</bdi>, {moment(e.at)}
                </p>
              ))}
            <details>
              <summary>Version history</summary>
              {history.map(
                ({ work: w, revision, at }) =>
                  w?.type === "document" &&
                  w.document.id === doc.id &&
                  revision !== doc.revision && (
                    <article key={revision}>
                      <b>
                        {w.document.title}, {moment(at)}
                      </b>
                      <Markdown text={w.document.body} />
                      <Source
                        entry={history.find((e) => e.revision === w.document.source)}
                        project={project}
                      />
                    </article>
                  ),
              )}
            </details>
          </aside>
        </div>
      ) : (
        <p className="blank">
          {query
            ? "No document matches."
            : "Write down a decision, a design or anything else worth keeping."}
        </p>
      )}
    </>
  );
}

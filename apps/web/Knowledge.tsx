import { useEffect, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { LaunchEvent } from "../../packages/contracts/launches";
import { type DocumentEntry, type Item, topics } from "../../packages/contracts/work";
import { namesIn, whoDid, workSaid } from "../../packages/core/activity";
import { moment } from "../../packages/core/dates";
import { quoted } from "../../packages/core/requests";
import { madeFrom } from "../../packages/core/requirementPage";
import { requirementKey } from "../../packages/core/requirements";
import { workspace } from "../../packages/core/work";
import { Markdown } from "./Markdown";
import { Named } from "./Said";
import type { Send } from "./WorkForm";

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
export function entryLine(e: Entry, items: ReadonlyMap<string, Item>) {
  if (e.work) return workSaid(e, items) ?? "";
  return e.launch
    ? launchLine(e.launch)
    : e.location
      ? `${whoDid(e)} changed a folder or repository of this project`
      : `${whoDid(e)} changed the details of this project`;
}
function Source({ entry, items }: { entry?: Entry; items: ReadonlyMap<string, Item> }) {
  if (!entry) return <p>Hub doesn't know which change this is about.</p>;
  const w = entry.work;
  return (
    <details>
      <summary>
        About a change: <Named text={entryLine(entry, items)} name={namesIn(entry)} />
      </summary>
      <small>{moment(entry.at)}</small>
      <p>
        {w?.type === "document"
          ? w.document.body
          : w && "item" in w
            ? [w.item.description, w.item.stage, w.note, w.attachment?.content]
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
export function Knowledge({
  project,
  drawn,
  send,
  selected: initial,
  requirement,
  reloads = 0,
  seen,
}: {
  project: Project;
  /** The project by which each document was put in its place in the list. */
  drawn: Project;
  send: Send;
  /** A note to show first, as the palette opens one (B66). */
  selected?: string;
  /** Opens the form for a requirement from this note, or one that was made from it (B62). */
  requirement?: (note: string, made?: string) => void;
  /** How often the owner has read the project again after a refusal. */
  reloads?: number;
  /** They look at what was changed meanwhile, so what was refused before no longer matters. */
  seen?: () => void;
}) {
  const { items, documents } = workspace(project);
  const placed = [...workspace(drawn).documents.keys()].reverse();
  const [query, setQuery] = useState("");
  const [selected, select] = useState<string | undefined>(initial);
  /** The one on top as the page opened: one an agent adds meanwhile doesn't take its place. */
  const [first, setFirst] = useState(() => placed[0]);
  // An edit keeps the document and the project's revision as they were when it opened:
  // an answer saved meanwhile adds a document of its own, on top of the list (B60).
  const [mode, setMode] = useState<
    "create" | { doc: DocumentEntry; opened: number; seen?: number | undefined }
  >();
  const editing = mode === "create" ? undefined : mode;
  const before = editing?.doc;
  /** The document as somebody else saved it while the owner writes in it (B141). */
  const newer = before && workspace(project).documents.get(before.id);
  const changed = before && newer && newer.revision > before.revision ? newer : undefined;
  /** The owner sees what is there now, so their text can replace it. */
  const see = () =>
    editing && setMode({ ...editing, opened: project.revision, seen: changed?.revision });
  const had = useRef(reloads);
  useEffect(() => {
    if (had.current !== reloads) see();
    had.current = reloads;
  });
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
  const by = saved ? whoDid(saved) : "Somebody";
  if (mode)
    return (
      <form
        className="work-form"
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
          if (await send({ type: "document", id: before?.id, fields }, editing?.opened)) {
            setMode(undefined);
            setQuery("");
            select(before?.id);
            setFirst(undefined);
          }
        }}
      >
        <h2>{before ? "Edit document" : "New document"}</h2>
        <div role="status" className="document-news">
          {changed && editing?.seen !== changed.revision && (
            <p>
              <Named text={`${by} changed this while you were writing.`} name={by} />{" "}
              <button
                type="button"
                className="text-link"
                onClick={() => {
                  see();
                  seen?.();
                }}
              >
                Show the change
              </button>
            </p>
          )}
          {changed && editing?.seen === changed.revision && (
            <>
              <p>This is what it says now. When you save, your text takes its place.</p>
              <div className="md">
                <blockquote>
                  <b>{changed.title}</b>
                  <Markdown text={changed.body} />
                </blockquote>
              </div>
            </>
          )}
        </div>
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
          <select name="source" required defaultValue={before?.revision}>
            {history.map((e) => (
              <option value={e.revision} key={e.revision}>
                {entryLine(e, items)}, {moment(e.at)}
              </option>
            ))}
          </select>
        </label>
        <footer>
          <button type="button" onClick={() => setMode(undefined)}>
            Cancel
          </button>
          <button type="submit" className="primary">
            Save
          </button>
        </footer>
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
                onClick={() =>
                  setMode({
                    doc: workspace(project).documents.get(doc.id) ?? doc,
                    opened: project.revision,
                  })
                }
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
                  Make a requirement from this note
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
            <Source entry={history.find((e) => e.revision === doc.source)} items={items} />
            <h3>Who changed it</h3>
            {history
              .filter((e) => e.work?.type === "document" && e.work.document.id === doc.id)
              .map((e) => (
                <p key={e.revision}>
                  <bdi>{whoDid(e)}</bdi>, {moment(e.at)}
                </p>
              ))}
            <details>
              <summary>Earlier versions</summary>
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
                        items={items}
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

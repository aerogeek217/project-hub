import { useState } from "react";
import type { Project } from "../../packages/contracts";
import type { LaunchEvent } from "../../packages/contracts/launches";
import { helperLimit } from "../../packages/contracts/requests";
import { type DocumentEntry, type Item, topics } from "../../packages/contracts/work";
import type { SessionEvent } from "../../packages/contracts/workSession";
import { author } from "../../packages/core";
import { entryWords } from "../../packages/core/checks";
import { quoted } from "../../packages/core/requests";
import { madeFrom } from "../../packages/core/requirementPage";
import { requirementKey } from "../../packages/core/requirements";
import { triageEntryWords } from "../../packages/core/triagePage";
import { workspace } from "../../packages/core/work";
import { localTime } from "../../packages/core/workSession";
import { Markdown } from "./Markdown";
import { useRefreshHold } from "./refreshHold";
import type { Send } from "./WorkForm";

type Entry = Project["history"][number];
const acts = {
  start: "started",
  pause: "paused",
  resume: "resumed",
  extend: "extended",
  finish: "finished",
} as const;
/** The deadline in the session's own zone, as the owner set it (PH-2). */
function sessionLine({ act, session }: SessionEvent) {
  const { date, time, zone } = localTime(session.end, session.timeZone);
  return `Work session ${acts[act]} · until ${date} ${time} ${zone}`;
}
/** What a named launch left in the history: a check that files were there. Hub has none now (ADR 0067). */
function launchLine(e: LaunchEvent) {
  if (e.action === "remove") return `Removed the file check “${e.name}”`;
  if (e.action === "add") {
    const names = e.data.launches.map(({ name }) => `“${name}”`);
    const last = names.pop();
    return `Added the file check${names.length ? `s ${names.join(", ")} and` : ""} ${last}`;
  }
  if (e.exit === 0) return `Ran the file check “${e.name}” and found every file`;
  if (e.exit === 1) return `Ran the file check “${e.name}” and didn't find every file`;
  return `Started the file check “${e.name}”, but it didn't finish`;
}
export function summary(e: Entry) {
  const w = e.work;
  if (!w) return e.launch ? launchLine(e.launch) : e.location ? "Linked location" : e.after.title;
  if (w.type === "document") return `${w.document.kind} · ${w.document.title}`;
  if (w.type === "snooze") return `Revisit · ${w.date}`;
  if (w.type === "order") return `Next up reordered · ${w.ids.length}`;
  if (w.type === "scope")
    return w.required ? "Work must declare what it writes" : "Work may start without a scope";
  if (w.type === "session") return sessionLine(w);
  if (w.type === "retest" && w.retest)
    return `retest · ${w.item.title} · ${w.retest.from ?? "none"} → ${w.retest.to ?? "none"}`;
  if (w.type === "assign" && w.item.assignment)
    return `${entryWords(w)} · ${w.item.title} · ${w.item.assignee?.name ?? "anyone"}, ${w.item.assignment.minutes} minutes`;
  if (w.type === "requirement") return `${entryWords(w)} · ${w.requirement.title}`;
  if (w.type === "level") return entryWords(w);
  const helped = w.doneBy
    ? ` · ${e.agent ?? "The agent"} says ${quoted(w.doneBy, helperLimit)} did the work`
    : "";
  return `${entryWords(w)}${w.unchecked ? ", not checked by you" : ""} · ${w.item.title}${helped}`;
}
/** The same with the titles at hand, so that a level names its area (B63) and triage other work (B64). */
export function entryLine(e: Entry, items: ReadonlyMap<string, Item>) {
  const { work } = e;
  if (work?.type === "level") return entryWords(work, items);
  const triage = triageEntryWords(e, (id) => quoted(items.get(id)?.title ?? "other work"));
  if (!triage || !work || !("item" in work)) return summary(e);
  const helped = work.doneBy
    ? ` · ${e.agent ?? "The agent"} says ${quoted(work.doneBy, helperLimit)} reported it`
    : "";
  return `${triage} · ${work.item.title}${helped}`;
}
function Source({ entry, items }: { entry?: Entry; items: ReadonlyMap<string, Item> }) {
  if (!entry) return <p>Source unavailable</p>;
  const w = entry.work;
  return (
    <details>
      <summary>
        Source · v{entry.revision} · {entryLine(entry, items)}
      </summary>
      <small>
        {author(entry)} · {new Date(entry.at).toLocaleString()}
      </small>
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
      <details>
        <summary>Revision data</summary>
        <pre>{JSON.stringify(entry, null, 2)}</pre>
      </details>
    </details>
  );
}
export function Knowledge({
  project,
  documents,
  send,
  selected: initial,
  requirement,
}: {
  project: Project;
  documents: Map<string, DocumentEntry>;
  send: Send;
  /** A note to show first, as the palette opens one (B66). */
  selected?: string;
  /** Opens the form for a requirement from this note, or one that was made from it (B62). */
  requirement?: (note: string, made?: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [selected, select] = useState<string | undefined>(initial);
  /** The one on top as the page opened: one an agent adds meanwhile doesn't take its place. */
  const [first, setFirst] = useState(() => [...documents.keys()].at(-1));
  // An edit keeps the document and the project's revision as they were when it opened:
  // an answer saved meanwhile adds a document of its own, on top of the list (B60).
  const [mode, setMode] = useState<"create" | { doc: DocumentEntry; opened: number }>();
  useRefreshHold(!!mode);
  const docs = [...documents.values()].reverse().filter((doc) =>
    query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .every((q) => [doc.kind, doc.title, doc.body].join(" ").toLowerCase().includes(q)),
  );
  const doc =
    docs.find((d) => d.id === selected) ??
    (query ? undefined : docs.find((d) => d.id === first)) ??
    docs[0];
  const history = project.history.slice().reverse();
  const { items } = workspace(project);
  const editing = mode === "create" ? undefined : mode;
  const before = editing?.doc;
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
        <label>
          Document title
          <input name="title" required maxLength={160} defaultValue={before?.title} />
        </label>
        <label>
          Document type
          <select name="kind" defaultValue={before?.kind}>
            {topics.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label>
          Document body
          <textarea name="body" rows={8} required maxLength={16000} defaultValue={before?.body} />
        </label>
        <label>
          Source revision
          <select name="source" required defaultValue={before?.revision}>
            {history.map((e) => (
              <option value={e.revision} key={e.revision}>
                v{e.revision} · {entryLine(e, items)}
              </option>
            ))}
          </select>
        </label>
        <footer>
          <button type="button" onClick={() => setMode(undefined)}>
            Cancel
          </button>
          <button type="submit" className="primary">
            Save document
          </button>
        </footer>
      </form>
    );
  return (
    <>
      <div className="row">
        <label className="knowledge-search">
          Search knowledge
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
                aria-pressed={doc.id === d.id}
                onClick={() => select(d.id)}
              >
                <small>
                  {d.kind} · v{d.revision}
                </small>
                <b>{d.title}</b>
              </button>
            ))}
          </div>
          <aside key={doc.revision} className="inspector">
            <div className="row">
              <small>
                {doc.kind} · v{doc.revision}
              </small>
              <button
                type="button"
                className="soft"
                onClick={() => setMode({ doc, opened: project.revision })}
              >
                Edit document
              </button>
            </div>
            <h2>{doc.title}</h2>
            {requirement && doc.kind === "Requirement" && (
              <div className="note-requirements">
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
            <Markdown text={doc.body} />
            <Source entry={history.find((e) => e.revision === doc.source)} items={items} />
            <h3>Document activity</h3>
            {history
              .filter((e) => e.work?.type === "document" && e.work.document.id === doc.id)
              .map((e) => (
                <p key={e.revision}>
                  v{e.revision} · {author(e)} · {new Date(e.at).toLocaleString()}
                </p>
              ))}
            <details>
              <summary>Earlier versions</summary>
              {history.map(
                ({ work: w, revision }) =>
                  w?.type === "document" &&
                  w.document.id === doc.id &&
                  revision !== doc.revision && (
                    <article key={revision}>
                      <b>
                        v{revision} · {w.document.title}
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
            ? "No matching documents."
            : "Capture a decision, requirement, design or research note and link it to a project revision."}
        </p>
      )}
    </>
  );
}

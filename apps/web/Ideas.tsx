import { ChevronRight } from "lucide-react";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { PlanningEntry, Proposal, Turn } from "../../packages/contracts/planning";
import { topics } from "../../packages/contracts/planning";
import { becameWords, waitWords } from "../../packages/core/ideaPage";
import { type IdeaRow, ideaList } from "../../packages/core/ideas";
import {
  conversation,
  definitions,
  messagesIn,
  preview,
  stillTo,
  underMessage,
  wroteWords,
} from "../../packages/core/planning";
import type { SavePlan } from "./Library";
import { Markdown } from "./Markdown";
import { Promotion } from "./Promotion";
import { Named, Parts } from "./Said";

/** A message the owner typed and didn't send, by idea, so looking at another one loses nothing. */
const unsent = new Map<string, string>();

/** A message as it was written, with who wrote it. `n` is its place in the conversation. */
function Message({ entry: { action: a, at, by }, n }: { entry: PlanningEntry; n: number }) {
  if (a.type !== "idea" && a.type !== "turn") return null;
  return (
    <article>
      <small>
        <Parts
          parts={[
            `Turn ${n}`,
            a.type === "idea" ? "Opening" : a.kind,
            wroteWords(by),
            new Date(at).toLocaleString(),
          ]}
        />
      </small>
      <p>{a.text}</p>
      {a.type === "turn" && a.source && (
        <small>
          Source · <bdi>{a.source}</bdi>
        </small>
      )}
    </article>
  );
}

function Thread({
  entries,
  projects,
  id,
  save,
  openProject,
  openItem,
  propose,
  arrive,
}: {
  entries: PlanningEntry[];
  projects: readonly Project[];
  id: string;
  save: SavePlan;
  openProject: (id: string) => void;
  openItem: (p: Project, item: string) => void;
  propose: () => void;
  /** The owner came back to it from another page of the window, so it takes the focus. */
  arrive: boolean;
}) {
  const { idea, turns, ended } = conversation(entries, id);
  const can = stillTo(ended);
  const became = ended && becameWords(ended, projects);
  const [compare, setCompare] = useState(false);
  const [kind, setKind] = useState<Turn["kind"]>("Note");
  const [source, setSource] = useState("");
  const [text, write] = useState(() => unsent.get(id) ?? "");
  const [placing, place] = useState(false);
  const [full, setFull] = useState(false);
  const alternatives = turns.filter((t) => t.kind === "Alternative");
  const transcript = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const message = useRef<HTMLTextAreaElement>(null);
  const put = useRef<HTMLButtonElement>(null);
  /** What takes the focus once it can: while Hub saves, the whole window is disabled. */
  const next = useRef<RefObject<HTMLElement | null> | undefined>(arrive ? heading : undefined);
  useEffect(() => {
    const to = next.current?.current;
    if (!to || to.matches(":disabled")) return;
    next.current = undefined;
    to.focus();
  });
  const alert = useRef<HTMLParagraphElement>(null);
  const length = turns.length;
  useEffect(() => {
    if (length && transcript.current)
      transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [length]);
  function setText(value: string) {
    write(value);
    setFull(false);
    if (value.trim()) unsent.set(id, value);
    else unsent.delete(id);
  }
  /** Nothing ends the conversation while there is a message in the box, which would be lost. */
  function first(go: () => void) {
    if (!text.trim()) return go();
    setFull(true);
    message.current?.focus();
    // The line that says why is below the box.
    requestAnimationFrame(() => alert.current?.scrollIntoView({ block: "nearest" }));
  }
  async function end(action: Parameters<SavePlan>[0]) {
    if (await save(action)) {
      place(false);
      next.current = heading;
    }
  }
  const thread = messagesIn(entries, id);
  return (
    <div className="reading">
      <small>
        <Parts
          parts={[
            idea.category,
            `${thread.length} ${thread.length === 1 ? "message" : "messages"}`,
          ]}
        />
      </small>
      <h2 ref={heading} tabIndex={-1}>
        <bdi>{idea.title}</bdi>
      </h2>
      {became && (
        <p>
          <Named text={became.words} name={became.name} />
        </p>
      )}
      {placing ? (
        <PutIn
          projects={projects}
          cancel={() => {
            place(false);
            next.current = put;
          }}
          put={(projectId) => first(() => void end({ type: "move", ideaId: id, projectId }))}
        />
      ) : (
        <div className="actions">
          {became?.to && (
            <button
              type="button"
              onClick={() => {
                const { project, item } = became.to ?? {};
                if (project && item) openItem(project, item);
                else if (project) openProject(project.id);
              }}
            >
              {became.to.label}
            </button>
          )}
          {can.includes("promote") && (
            <button type="button" onClick={() => first(propose)}>
              Make it a project
            </button>
          )}
          {can.includes("move") && projects.length > 0 && (
            <button type="button" ref={put} onClick={() => first(() => place(true))}>
              Put it in a project…
            </button>
          )}
          {can.includes("drop") && (
            <button
              type="button"
              onClick={() => first(() => void end({ type: "drop", ideaId: id }))}
            >
              Drop
            </button>
          )}
          {can.includes("back") && (
            <button type="button" onClick={() => void end({ type: "back", ideaId: id })}>
              Put back
            </button>
          )}
          {alternatives.length >= 2 && (
            <button type="button" aria-pressed={compare} onClick={() => setCompare(!compare)}>
              {compare ? "Hide comparison" : "Compare alternatives"}
            </button>
          )}
        </div>
      )}
      {compare && (
        <div className="comparison">
          {alternatives.map((a, i) => (
            <article key={i}>
              <b>Option {i + 1}</b>
              <Markdown text={a.text} />
              <small>{a.source}</small>
            </article>
          ))}
        </div>
      )}
      <div className="transcript" role="log" ref={transcript} aria-label="Conversation">
        {thread.map((entry, i) => {
          const { label, text } = underMessage(entry);
          return (
            <div key={entry.requestId}>
              <Message entry={entry} n={i + 1} />
              <p className="reply">
                <b>
                  <bdi>{label}</bdi>
                </b>{" "}
                {text}
              </p>
            </div>
          );
        })}
      </div>
      {can.includes("turn") && (
        <form
          className="composer"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await save({ type: "turn", ideaId: id, kind, text, source })) {
              setText("");
              setSource("");
              next.current = message;
            }
          }}
        >
          <div className="pair">
            <label>
              Turn type
              <select value={kind} onChange={(e) => setKind(e.target.value as Turn["kind"])}>
                {topics.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            <label>
              Source or reference
              <input
                required={kind === "Research"}
                value={source}
                onChange={(e) => setSource(e.target.value)}
                placeholder={kind === "Research" ? "Required for research" : "Optional"}
                maxLength={500}
              />
            </label>
          </div>
          <label>
            Message
            <textarea
              required
              ref={message}
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={4000}
            />
          </label>
          {full && (
            <p role="alert" ref={alert}>
              Send this message first, or clear it.
            </p>
          )}
          <footer>
            <button type="submit" className="primary">
              Send message
            </button>
          </footer>
        </form>
      )}
    </div>
  );
}

/** Where a loose idea goes, and who can read it from then on (SECURITY, "Ideas"). */
function PutIn({
  projects,
  cancel,
  put,
}: {
  projects: readonly Project[];
  cancel: () => void;
  put: (projectId: string) => void;
}) {
  const [chosen, choose] = useState(projects.length === 1 ? projects[0]?.id : undefined);
  const select = useRef<HTMLSelectElement>(null);
  useEffect(() => select.current?.focus(), []);
  const project = projects.find((p) => p.id === chosen);
  return (
    <form
      className="idea-put"
      onSubmit={(e) => {
        e.preventDefault();
        if (project) put(project.id);
      }}
    >
      <label>
        Project
        <select
          ref={select}
          required
          value={chosen ?? ""}
          onChange={(e) => choose(e.target.value || undefined)}
        >
          <option value="">Choose a project</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
      </label>
      <p role="status">
        Agents that work in {project ? <bdi>{project.title}</bdi> : "that project"} can then read
        all of this, every message included. It goes on as an idea there, and can't be taken out
        again.
      </p>
      <div className="actions">
        <button type="button" onClick={cancel}>
          Cancel
        </button>
        <button type="submit">Put it in the project</button>
      </div>
    </form>
  );
}

/** Which ideas the list shows: all, those in no project, or those of one project by its ID. */
type Shown = "all" | "none" | (string & {});

/** The one list of ideas (H38, B65): those in no project yet and those of every project. */
export function Ideas({
  entries,
  projects,
  selected,
  select,
  openProject,
  openItem,
  openTriage,
  add,
  save,
}: {
  entries: PlanningEntry[];
  projects: readonly Project[];
  selected?: string | undefined;
  select: (id: string) => void;
  openProject: (id: string) => void;
  openItem: (p: Project, item: string) => void;
  openTriage: (project?: string) => void;
  /** Opens the form for a new idea, for this project when there is one. */
  add: (project?: string) => void;
  save: SavePlan;
}) {
  /** What a project would start with. `read` is how many messages the owner had seen by then. */
  const [draft, setDraft] = useState<{ id: string; proposal: Proposal; read: number }>();
  const [arrive, setArrive] = useState(false);
  const [shown, show] = useState<Shown>("all");
  const pane = useRef<HTMLDivElement>(null);
  const one = projects.find((p) => p.id === shown);
  const list = useMemo(
    () =>
      one
        ? ideaList([one], [])
        : shown === "none"
          ? ideaList([], entries)
          : ideaList(projects, entries),
    [one, shown, projects, entries],
  );
  const withIdeas = useMemo(
    () => projects.filter((p) => p.id === shown || ideaList([p], []).ideas.length),
    [projects, shown],
  );
  const loose = entries.some(({ action: a }) => a.type === "idea");
  const waits = waitWords(list.waiting);
  const id =
    entries.find((e) => e.requestId === selected && e.action.type === "idea")?.requestId ??
    list.ideas.find((row) => !row.project)?.id;
  if (draft) {
    const since = messagesIn(entries, draft.id).slice(draft.read);
    return (
      <Promotion
        since={since.map((entry, i) => (
          <Message key={entry.requestId} entry={entry} n={draft.read + i + 1} />
        ))}
        category={conversation(entries, draft.id).idea.category}
        all={definitions(entries)}
        initial={draft.proposal}
        cancel={() => {
          setArrive(true);
          setDraft(undefined);
        }}
        promote={async (proposal) => {
          const made = await save({ type: "promote", ideaId: draft.id, draft: proposal });
          if (made?.projectId) {
            setDraft(undefined);
            openProject(made.projectId);
          }
        }}
      />
    );
  }
  function row(idea: IdeaRow, became?: { short: string; name?: string }) {
    const { title, by, project } = idea;
    return (
      <button
        type="button"
        className="ticket"
        key={idea.id}
        aria-pressed={project ? undefined : id === idea.id}
        onClick={() => {
          if (project) return openItem(project, idea.item.id);
          setArrive(false);
          select(idea.id);
          // In a narrow window what it opens is below the list.
          requestAnimationFrame(() => pane.current?.scrollIntoView({ block: "nearest" }));
        }}
      >
        <small>
          {became ? (
            <Named text={became.short} name={became.name} />
          ) : (
            <Parts
              parts={[
                project ? project.title : "No project yet",
                project && idea.key,
                by?.agent && `from ${by.agent}`,
              ]}
            />
          )}
        </small>
        <b>
          <bdi>{title}</bdi>
          {project && <ChevronRight size={15} aria-hidden="true" />}
        </b>
      </button>
    );
  }
  return (
    <div className="plan-split ideas">
      <div className="plan-index">
        <button className="primary" type="button" onClick={() => add(one?.id)}>
          New idea
        </button>
        {(withIdeas.length > 1 || (withIdeas.length > 0 && loose)) && (
          <label>
            Show
            <select value={shown} onChange={(e) => show(e.target.value)}>
              <option value="all">All ideas</option>
              <option value="none">No project yet</option>
              {withIdeas.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
        )}
        {waits && (
          <button type="button" className="text-link" onClick={() => openTriage(one?.id)}>
            {waits}
          </button>
        )}
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it */}
        <section className="idea-list" aria-label="Ideas" tabIndex={0}>
          {list.ideas.map((idea) => row(idea))}
          {!list.ideas.length && <p className="quiet">No ideas here yet.</p>}
          {list.ended.length > 0 && (
            <details>
              <summary>What became of {list.ended.length} more</summary>
              {list.ended.map((idea) => row(idea, becameWords(idea.ended, projects)))}
            </details>
          )}
        </section>
      </div>
      <div ref={pane} className="idea-pane">
        {id ? (
          <Thread
            key={id}
            id={id}
            entries={entries}
            projects={projects}
            save={(action) => {
              // The first idea opens unasked. Once it is dropped or moved it isn't first any more.
              if (id !== selected) select(id);
              return save(action);
            }}
            openProject={openProject}
            openItem={openItem}
            arrive={arrive}
            propose={() =>
              setDraft({
                id,
                proposal: preview(entries, id),
                read: messagesIn(entries, id).length,
              })
            }
          />
        ) : (
          <div className="blank">
            <p>
              {list.ideas.length
                ? "Choose an idea to open it in its project."
                : "Add an idea to keep it here. It can become a project later, or go into one."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

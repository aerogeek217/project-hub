import { type RefObject, useEffect, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Action, PlanningEntry, Proposal, Turn } from "../../packages/contracts/planning";
import { topics } from "../../packages/contracts/planning";
import { wontDo } from "../../packages/core/answerNames";
import { moment } from "../../packages/core/dates";
import { becameWords, type Planned } from "../../packages/core/ideaPage";
import {
  isOld,
  type KeptHere,
  keptOn,
  touchedFree,
  untouchedWords,
} from "../../packages/core/oldIdeas";
import {
  conversation,
  definitions,
  messagesIn,
  preview,
  stillTo,
  underMessage,
  wroteWords,
} from "../../packages/core/planning";
import { quoted } from "../../packages/core/requests";
import { useAnswerDesk } from "./Answers";
import type { CameBy } from "./IdeaView";
import { KeyText } from "./KeyText";
import { Markdown } from "./Markdown";
import { Promotion } from "./Promotion";
import { firstClick } from "./press";
import { Named, Parts } from "./Said";
import { agoFrom } from "./time";

/** A message the owner typed and didn't send, by idea, so looking at another one loses nothing. */
const unsent = new Map<string, string>();
/** What a project would start with, as the owner has changed it so far. */
type Draft = {
  proposal: Proposal;
  /** The same from the conversation alone. */
  start: Proposal;
  template: string;
  /** How many messages they had seen by then. */
  read: number;
};
/** The same for that, until it is a project or they cancel it. */
const drafts = new Map<string, Draft>();

/** A message as it was written, with who wrote it. `n` is its place in the conversation. */
function Message({ entry: { action: a, at, by }, n }: { entry: PlanningEntry; n: number }) {
  if (a.type !== "idea" && a.type !== "turn") return null;
  const what = a.type === "idea" ? "The idea" : a.kind;
  const who = wroteWords(by);
  const from = who === "You" ? "you" : who;
  return (
    <article>
      <small>
        <Parts
          parts={[
            <Named key="who" text={`${n}. ${what}${from ? ` from ${from}` : ""}`} name={who} />,
            moment(at),
          ]}
        />
      </small>
      <p>{a.text}</p>
      {a.type === "turn" && a.source && (
        <small>
          Source: <bdi>{a.source}</bdi>
        </small>
      )}
    </article>
  );
}

type Props = {
  id: string;
  entries: PlanningEntry[];
  projects: readonly Project[];
  now: number;
  /** Saves one of the owner's writes to the journal of ideas, and shows what it left. */
  plan: (action: Action) => Promise<Planned>;
  /** Opens the project an idea became. */
  openMade: (id: string) => Promise<void>;
  openProject: (p: Project) => void;
  openItem: (p: Project, item: string) => void;
  /** Which ones the owner has kept for later, and what keeps this one. */
  kept: KeptHere;
  keep: (id: string) => void;
  work?: CameBy;
};
/**
 * An idea that belongs to no project, in the panel (H38, B65, B132): what it says, what can become
 * of it, and the conversation about it.
 */
export function LooseIdea(props: Props) {
  const { id, entries, projects, now, plan, openMade, openProject, openItem } = props;
  const { kept, keep, work } = props;
  const answers = useAnswerDesk();
  const [draft, showDraft] = useState(() => drafts.get(id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [compare, setCompare] = useState(false);
  const [kind, setKind] = useState<Turn["kind"]>("Note");
  const [source, setSource] = useState("");
  const [text, write] = useState(() => unsent.get(id) ?? "");
  const [full, setFull] = useState(false);
  const [talk, setTalk] = useState(() => messagesIn(entries, id).length > 1 || unsent.has(id));
  const heading = useRef<HTMLHeadingElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const message = useRef<HTMLTextAreaElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  /** What takes the focus once it can: while Hub saves, everything here is off. */
  const next = useRef<RefObject<HTMLElement | null>>(undefined);
  useEffect(() => {
    const to = next.current?.current;
    if (!to || to.matches(":disabled")) return;
    next.current = undefined;
    to.focus();
  });
  const { idea, turns, ended } = conversation(entries, id);
  const can = stillTo(ended);
  const became = ended && becameWords(ended, projects);
  const alternatives = turns.filter((t) => t.kind === "Alternative");
  const thread = messagesIn(entries, id);
  const first = entries.find((e) => e.requestId === id);
  const who = first && wroteWords(first.by);
  // A long one shows its end, where the owner goes on.
  const length = thread.length;
  useEffect(() => {
    if (length && talk && transcript.current)
      transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [length, talk]);

  async function save(action: Action) {
    setBusy(true);
    try {
      const saved = await plan(action);
      setError(saved.ok ? "" : saved.text);
      // It is refused when somebody has written since, which the owner reads before they go on.
      if (!saved.ok) setTalk(true);
      return saved.ok ? saved.entry : undefined;
    } finally {
      setBusy(false);
    }
  }
  function setDraft(value: Draft | undefined) {
    showDraft(value);
    if (value) drafts.set(id, value);
    else drafts.delete(id);
  }
  function setText(value: string) {
    write(value);
    setFull(false);
    if (value.trim()) unsent.set(id, value);
    else unsent.delete(id);
  }
  /** Nothing ends the conversation while there is a message in the box, which would be lost. */
  function sentFirst(go: () => void) {
    if (!text.trim()) return go();
    setTalk(true);
    setFull(true);
    // The box can be folded away still, and the line that says why is below it.
    requestAnimationFrame(() => {
      message.current?.focus();
      alert.current?.scrollIntoView({ block: "nearest" });
    });
  }
  async function end(action: Action) {
    if (!(await save(action))) return false;
    next.current = heading;
    return true;
  }
  async function drop() {
    if (!(await end({ type: "drop", ideaId: id }))) return;
    const line = { id, projectId: "", open: { idea: id, label: "Open" } };
    const name = quoted(idea.title, 60);
    work?.done?.();
    const undo = async () => {
      answers.say({ ...line, text: "Taking it back…", busy: true });
      const back = await plan({ type: "back", ideaId: id });
      answers.say({ ...line, text: back.ok ? `${name} is an idea again.` : back.text });
    };
    answers.say({ ...line, text: `${name} won't be done.`, undo: () => void undo() });
  }

  function keepIt() {
    keep(id);
    const line = { id, projectId: "", open: { idea: id, label: "Open" } };
    answers.say({ ...line, text: keptOn(quoted(idea.title, 60)) });
    // The line above goes, and the focus stays in the panel.
    next.current = heading;
    work?.done?.();
  }
  const touched = touchedFree(entries, id, kept);

  if (draft && !ended) {
    const since = thread.slice(draft.read);
    return (
      <div className="panel-body work loose-idea">
        {error && <p role="alert">{error}</p>}
        <fieldset disabled={busy}>
          <Promotion
            since={since.map((entry, i) => (
              <Message key={entry.requestId} entry={entry} n={draft.read + i + 1} />
            ))}
            category={idea.category}
            all={definitions(entries)}
            initial={draft.start}
            draft={draft.proposal}
            template={draft.template}
            change={(proposal, template) => setDraft({ ...draft, proposal, template })}
            cancel={() => {
              setDraft(undefined);
              setError("");
              next.current = heading;
            }}
            promote={async () => {
              const made = await save({ type: "promote", ideaId: id, draft: draft.proposal });
              if (made) setDraft(undefined);
              if (made?.projectId)
                await openMade(made.projectId).catch(() =>
                  setError("Hub made the project, but can't open it. Load the page again."),
                );
            }}
          />
        </fieldset>
      </div>
    );
  }
  return (
    <fieldset className="panel-body work loose-idea" disabled={busy}>
      <h2 ref={heading} tabIndex={-1}>
        <bdi>{idea.title}</bdi>
      </h2>
      {idea.text !== idea.title && (
        <p className="panel-text idea-text">
          <KeyText text={idea.text} />
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <section className="idea-view" aria-label="What would you like to do with this?">
        {first && (
          <p className="dim">
            {who && (
              <>
                From <bdi>{who === "You" ? "you" : who}</bdi>,{" "}
              </>
            )}
            {agoFrom(Date.parse(first.at), now)}.
          </p>
        )}
        {became && (
          <p>
            <Named text={became.words} name={became.name} />
          </p>
        )}
        {(became?.to || can.includes("back")) && (
          <div className="actions">
            {became?.to && (
              <button
                type="button"
                onClick={() => {
                  const { project, item } = became.to ?? {};
                  if (project && item) openItem(project, item);
                  else if (project) openProject(project);
                }}
              >
                {became.to.label}
              </button>
            )}
            {can.includes("back") && (
              <button type="button" onClick={() => void end({ type: "back", ideaId: id })}>
                Put back
              </button>
            )}
          </div>
        )}
        {!ended && (
          <>
            <h3>What would you like to do with this?</h3>
            {touched && isOld(touched, now) && (
              <p className="hint">{untouchedWords(touched, now, work?.left)}</p>
            )}
            <div className="idea-choice">
              <b>A project of its own</b>
              <p>
                It gets its own page, epics and issues. You see what it starts with before Hub makes
                it.
              </p>
              <button
                type="button"
                className="soft"
                onClick={() =>
                  sentFirst(() => {
                    setError("");
                    const start = preview(entries, id);
                    setDraft({ proposal: start, start, template: "", read: thread.length });
                  })
                }
              >
                Make it a project…
              </button>
            </div>
            {projects.length > 0 && (
              <PutIn
                projects={projects}
                put={(projectId) =>
                  sentFirst(() => void end({ type: "move", ideaId: id, projectId }))
                }
              />
            )}
            <div className="idea-more">
              <button type="button" className="text-link" onClick={firstClick(keepIt)}>
                Keep for later
              </button>
              <button
                type="button"
                className="text-link"
                onClick={firstClick(() => sentFirst(() => void drop()))}
              >
                {wontDo}
              </button>
            </div>
          </>
        )}
      </section>
      <div className="folds">
        <details
          className="fold"
          open={talk}
          onToggle={(e) => {
            if (e.target === e.currentTarget) setTalk(e.currentTarget.open);
          }}
        >
          <summary>
            Conversation
            <span> ({thread.length === 1 ? "1 message" : `${thread.length} messages`})</span>
          </summary>
          <div className="fold-body">
            {alternatives.length >= 2 && (
              <div className="actions">
                <button type="button" aria-pressed={compare} onClick={() => setCompare(!compare)}>
                  {compare ? "Hide comparison" : "Compare alternatives"}
                </button>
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
                    Kind of message
                    <select value={kind} onChange={(e) => setKind(e.target.value as Turn["kind"])}>
                      {topics.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Where it's from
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
                  {/* It is kept when the panel closes, so nothing in it is lost. */}
                  <textarea
                    required
                    ref={message}
                    value={text}
                    data-saved={text}
                    onChange={(e) => setText(e.target.value)}
                    maxLength={4000}
                  />
                </label>
                {full && (
                  <p role="alert" ref={alert}>
                    Send this message first, or clear it.
                  </p>
                )}
                <button type="submit" className="soft">
                  Send message
                </button>
              </form>
            )}
          </div>
        </details>
      </div>
    </fieldset>
  );
}

/** Where a loose idea goes, and who can read it from then on (SECURITY, "Ideas"). */
function PutIn({
  projects,
  put,
}: {
  projects: readonly Project[];
  put: (projectId: string) => void;
}) {
  const [chosen, choose] = useState(projects.length === 1 ? projects[0]?.id : undefined);
  const project = projects.find((p) => p.id === chosen);
  return (
    <form
      className="idea-choice"
      onSubmit={(e) => {
        e.preventDefault();
        if (project) put(project.id);
      }}
    >
      <b>An idea in a project</b>
      <p>It waits there until you plan it.</p>
      <div className="idea-into">
        <select
          aria-label="Project"
          required
          value={project?.id ?? ""}
          onChange={(e) => choose(e.target.value || undefined)}
        >
          <option value="">Choose a project</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
        <button type="submit" className="soft">
          Put it there
        </button>
      </div>
      <p role="status">
        Agents that work in {project ? <bdi>{project.title}</bdi> : "that project"} can then read
        all of this, every message included. It can't be taken out again.
      </p>
    </form>
  );
}

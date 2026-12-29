import { type ReactNode, type RefObject, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Action, PlanningEntry, Turn } from "../../packages/contracts/planning";
import { messageMost, sourceMost, topics } from "../../packages/contracts/planning";
import { addWords, wontDo } from "../../packages/core/answerNames";
import type { Becomes } from "../../packages/core/becomes";
import { leavesWords } from "../../packages/core/cloudSays";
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
  asPutIn,
  conversation,
  definitions,
  messagesIn,
  notYours,
  preview,
  stillTo,
  underMessage,
  wroteWords,
} from "../../packages/core/planning";
import { quoted } from "../../packages/core/requests";
import { useAnswerDesk } from "./Answers";
import { enterSends } from "./enterSends";
import type { CameBy } from "./IdeaView";
import { useMessage, useStart } from "./ideaTyping";
import { KeyText } from "./KeyText";
import { LongLine, LongText } from "./LongText";
import { Promotion } from "./Promotion";
import { firstClick } from "./press";
import { Named, Parts } from "./Said";
import { useSyncOf } from "./syncing";
import { agoFrom } from "./time";
import { askWords, WorkOnThis } from "./WorkOnThis";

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
  /** Puts it in a project, and makes it there what the owner chose. Without that it is an idea there. */
  put: (projectId: string, to?: Becomes) => Promise<Planned>;
  /** Opens the project an idea became. */
  openMade: (id: string) => Promise<void>;
  openProject: (p: Project) => void;
  openItem: (p: Project, item: string) => void;
  /** Which ones the owner has kept for later, and what keeps this one. */
  kept: KeptHere;
  /** Gives what takes it back. */
  keep: (id: string) => () => void;
  work?: CameBy;
};
/**
 * An idea that belongs to no project, in the panel (H38, B65, B132): what it says, what can become
 * of it, and the conversation about it.
 */
export function LooseIdea(props: Props) {
  const { id, now, plan, put, openMade, openProject, openItem, kept, keep, work } = props;
  const [held, hold] = useState<Pick<Props, "entries" | "projects">>();
  const { entries, projects } = held ?? props;
  const answers = useAnswerDesk();
  const [draft, setDraft] = useStart(id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [compare, setCompare] = useState(false);
  const { idea, ended } = conversation(entries, id);
  const { kind, source, text, sending, write, send } = useMessage(id, idea.title);
  /** Why something else has to wait for the message. */
  const [full, setFull] = useState<string>();
  const [talk, setTalk] = useState(() => messagesIn(entries, id).length > 1 || !!text);
  const heading = useRef<HTMLHeadingElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const message = useRef<HTMLTextAreaElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  /** What takes the focus once it can: while Hub saves, everything here is off. */
  const next = useRef<RefObject<HTMLElement | null>>(undefined);
  /** What the owner pressed for a save that was refused. It was off meanwhile, so it lost the focus. */
  const pressed = useRef<HTMLElement>(undefined);
  useEffect(() => {
    if (busy) return;
    const was = pressed.current;
    pressed.current = undefined;
    const at = document.activeElement;
    // What is new in the conversation has the focus by now, if that is why.
    if (was?.isConnected && (!at || at === document.body)) was.focus();
    // It was in a menu that is closed again.
    if (was && document.activeElement === document.body) heading.current?.focus();
    const to = next.current?.current;
    if (!to || to.matches(":disabled")) return;
    next.current = undefined;
    to.focus();
  });
  const can = stillTo(ended);
  const became = ended && becameWords(ended, projects);
  const thread = messagesIn(entries, id);
  const alternatives = thread.flatMap((entry, i) =>
    entry.action.type === "turn" && entry.action.kind === "Alternative"
      ? [<Message key={entry.requestId} entry={entry} n={i + 1} />]
      : [],
  );
  const first = entries.find((e) => e.requestId === id);
  const who = first && wroteWords(first.by);
  // A long one shows its end, where the owner goes on.
  const length = thread.length;
  useEffect(() => {
    if (length && talk && transcript.current)
      transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [length, talk]);

  /** It is refused when someone has written since, which the owner reads before they go on. */
  function refused(why: string, from: Element | null) {
    setError(why);
    setTalk(true);
    if (from instanceof HTMLElement) pressed.current = from;
  }
  async function save(action: Action) {
    const from = document.activeElement;
    setBusy(true);
    try {
      const saved = await plan(action);
      if (!saved.ok) return refused(saved.text, from);
      setError("");
      return saved.entry;
    } finally {
      setBusy(false);
    }
  }
  async function sendIt() {
    const from = document.activeElement;
    setFull(undefined);
    const saved = await send(async (turn) => {
      const sent = plan({ type: "turn", ideaId: id, ...turn });
      answers.waitFor(sent.then(({ ok }) => ok));
      const is = await sent;
      if (is.ok) setError("");
      else refused(is.text, from);
      return is.ok;
    });
    // They can go on with the next one, unless they are somewhere else by then.
    const at = document.activeElement;
    if (saved && (at === from || at === document.body)) message.current?.focus();
  }
  /** Nothing ends the conversation while there is a message in the box, which would be lost. */
  function sentFirst(go: () => void) {
    if (!text.trim() && !sending) return go();
    setTalk(true);
    setFull(
      sending
        ? "Your message is still being sent. Try again in a moment."
        : "Send this message first, or clear it.",
    );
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
    const undo = () =>
      answers.goBack(line, async () => {
        const back = await plan({ type: "back", ideaId: id });
        if (back.ok) return { ok: true, text: `Undone. ${name} is an idea again.` };
        return { ok: false, text: back.text, again: true };
      });
    answers.say({ ...line, text: `You decided not to do ${name}.`, undo });
  }

  /** Puts it in a project, where it becomes what the owner chose, and goes on there with them. */
  async function putIt(projectId: string, to?: Becomes) {
    const from = document.activeElement;
    setBusy(true);
    // It ends here with the first of two writes, and what is on screen waits for the second.
    hold({ entries, projects });
    try {
      const saved = await put(projectId, to);
      if (!saved.ok) return refused(saved.text, from);
      const { into } = saved.entry;
      setError("");
      next.current = heading;
      if (into) work?.done?.({ project: into.projectId, item: into.item });
    } finally {
      hold(undefined);
      setBusy(false);
    }
  }
  function keepIt() {
    const back = keep(id);
    const line = { id, projectId: "", open: { idea: id, label: "Open" } };
    const name = quoted(idea.title, 60);
    const undo = () =>
      answers.goBack(line, async () => {
        back();
        return { ok: true, text: `Undone. ${name} is still an idea.` };
      });
    answers.say({ ...line, text: keptOn(name), undo });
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
            theirs={notYours(thread.slice(0, draft.read))}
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
                  setError(
                    "Hub created the project but can't open it. Press Ctrl+R, or Cmd+R on a Mac, to reload Hub.",
                  ),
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
      <div className="idea-view">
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
                Restore
              </button>
            )}
          </div>
        )}
        {!ended && (
          <>
            <WorkOnFree
              id={id}
              entries={entries}
              projects={projects}
              now={now}
              busy={busy}
              notes={
                touched &&
                isOld(touched, now) && (
                  <p className="hint">{untouchedWords(touched, now, work?.left)}</p>
                )
              }
              put={(project, to) => sentFirst(() => void putIt(project, to))}
              keep={keepIt}
              drop={() => sentFirst(() => void drop())}
            />
            <p className="idea-own">
              <button
                type="button"
                className="text-link"
                onClick={() =>
                  sentFirst(() => {
                    setError("");
                    const start = preview(entries, id);
                    setDraft({ proposal: start, start, template: "", read: thread.length });
                  })
                }
              >
                Convert to project…
              </button>
            </p>
          </>
        )}
      </div>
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
            {compare && <div className="comparison">{alternatives}</div>}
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
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendIt();
                }}
              >
                <div className="pair">
                  <label>
                    Kind of message
                    <select
                      value={kind}
                      onChange={(e) => write({ kind: e.target.value as Turn["kind"] })}
                    >
                      {topics.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                  </label>
                  <div>
                    <LongLine
                      label="Where it's from"
                      required={kind === "Research"}
                      value={source}
                      data-saved={source}
                      onChange={(e) => write({ source: e.target.value })}
                      placeholder={kind === "Research" ? "Required for research" : "Optional"}
                      most={sourceMost}
                      to="send"
                    />
                  </div>
                </div>
                {/* It is kept when the panel closes, so nothing in it is lost. */}
                <LongText
                  label="Message"
                  required
                  box={message}
                  value={text}
                  data-saved={text}
                  onKeyDown={enterSends}
                  onChange={(e) => {
                    write({ text: e.target.value });
                    setFull(undefined);
                  }}
                  most={messageMost}
                  to="send"
                />
                {full && (
                  <p role="alert" ref={alert}>
                    {full}
                  </p>
                )}
                <button type="submit" className="soft" aria-disabled={sending || undefined}>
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

type StepProps = Pick<Props, "id" | "entries" | "projects" | "now"> & {
  busy: boolean;
  /** What the owner has to know first. */
  notes: ReactNode;
  put: (projectId: string, to?: Becomes) => void;
  keep: () => void;
  drop: () => void;
};
/**
 * The same step as for an idea in a project (B153). It asks first which one, and says who can read
 * all of it there from then on (SECURITY, "Ideas"). Later and no leave it where it is.
 */
function WorkOnFree({ id, entries, projects, now, busy, notes, put, keep, drop }: StepProps) {
  const at = useId();
  const [chosen, choose] = useState(projects.length === 1 ? projects[0]?.id : undefined);
  const field = useRef<HTMLSelectElement>(null);
  const project = projects.find((p) => p.id === chosen);
  const synced = useSyncOf(project?.id ?? "");
  const goesUp = synced && synced.state.is !== "off";
  /** The project with this in it, so that the line above the buttons says what would be. */
  const there = useMemo(
    () => project && asPutIn(entries, id, project, new Date()),
    [entries, id, project],
  );
  return (
    <section className="work-on" aria-labelledby={`${at}-ask`} aria-busy={busy}>
      <h3 id={`${at}-ask`} tabIndex={-1}>
        {askWords}
      </h3>
      {notes}
      {projects.length > 0 && (
        <>
          <div className="work-rows">
            <label>
              <span>Project</span>
              <select
                ref={field}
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
            </label>
          </div>
          <p className="hint" role="status" id={`${at}-says`}>
            Agents working in {project ? <bdi>{project.title}</bdi> : "that project"} will be able
            to read all of this, including every message.{goesUp && ` ${leavesWords}`} You can't
            take it back out.
          </p>
        </>
      )}
      {project && there ? (
        <WorkOnThis
          key={project.id}
          within={{ says: `${at}-says` }}
          project={there.project}
          item={there.item}
          now={now}
          advice={undefined}
          theirs
          busy={busy}
          give={(to) =>
            to.to === "idea" ? keep() : to.to === "drop" ? drop() : put(project.id, to)
          }
          more={[{ label: "Add as idea", run: () => put(project.id) }]}
        />
      ) : (
        <div className="actions work-answers">
          {projects.length > 0 && (
            <button
              type="button"
              className="primary"
              aria-disabled={!project || undefined}
              aria-describedby={`${at}-says`}
              onClick={firstClick(() => {
                if (project) put(project.id, { to: "issue", epic: null });
                else field.current?.focus();
              })}
            >
              {addWords.backlog}
            </button>
          )}
          <button type="button" className="soft" onClick={firstClick(keep)}>
            Keep for later
          </button>
          <button type="button" className="soft" onClick={firstClick(drop)}>
            {wontDo}
          </button>
        </div>
      )}
    </section>
  );
}

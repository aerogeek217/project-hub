import { useEffect, useRef, useState } from "react";
import type { PlanningEntry, Proposal, Turn } from "../../packages/contracts/planning";
import { topics } from "../../packages/contracts/planning";
import { conversation, definitions, preview } from "../../packages/core/planning";
import type { SavePlan } from "./Library";
import { Markdown } from "./Markdown";
import { Promotion } from "./Promotion";

const starters = [
  { name: "Freeform", category: "General", prompt: "" },
  {
    name: "Workshop",
    category: "Workshop",
    prompt: "What materials, space and constraints matter most?",
  },
  {
    name: "Software",
    category: "Software",
    prompt: "Who needs this, and what is the smallest useful prototype?",
  },
  {
    name: "Electronics",
    category: "Electronics",
    prompt: "Which inputs, outputs and measurements would verify the design?",
  },
];
function NewIdea({
  entries,
  save,
  cancel,
}: {
  entries: PlanningEntry[];
  save: SavePlan;
  cancel: () => void;
}) {
  const templates = [
    ...starters.map((t) => ({ ...t, id: undefined as string | undefined })),
    ...entries.flatMap(({ action: a, requestId }) =>
      a.type === "idea"
        ? [{ name: `Reuse · ${a.title}`, category: a.category, prompt: a.prompt, id: requestId }]
        : [],
    ),
  ];
  const [pick, setPick] = useState(0);
  const template = templates[pick] ?? templates[0];
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fields = new FormData(e.currentTarget);
        const read = (name: string) => String(fields.get(name) ?? "");
        void save({
          type: "idea",
          title: read("title"),
          text: read("text"),
          category: read("category"),
          prompt: read("prompt"),
          templateId: template?.id,
        });
      }}
    >
      <h2>New idea</h2>
      <p>
        Start a conversation without creating a project. Customize the category and opening question
        to reuse them later.
      </p>
      <label>
        Idea title
        <input required name="title" maxLength={160} />
      </label>
      <div className="pair">
        <label>
          Starting template
          <select value={pick} onChange={(e) => setPick(e.target.selectedIndex)}>
            {templates.map((t, i) => (
              <option key={t.id ?? t.name} value={i}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Category
          <input
            key={pick}
            required
            name="category"
            maxLength={80}
            defaultValue={template?.category}
          />
        </label>
      </div>
      <label>
        Category prompt
        <textarea
          key={pick}
          name="prompt"
          maxLength={1000}
          defaultValue={template?.prompt}
          placeholder="Optional opening question"
        />
      </label>
      <label>
        Opening message
        <textarea required name="text" maxLength={4000} rows={4} />
      </label>
      <footer>
        <button type="button" onClick={cancel}>
          Cancel
        </button>
        <button type="submit" className="primary">
          Start conversation
        </button>
      </footer>
    </form>
  );
}
function Thread({
  entries,
  id,
  save,
  open,
  propose,
}: {
  entries: PlanningEntry[];
  id: string;
  save: SavePlan;
  open: (id: string) => void;
  propose: () => void;
}) {
  const { idea, turns, promotion } = conversation(entries, id);
  const [compare, setCompare] = useState(false);
  const [kind, setKind] = useState<Turn["kind"]>("Note");
  const [source, setSource] = useState("");
  const [text, setText] = useState("");
  const alternatives = turns.filter((t) => t.kind === "Alternative");
  const transcript = useRef<HTMLDivElement>(null);
  const length = turns.length;
  useEffect(() => {
    if (length && transcript.current)
      transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [length]);
  const thread = entries.flatMap((e) => {
    const a = e.action;
    if (a.type === "idea" && e.requestId === id)
      return [{ kind: "Opening", text: a.text, source: "", entry: e }];
    if (a.type === "turn" && a.ideaId === id)
      return [{ kind: String(a.kind), text: a.text, source: a.source, entry: e }];
    return [];
  });
  return (
    <div className="reading">
      <small>
        {idea.category} · {thread.length} messages · Offline prompts
      </small>
      <h2>{idea.title}</h2>
      <div className="actions">
        {promotion?.projectId ? (
          <button type="button" onClick={() => open(promotion.projectId ?? "")}>
            Open project
          </button>
        ) : (
          <button type="button" onClick={propose}>
            Preview promotion
          </button>
        )}
        {alternatives.length >= 2 && (
          <button type="button" aria-pressed={compare} onClick={() => setCompare(!compare)}>
            {compare ? "Hide comparison" : "Compare alternatives"}
          </button>
        )}
      </div>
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
      {promotion && <p>Promoted · The original conversation is preserved.</p>}
      <div className="transcript" role="log" ref={transcript} aria-label="Conversation">
        {thread.map(({ kind, text, source, entry }, i) => (
          <div key={entry.requestId}>
            <article>
              <small>
                Turn {i + 1} · {kind} · {new Date(entry.at).toLocaleString()}
              </small>
              <p>{text}</p>
              {source && <small>Source · {source}</small>}
            </article>
            <p className="reply">
              <b>Guide</b> {entry.reply}
            </p>
          </div>
        ))}
      </div>
      {!promotion && (
        <form
          className="composer"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await save({ type: "turn", ideaId: id, kind, text, source })) {
              setText("");
              setSource("");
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
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={4000}
            />
          </label>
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
export function Ideas({
  entries,
  selected,
  select,
  open,
  save,
}: {
  entries: PlanningEntry[];
  selected?: string;
  select: (id: string) => void;
  open: (id: string) => void;
  save: SavePlan;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<Proposal>();
  const ideas = entries.filter((e) => e.action.type === "idea").reverse();
  const id = ideas.find((e) => e.requestId === selected)?.requestId ?? ideas[0]?.requestId;
  if (adding)
    return (
      <NewIdea
        entries={entries}
        cancel={() => setAdding(false)}
        save={async (action) => {
          const entry = await save(action);
          if (entry) {
            select(entry.requestId);
            setAdding(false);
          }
          return entry;
        }}
      />
    );
  if (draft && id)
    return (
      <Promotion
        category={conversation(entries, id).idea.category}
        all={definitions(entries)}
        initial={draft}
        cancel={() => setDraft(undefined)}
        promote={async (draft) => {
          const accepted = await save({ type: "promote", ideaId: id, draft });
          if (accepted?.projectId) {
            setDraft(undefined);
            open(accepted.projectId);
          }
        }}
      />
    );
  return (
    <div className="plan-split">
      <div className="plan-index">
        <button className="primary" type="button" onClick={() => setAdding(true)}>
          New idea
        </button>
        {ideas.map(
          (e) =>
            e.action.type === "idea" && (
              <button
                type="button"
                className="ticket"
                key={e.requestId}
                aria-pressed={id === e.requestId}
                onClick={() => select(e.requestId)}
              >
                <small>
                  {e.action.category} ·{" "}
                  {conversation(entries, e.requestId).promotion ? "Promoted" : "Exploring"}
                </small>
                <b>{e.action.title}</b>
              </button>
            ),
        )}
      </div>
      {id ? (
        <Thread
          key={id}
          id={id}
          entries={entries}
          save={save}
          open={open}
          propose={() => setDraft(preview(entries, id))}
        />
      ) : (
        <div className="blank">
          <h2>Start with a question</h2>
          <p>
            Capture an idea, compare alternatives and collect evidence before you commit to a
            project.
          </p>
        </div>
      )}
    </div>
  );
}

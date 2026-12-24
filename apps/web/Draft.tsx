import { useEffect, useState } from "react";
import type { Fields, Project } from "../../packages/contracts";
import { type DraftRequest, draftResult } from "../../packages/contracts/inference";
import { details } from "../../packages/core";
import {
  dailyCap,
  defaults,
  excerpts,
  generate,
  type Ledger,
  plan,
} from "../../packages/core/inference";
import { fieldNames } from "../../packages/core/projectFields";
import { adapters } from "../../packages/inference";
import { demo, load } from "./catalog";
import { useKept } from "./DiscussionForm";
import { useFold } from "./Fold";
import { Help } from "./Help";
import { Markdown } from "./Markdown";
import { saveFields } from "./saveFields";

let used = 0;
const holds = new Map<string, number>();
const demoLedger: Ledger = {
  reserve(id, _task, _model, maximum) {
    if (used + maximum > dailyCap) return false;
    holds.set(id, maximum);
    used += maximum;
    return true;
  },
  settle(id, actual) {
    used += actual - (holds.get(id) ?? 0);
    holds.delete(id);
  },
};
const errors = {
  budget: "You've used all of today's simulated money. The template is still free.",
  invalid: "Some of these notes aren't there any more. Choose again.",
  conflict: "This project has just changed, so nothing was drafted. Try again.",
  interrupted:
    "The draft was interrupted. It may have used some of the simulated money all the same.",
  storage: "Hub couldn't tell whether the draft was finished. Try again.",
};
type Task = DraftRequest["task"];
type Model = DraftRequest["model"];
/** What it writes into. */
const fieldOf = { resume: "brief", nextAction: "nextAction" } as const;
/** A draft that waits for the owner to use or discard it, and the text it would replace. */
type Written = { text: string; actual: number; task: Task; from: Fields };
export function Draft({ project, update }: { project: Project; update: (p: Project) => void }) {
  // It stays until the owner uses or discards it, whatever else is saved or opened meanwhile.
  const [draft, setDraft] = useKept<Written | undefined>(`draft:${project.id}`, undefined);
  const [task, setTask] = useState<Task>(draft?.task ?? "resume");
  const [models, setModels] = useState<Record<Task, Model>>({ ...defaults });
  const [ticked, select] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [spent, setSpent] = useState<number>();
  const [fold] = useFold("Draft");
  const choices = excerpts(project);
  const sources = ticked.filter((id) => choices.some((one) => one.id === id));
  const input = {
    projectId: project.id,
    expectedRevision: project.revision,
    task,
    model: models[task],
    sources,
  };
  const preview = sources.length ? plan(project, input) : null;
  async function refresh() {
    try {
      const amount = demo ? used : await window.portfolio?.usage();
      setSpent(typeof amount === "number" && Number.isSafeInteger(amount) ? amount : undefined);
    } catch {
      setSpent(undefined);
    }
  }
  useEffect(() => {
    void refresh();
  }, []);
  async function run() {
    setBusy(true);
    setError("");
    try {
      const ask = async (p: Project) => {
        const req = { ...input, expectedRevision: p.revision };
        return draftResult.parse(
          demo ? await generate(p, req, demoLedger, adapters) : await window.portfolio?.draft(req),
        );
      };
      let result = await ask(project);
      if (!result.ok && result.reason === "conflict") {
        // What agents wrote elsewhere in the project is no reason to stop, as long as the same
        // excerpts are sent that the owner looked at (B141).
        const now = (await load()).find((p) => p.id === project.id);
        const same = now && plan(now, { ...input, expectedRevision: now.revision });
        if (now && JSON.stringify(same) === JSON.stringify(preview)) result = await ask(now);
      }
      if (result.ok)
        setDraft({ text: result.text, actual: result.actual, task, from: details(project) });
      else {
        // The next try goes by what is there now.
        const now = result.reason === "conflict" && (await load()).find((p) => p.id === project.id);
        if (now) update(now);
        setError(errors[result.reason]);
      }
    } catch {
      setError(errors.storage);
    } finally {
      await refresh();
      setBusy(false);
    }
  }
  async function save() {
    if (!draft) return;
    setBusy(true);
    try {
      const result = await saveFields(draft.from, project, { [fieldOf[draft.task]]: draft.text });
      if (result.ok) {
        update(result.project);
        setDraft(undefined);
        select([]);
        setError("");
      } else if (result.reason === "clash") {
        update(result.now);
        setDraft({ ...draft, from: details(result.now) });
        setError(
          `Someone changed "${fieldNames[fieldOf[draft.task]]}" after this was drafted, so nothing was saved. If you use the draft now, it replaces that.`,
        );
      } else setError("The draft wasn't saved. Try again.");
    } catch {
      setError("Hub couldn't confirm that the draft was saved. Open the project again to see.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="draft" {...fold}>
      <summary>Draft what it's for or what's next</summary>
      <p>
        Choose up to four notes for Hub to draft from.{" "}
        <Help label="How drafting works">
          Hub only uses the notes you tick. Nothing leaves this computer, and nothing is charged.
          The text you have now stays until you use the draft.
        </Help>
      </p>
      <fieldset disabled={busy || !!draft}>
        <div className="pair">
          <label>
            What to draft
            <select
              value={task}
              onChange={(e) => {
                setTask(e.target.value as Task);
                setError("");
              }}
            >
              <option value="resume">{fieldNames.brief}</option>
              <option value="nextAction">{fieldNames.nextAction}</option>
            </select>
          </label>
          <label>
            How
            <select
              value={models[task]}
              onChange={(e) => {
                setModels({ ...models, [task]: e.target.value as Model });
                setError("");
              }}
            >
              <option value="fake">With a template</option>
              <option value="anthropic-sim">With a simulated AI model</option>
            </select>
          </label>
        </div>
        {choices.length === 0 && (
          <p>
            There's nothing to draft from yet. Write what the project is for, its next action or
            when to continue, or add a document.
          </p>
        )}
        {choices.map((c) => (
          <label key={c.id} className="source-option">
            <input
              type="checkbox"
              aria-label={`Include ${c.label}`}
              checked={sources.includes(c.id)}
              disabled={sources.length >= 4 && !sources.includes(c.id)}
              onChange={(e) => {
                select(e.target.checked ? [...sources, c.id] : sources.filter((id) => id !== c.id));
                setError("");
              }}
            />
            {c.label}
          </label>
        ))}
      </fieldset>
      {preview && (
        <div className="context-preview">
          <b>What Hub will use</b>
          {preview.context.map((c) => (
            <article key={c.citation}>
              <small>{choices.find((one) => one.citation === c.citation)?.label}</small>
              <Markdown text={c.text} />
            </article>
          ))}
          <p>
            That's about {preview.tokens} tokens, for {preview.maximum} simulated cents at most.
          </p>
        </div>
      )}
      <small>
        {spent === undefined
          ? "Hub can't tell how many simulated cents you've used."
          : `You've used ${spent} of ${dailyCap} simulated cents ${demo ? "since you opened this page" : "today. The day starts at midnight UTC"}.`}
      </small>
      {draft ? (
        <>
          <p>
            This cost {draft.actual} simulated cents. If you use it, it replaces what "
            {fieldNames[fieldOf[draft.task]]}" says now.
          </p>
          <label>
            Draft
            <textarea rows={6} readOnly value={draft.text} />
          </label>
          <div className="actions">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setDraft(undefined);
                setError("");
              }}
            >
              Discard draft
            </button>
            <button type="button" disabled={busy} onClick={save}>
              Use draft
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="primary" disabled={busy || !preview} onClick={run}>
          Write a draft
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}

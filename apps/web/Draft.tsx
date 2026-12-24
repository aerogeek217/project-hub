import { useEffect, useState } from "react";
import type { Project } from "../../packages/contracts";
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
import { adapters } from "../../packages/inference";
import { demo, submit } from "./catalog";
import { Help } from "./Help";
import { Markdown } from "./Markdown";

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
  conflict: "This project has just changed, so nothing was drafted or saved. Try again.",
  interrupted:
    "The draft was interrupted. It may have used some of the simulated money all the same.",
  storage: "Hub couldn't tell whether the draft was finished. Try again.",
};
type Task = DraftRequest["task"];
type Model = DraftRequest["model"];
type Props = { project: Project; update: (p: Project) => void };
/** A draft takes the place of a text the owner has seen, so it is gone once that text changes. */
export const Draft = (props: Props) => (
  <Drafting key={JSON.stringify(details(props.project))} {...props} />
);
function Drafting({ project, update }: Props) {
  const [task, setTask] = useState<Task>("resume");
  const [models, setModels] = useState<Record<Task, Model>>({ ...defaults });
  const [sources, select] = useState<string[]>([]);
  const [draft, setDraft] = useState<{ text: string; actual: number }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [spent, setSpent] = useState<number>();
  const choices = excerpts(project);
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
      const result = draftResult.parse(
        demo
          ? await generate(project, input, demoLedger, adapters)
          : await window.portfolio?.draft(input),
      );
      if (result.ok) setDraft(result);
      else setError(errors[result.reason]);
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
      const result = await submit({
        version: 2,
        requestId: crypto.randomUUID(),
        id: project.id,
        expectedRevision: project.revision,
        fields: { ...details(project), [task === "resume" ? "brief" : "nextAction"]: draft.text },
      });
      if (result.ok) {
        update(result.project);
        setDraft(undefined);
        select([]);
        setError("");
      } else
        setError(
          result.reason === "conflict" ? errors.conflict : "The draft wasn't saved. Try again.",
        );
    } catch {
      setError("Hub couldn't confirm that the draft was saved. Open the project again to see.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="draft">
      <summary>Draft where the project stands or what's next</summary>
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
              <option value="resume">Where the project stands</option>
              <option value="nextAction">Next action</option>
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
            There's nothing to draft from yet. Write where the project stands, its next action or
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
            This cost {draft.actual} simulated cents. If you use it, it replaces the text you have
            now.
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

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
  budget: "Simulation limit reached. Use the free local model.",
  invalid: "Choose current sources.",
  conflict: "Project changed. Refresh before drafting.",
  interrupted: "Draft interrupted. Check usage before retrying.",
  storage: "Draft status unknown. Refresh before retrying.",
};
type Task = DraftRequest["task"];
type Model = DraftRequest["model"];
export function Draft({ project, update }: { project: Project; update: (p: Project) => void }) {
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
      } else setError(result.reason === "conflict" ? errors.conflict : "Could not save draft.");
    } catch {
      setError("Could not verify the save. Reload the project.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="draft">
      <summary title="Use selected project notes to draft a brief or next action offline">
        Draft a brief or next action
      </summary>
      <p>
        Offline · Select up to four excerpts{" "}
        <Help label="How drafting works">
          Only checked notes go into the template or simulation. No data leaves your device and
          there’s no charge. Review the result before replacing the current text.
        </Help>
      </p>
      <fieldset disabled={busy || !!draft}>
        <div className="pair">
          <label>
            Draft task
            <select
              value={task}
              onChange={(e) => {
                setTask(e.target.value as Task);
                setError("");
              }}
            >
              <option value="resume">Resume brief</option>
              <option value="nextAction">Next action</option>
            </select>
          </label>
          <label>
            Draft model
            <select
              value={models[task]}
              onChange={(e) => {
                setModels({ ...models, [task]: e.target.value as Model });
                setError("");
              }}
            >
              <option value="fake">Local template</option>
              <option value="anthropic-sim">Anthropic simulation</option>
            </select>
          </label>
        </div>
        {choices.length === 0 && (
          <p>Add a brief, next action, resume conditions or knowledge document first.</p>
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
          <b>Selected excerpts</b>
          {preview.context.map((c) => (
            <article key={c.citation}>
              <small>{c.citation}</small>
              <Markdown text={c.text} />
            </article>
          ))}
          <p>
            About {preview.tokens} input tokens · maximum {preview.maximum} simulated cents
          </p>
        </div>
      )}
      <small>
        {spent ?? "Unknown"} of {dailyCap} simulated cents used{" "}
        {demo ? "this page session" : "today (UTC)"}
      </small>
      {draft ? (
        <>
          <p>
            Draft · {draft.actual} simulated cents. Saving replaces the current{" "}
            {task === "resume" ? "brief" : "next action"}.
          </p>
          <label>
            Proposed text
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
              Reject draft
            </button>
            <button type="button" disabled={busy} onClick={save}>
              {task === "resume" ? "Save brief" : "Save next action"}
            </button>
          </div>
        </>
      ) : (
        <button type="button" className="primary" disabled={busy || !preview} onClick={run}>
          Generate draft
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}

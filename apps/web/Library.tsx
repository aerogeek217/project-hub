import { useState } from "react";
import type { Action, Instructions, PlanningEntry } from "../../packages/contracts/planning";
import type { Definition } from "../../packages/core/planning";

export type SavePlan = (action: Action) => Promise<PlanningEntry | undefined>;
/** "2" for the version that is stored as 2.0.0. */
const short = (version: string) => version.replace(/\.0\.0$/, "");
const blank = () => ({ instruction: "", gate: false, evidence: "" });
export function Steps({
  value,
  change,
  all,
  kind,
}: {
  value: Instructions;
  change: (next: Instructions) => void;
  all: Definition[];
  kind: Definition["kind"];
}) {
  const steps = value.steps;
  function update(index: number, patch: Partial<Instructions["steps"][number]>) {
    change({
      ...value,
      steps: steps.map((step, i) => (i === index ? { ...step, ...patch } : step)),
    });
  }
  function move(index: number) {
    const reordered = steps.slice();
    const [step] = reordered.splice(index, 1);
    if (step) reordered.splice(index - 1, 0, step);
    change({ ...value, steps: reordered });
  }
  return (
    <>
      <label>
        Title of the {kind.toLowerCase()}
        <input
          required
          maxLength={160}
          value={value.title}
          onChange={(e) => change({ ...value, title: e.target.value })}
        />
      </label>
      <label>
        What it's for
        <textarea
          required
          maxLength={4000}
          value={value.purpose}
          onChange={(e) => change({ ...value, purpose: e.target.value })}
        />
      </label>
      {steps.map((step, index) => (
        <fieldset className="plan-step" key={index}>
          <legend>Step {index + 1}</legend>
          <label>
            What to do in step {index + 1}
            <textarea
              required
              maxLength={4000}
              value={step.instruction}
              onChange={(e) => update(index, { instruction: e.target.value })}
            />
          </label>
          <label>
            What shows that step {index + 1} is done
            <input
              required
              maxLength={1000}
              value={step.evidence}
              onChange={(e) => update(index, { evidence: e.target.value })}
            />
          </label>
          {kind === "Workflow" && (
            <label>
              Skill for step {index + 1}
              <select
                value={step.skillId ?? ""}
                onChange={(e) => update(index, { skillId: e.target.value || undefined })}
              >
                <option value="">No skill</option>
                {all
                  .filter((d) => d.kind === "Skill")
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.content.title}, version {short(d.version)}
                    </option>
                  ))}
              </select>
            </label>
          )}
          <div className="row">
            <label className="gate">
              <input
                type="checkbox"
                checked={step.gate}
                onChange={(e) => update(index, { gate: e.target.checked })}
              />
              You have to approve this step
            </label>
            <div className="actions">
              {index > 0 && (
                <button type="button" onClick={() => move(index)}>
                  Move up
                </button>
              )}
              {steps.length > 1 && (
                <button
                  type="button"
                  onClick={() => change({ ...value, steps: steps.filter((_, i) => i !== index) })}
                >
                  Remove step
                </button>
              )}
            </div>
          </div>
        </fieldset>
      ))}
      <button
        type="button"
        className="soft"
        disabled={steps.length >= 20}
        onClick={() => change({ ...value, steps: [...steps, blank()] })}
      >
        Add step
      </button>
    </>
  );
}
export function Library({
  all,
  selected,
  select,
  save,
}: {
  all: Definition[];
  selected?: string;
  select: (id: string) => void;
  save: SavePlan;
}) {
  const [editing, setEditing] = useState<{
    kind: Definition["kind"];
    previous?: string;
    content: Instructions;
  }>();
  const latest = [...new Map(all.map((d) => [d.series, d])).values()].reverse();
  const current = all.find((d) => d.id === selected) ?? latest[0];
  const versions = all.filter((d) => d.series === current?.series);
  if (editing)
    return (
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const entry = await save({ type: "publish", ...editing });
          if (entry) {
            setEditing(undefined);
            select(entry.requestId);
          }
        }}
      >
        <h2>{editing.previous ? "New version" : `New ${editing.kind.toLowerCase()}`}</h2>
        <Steps
          all={all}
          kind={editing.kind}
          value={editing.content}
          change={(content) => setEditing({ ...editing, content })}
        />
        <footer>
          <button type="button" onClick={() => setEditing(undefined)}>
            Cancel
          </button>
          <button className="primary" type="submit">
            Save version
          </button>
        </footer>
      </form>
    );
  return (
    <div className="plan-split">
      <div className="plan-index">
        <div className="actions">
          {(["Skill", "Workflow"] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              onClick={() =>
                setEditing({ kind, content: { title: "", purpose: "", steps: [blank()] } })
              }
            >
              New {kind.toLowerCase()}
            </button>
          ))}
        </div>
        {latest.map((d) => (
          <button
            key={d.id}
            type="button"
            className="ticket"
            aria-pressed={current?.series === d.series}
            onClick={() => select(d.id)}
          >
            <small>
              {d.kind}, version {short(d.version)}
            </small>
            <b>{d.content.title}</b>
          </button>
        ))}
      </div>
      {current ? (
        <div className="reading">
          <div className="row">
            <small>{current.kind}. Hub keeps the instructions and never runs them.</small>
            <label>
              Version
              <select value={current.id} onChange={(e) => select(e.target.value)}>
                {versions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {short(d.version)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <h2>{current.content.title}</h2>
          <p>{current.content.purpose}</p>
          {current.content.steps.map((s, i) => {
            const skill = all.find((d) => d.id === s.skillId);
            return (
              <article key={i}>
                <small>
                  Step {i + 1}
                  {s.gate && ", which you have to approve"}
                </small>
                <p>{s.instruction}</p>
                <p>
                  <b>What shows that it's done:</b> {s.evidence}
                </p>
                {skill && (
                  <button type="button" className="text-link" onClick={() => select(skill.id)}>
                    Open {skill.content.title}, version {short(skill.version)}
                  </button>
                )}
              </article>
            );
          })}
          <div className="actions">
            {versions.at(-1)?.id === current.id && (
              <button
                type="button"
                onClick={() =>
                  setEditing({ kind: current.kind, previous: current.id, content: current.content })
                }
              >
                New version
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                setEditing({ kind: current.kind, content: { ...current.content, title: "" } })
              }
            >
              Use as template
            </button>
          </div>
        </div>
      ) : (
        <div className="blank">
          Write down how something is done as a skill, or put several steps together as a workflow.
          Hub keeps every version and never runs them.
        </div>
      )}
    </div>
  );
}

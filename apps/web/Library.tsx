import type { Instructions } from "../../packages/contracts/planning";
import type { Definition } from "../../packages/core/planning";
import { shortVersion } from "../../packages/core/savedWorkflows";

/** The steps of a workflow or a skill, to write. */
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
                      {d.content.title}, version {shortVersion(d)}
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

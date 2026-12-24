import { type ReactNode, useEffect, useId, useRef } from "react";
import type { Proposal } from "../../packages/contracts/planning";
import { lanes } from "../../packages/contracts/work";
import type { Definition } from "../../packages/core/planning";
import { Steps } from "./Library";

/**
 * What a project made of an idea starts with. The panel keeps what the owner changes in it, so
 * nothing is lost when they open something else.
 */
export function Promotion({
  initial,
  draft,
  template,
  change,
  all,
  category,
  since,
  cancel,
  promote,
}: {
  /** What the conversation alone gives. */
  initial: Proposal;
  draft: Proposal;
  /** The workflow its steps come from, or none for the conversation. */
  template: string;
  change: (draft: Proposal, template: string) => void;
  all: Definition[];
  category: string;
  /** The messages that were written in the conversation since the owner opened this. */
  since: ReactNode[];
  cancel: () => void;
  promote: () => void;
}) {
  const update = (patch: Partial<Proposal>, from = template) =>
    change({ ...draft, ...patch }, from);
  const titled = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  // They are why it wasn't saved, and the button is far below them.
  const news = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (since.length) news.current?.focus();
  }, [since.length]);
  return (
    <form
      data-typed={false}
      onSubmit={(e) => {
        e.preventDefault();
        promote();
      }}
    >
      <h2 ref={heading} tabIndex={-1}>
        Make it a project
      </h2>
      <p>
        This is what the project in {category} starts with. Change what you like. Each part has at
        most 4,000 characters of the conversation, which stays linked in full.
      </p>
      {since.length > 0 && (
        <section className="idea-news" aria-labelledby={titled}>
          <h3 id={titled} ref={news} tabIndex={-1}>
            Written since you opened this
          </h3>
          {since}
          <p>None of this is in the text below. Add what you need, then choose Create project.</p>
        </section>
      )}
      <label>
        Project title
        <input
          required
          maxLength={160}
          value={draft.title}
          onChange={(e) => update({ title: e.target.value })}
        />
      </label>
      {(
        [
          ["brief", "Project brief"],
          ["requirement", "Requirements"],
          ["prototype", "Prototype plan"],
          ["knowledge", "Knowledge notes"],
        ] as const
      ).map(([key, label]) => (
        <label key={key}>
          {label}
          <textarea
            required
            maxLength={4000}
            value={draft[key]}
            onChange={(e) => update({ [key]: e.target.value })}
          />
        </label>
      ))}
      <h3>Roadmap and issues</h3>
      <label>
        Milestone
        <input
          required
          maxLength={160}
          value={draft.milestone}
          onChange={(e) => update({ milestone: e.target.value })}
        />
      </label>
      <small>
        The first issue becomes the next action. Each later issue depends on the one above.
      </small>
      {draft.issues.map((issue, index) => (
        <div key={index} className="proposal-row">
          <label>
            Issue {index + 1}
            <input
              required
              maxLength={160}
              value={issue.title}
              onChange={(e) =>
                update({
                  issues: draft.issues.map((item, i) =>
                    index === i ? { ...item, title: e.target.value } : item,
                  ),
                })
              }
            />
          </label>
          <label>
            Lane {index + 1}
            <select
              value={issue.lane}
              onChange={(e) =>
                update({
                  issues: draft.issues.map((item, i) =>
                    index === i ? { ...item, lane: e.target.value as typeof issue.lane } : item,
                  ),
                })
              }
            >
              {lanes.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            disabled={draft.issues.length === 1}
            onClick={() => update({ issues: draft.issues.filter((_, i) => i !== index) })}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        className="soft"
        disabled={draft.issues.length >= 12}
        onClick={() => update({ issues: [...draft.issues, { title: "", lane: "Later" }] })}
      >
        Add issue
      </button>
      <h3>Written workflow</h3>
      <small>
        This creates a separate version 1.0.0. Switching templates replaces the proposed steps.
        Nothing runs.
      </small>
      <label>
        Workflow template
        <select
          value={template}
          onChange={(e) => {
            const id = e.target.value;
            update({ workflow: all.find((d) => d.id === id)?.content ?? initial.workflow }, id);
          }}
        >
          <option value="">From this conversation</option>
          {all
            .filter((d) => d.kind === "Workflow")
            .map((d) => (
              <option key={d.id} value={d.id}>
                {d.content.title} · {d.version}
              </option>
            ))}
        </select>
      </label>
      <Steps
        all={all}
        kind="Workflow"
        value={draft.workflow}
        change={(workflow) => update({ workflow })}
      />
      <p>
        You can change all of this in the project afterwards. The conversation can only be read
        then.
      </p>
      <footer>
        <button type="button" onClick={cancel}>
          Cancel
        </button>
        <button type="submit" className="primary">
          Create project
        </button>
      </footer>
    </form>
  );
}

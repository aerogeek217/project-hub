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
        This is what the new project in {category} starts with. Change what you like. Hub took up to
        4,000 characters of the conversation for each part, and the project links to all of it.
      </p>
      {since.length > 0 && (
        <section className="idea-news" aria-labelledby={titled}>
          <h3 id={titled} ref={news} tabIndex={-1}>
            New since you opened this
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
          ["knowledge", "Notes"],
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
      <h3>First issues</h3>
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
        The first issue is the next step. Each of the others waits for the one above it.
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
      <h3>Workflow</h3>
      <small>
        The project gets its own copy of these steps. Another template replaces them. Hub doesn't
        run any of it.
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
                {d.content.title}, version {d.version}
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
        You can change all of this in the project later. You can still read the conversation then,
        but not add to it.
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

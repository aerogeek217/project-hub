import { type FormEvent, useEffect, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Choice } from "../../packages/core/choice";
import { ideaAction } from "../../packages/core/focus";
import { freeIdea, reported } from "../../packages/core/report";
import { useKept } from "./DiscussionForm";
import type { PictureDesk } from "./Picture";

/** Adds an idea from one line. All else about it can come later, or never. */
export function AddIdea({
  projects,
  today,
  choice,
  starts,
  desk: { plan, sendsFor, added, addedFree },
}: {
  projects: Project[];
  today: (p: Project) => Project;
  choice: Choice;
  /** The owner has just asked for the field, so it takes the focus. */
  starts?: boolean;
  desk: Pick<PictureDesk, "plan" | "sendsFor" | "added" | "addedFree">;
}) {
  const [what, type] = useKept("picture:idea", "");
  const typed = useRef(what);
  typed.current = what;
  const [at, setAt] = useState<string>("");
  const [error, say] = useState("");
  const [busy, wait] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (starts) field.current?.focus();
  }, [starts]);
  const several = projects.length > 1;
  // The field is for the project that is chosen, and for one of several only once they say so.
  const to = several ? projects.find((p) => p.id === at) : projects[0];
  async function add(e: FormEvent) {
    e.preventDefault();
    if (!what.trim() || busy) return field.current?.focus();
    const text = { what, should: "", steps: "", more: "", first: false };
    wait(true);
    try {
      if (to) {
        const action = ideaAction(reported("idea", text));
        const sent = await sendsFor(today(to)).send(() => ({ action }));
        if (!sent.ok) return say(sent.text);
        added(sent.project, sent.requestId);
      } else {
        const idea = freeIdea(text);
        const sent = await plan(idea);
        if (!sent.ok) return say(sent.text);
        addedFree({ id: sent.entry.requestId, title: idea.title });
      }
      say("");
      // What was typed while this one was saved is the next one.
      if (typed.current === what) type("");
    } finally {
      wait(false);
      field.current?.focus();
    }
  }
  return (
    <form className="idea-add" onSubmit={(e) => void add(e)}>
      <input
        ref={field}
        aria-label="Add an idea"
        placeholder="Add an idea"
        value={what}
        onChange={(e) => type(e.target.value)}
      />
      {several && (
        <select
          aria-label="Project of the idea"
          value={to?.id ?? ""}
          onChange={(e) => setAt(e.target.value)}
        >
          <option value="">No project yet</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
      )}
      <button type="submit" aria-disabled={busy || undefined}>
        Add
      </button>
      {error && <p role="alert">{error}</p>}
      {choice.size > 1 && !to && (
        <p className="dim">You'll see it here when you show all projects.</p>
      )}
    </form>
  );
}

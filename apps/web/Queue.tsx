import { useContext, useEffect, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { localDay, revisit } from "../../packages/core/work";
import { load, submitWork } from "./catalog";
import { Markdown } from "./Markdown";
import { Config } from "./Settings";
export function Queue({
  projects,
  open,
  close,
  refresh,
}: {
  projects: Project[];
  open: (p: Project) => void;
  close: () => void;
  refresh: (p: Project[]) => void;
}) {
  const prefs = useContext(Config);
  const [showCompleted, toggle] = useState(false);
  const active = projects.filter(
    (p) => prefs.statuses.find((s) => s.id === p.status)?.completed !== true,
  );
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    ref.current?.showModal();
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);
  return (
    <dialog className="queue work" aria-label="Revisit queue" ref={ref} onClose={close}>
      <div className="row">
        <h2>Revisit queue</h2>
        <button type="button" className="soft" onClick={close}>
          Close
        </button>
      </div>
      <p>
        Due projects first, then projects with no date and 30 days without activity. Snooze sets a
        new revisit date.
      </p>
      {error && <p role="alert">{error}</p>}
      {active.length < projects.length && (
        <button
          type="button"
          className="soft"
          aria-pressed={showCompleted}
          onClick={() => toggle(!showCompleted)}
        >
          {showCompleted ? "Hide" : "Show"} completed ({projects.length - active.length})
        </button>
      )}
      {revisit(showCompleted ? projects : active, now).map(({ project, reason, date }) => (
        <article className="row" key={project.id}>
          <button type="button" className="queue-title" onClick={() => open(project)}>
            <small>
              {reason} · {date ?? "No activity"}
            </small>
            <b>{project.title}</b>
            {project.nextAction && <Markdown inline text={project.nextAction} />}
          </button>
          <button
            type="button"
            disabled={busy}
            className="soft"
            onClick={async () => {
              setBusy(true);
              setError("");
              const result = await submitWork(project, {
                type: "snooze",
                date: localDay(
                  project.revisitDate && project.revisitDate > localDay(now)
                    ? new Date(`${project.revisitDate}T12:00:00`)
                    : now,
                  7,
                ),
              });
              if (result.ok)
                refresh(projects.map((p) => (p.id === project.id ? result.project : p)));
              else {
                setError("Could not snooze. Check the current date and try again.");
                try {
                  refresh(await load());
                } catch {
                  setError("Reload the catalog before retrying.");
                }
              }
              setBusy(false);
            }}
          >
            Snooze 7 days
          </button>
        </article>
      ))}
    </dialog>
  );
}

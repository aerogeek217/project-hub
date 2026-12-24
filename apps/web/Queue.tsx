import { X } from "lucide-react";
import { useContext, useEffect, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { dayOf } from "../../packages/core/dates";
import { localDay, revisit } from "../../packages/core/work";
import { load, submitWork } from "./catalog";
import { Markdown } from "./Markdown";
import { Config } from "./Settings";

/** Why a project is in the list, with its date or the day of its last change. */
const whenWords = (reason: string, date: string | null) => {
  if (!date) return "Nothing has happened here yet";
  const day = dayOf(`${date}T12:00:00`);
  if (reason === "Today") return "Due today";
  if (reason === "Overdue") return `Due since ${day}`;
  if (reason === "Upcoming") return `Due on ${day}`;
  return reason === "Stale" ? `Nothing has happened since ${day}` : `Last change on ${day}`;
};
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
    <dialog className="queue work" aria-label="Projects to come back to" ref={ref} onClose={close}>
      <div className="row">
        <h2>Projects to come back to</h2>
        <button type="button" className="soft" aria-label="Close" onClick={close}>
          <X size={18} />
        </button>
      </div>
      <p>
        Those that are due come first, then those where nothing has happened for 30 days, then the
        rest.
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
            <small>{whenWords(reason, date)}</small>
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
                setError("Hub couldn't save the new date. Look at the date, then try again.");
                try {
                  refresh(await load());
                } catch {
                  setError(
                    "Hub couldn't save the new date or read your projects again. Close this, then open it again.",
                  );
                }
              }
              setBusy(false);
            }}
          >
            Ask me again in 7 days
          </button>
        </article>
      ))}
    </dialog>
  );
}

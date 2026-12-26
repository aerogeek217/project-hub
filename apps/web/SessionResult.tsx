import { X } from "lucide-react";
import { useMemo, useState } from "react";
import type { Project } from "../../packages/contracts";
import { amount, type NeedRow } from "../../packages/core/now";
import {
  type CameRow,
  cameRows,
  endedLately,
  resultWords,
  type SessionResult,
  stillWords,
} from "../../packages/core/sessionWork";
import { useKept } from "./DiscussionForm";
import { Said } from "./Said";
import { atClock, dayOf, onClock } from "./SessionBoard";

/*
 * What came of the work the owner left to one agent for a session, once that is over (B138): in the
 * project's Details, and in a line above the Inbox that leads there.
 */

const hiddenKey = "hub.sessionsSeen.v1";
/** The sessions whose line the owner closed. Without storage it stays closed until Hub does. */
function hiddenBefore(): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(hiddenKey) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}
/** Above the rows of the Inbox: which sessions ended while the owner was away, and what came of them. */
export function EndedSessions({
  projects,
  needs,
  now,
  open,
}: {
  /** Those the page shows. */
  projects: readonly Project[];
  needs: readonly NeedRow[];
  now: number;
  /** The work sessions of a project, in its Details. */
  open: (p: Project) => void;
}) {
  const [hidden, setHidden] = useKept<readonly string[]>("inbox:sessions", hiddenBefore());
  const all = useMemo(() => endedLately(projects, needs, now), [projects, needs, now]);
  return all
    .filter(({ session }) => !hidden.includes(session))
    .map((result) => {
      const { project, session, ended, timeZone, coordinator, finished } = result;
      const hide = () => {
        const next = [...hidden, session].slice(-50);
        setHidden(next);
        try {
          localStorage.setItem(hiddenKey, JSON.stringify(next));
        } catch {
          // See above.
        }
      };
      return (
        <section key={session} className="ip-ended" aria-label={`Work session in ${project.title}`}>
          <p>
            The work session in <bdi>{project.title}</bdi> ended{" "}
            {atClock(ended, timeZone, dayOf(now, timeZone))}
            {onClock(ended, timeZone)}. <Said text={resultWords(result)} />{" "}
            <button
              type="button"
              className="text-link"
              data-nav={`ended:${session}`}
              onClick={() => open(project)}
            >
              {finished.length ? `See what ${coordinator} finished` : "See the session"}
            </button>
          </p>
          <button type="button" className="soft" aria-label="Hide this" onClick={hide}>
            <X size={16} aria-hidden="true" />
          </button>
        </section>
      );
    });
}

const shown = 6;
/**
 * Under the last work session in Details: what waits for the owner first, then what is on hold and
 * what was finished.
 */
export function SessionCame({
  result,
  placed,
  open,
  openNeed,
}: {
  result: SessionResult;
  /** The one by which each row was put in its place. */
  placed: SessionResult;
  open: (item: string) => void;
  /** Its row in the Inbox. */
  openNeed: (row: string) => void;
}) {
  const { coordinator, finished, waits, held } = result;
  const rows = useMemo(() => cameRows(placed, result), [placed, result]);
  const row = (r: CameRow) => (
    <li key={r.id} data-keeps>
      <button
        type="button"
        className="text-link"
        data-nav={`came:${r.id}`}
        onClick={() => ("need" in r ? openNeed(r.need) : open(r.item))}
      >
        {r.key && <span className="key">{r.key}</span>} <bdi>{r.title}</bdi>
      </button>
      {r.says && <small>{r.says}</small>}
    </li>
  );
  return (
    <div className="handoff session-came">
      <p>
        <Said text={`${resultWords(result)} ${stillWords(result)}`} />
      </p>
      <Some name={`Waiting for you (${amount(waits)})`} all={rows.waits} row={row} />
      <Some name={`On hold (${held.length})`} all={rows.held} row={row} />
      <Some
        name={`Finished by ${coordinator} (${finished.length})`}
        all={rows.finished}
        row={row}
      />
    </div>
  );
}
/** A list that says how many more there are, and shows them once the owner asks. */
function Some<T>({
  name,
  all,
  row,
}: {
  name: string;
  all: readonly T[];
  row: (one: T) => React.ReactNode;
}) {
  const [every, setEvery] = useState(false);
  if (!all.length) return null;
  const more = all.length - shown;
  return (
    <section aria-label={name}>
      <h3>{name}</h3>
      <ul className="handoff-rows">{all.slice(0, every ? undefined : shown).map(row)}</ul>
      {more > 0 && !every && (
        <button type="button" className="text-link" onClick={() => setEvery(true)}>
          Show {more} more
        </button>
      )}
    </section>
  );
}

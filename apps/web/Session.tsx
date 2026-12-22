import { useMemo, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import {
  type Closing,
  closingHandoff,
  endedSessions,
  type Handoff,
  type Outcome,
} from "../../packages/core/closing";
import { concernWords } from "../../packages/core/requests";
import { blockedBy, gateOf, reservedBy, sharing, workspace } from "../../packages/core/work";
import { localTime } from "../../packages/core/workSession";
import "./session.css";

/** What came of an item, in the order the owner reads it: what is open first. */
const groups: [Outcome, string][] = [
  ["unconfirmed", "Not confirmed as stopped"],
  ["delivered", "Delivered, not checked yet"],
  ["returned", "Sent back for corrections"],
  ["released", "Released before it was done"],
  ["handedOff", "Handed over"],
  ["stopped", "Taken out of work by an edit"],
  ["notStarted", "Not started"],
  ["closed", "Closed by an agent, not checked by you"],
  ["accepted", "Accepted"],
];
const short: Record<Outcome, string> = {
  unconfirmed: "not confirmed",
  delivered: "delivered",
  returned: "sent back",
  released: "released",
  handedOff: "handed over",
  stopped: "taken out",
  notStarted: "not started",
  closed: "closed by an agent",
  accepted: "accepted",
};
/** A time on the session's own clock, with the day when it is another one than `day`. */
function clock(instant: string, zone: string, day?: string) {
  const { date, time } = localTime(instant, zone);
  return date === day ? time : `${date} ${time}`;
}

/** The project's work session, on its page (PH-9, ADR 0057). */
export function SessionPanel({
  project,
  keys,
  now,
  openItem,
}: {
  project: Project;
  keys: Map<string, string>;
  now: number;
  openItem: (id: string) => void;
}) {
  const [shown, setShown] = useState(false);
  const handoff = useMemo(() => {
    const at = new Date(now);
    const last = endedSessions(project, at)[0];
    return last ? closingHandoff(project, last.id, at) : null;
  }, [project, now]);
  if (!handoff) return null;
  const { counts, session, ended } = handoff;
  const parts = groups.flatMap(([o]) => (counts[o] ? [`${counts[o]} ${short[o]}`] : []));
  return (
    <section className="project-session" aria-labelledby="project-session">
      <div className="section-head">
        <h2 id="project-session">Last work session</h2>
        <small>
          Ended {clock(ended, session.timeZone)} · {parts.join(" · ") || "no work recorded"}
        </small>
        <button
          type="button"
          className="text-link"
          aria-expanded={shown}
          aria-controls="closing-handoff"
          onClick={() => setShown(!shown)}
        >
          {shown ? "Hide closing handoff" : "Show closing handoff"}
        </button>
      </div>
      <div id="closing-handoff" hidden={!shown}>
        {shown && (
          <HandoffView project={project} handoff={handoff} keys={keys} now={now} open={openItem} />
        )}
      </div>
    </section>
  );
}

function HandoffView({
  project,
  handoff,
  keys,
  now,
  open,
}: {
  project: Project;
  handoff: Handoff;
  keys: Map<string, string>;
  now: number;
  open: (id: string) => void;
}) {
  const { session, ended, rows, triage, next, updated } = handoff;
  const zone = session.timeZone;
  const day = localTime(session.start, zone).date;
  const late = rows.reduce((n, r) => n + r.late.length, 0);
  const link = (item: Item) => (
    <button type="button" className="text-link" onClick={() => open(item.id)}>
      <span className="key">{keys.get(item.id)}</span> {item.title}
    </button>
  );
  return (
    <div className="handoff">
      <p>
        {day}, {clock(session.start, zone, day)} to {clock(ended, zone, day)} (
        {localTime(ended, zone).zone})
        {handoff.phase === "finished" && ended !== session.end
          ? `. You finished it before its deadline at ${clock(session.end, zone, day)}.`
          : "."}
      </p>
      <h3>Objectives</h3>
      <ul>
        {session.objectives.map((o) => (
          <li key={o}>{o}</li>
        ))}
      </ul>
      {late > 0 && updated && (
        <p role="note">
          Updated since it ended: {late} later {late === 1 ? "entry" : "entries"}, the last{" "}
          {clock(updated.at, zone, day)} by {updated.by}.
        </p>
      )}
      {groups.map(([outcome, words]) => {
        const some = rows.filter((r) => r.outcome === outcome);
        return some.length ? (
          <section key={outcome} aria-label={words}>
            <h3>{words}</h3>
            <ul className="handoff-rows">
              {some.map((r) => (
                <li key={r.item.id}>
                  {link(r.item)}
                  <Facts row={r} time={(at) => clock(at, zone, day)} />
                </li>
              ))}
            </ul>
          </section>
        ) : null;
      })}
      {triage.length > 0 && (
        <section aria-label="Findings to triage">
          <h3>Findings to triage</h3>
          <ul className="handoff-rows">
            {triage.map((i) => (
              <li key={i.id}>{link(i)}</li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label="Where to go on">
        <h3>Where to go on</h3>
        {next.length ? (
          <ul className="handoff-rows">
            {next.map((i) => (
              <li key={i.id}>
                {link(i)}
                <small>{standing(project, i, keys, now)}</small>
              </li>
            ))}
          </ul>
        ) : (
          <p className="quiet">Nothing from this session is left to do.</p>
        )}
      </section>
      <p className="quiet">
        Hub doesn't record whether delivered work was merged, released or installed.
      </p>
    </div>
  );
}

/** What an item's row says below its title. Each line is there only when it applies. */
function Facts({ row, time }: { row: Closing; time: (at: string) => string }) {
  const { delivered: d, accepted, worker, owed, note, waits, movedOn, assignment } = row;
  const mine = waits.filter((r) => !r.for);
  return (
    <>
      {assignment && <small>Asked for: {assignment.objective}</small>}
      {worker && row.outcome === "unconfirmed" && (
        <small className="handoff-open">
          Last heard from {worker.worker?.name ?? "its worker"} {time(worker.last.at)}
          {owed && `, a report was due ${time(owed)}`}. It may still be running.
        </small>
      )}
      {d && (
        <small>
          Delivered {time(d.at)} by {d.by}
          {d.candidate && (
            <>
              {" "}
              · <code>{d.candidate}</code>
            </>
          )}
        </small>
      )}
      {d?.evidence && <small>Evidence: {d.evidence}</small>}
      {d?.checks && <small>Checks: {d.checks}</small>}
      {d?.remaining && <small>Remaining: {d.remaining}</small>}
      {d && d.concerns.length > 0 && (
        <small className="handoff-open">
          Reported: {d.concerns.map((c) => concernWords[c]).join(", ")}
        </small>
      )}
      {accepted && (
        <small>
          {row.outcome === "closed" ? "Closed" : "Accepted"} {time(accepted.at)} by {accepted.by}
        </small>
      )}
      {worker?.ended?.to && <small>Given to {worker.ended.to}</small>}
      {note && <small>“{note}”</small>}
      {row.recheck.length > 0 && <small>Tested another candidate than was delivered</small>}
      {mine.length > 0 && (
        <small data-tone="wait">
          {mine.some((r) => r.kind === "decide") ? "Waits for your answer" : "Waits for your check"}
        </small>
      )}
      {movedOn && <small>Taken up again {time(movedOn.at)}</small>}
    </>
  );
}

/** Whether an item could start now, or the first thing in its way. */
function standing(p: Project, item: Item, keys: Map<string, string>, now: number) {
  const { items } = workspace(p);
  const names = (ids: string[]) => ids.map((id) => keys.get(id)).join(", ");
  if (item.lease && Date.parse(item.lease.until) > now) return `Claimed by ${item.worker?.name}`;
  if (item.hold) return `On hold: ${item.hold}`;
  const unmet = blockedBy(item, items);
  if (unmet.length) return `Waits for ${names(unmet)}`;
  const taken = reservedBy(item, items, sharing(p, now));
  if (taken.length) return `Its files are in use by ${names([...new Set(taken.map((t) => t.id))])}`;
  const gate = gateOf(p, item, items, new Date(now));
  if (gate) return "Needs a new work session and a new assignment";
  return "Can start";
}

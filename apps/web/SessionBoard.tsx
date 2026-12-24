import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import type { SessionInput, WorkSession } from "../../packages/contracts/workSession";
import {
  type Board,
  type BoardGroup,
  type BoardRow,
  boardGroups,
  boardLines,
  countdown,
  sessionRow,
  span,
} from "../../packages/core/sessionBoard";
import {
  extension,
  instantAt,
  localTime,
  SessionError,
  sessionWords,
} from "../../packages/core/workSession";
import { load } from "./catalog";
import { type Refused, text, useKept, WriteForm } from "./DiscussionForm";
import { Config } from "./Settings";

/* The open work session in a project's Details, and its controls (PH-5, ADR 0061). */

/** When this window last heard from Hub, and whether that is too long ago. */
export type Sync = { at: number | null; stale: boolean };
/** Writes to the session. It says why when it was refused, and nothing when it was done. */
export type Change = (action: SessionInput, requestId: string) => Promise<Refused | undefined>;
export type Control = "start" | "pause" | "resume" | "extend" | "finish";

const groupWords: Record<BoardGroup, string> = {
  lapsed: "Claim ran out",
  working: "Working",
  waiting: "Not started",
  free: "Nobody has it",
  review: "In review",
  done: "Done",
};
/** A time on the session's own clock, with the day when it is another one than `day`. */
export function clock(instant: string, zone: string, day?: string) {
  const { date, time } = localTime(instant, zone);
  return date === day ? time : `${date} ${time}`;
}
export const dayOf = (at: number, zone: string) => localTime(new Date(at).toISOString(), zone).date;

/** Counts down by itself, a second at a time near the end, and says when it is over. */
function Countdown({ end, over }: { end: string; over: () => void }) {
  const left = () => countdown(Date.parse(end) - Date.now());
  const [shown, setShown] = useState(left);
  // `over` is told once for each deadline.
  useEffect(() => {
    const tick = () => {
      setShown(left());
      if (Date.now() < Date.parse(end)) return;
      clearInterval(timer);
      over();
    };
    const timer = setInterval(tick, 1000);
    tick();
    return () => clearInterval(timer);
  }, [end]);
  return (
    <strong role="timer" aria-live="off">
      {shown}
    </strong>
  );
}

export function OpenSession({
  project,
  board,
  keys,
  now,
  sync,
  waits,
  openWaits,
  form,
  busy,
  over,
  control,
  close,
  change,
  open,
}: {
  project: Project;
  board: Board;
  keys: Map<string, string>;
  now: number;
  sync?: Sync | undefined;
  /** How much in this project needs the owner, as the strip below counts it. */
  waits: number;
  /** The Inbox, with only this project chosen. */
  openWaits: () => void;
  /** The control whose form is open. */
  form: Control | null;
  busy: boolean;
  over: () => void;
  control: (which: Control) => void;
  close: () => void;
  change: Change;
  open: (id: string) => void;
}) {
  const { session, phase, rows, checkpoint, reassess } = board;
  const zone = session.timeZone;
  const today = dayOf(now, zone);
  const time = (at: string) => clock(at, zone, today);
  const key = (id: string) => keys.get(id) ?? "an item that is gone";
  const button = (which: Control, words: string) => (
    <button
      type="button"
      className="soft"
      data-control={which}
      aria-expanded={which === "extend" || which === "finish" ? form === which : undefined}
      disabled={busy}
      onClick={() => control(which)}
    >
      {words}
      <span className="sr-only"> the work session</span>
    </button>
  );
  const about = ({ at, id, due }: { at: string; id: string; due: boolean }) => (
    <>
      <span className={due ? "session-due" : undefined}>
        {due ? "due since " : ""}
        {time(at)}
      </span>{" "}
      <button
        type="button"
        className="text-link"
        data-nav={`session-due:${id}:${at}`}
        onClick={() => open(id)}
      >
        {key(id)}
      </button>
    </>
  );
  const ends = localTime(session.end, zone);
  return (
    <>
      <div className="section-head">
        <h2 id="project-session" tabIndex={-1}>
          Work session
        </h2>
        <small className="session-phase" data-phase={phase}>
          {phase === "paused" ? "Paused. The time goes on." : "Running"}
        </small>
        <span className="session-controls">
          {phase === "paused" ? button("resume", "Resume") : button("pause", "Pause")}
          {button("extend", "Extend")}
          {button("finish", "Finish")}
        </span>
      </div>
      {sync?.stale && (
        <p className="session-due" role="alert">
          Hub is not answering this window
          {sync.at ? ` since ${time(new Date(sync.at).toISOString())}` : ""}. What you see may be
          old, but the time left is right.
        </p>
      )}
      <ul className="session-goals" aria-label="Objectives">
        {session.objectives.map((o) => (
          <li key={o}>{o}</li>
        ))}
      </ul>
      <dl className="session-facts">
        <Fact name="Time left">
          <Countdown end={session.end} over={over} />
        </Fact>
        <Fact name="Started">{time(session.start)}</Fact>
        <Fact name="Ends">
          {time(session.end)} ({ends.zone})
          {session.end !== session.original.end && (
            <small> first set to {time(session.original.end)}</small>
          )}
        </Fact>
        <Fact name="Worked by all together">{span(board.effort)}</Fact>
        {checkpoint && <Fact name="Next report">{about(checkpoint)}</Fact>}
        {reassess && <Fact name="Look at the plan">{about(reassess)}</Fact>}
        {session.coordinator && <Fact name="Coordinator">{session.coordinator.name}</Fact>}
        {waits > 0 && (
          <Fact name="Waiting for you">
            <button
              type="button"
              className="text-link"
              data-nav="session:waits"
              onClick={openWaits}
            >
              {waits}
              <span className="sr-only">, in the Inbox</span>
            </button>
          </Fact>
        )}
        {sync?.at && !sync.stale && (
          <Fact name="Last read from Hub">{time(new Date(sync.at).toISOString())}</Fact>
        )}
      </dl>
      {form === "extend" && (
        <ExtendForm session={session} now={now} time={time} cancel={close} change={change} />
      )}
      {form === "finish" && (
        <FinishForm
          project={project}
          board={board}
          now={now}
          time={time}
          keyOf={key}
          cancel={close}
          change={change}
        />
      )}
      {rows.length === 0 && (
        <p className="quiet">Nobody works in it yet, and no work has been given out.</p>
      )}
      <div className="session-groups">
        {boardGroups.map((group) => {
          const some = rows.filter((r) => r.group === group);
          if (!some.length) return null;
          const list = (
            <ul className="handoff-rows">
              {some.map((r) => (
                <li key={r.item.id}>
                  <button
                    type="button"
                    className="text-link"
                    data-nav={`session-item:${r.item.id}`}
                    onClick={() => open(r.item.id)}
                  >
                    <span className="key">{keys.get(r.item.id)}</span> {r.item.title}
                  </button>
                  <Lines project={project} row={r} now={now} time={time} keyOf={key} />
                </li>
              ))}
            </ul>
          );
          const words = `${groupWords[group]} · ${some.length}`;
          return group === "done" ? (
            <details key={group}>
              <summary>{words}</summary>
              {list}
            </details>
          ) : (
            <section key={group} aria-label={groupWords[group]}>
              <h3>{words}</h3>
              {list}
            </section>
          );
        })}
      </div>
    </>
  );
}
const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);
function Lines({
  project,
  row,
  now,
  time,
  keyOf,
}: {
  project: Project;
  row: BoardRow;
  now: number;
  time: (at: string) => string;
  keyOf: (id: string) => string;
}) {
  return boardLines(project, row, new Date(now), { time, key: keyOf }).map((l) => (
    <small
      key={l.text}
      className={l.tone === "open" ? "session-due" : undefined}
      data-tone={l.tone === "wait" ? "wait" : undefined}
    >
      {l.text}
    </small>
  ));
}

/** How often an agent has written, as the window last heard. */
export const Changes = createContext(0);
/**
 * The project as Hub has it now. A page with edits open is not read again while
 * agents write, and what it says of claims and reports would be wrong.
 */
function useLatest(project: Project) {
  const changes = useContext(Changes);
  const [latest, setLatest] = useState<Project>();
  useEffect(() => {
    if (!changes) return;
    let live = true;
    load().then(
      (rows) => live && setLatest(rows.find((p) => p.id === project.id)),
      // The page says elsewhere that Hub does not answer.
      () => {},
    );
    return () => {
      live = false;
    };
  }, [changes, project.id]);
  return latest?.id === project.id && latest.revision > project.revision ? latest : project;
}
/** How an item stands in the open work session, in the panel's words, for its detail. */
export function ItemSession({
  project: shown,
  item: { id: itemId },
  now,
  keys,
}: {
  project: Project;
  item: Item;
  now: number;
  keys: Map<string, string>;
}) {
  const id = useId();
  const project = useLatest(shown);
  const { review } = useContext(Config);
  const found = useMemo(
    () => sessionRow(project, itemId, new Date(now), review),
    [project, itemId, now, review],
  );
  if (!found) return null;
  const { session, row } = found;
  const zone = session.timeZone;
  const time = (at: string) => clock(at, zone, dayOf(now, zone));
  const { assignment } = row.item;
  const asked = assignment?.session === session.id ? assignment : null;
  return (
    <section className="item-session" aria-labelledby={id}>
      <h4 id={id}>In the work session · {groupWords[row.group]}</h4>
      <Lines
        project={project}
        row={row}
        now={now}
        time={time}
        keyOf={(one) => keys.get(one) ?? "an item that is gone"}
      />
      {asked && (
        <>
          <small>Asked for: {asked.objective}</small>
          <small>Done when: {asked.verification}</small>
        </>
      )}
    </section>
  );
}

/** How long, or until when. Nothing is filled in: the owner always says it (ADR 0051). */
function useLength(zone: string, form: string) {
  const [until, setUntil] = useKept(`${form}:until`, false);
  const [hours, setHours] = useKept(`${form}:hours`, "");
  const [minutes, setMinutes] = useKept(`${form}:minutes`, "");
  const [at, setAt] = useKept(`${form}:at`, "");
  const total = Number(hours) * 60 + Number(minutes);
  return {
    until,
    /** Whole minutes from now or from the old deadline, or 0 when nothing is given. */
    minutes: until || !Number.isInteger(total) || total < 0 ? 0 : total,
    /** The instant typed: undefined before one is, null when the clock never shows it. */
    at: until && at ? instantAt(at, zone) : undefined,
    fields: (more: string) => (
      <>
        <label>
          How long
          <select
            value={until ? "until" : "for"}
            onChange={(e) => setUntil(e.target.value === "until")}
          >
            <option value="for">{more}</option>
            <option value="until">Until a time you set</option>
          </select>
        </label>
        {until ? (
          <label>
            Until ({zone})
            <input
              type="datetime-local"
              required
              value={at}
              onChange={(e) => setAt(e.target.value)}
            />
          </label>
        ) : (
          <div className="pair">
            <label>
              Hours
              <input
                type="number"
                min={0}
                max={168}
                step={1}
                value={hours}
                onChange={(e) => setHours(e.target.value)}
              />
            </label>
            <label>
              Minutes
              <input
                type="number"
                min={0}
                max={59}
                step={1}
                value={minutes}
                onChange={(e) => setMinutes(e.target.value)}
              />
            </label>
          </div>
        )}
      </>
    ),
  };
}
const never = "Clocks go forward past that time on that day. Choose another one.";
const say = "Say how long, or until when.";
const week = 7 * 24 * 60 * 60_000;

export function StartForm({
  draft,
  now,
  cancel,
  change,
}: {
  draft: string;
  now: number;
  cancel: () => void;
  change: Change;
}) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const length = useLength(zone, draft);
  const end = length.at
    ? Date.parse(length.at)
    : length.minutes
      ? now + length.minutes * 60_000
      : 0;
  const wrong =
    length.at === null
      ? never
      : end && end <= now
        ? "Choose a time later than now."
        : end - now > week
          ? "A session lasts seven days at most."
          : "";
  const ends = end ? new Date(end).toISOString() : "";
  return (
    <WriteForm
      label="Start a work session"
      button="Start now"
      draft={draft}
      cancel={cancel}
      save={async (data, requestId) => {
        if (wrong || !end) return wrong || say;
        const name = text(data, "coordinator").trim();
        const objectives = text(data, "objectives")
          .split("\n")
          // A pasted line may hold tabs, which Hub refuses.
          .map((line) => line.replace(/\s+/g, " ").trim())
          .filter(Boolean);
        if (!objectives.length || objectives.length > 10 || objectives.some((o) => o.length > 300))
          return "Give one to ten objectives of up to 300 characters, each on a line of its own.";
        return change(
          {
            type: "start",
            objectives,
            coordinator: name ? { kind: "Agent", name } : null,
            timeZone: zone,
            length: length.at
              ? { type: "until", at: length.at }
              : { type: "minutes", minutes: length.minutes },
          },
          requestId,
        );
      }}
    >
      <label>
        Objectives, one on each line
        <textarea name="objectives" required rows={3} />
      </label>
      {length.fields("For a length of time")}
      <label>
        Coordinator (optional)
        <input name="coordinator" maxLength={80} aria-describedby="session-coordinator" />
        <small id="session-coordinator">
          The agent that gives out the work, by the name in its access.
        </small>
      </label>
      <Effect wrong={wrong}>
        {ends &&
          `Ends ${clock(ends, zone, dayOf(now, zone))} (${zone}), ${span(end - now)} from now. A pause doesn't move the end.`}
      </Effect>
    </WriteForm>
  );
}
/** What a form would do, or why it can't, said as it changes. */
const Effect = ({ wrong, children }: { wrong: string; children: ReactNode }) => (
  <p className={wrong ? "session-effect session-due" : "session-effect"} role="status">
    {wrong || children}
  </p>
);

export function ExtendForm({
  session,
  now,
  time,
  cancel,
  change,
}: {
  session: WorkSession;
  now: number;
  time: (at: string) => string;
  cancel: () => void;
  change: Change;
}) {
  const draft = `${session.id}:extend:${session.end}`;
  const length = useLength(session.timeZone, draft);
  const end =
    length.at ??
    (length.minutes
      ? new Date(Date.parse(session.end) + length.minutes * 60_000).toISOString()
      : null);
  let effect: ReturnType<typeof extension> | null = null;
  let wrong = length.at === null ? never : "";
  if (end)
    try {
      effect = extension(session, end, new Date(now));
    } catch (e) {
      if (!(e instanceof SessionError)) throw e;
      wrong =
        e.reason === "over"
          ? sessionWords.over
          : Date.parse(end) <= Date.parse(session.end)
            ? `Choose a time later than ${time(session.end)}. To end sooner, finish the session.`
            : "The end can be seven days from now at most.";
    }
  return (
    <WriteForm
      label="Extend the work session"
      button="Extend"
      draft={draft}
      cancel={cancel}
      save={async (_, requestId) =>
        effect
          ? // Exactly what was shown: refused if the deadline has moved since.
            change({ type: "extend", id: session.id, was: effect.was, end: effect.end }, requestId)
          : wrong || say
      }
    >
      {length.fields("Add time")}
      <Effect wrong={wrong}>
        {effect &&
          `Ends ${time(effect.end)} instead of ${time(effect.was)}: ${span(effect.added)} more. That leaves ${span(effect.left.after)} instead of ${span(effect.left.before)}. A piece of work with its own time limit keeps it.`}
      </Effect>
    </WriteForm>
  );
}

export function FinishForm({
  project,
  board,
  now,
  time,
  keyOf,
  cancel,
  change,
}: {
  project: Project;
  board: Board;
  now: number;
  time: (at: string) => string;
  keyOf: (id: string) => string;
  cancel: () => void;
  change: Change;
}) {
  const { session, rows } = board;
  const held = rows.filter((r) => r.group === "working" || r.group === "lapsed");
  return (
    <WriteForm
      label="Finish the work session"
      button="Finish now"
      cancel={cancel}
      save={(_, requestId) => change({ type: "finish", id: session.id }, requestId)}
    >
      <p>
        It ends now, {span(Date.parse(session.end) - now)} before {time(session.end)}. To go on
        later, you start a new one.
      </p>
      {held.length > 0 && (
        <>
          <p>Still in someone's hands:</p>
          <ul className="handoff-rows">
            {held.map((r) => (
              <li key={r.item.id}>
                <span>
                  <span className="key">{keyOf(r.item.id)}</span> {r.item.title}
                </span>
                <Lines project={project} row={r} now={now} time={time} keyOf={keyOf} />
              </li>
            ))}
          </ul>
          <p>
            Hub can't stop an agent. It tells each one that the time is over when it next asks, and
            takes a last report.
          </p>
        </>
      )}
    </WriteForm>
  );
}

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
import type { WorkPackage } from "../../packages/contracts/levels";
import type { Item } from "../../packages/contracts/work";
import type { SessionInput, WorkSession } from "../../packages/contracts/workSession";
import { moment, timeOf, zoneName, zoneOf } from "../../packages/core/dates";
import { placedIn } from "../../packages/core/detailsPage";
import { openWork } from "../../packages/core/levels";
import type { Names } from "../../packages/core/names";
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
import { checksIn, openWords, workName } from "../../packages/core/sessionStart";
import { workspace } from "../../packages/core/work";
import {
  extension,
  instantAt,
  localTime,
  SessionError,
  sessionWords,
} from "../../packages/core/workSession";
import { load } from "./catalog";
import { type Refused, useKept, WriteForm } from "./DiscussionForm";
import { Config, useNames } from "./Settings";

/* The open work session in a project's Details, and its controls (PH-5, ADR 0061). */

/** When this window last heard from Hub, and whether that is too long ago. */
export type Sync = { at: number | null; stale: boolean };
/** Writes to the session. It says why when it was refused, and nothing when it was done. */
export type Change = (action: SessionInput, requestId: string) => Promise<Refused | undefined>;
export type Control = "start" | "pause" | "resume" | "extend" | "finish";

const groupWords = ({ Done }: Names): Record<BoardGroup, string> => ({
  lapsed: "Stopped reporting",
  working: "Being worked on",
  waiting: "Not started",
  free: "Nobody has it",
  review: "In review",
  done: Done,
});
/** What a row says that stands in another group than it belongs to by now (B141). */
const byNow = ({ Done }: Names): Record<BoardGroup, string> => ({
  lapsed: "Has stopped reporting by now",
  working: "Being worked on now",
  waiting: "Assigned to someone else now",
  free: "Nobody has it now",
  review: "In review now",
  done: `${Done} now`,
});
/** A time on the session's own clock, with the day when it is another one than `day`. */
export const clock = (instant: string, zone: string, day?: string) =>
  localTime(instant, zone).date === day
    ? timeOf(instant, { timeZone: zone })
    : moment(instant, { timeZone: zone });
/** The same in a sentence: "at 12:20 PM", or "on December 21 at 12:20 PM". */
export const atClock = (instant: string, zone: string, day?: string) =>
  `${localTime(instant, zone).date === day ? "at" : "on"} ${clock(instant, zone, day)}`;
/**
 * Whose clock a session's time is on, for where nothing beside it says so: ", New York time" when
 * this computer shows another time by now, as on a trip, and nothing when both show the same.
 */
export const onClock = (instant: string, zone: string) =>
  moment(instant, { timeZone: zoneOf(zone) }) === moment(instant)
    ? ""
    : `, ${zoneName(zoneOf(zone))}`;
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
  placed,
  ended,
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
  /** The one by which each issue was put in its place. */
  placed: Board;
  /** Its time is over, and it stands here only until the owner asks for what came of it. */
  ended: boolean;
  keys: ReadonlyMap<string, string>;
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
  const names = useNames();
  const { session, phase, rows, checkpoint, reassess } = board;
  const { items } = workspace(project);
  const zone = session.timeZone;
  const today = dayOf(now, zone);
  const time = (at: string) => clock(at, zone, today);
  const on = (at: string) => atClock(at, zone, today);
  const key = (id: string) => keys.get(id) ?? "an issue that's gone";
  const button = (which: Control, words: string) => (
    <button
      type="button"
      className="soft"
      data-control={which}
      aria-expanded={which === "extend" || which === "finish" ? form === which : undefined}
      disabled={busy}
      aria-disabled={ended || undefined}
      onClick={() => ended || control(which)}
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
        <small className="session-phase" data-phase={ended ? "over" : phase}>
          {ended
            ? `Ended ${on(session.end)}${onClock(session.end, zone)}. Show new changes says what came of it.`
            : phase === "paused"
              ? "Paused, but the clock keeps running."
              : "Running"}
        </small>
        <span className="session-controls">
          {phase === "paused" ? button("resume", "Resume") : button("pause", "Pause")}
          {button("extend", "Extend")}
          {button("finish", "Finish")}
        </span>
      </div>
      {sync?.stale && (
        <p className="session-due" role="alert">
          This window hasn't heard from Hub
          {sync.at ? ` since ${time(new Date(sync.at).toISOString())}` : " yet"}, so what you see
          may be old. The time left is right.
        </p>
      )}
      <ul className="session-goals" aria-label="Goals">
        {session.objectives.map((o) => (
          <li key={o}>{o}</li>
        ))}
      </ul>
      <dl className="session-facts" data-keeps>
        <Fact name="Time left">
          <Countdown end={session.end} over={over} />
        </Fact>
        <Fact name="Started">{time(session.start)}</Fact>
        <Fact name="Ends">
          {time(session.end)}, {zoneName(ends.zone)}
          {session.end !== session.original.end && (
            <small> It was {time(session.original.end)} at first.</small>
          )}
        </Fact>
        <Fact name="Time worked, all together">{span(board.effort)}</Fact>
        {checkpoint && <Fact name="Next report">{about(checkpoint)}</Fact>}
        {reassess && <Fact name="Look at the plan again">{about(reassess)}</Fact>}
        {session.coordinator && <Fact name="Coordinator">{session.coordinator.name}</Fact>}
        {session.package && session.coordinator && (
          <LeftTo
            project={project}
            picked={session.package}
            coordinator={session.coordinator.name}
            open={open}
          />
        )}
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
          <Fact name="Last update">{time(new Date(sync.at).toISOString())}</Fact>
        )}
      </dl>
      {form === "extend" && (
        <ExtendForm
          session={session}
          now={now}
          time={time}
          at={on}
          cancel={close}
          change={change}
        />
      )}
      {form === "finish" && (
        <FinishForm
          project={project}
          board={board}
          now={now}
          time={time}
          at={on}
          keyOf={key}
          cancel={close}
          change={change}
        />
      )}
      {rows.length === 0 && (
        <p className="quiet">
          Nobody is working in this session yet, and no issues have been given out.
        </p>
      )}
      <div className="session-groups">
        {placedIn(boardGroups, (row) => row.group, placed.rows, rows).map((put) => {
          const { group } = put;
          const list = (
            <ul className="handoff-rows">
              {put.rows.map(({ id, row: r, moved }) => (
                <li key={id} data-keeps>
                  <button
                    type="button"
                    className="text-link"
                    data-nav={`session-item:${id}`}
                    onClick={() => open(id)}
                  >
                    <span className="key">{keys.get(id)}</span> {(r?.item ?? items.get(id))?.title}
                  </button>
                  {moved && (
                    <small>{r ? byNow(names)[r.group] : "Not in this session any more"}</small>
                  )}
                  {r && (
                    <Lines project={project} row={r} now={now} time={time} at={on} keyOf={key} />
                  )}
                </li>
              ))}
            </ul>
          );
          const words = `${groupWords(names)[group]} (${put.count})`;
          return group === "done" ? (
            <details key={group}>
              <summary>{words}</summary>
              {list}
            </details>
          ) : (
            <section key={group} aria-label={groupWords(names)[group]}>
              <h3>{words}</h3>
              {list}
            </section>
          );
        })}
      </div>
    </>
  );
}
/** The work the owner left to one agent for this session (B138), and how much of it they check. */
function LeftTo({
  project,
  picked: { items: picked, level },
  coordinator,
  open,
}: {
  project: Project;
  picked: WorkPackage;
  coordinator: string;
  open: (id: string) => void;
}) {
  const [one = "", ...more] = picked;
  const name = <bdi>{workName(project, picked)}</bdi>;
  const left = openWork(project, picked, workspace(project).items).length;
  return (
    <Fact name="Work in this session">
      {more.length ? (
        name
      ) : (
        <button
          type="button"
          className="text-link"
          data-nav={`session-work:${one}`}
          onClick={() => open(one)}
        >
          {name}
        </button>
      )}
      <small>
        {left ? `${openWords(left)}.` : "Nothing is left to do."} {checksIn({ level, coordinator })}
      </small>
    </Fact>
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
  at,
  keyOf,
}: {
  project: Project;
  row: BoardRow;
  now: number;
  time: (at: string) => string;
  /** The same in a sentence. */
  at: (at: string) => string;
  keyOf: (id: string) => string;
}) {
  return boardLines(project, row, new Date(now), { time, at, key: keyOf }).map((l) => (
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
 * The project as Hub has it now. The panel keeps an issue as the owner read it while they write
 * about it, and what it says of claims and reports would be wrong.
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
  keys: ReadonlyMap<string, string>;
}) {
  const id = useId();
  const project = useLatest(shown);
  const { review } = useContext(Config);
  const names = useNames();
  const found = useMemo(
    () => sessionRow(project, itemId, new Date(now), review),
    [project, itemId, now, review],
  );
  if (!found) return null;
  const { session, row } = found;
  const zone = session.timeZone;
  const time = (at: string) => `${clock(at, zone, dayOf(now, zone))}${onClock(at, zone)}`;
  const on = (at: string) => `${atClock(at, zone, dayOf(now, zone))}${onClock(at, zone)}`;
  const { assignment } = row.item;
  const asked = assignment?.session === session.id ? assignment : null;
  return (
    <section className="item-session" aria-labelledby={id}>
      <h4 id={id}>In the work session: {groupWords(names)[row.group].toLowerCase()}</h4>
      <Lines
        project={project}
        row={row}
        now={now}
        time={time}
        at={on}
        keyOf={(one) => keys.get(one) ?? "an issue that's gone"}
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

/** Lengths a new session often has, in hours. One press says it. */
const usual = [2, 4, 8];
/** How long, or until when. Nothing is filled in: the owner always says it (ADR 0051). */
export function useLength(zone: string, form: string) {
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
    /** `offer` shows the usual lengths, for a session that starts. */
    fields: (more: string, offer = false) => (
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
            Until ({zoneName(zone)})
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
        {offer && !until && (
          <div className="session-usual">
            {usual.map((n) => (
              <button
                key={n}
                type="button"
                className="soft"
                aria-pressed={total === n * 60}
                onClick={() => {
                  setHours(String(n));
                  setMinutes("");
                }}
              >
                {n} hours
              </button>
            ))}
          </div>
        )}
      </>
    ),
  };
}
export const never = "The clocks go forward that day and skip this time. Choose another one.";
export const say = "Say how long, or until when.";
export const week = 7 * 24 * 60 * 60_000;

/** What a form would do, or why it can't, said as it changes. */
export const Effect = ({ wrong, children }: { wrong: string; children: ReactNode }) => (
  <p className={wrong ? "session-effect session-due" : "session-effect"} role="status">
    {wrong || children}
  </p>
);

export function ExtendForm({
  session,
  now,
  time,
  at,
  cancel,
  change,
}: {
  session: WorkSession;
  now: number;
  time: (at: string) => string;
  /** The same in a sentence. */
  at: (at: string) => string;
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
            ? `Choose a time later than ${time(session.end)}. To end it sooner, finish the session.`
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
          `The session then ends ${at(effect.end)} instead of ${time(effect.was)}, which is ${span(effect.added)} more. That leaves ${span(effect.left.after)} instead of ${span(effect.left.before)}. An issue with its own time limit keeps it.`}
      </Effect>
    </WriteForm>
  );
}

export function FinishForm({
  project,
  board,
  now,
  time,
  at,
  keyOf,
  cancel,
  change,
}: {
  project: Project;
  board: Board;
  now: number;
  time: (at: string) => string;
  /** The same in a sentence. */
  at: (at: string) => string;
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
        The session ends now, {span(Date.parse(session.end) - now)} before {time(session.end)}. If
        you want to continue later, start a new one.
      </p>
      {held.length > 0 && (
        <>
          <p>These may still be in progress:</p>
          <ul className="handoff-rows">
            {held.map((r) => (
              <li key={r.item.id}>
                <span>
                  <span className="key">{keyOf(r.item.id)}</span> {r.item.title}
                </span>
                <Lines project={project} row={r} now={now} time={time} at={at} keyOf={keyOf} />
              </li>
            ))}
          </ul>
          <p>
            Hub can't stop an agent. It tells each one that the time is over the next time it asks,
            and still takes a last report.
          </p>
        </>
      )}
    </WriteForm>
  );
}

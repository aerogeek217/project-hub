import { type RefObject, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import type { SessionInput } from "../../packages/contracts/workSession";
import {
  type Closing,
  closingHandoff,
  endedSessions,
  type Handoff,
  type Outcome,
} from "../../packages/core/closing";
import { dayOf, zoneName } from "../../packages/core/dates";
import { type DetailsFrom, placedIn } from "../../packages/core/detailsPage";
import { coordinatorWait } from "../../packages/core/focus";
import { planWaits } from "../../packages/core/levels";
import type { NeedRow } from "../../packages/core/now";
import { agentName, concernWords, doneByWords, forCoordinator } from "../../packages/core/requests";
import { sessionBoard, startWords } from "../../packages/core/sessionBoard";
import { sessionResult } from "../../packages/core/sessionWork";
import { workspace } from "../../packages/core/work";
import { localTime } from "../../packages/core/workSession";
import { load, submitWork } from "./catalog";
import { type Refused, useKept } from "./DiscussionForm";
import { Said } from "./Said";
import { atClock, type Control, clock, OpenSession, onClock, type Sync } from "./SessionBoard";
import { SessionCame } from "./SessionResult";
import { Config } from "./Settings";
import { StartSession } from "./StartSession";
import { wakeClock } from "./useNow";
import "./session.css";
import { hubNames, type Names } from "../../packages/core/names";
import { useNames } from "./Settings";

/** What came of an item, in the order the owner reads it: what is open first. */
const groups = ({ Done }: Names = hubNames): [Outcome, string][] => [
  ["unconfirmed", "Maybe still running"],
  ["delivered", "Finished, not checked yet"],
  ["returned", "Sent back"],
  ["released", "Given back before it was finished"],
  ["handedOff", "Handed over"],
  ["stopped", "Taken away before it was finished"],
  ["notStarted", "Not started"],
  ["closed", "Closed by an agent, not checked by you"],
  ["accepted", Done],
];
const short: Record<Outcome, string> = {
  unconfirmed: "may still be running",
  delivered: "finished but not checked yet",
  returned: "sent back",
  released: "given back",
  handedOff: "handed over",
  stopped: "taken away",
  notStarted: "not started",
  closed: "closed by an agent",
  accepted: "done",
};
/**
 * The project's work session, on its page: the open one, or what came of the last (PH-5, PH-9).
 * Each issue stays where `drawn` had it while the owner is in the page, and says what is so now.
 */
export function SessionPanel({
  project,
  drawn,
  keys,
  now,
  sync,
  waits,
  openWaits,
  needs,
  openNeed,
  openItem,
  update,
}: {
  project: Project;
  /** The state by which everything was put in its place. */
  drawn: Pick<DetailsFrom, "project" | "needs" | "now">;
  keys: ReadonlyMap<string, string>;
  now: number;
  sync?: Sync | undefined;
  /** How much in this project needs the owner. */
  waits: number;
  /** The Inbox, with only this project chosen. */
  openWaits: () => void;
  /** What waits for the owner, and a row of it there (B138). */
  needs: readonly NeedRow[];
  openNeed: (row: string) => void;
  openItem: (id: string) => void;
  update: (p: Project) => void;
}) {
  const { review } = useContext(Config);
  const panel = useRef<HTMLElement>(null);
  // Still open when the owner comes back from an item in it.
  const [shown, setShown] = useKept(`${project.id}:handoff`, false);
  const [said, setSaid] = useState({ text: "", alert: false });
  const board = useMemo(() => sessionBoard(project, new Date(now), review), [project, now, review]);
  const handoff = useMemo(() => lastOf(project, new Date(now)), [project, now]);
  const result = useMemo(() => sessionResult(project, needs, new Date(now)), [project, needs, now]);
  // Another session has nothing where the last one had it.
  const placed = useMemo(() => {
    const at = new Date(drawn.now);
    const had = sessionBoard(drawn.project, at, review);
    const last = lastOf(drawn.project, at);
    const came = sessionResult(drawn.project, drawn.needs, at);
    return {
      board: had,
      handoff: handoff && last?.session.id === handoff.session.id ? last : handoff,
      result: result && came?.session === result.session ? came : result,
    };
  }, [drawn, review, handoff, result]);
  // One that ended by the clock while the owner reads it stays, and says so (B141).
  const before = placed.board?.session;
  const over = !board && before && handoff?.session.id === before.id && !handoff.session.finished;
  const ending = over ? handoff.session.end : undefined;
  const last = useMemo(
    () => (ending ? sessionBoard(project, new Date(Date.parse(ending) - 1), review) : null),
    [project, ending, review],
  );
  const shows = board ?? last;
  const { form, busy, control, close, change } = useSession({
    project,
    update: (p) => {
      update(p);
      wakeClock();
    },
    panel,
    open: board?.session.id,
    say: (text, alert = false) => setSaid({ text, alert }),
  });
  const start = (
    <button
      type="button"
      className="text-link"
      data-control="start"
      aria-haspopup="dialog"
      onClick={() => void control("start")}
    >
      Start a {handoff ? "new " : ""}work session
    </button>
  );
  const starting = form === "start" && !shows && (
    <StartSession
      project={project}
      draft={`${project.id}:start-session`}
      now={now}
      cancel={close}
      change={change}
    />
  );
  const note = (
    <p className={said.text ? "session-said" : "sr-only"} role={said.alert ? "alert" : "status"}>
      {said.text}
    </p>
  );
  if (shows)
    return (
      <section ref={panel} className="project-session" aria-labelledby="project-session">
        <OpenSession
          project={project}
          board={shows}
          placed={before?.id === shows.session.id ? (placed.board ?? shows) : shows}
          ended={!!ending}
          keys={keys}
          now={now}
          sync={sync}
          waits={waits}
          openWaits={openWaits}
          form={form}
          busy={busy}
          over={wakeClock}
          control={(which) => void control(which)}
          close={close}
          change={change}
          open={openItem}
        />
        {note}
      </section>
    );
  if (!handoff)
    return (
      <section ref={panel} className="project-session" aria-label="Work session">
        {start}
        {starting}
        {note}
      </section>
    );
  const { counts, session, ended } = handoff;
  const parts = groups().flatMap(([o]) => (counts[o] ? [`${counts[o]} ${short[o]}`] : []));
  const owed = handoff.rows.filter((r) => r.owed).length;
  return (
    <section ref={panel} className="project-session" aria-labelledby="project-session">
      <div className="section-head">
        <h2 id="project-session" tabIndex={-1}>
          Last work session
        </h2>
        <small>
          Ended {clock(ended, session.timeZone)}
          {onClock(ended, session.timeZone)}.{" "}
          {!result && `${parts.length ? parts.join(", ") : "Nobody worked on an issue"}.`}
          {owed > 0 && ` ${owed} ${owed === 1 ? "report" : "reports"} never came.`}
        </small>
        <button
          type="button"
          className="text-link"
          aria-expanded={shown}
          aria-controls="closing-handoff"
          onClick={() => setShown(!shown)}
        >
          {shown ? "Hide summary" : "Show summary"}
        </button>
        {start}
      </div>
      {starting}
      {note}
      {result && (
        <SessionCame
          result={result}
          placed={placed.result ?? result}
          open={openItem}
          openNeed={openNeed}
        />
      )}
      <div id="closing-handoff" hidden={!shown}>
        {shown && (
          <HandoffView
            project={project}
            handoff={handoff}
            placed={placed.handoff ?? handoff}
            keys={keys}
            now={now}
            open={openItem}
          />
        )}
      </div>
    </section>
  );
}
const lastOf = (project: Project, at: Date) => {
  const last = endedSessions(project, at)[0];
  return last ? closingHandoff(project, last.id, at) : null;
};
/** The owner's changes to a project's work session, wherever it shows (PH-5). */
export function useSession({
  project,
  update,
  panel,
  open,
  say,
}: {
  project: Project;
  update: (p: Project) => void;
  /** What the forms open in. */
  panel: RefObject<HTMLElement | null>;
  /** The session that is open. */
  open: string | undefined;
  /** Says what came of a change. An alert says that nothing did. */
  say: (text: string, alert?: boolean) => void;
}) {
  const [form, setForm] = useState<Control | null>(null);
  const [busy, setBusy] = useState(false);
  /** Focus stays in the panel when a form closes: on its button, or on the heading if that is gone. */
  const [back, setBack] = useState<Control | null>(null);
  useEffect(() => {
    if (!back) return;
    const { current } = panel;
    (
      current?.querySelector<HTMLElement>(`[data-control=${back}]`) ??
      current?.querySelector<HTMLElement>("#project-session,[data-session]")
    )?.focus();
    setBack(null);
  }, [back]);
  const close = () => {
    setBack(form);
    setForm(null);
  };
  /**
   * Agents write while a session runs, so the project has often changed since it
   * was read. The rules check the session itself, which is what the owner saw: the
   * same change is sent again on the project as it is now.
   */
  async function change(action: SessionInput, requestId: string): Promise<Refused | undefined> {
    setBusy(true);
    try {
      let p = project;
      for (let tries = 0; ; tries++) {
        const result = await submitWork(p, { type: "session", action }, requestId);
        if (result.ok) {
          update(result.project);
          say(done[action.type]);
          // A pause leaves the form that is open beside it.
          if (form === action.type) close();
          return undefined;
        }
        const fresh = (await load()).find((row) => row.id === project.id);
        if (fresh && result.reason === "conflict" && tries < 2) {
          p = fresh;
          continue;
        }
        // Whatever stands now is shown beside the refusal.
        if (fresh) update(fresh);
        const { reason } = result;
        return { reason, why: result.why ?? refusals[reason] ?? refusals.storage };
      }
    } catch {
      return { reason: "storage", why: refusals.storage };
    } finally {
      setBusy(false);
    }
  }
  async function control(which: Control) {
    say("");
    if (which !== "pause" && which !== "resume") {
      if (form === which) close();
      else setForm(which);
      return;
    }
    if (!open) return;
    const refused = await change({ type: which, id: open }, crypto.randomUUID());
    if (refused) say(refused.why, true);
    // The button that was pressed is replaced by the other one, unless it was refused.
    setBack(refused ? which : which === "pause" ? "resume" : "pause");
  }
  return { form, busy, control, close, change };
}
const done: Record<Control, string> = {
  start: "The work session has started.",
  pause: "The work session is paused, but the clock keeps running.",
  resume: "The work session continues.",
  extend: "The work session is extended.",
  finish: "The work session is finished.",
};
const refusals: Partial<Record<string, string>> & { storage: string } = {
  conflict:
    "Nothing was changed, because the project keeps changing. Look at the session as it is now, then try again.",
  invalid:
    "Hub can't save this text. It may have hidden characters that came along when you copied it. Type it yourself, then try again.",
  storage:
    "Hub couldn't confirm that this was saved. Look at the session as it is now before you try again.",
};

function HandoffView({
  project,
  handoff,
  placed,
  keys,
  now,
  open,
}: {
  project: Project;
  handoff: Handoff;
  /** The one by which each issue was put in its place. */
  placed: Handoff;
  keys: ReadonlyMap<string, string>;
  now: number;
  open: (id: string) => void;
}) {
  const { review } = useContext(Config);
  const names = useNames();
  const { session, ended, rows, updated } = handoff;
  const { items } = workspace(project);
  const triage = placed.triage.map((i) => items.get(i.id) ?? i);
  const next = placed.next.map((i) => items.get(i.id) ?? i);
  const start = (i: Item) => {
    if (i.stage === "Done") return `${names.Done} by now`;
    const plan = planWaits(project, i, items, { review, now });
    return startWords(project, i, new Date(now), (id) => keys.get(id) ?? "", plan);
  };
  const zone = session.timeZone;
  const day = localTime(session.start, zone).date;
  const date = dayOf(session.start, { now, timeZone: zone });
  const late = rows.reduce((n, r) => n + r.late.length, 0);
  const link = (item: Item) => (
    <button
      type="button"
      className="text-link"
      data-nav={`handoff-item:${item.id}`}
      onClick={() => open(item.id)}
    >
      <span className="key">{keys.get(item.id)}</span> {item.title}
    </button>
  );
  return (
    <div className="handoff">
      <p>
        {date}, {clock(session.start, zone, day)} to {clock(ended, zone, day)},{" "}
        {zoneName(localTime(ended, zone).zone)}
        {handoff.phase === "finished" && ended !== session.end
          ? `. You finished it before its end ${atClock(session.end, zone, day)}.`
          : "."}
      </p>
      <h3>Goals</h3>
      <ul>
        {session.objectives.map((o) => (
          <li key={o}>{o}</li>
        ))}
      </ul>
      {late > 0 && updated && (
        <p role="note">
          {late === 1 ? "1 thing" : `${late} things`} changed after the session ended, the last{" "}
          {atClock(updated.at, zone, day)} by {nameOf(updated.by)}.
        </p>
      )}
      {placedIn(
        groups().map(([outcome]) => outcome),
        (row) => row.outcome,
        placed.rows,
        rows,
      ).map(({ group, rows: some }) => {
        const words = groups(names).find(([outcome]) => outcome === group)?.[1];
        return (
          <section key={group} aria-label={words}>
            <h3>{words}</h3>
            <ul className="handoff-rows">
              {some.map(({ id, row: r, moved }) => {
                const item = r?.item ?? items.get(id);
                return (
                  item && (
                    <li key={id} data-keeps>
                      {link(item)}
                      {r && moved && <small>By now: {short[r.outcome]}</small>}
                      {r && <Facts row={r} at={(at) => atClock(at, zone, day)} />}
                    </li>
                  )
                );
              })}
            </ul>
          </section>
        );
      })}
      {triage.length > 0 && (
        <section aria-label="New bugs and ideas">
          <h3>New bugs and ideas</h3>
          <ul className="handoff-rows">
            {triage.map((i) => (
              <li key={i.id} data-keeps>
                {link(i)}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label="What's left to do">
        <h3>What's left to do</h3>
        {next.length ? (
          <ul className="handoff-rows">
            {next.map((i) => (
              <li key={i.id} data-keeps>
                {link(i)}
                <small>{start(i)}</small>
              </li>
            ))}
          </ul>
        ) : (
          <p className="quiet">Nothing from this session is left to do.</p>
        )}
      </section>
      <p className="quiet">
        Hub doesn't know whether finished work was merged, released or installed.
      </p>
    </div>
  );
}

/** Whose entry it is: your own, Hub's or an agent's, by the name in its access. */
const nameOf = (by: string, first = false) => {
  if (by === "Owner") return first ? "You" : "you";
  const agent = /^(.*) \(agent(?:, [^)]*)?\)$/s.exec(by)?.[1];
  return agent === undefined ? by : agentName(agent);
};
/** What an item's row says below its title. Each line is there only when it applies. */
function Facts({ row, at }: { row: Closing; at: (at: string) => string }) {
  const { delivered: d, accepted, worker, owed, note, waits, movedOn, assignment } = row;
  const mine = waits.filter((r) => !r.for);
  return (
    <>
      {assignment && <small>Asked for: {assignment.objective}</small>}
      {worker && row.outcome === "unconfirmed" && (
        <small className="handoff-open">
          Hub last heard from {worker.worker?.name ?? "its agent"} {at(worker.last.at)}
          {owed && `, and a report that was due ${at(owed)} never came`}. It may still be running.
        </small>
      )}
      {d && (
        <small>
          {nameOf(d.by, true)} finished this {at(d.at)}
          {d.candidate && (
            <>
              , version <code>{d.candidate}</code>
            </>
          )}
        </small>
      )}
      {d?.evidence && <small>Evidence: {d.evidence}</small>}
      {d?.checks && <small>Checks: {d.checks}</small>}
      {d?.remaining && <small>Still to do: {d.remaining}</small>}
      {d && d.concerns.length > 0 && (
        <small className="handoff-open">
          Reported: {d.concerns.map((c) => concernWords[c]).join(", ")}
        </small>
      )}
      {accepted && (
        <small>
          {nameOf(accepted.by, true)} closed this {at(accepted.at)}
          {row.doneBy && <Said text={doneByWords(row.doneBy, nameOf(accepted.by))} />}
        </small>
      )}
      {worker?.ended?.to && <small>Handed over to {worker.ended.to}</small>}
      {note && <small>“{note}”</small>}
      {row.recheck.length > 0 && (
        <small>The version that was tested isn't the one that was finished</small>
      )}
      {mine.length > 0 && (
        <small data-tone="wait">
          {mine.some((r) => r.kind === "decide")
            ? "Waiting for your answer"
            : "Waiting for your check"}
        </small>
      )}
      {/* Nobody has checked it yet, and that isn't the owner's to do (B63). */}
      {waits.some(forCoordinator) && <small>{coordinatorWait}</small>}
      {movedOn && <small>Work on this started again {at(movedOn.at)}</small>}
    </>
  );
}

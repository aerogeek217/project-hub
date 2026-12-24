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
import { coordinatorWait } from "../../packages/core/focus";
import { planWaits } from "../../packages/core/levels";
import { concernWords, doneByWords, forCoordinator } from "../../packages/core/requests";
import { sessionBoard, startWords } from "../../packages/core/sessionBoard";
import { workspace } from "../../packages/core/work";
import { localTime } from "../../packages/core/workSession";
import { load, submitWork } from "./catalog";
import { type Refused, useKept } from "./DiscussionForm";
import { Said } from "./Said";
import { type Control, clock, OpenSession, StartForm, type Sync } from "./SessionBoard";
import { Config } from "./Settings";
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
/** The project's work session, on its page: the open one, or what came of the last (PH-5, PH-9). */
export function SessionPanel({
  project,
  keys,
  now: tick,
  sync,
  waits,
  openWaits,
  openItem,
  update,
}: {
  project: Project;
  keys: Map<string, string>;
  now: number;
  sync?: Sync | undefined;
  /** How much in this project needs the owner. */
  waits: number;
  /** The Inbox, with only this project chosen. */
  openWaits: () => void;
  openItem: (id: string) => void;
  update: (p: Project) => void;
}) {
  const { review } = useContext(Config);
  const panel = useRef<HTMLElement>(null);
  // Still open when the owner comes back from an item in it.
  const [shown, setShown] = useKept(`${project.id}:handoff`, false);
  const [said, setSaid] = useState({ text: "", alert: false });
  // The page's clock, or the deadline itself once the countdown reaches it.
  const [now, setNow] = useState(tick);
  useEffect(() => setNow(tick), [tick]);
  const board = useMemo(() => sessionBoard(project, new Date(now), review), [project, now, review]);
  const handoff = useMemo(() => {
    const at = new Date(now);
    const last = endedSessions(project, at)[0];
    return last ? closingHandoff(project, last.id, at) : null;
  }, [project, now]);
  const { form, busy, control, close, change } = useSession({
    project,
    update: (p) => {
      update(p);
      setNow(Date.now());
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
      aria-expanded={form === "start"}
      onClick={() => void control("start")}
    >
      Start a {handoff ? "new " : ""}work session
    </button>
  );
  const starting = form === "start" && !board && (
    <StartForm draft={`${project.id}:start-session`} now={now} cancel={close} change={change} />
  );
  const note = (
    <p className={said.text ? "session-said" : "sr-only"} role={said.alert ? "alert" : "status"}>
      {said.text}
    </p>
  );
  if (board)
    return (
      <section ref={panel} className="project-session" aria-labelledby="project-session">
        <OpenSession
          project={project}
          board={board}
          keys={keys}
          now={now}
          sync={sync}
          waits={waits}
          openWaits={openWaits}
          form={form}
          busy={busy}
          over={() => setNow(Date.now())}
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
  const parts = groups.flatMap(([o]) => (counts[o] ? [`${counts[o]} ${short[o]}`] : []));
  const owed = handoff.rows.filter((r) => r.owed).length;
  if (owed) parts.push(`${owed} ${owed === 1 ? "report" : "reports"} never came`);
  return (
    <section ref={panel} className="project-session" aria-labelledby="project-session">
      <div className="section-head">
        <h2 id="project-session" tabIndex={-1}>
          Last work session
        </h2>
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
        {start}
      </div>
      {starting}
      {note}
      <div id="closing-handoff" hidden={!shown}>
        {shown && (
          <HandoffView project={project} handoff={handoff} keys={keys} now={now} open={openItem} />
        )}
      </div>
    </section>
  );
}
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
  pause: "The work session is paused. Its time goes on.",
  resume: "The work session goes on.",
  extend: "The work session is extended.",
  finish: "The work session is finished.",
};
const refusals: Partial<Record<string, string>> & { storage: string } = {
  conflict: "The project keeps changing. Look at the session as it is now, then try again.",
  invalid:
    "Hub can't take this text. It may hold hidden characters that came along when it was copied. Type it in, then try again.",
  storage: "Could not confirm this. Look at the session as it is now before you try again.",
};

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
  const { review } = useContext(Config);
  const { session, ended, rows, triage, next, updated } = handoff;
  const { items } = workspace(project);
  const start = (i: Item) => {
    const plan = planWaits(project, i, items, review);
    return startWords(project, i, new Date(now), (id) => keys.get(id) ?? "", plan);
  };
  const zone = session.timeZone;
  const day = localTime(session.start, zone).date;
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
                <small>{start(i)}</small>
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
          {row.doneBy && <Said text={doneByWords(row.doneBy)} />}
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
      {/* Nobody has checked it yet, and that isn't the owner's to do (B63). */}
      {waits.some(forCoordinator) && <small>{coordinatorWait}</small>}
      {movedOn && <small>Taken up again {time(movedOn.at)}</small>}
    </>
  );
}

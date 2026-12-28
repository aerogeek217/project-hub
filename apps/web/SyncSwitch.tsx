import { Clock, CloudOff, Monitor, TriangleAlert, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  placesWords,
  type SyncActions,
  type SyncDone,
  type SyncOffer,
  sentWords,
  staysWords,
  syncWords,
} from "../../packages/core/syncShown";
import { useAnswerDesk } from "./Answers";
import { firstClick } from "./press";
import { useProjectSync } from "./projectSync";
import { Named } from "./Said";
import { showDialog } from "./showDialog";

/** One thing at a time. What went wrong with it stands in the bar. */
function useRun(project: Project) {
  const answers = useAnswerDesk();
  const [busy, set] = useState(false);
  async function run(go: () => Promise<SyncDone>) {
    if (busy) return;
    set(true);
    const failed = { ok: false as const, text: "Hub couldn't do that. Try again." };
    const went = await go().catch(() => failed);
    set(false);
    if (!went.ok) answers.say({ id: `sync:${project.id}`, projectId: project.id, text: went.text });
  }
  return { busy, run };
}

/** Whether a project syncs, at its top (PH-23). It is there once something knows of it (B106). */
export function SyncSwitch({ project }: { project: Project }) {
  const sync = useProjectSync(project.id);
  const id = useId();
  const [asks, ask] = useState(false);
  const { busy, run } = useRun(project);
  if (!sync) return null;
  const { state, actions } = sync;
  const { on, can, beside, line } = syncWords(state);
  function press() {
    if (!can || busy) return;
    // Turning it on sends nothing yet: it asks first.
    if (on) void run(actions.stop);
    else ask(true);
  }
  return (
    <div className="sync">
      <span className="top-label" id={`${id}-label`}>
        Sync
      </span>
      <button
        type="button"
        role="switch"
        className="sync-switch"
        aria-checked={on}
        aria-labelledby={`${id}-label`}
        aria-describedby={beside ? `${id}-beside` : undefined}
        aria-disabled={!can || busy ? true : undefined}
        onClick={firstClick(press)}
      />
      {/* Always there, so a screen reader says each change. */}
      <span
        className="sync-beside"
        id={`${id}-beside`}
        role="status"
        data-tone={line?.tone === "wait" ? "wait" : undefined}
      >
        {beside && <Named text={beside} name={state.is === "away" ? state.computer : undefined} />}
      </span>
      {asks && <SyncDialog project={project} actions={actions} close={() => ask(false)} />}
    </div>
  );
}

const icons: { [is: string]: typeof Clock } = {
  offline: CloudOff,
  limit: Clock,
  away: Monitor,
};
/** Under the menu of a project, while something about its sync isn't as usual. */
export function SyncLine({ project }: { project: Project }) {
  const sync = useProjectSync(project.id);
  const { busy, run } = useRun(project);
  if (!sync) return null;
  const { state, actions } = sync;
  const { line } = syncWords(state);
  if (!line) return null;
  const computer = state.is === "away" ? state.computer : undefined;
  const Icon = icons[state.is] ?? TriangleAlert;
  const { button } = line;
  return (
    <div className="sync-line" data-is={line.tone}>
      <Icon size={17} aria-hidden="true" />
      <p>
        <b>
          <Named text={line.title} name={computer} />
        </b>{" "}
        <Named text={line.text} name={computer} />
      </p>
      {button && (
        <button
          type="button"
          className="soft"
          aria-disabled={busy || undefined}
          onClick={firstClick(() => void run(actions[button.does]))}
        >
          {button.text}
        </button>
      )}
    </div>
  );
}

/** What goes out and to whom, before anything does. Only Start syncing sends it. */
function SyncDialog({
  project,
  actions,
  close,
}: {
  project: Project;
  actions: SyncActions;
  close: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [offer, setOffer] = useState<SyncOffer>();
  const [error, fail] = useState<string>();
  /** The other computers that get no copy: all of them do until the owner says otherwise. */
  const [without, leaveOut] = useState<ReadonlySet<string>>(new Set());
  const [cloudWork, allow] = useState(false);
  const [busy, set] = useState(false);
  const look = useRef(actions.offer);
  useEffect(() => {
    showDialog(dialog.current);
    let here = true;
    const failed = { ok: false as const, text: "Hub couldn't check what gets sent." };
    void look
      .current()
      .catch(() => failed)
      .then((got) => {
        if (!here) return;
        if (got.ok) setOffer(got.offer);
        else fail(got.text);
      });
    return () => {
      here = false;
    };
  }, []);
  /** Closed by itself, so that focus goes back to the switch. */
  const shut = () => {
    dialog.current?.close();
    close();
  };
  const leave = () => busy || shut();
  async function start() {
    if (!offer || busy) return;
    set(true);
    fail(undefined);
    const computers = offer.computers.map(({ key }) => key).filter((key) => !without.has(key));
    const failed = { ok: false as const, text: "Hub couldn't start syncing. Try again." };
    const went = await actions.start({ computers, cloudWork }).catch(() => failed);
    set(false);
    if (went.ok) shut();
    else fail(went.text);
  }
  const places = offer && placesWords(offer);
  return (
    <dialog
      ref={dialog}
      className="levels-dialog sync-dialog"
      aria-labelledby={`${id}-title`}
      onClose={close}
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
    >
      <div className="levels-head">
        <h2 id={`${id}-title`}>
          Sync <bdi>{project.title}</bdi>?
        </h2>
        <button type="button" className="soft" aria-label="Close" onClick={leave}>
          <X size={18} />
        </button>
      </div>
      <div className="levels-body" inert={busy}>
        <p>
          You can then use it on your other computers, and agents in the cloud can work on it while
          this computer is off.
        </p>
        <p role="status">{!offer && !error && "Checking what gets sent…"}</p>
        {offer && (
          <>
            <dl>
              <dt>Gets sent</dt>
              <dd>{sentWords(offer)}</dd>
              <dt>Stays here</dt>
              <dd>{staysWords}</dd>
            </dl>
            {places && <p className="sync-places">{places}</p>}
            <fieldset>
              <legend>Computers that get a copy</legend>
              <label>
                <input type="checkbox" checked disabled />
                This computer
              </label>
              {offer.computers.map(({ key, name }) => (
                <label key={key}>
                  <input
                    type="checkbox"
                    checked={!without.has(key)}
                    onChange={(e) => {
                      const next = new Set(without);
                      if (e.target.checked) next.delete(key);
                      else next.add(key);
                      leaveOut(next);
                    }}
                  />
                  <bdi>{name}</bdi>
                </label>
              ))}
            </fieldset>
            <fieldset>
              <legend>May agents here do work that comes from the cloud?</legend>
              {[false, true].map((yes) => (
                <label key={`${yes}`}>
                  <input
                    type="radio"
                    name={id}
                    checked={cloudWork === yes}
                    onChange={() => allow(yes)}
                  />
                  {yes ? "Yes" : "Ask me first"}
                </label>
              ))}
            </fieldset>
          </>
        )}
      </div>
      <div className="levels-foot">
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" inert={busy} onClick={leave}>
            Cancel
          </button>
          {offer && (
            <button
              type="button"
              className="primary"
              aria-disabled={busy || undefined}
              onClick={firstClick(() => void start())}
            >
              {busy ? "Starting…" : "Start syncing"}
            </button>
          )}
        </footer>
      </div>
    </dialog>
  );
}

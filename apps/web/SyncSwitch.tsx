import { Clock, CloudCheck, CloudOff, Monitor, RefreshCw, TriangleAlert, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Unsaved } from "../../packages/contracts/syncing";
import {
  alongWords,
  moreUnsaved,
  placesWords,
  type SyncActions,
  type SyncDone,
  type SyncOffer,
  sentWords,
  staysWords,
  syncShort,
  syncWords,
  unsavedShown,
  unsavedWords,
} from "../../packages/core/syncShown";
import { useAnswerDesk } from "./Answers";
import { copyText } from "./copy";
import { HowFar } from "./HowFar";
import { KeyOffer } from "./KeyOffer";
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
      <HowFar
        percent={state.is === "sending" ? state.percent : undefined}
        label={`Syncing ${project.title}`}
      />
      {asks && <SyncDialog project={project} actions={actions} close={() => ask(false)} />}
    </div>
  );
}

const icons: { [is: string]: typeof Clock } = {
  offline: CloudOff,
  limit: Clock,
  away: Monitor,
};
const calm: { [is: string]: typeof Clock } = {
  off: Monitor,
  away: Monitor,
  sending: RefreshCw,
  current: CloudCheck,
};
/** How a project syncs, on its card (B235). It isn't there while nothing knows of sync. */
export function SyncMark({ project }: { project: Project }) {
  const sync = useProjectSync(project.id);
  if (!sync) return null;
  const { state } = sync;
  const { tone, text, on } = syncShort(sync);
  const Icon = (tone === "calm" ? calm : icons)[state.is] ?? TriangleAlert;
  return (
    <span className="card-mark sync-mark" data-tone={tone} data-on={on || undefined}>
      <Icon size={15} aria-hidden="true" />
      <span>
        <span className="sr-only">Sync: </span>
        <Named text={text} name={state.is === "away" ? state.computer : undefined} />
      </span>
    </span>
  );
}
/** Under the menu of a project, while something about its sync isn't as usual. */
export function SyncLine({ project }: { project: Project }) {
  const unsaved = useProjectSync(project.id)?.unsaved ?? [];
  return (
    <>
      <StateLine project={project} />
      <KeyOffer project={project} />
      {unsaved.slice(0, unsavedShown).map((one) => (
        <UnsavedLine key={one.id} project={project} one={one} />
      ))}
      {unsaved.length > unsavedShown && (
        <p className="unsaved-more">{moreUnsaved(unsaved.length - unsavedShown)}</p>
      )}
    </>
  );
}
/** A change that never got to the server, with what was written in it, until the owner removes it. */
function UnsavedLine({ project, one }: { project: Project; one: Unsaved }) {
  const sync = useProjectSync(project.id);
  const { busy, run } = useRun(project);
  const [copied, setCopied] = useState<boolean>();
  if (!sync) return null;
  const { title, text } = unsavedWords(one);
  return (
    <div className="sync-line unsaved-line" data-is="wait">
      <TriangleAlert size={17} aria-hidden="true" />
      <div>
        <p>
          <b>{title}</b> {text}
        </p>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long one scrolls, also with the keyboard */}
        {one.text && <blockquote tabIndex={0}>{one.text}</blockquote>}
      </div>
      {one.text && (
        <button
          type="button"
          className="soft"
          onClick={firstClick(() => setCopied(copyText(one.text)))}
        >
          Copy text
        </button>
      )}
      <button
        type="button"
        className="soft"
        aria-disabled={busy || undefined}
        onClick={firstClick(() => void run(() => sync.actions.forget(one.id)))}
      >
        {one.text ? "Remove…" : "Remove"}
      </button>
      <span className="said" role="status">
        {copied !== undefined && (copied ? "Text copied." : "Hub couldn't copy the text.")}
      </span>
    </div>
  );
}
function StateLine({ project }: { project: Project }) {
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
              <dt>What gets sent</dt>
              <dd>{sentWords(offer)}</dd>
              <dt>What stays here</dt>
              <dd>{staysWords}</dd>
            </dl>
            <p>{alongWords(offer)}</p>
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
              <legend>Let agents on this computer do work that comes from the cloud?</legend>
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

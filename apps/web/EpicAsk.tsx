import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { Preferences } from "../../packages/contracts/preferences";
import { epicsOf, whenName, whenOf } from "../../packages/core/picture";
import { SureDialog } from "./SureDialog";
import { holdsUnsaved, showDialog } from "./showDialog";

/*
 * What Hub has to know before it changes issues from the page of their epic (B152): which other epic,
 * or why something is on hold. Closing it changes nothing.
 */

function Ask({
  title,
  leave,
  children,
}: {
  title: ReactNode;
  leave: () => void;
  /** With a way to close it by hand, so that the browser puts the focus back before it is gone. */
  children: (close: () => void) => ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const over = useRef(false);
  const [sure, ask] = useState(false);
  const id = useId();
  useEffect(() => {
    if (!ref.current?.open) showDialog(ref.current);
  }, []);
  function close() {
    if (over.current) return;
    over.current = true;
    ref.current?.close();
    leave();
  }
  /** By Escape or a click outside, which ask before a reason is lost. */
  function away() {
    if (holdsUnsaved(ref.current)) ask(true);
    else close();
  }
  return (
    <dialog
      ref={ref}
      className="close-epic epic-ask"
      aria-labelledby={id}
      onClose={(e) => e.target === e.currentTarget && close()}
      onCancel={(e) => {
        // A click outside. Escape is heard below, before the browser says it here.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        away();
      }}
      onKeyDown={(e) => {
        // Said at once, so that the next Escape doesn't go to the page as if this was still open.
        if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing || sure) return;
        e.preventDefault();
        away();
      }}
    >
      <h2 id={id}>{title}</h2>
      {children(close)}
      {sure && (
        <SureDialog
          text="Close this without saving what you typed?"
          yes="Close without saving"
          no="Keep writing"
          answer={(yes) => {
            ask(false);
            if (yes) close();
          }}
        />
      )}
    </dialog>
  );
}

/** The other epics that aren't closed, in the order of their columns. */
export const otherEpics = (p: Project, epic: string, lanes: Preferences["lanes"]) => {
  const at = (lane: string) => {
    const i = lanes.findIndex(({ id }) => id === lane);
    return i < 0 ? lanes.length : i;
  };
  return epicsOf(p)
    .filter((one) => one.id !== epic && one.stage !== "Done")
    .sort((a, b) => at(whenOf(a, lanes)) - at(whenOf(b, lanes)));
};
/** Which epic, by one press. */
export function AskEpic({
  project,
  epic,
  what,
  names,
  choose,
  leave,
}: {
  project: Project;
  epic: string;
  /** What moves, as "SY-3" or "2 issues". */
  what: string;
  names: Pick<Preferences, "lanes" | "stages">;
  choose: (epic: string) => void;
  leave: () => void;
}) {
  return (
    <Ask title={`Move ${what} to which epic?`} leave={leave}>
      {(close) => (
        <>
          <ul className="epic-others">
            {otherEpics(project, epic, names.lanes).map((one) => (
              <li key={one.id}>
                <button
                  type="button"
                  onClick={() => {
                    close();
                    choose(one.id);
                  }}
                >
                  <bdi>{one.title}</bdi> <small>{whenName(whenOf(one, names.lanes), names)}</small>
                </button>
              </li>
            ))}
          </ul>
          <footer>
            <button type="button" className="soft" onClick={close}>
              Cancel
            </button>
          </footer>
        </>
      )}
    </Ask>
  );
}

/** Why something is on hold, which agents read before they would start on it. */
export function AskHold({
  what,
  choose,
  leave,
}: {
  what: string;
  choose: (reason: string) => void;
  leave: () => void;
}) {
  const [reason, setReason] = useState("");
  const said = reason.trim();
  return (
    <Ask title={`Why put ${what} on hold?`} leave={leave}>
      {(close) => (
        <form
          data-unsaved={!!said || undefined}
          onSubmit={(e) => {
            e.preventDefault();
            if (!said) return;
            close();
            choose(said);
          }}
        >
          <input
            // biome-ignore lint/a11y/noAutofocus: a dialog that asks one thing has the focus on it
            autoFocus
            aria-label="Reason"
            maxLength={500}
            placeholder="Such as: waiting for parts"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <footer>
            <button type="button" className="soft" onClick={close}>
              Cancel
            </button>
            <button type="submit" className="primary" aria-disabled={!said || undefined}>
              Put on hold
            </button>
          </footer>
        </form>
      )}
    </Ask>
  );
}

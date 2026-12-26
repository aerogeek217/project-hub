import { type ReactNode, useEffect, useId, useRef } from "react";
import { showDialog } from "./showDialog";

/**
 * Asks the owner before Hub writes something that can't be put back as it was (B133). The focus is
 * on no, and Escape says the same.
 */
export function SureDialog({
  text,
  more = [],
  yes,
  no,
  answer,
}: {
  text: string;
  /** What comes of it, a paragraph each, where the question alone doesn't say. */
  more?: readonly ReactNode[];
  yes: string;
  no: string;
  answer: (sure: boolean) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const answered = useRef(false);
  const id = useId();
  useEffect(() => {
    if (!ref.current?.open) showDialog(ref.current);
  }, []);
  function say(sure: boolean) {
    if (answered.current) return;
    answered.current = true;
    // Closed by hand, so that the browser puts the focus back before it is gone.
    ref.current?.close();
    answer(sure);
  }
  return (
    <dialog
      ref={ref}
      role="alertdialog"
      className="sure-dialog"
      aria-labelledby={id}
      aria-describedby={more.length ? `${id}-more` : undefined}
      onCancel={(e) => {
        // A click outside, said at once for the same reason as Escape below.
        e.preventDefault();
        say(false);
      }}
      onClose={() => say(false)}
      onKeyDown={(e) => {
        // Said at once: the browser tells that it has closed later, and until then the next Escape
        // would go to the page as if this was still open.
        if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
        e.preventDefault();
        say(false);
      }}
    >
      <p id={id}>
        <bdi>{text}</bdi>
      </p>
      {more.length > 0 && (
        <section id={`${id}-more`}>
          {more.map((said, i) => (
            <p key={i}>{said}</p>
          ))}
        </section>
      )}
      <div>
        {/* biome-ignore lint/a11y/noAutofocus: a dialog that asks has the focus, on what changes nothing */}
        <button type="button" className="soft" autoFocus onClick={() => say(false)}>
          {no}
        </button>
        <button type="button" className="primary" onClick={() => say(true)}>
          {yes}
        </button>
      </div>
    </dialog>
  );
}

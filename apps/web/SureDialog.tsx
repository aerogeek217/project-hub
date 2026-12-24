import { useEffect, useId, useRef } from "react";

/**
 * Asks the owner before Hub writes something that can't be put back as it was (B133). The focus is
 * on no, and Escape says the same.
 */
export function SureDialog({
  text,
  yes,
  no,
  answer,
}: {
  text: string;
  yes: string;
  no: string;
  answer: (sure: boolean) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const answered = useRef(false);
  const id = useId();
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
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
      onClose={() => say(false)}
    >
      <p id={id}>
        <bdi>{text}</bdi>
      </p>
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

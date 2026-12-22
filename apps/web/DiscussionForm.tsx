import { type ReactNode, useRef, useState } from "react";

/** What to say when a write was refused without words of its own (PH-12). */
export const refusals: Partial<Record<string, string>> = {
  conflict:
    "The project changed, or this was already saved with other text. It has been read again: check it before you send.",
  storage: "Could not confirm this was saved. Send it again as it is: it is saved only once.",
  invalid: "Check the text and try again.",
};
export const text = (data: FormData, name: string) => String(data.get(name) ?? "");
/** A form for one write. Its request keeps one ID until it is saved, so sending it again adds nothing. */
export function WriteForm({
  label,
  button,
  save,
  cancel,
  children,
}: {
  label: string;
  button: string;
  save: (data: FormData, requestId: string) => Promise<string | undefined>;
  cancel?: () => void;
  children: ReactNode;
}) {
  const [requestId, setRequestId] = useState<string>(() => crypto.randomUUID());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  return (
    <form
      ref={form}
      className="work-form discussion-form"
      aria-label={label}
      // A refusal is about what was sent, not about what is typed now.
      onInput={() => setError("")}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        const refused = await save(new FormData(e.currentTarget), requestId);
        setBusy(false);
        setError(refused ?? "");
        // What was refused as a conflict has to be looked at again, so it is a new request.
        if (!refused || refused === refusals.conflict) setRequestId(crypto.randomUUID());
        if (!refused) form.current?.reset();
      }}
    >
      {children}
      {error && <p role="alert">{error}</p>}
      <footer>
        {cancel && (
          <button type="button" onClick={cancel}>
            Cancel
          </button>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {button}
        </button>
      </footer>
    </form>
  );
}

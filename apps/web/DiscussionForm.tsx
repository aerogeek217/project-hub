import { type ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";

/** Why a write was refused: the reason, and what to say of it. */
export type Refused = { reason: string; why: string };
/** What to say when a write was refused without words of its own (PH-12). */
export const refusals: Partial<Record<string, string>> & { storage: string } = {
  conflict:
    "The project changed, or this was already saved with other text. It has been read again: check it before you send.",
  storage: "Could not confirm this was saved. Send it again as it is: it is saved only once.",
  invalid: "Check the text and try again.",
};
export const text = (data: FormData, name: string) => String(data.get(name) ?? "");

/**
 * What the owner has typed or chosen and not sent, by the form it is in. It is in
 * this window's memory only, as answers to questions are, so looking elsewhere in
 * Hub loses nothing (B60).
 */
const kept = new Map<string, unknown>();
export const isKept = (key: string) => kept.has(key);
/** What `useKept` has for it, for whoever only looks. */
export const keptAs = <T,>(key: string, initial: T) =>
  kept.has(key) ? (kept.get(key) as T) : initial;
/** Forgets a form and what goes with it: everything under its name. */
export function forget(form: string) {
  for (const key of [...kept.keys()])
    if (key === form || key.startsWith(`${form}:`)) kept.delete(key);
}
/** State that is still there when the owner comes back. */
export function useKept<T>(key: string, initial: T) {
  const [value, set] = useState<T>(() => keptAs(key, initial));
  const keep = useCallback(
    (next: T) => {
      if (next === undefined) kept.delete(key);
      else kept.set(key, next);
      set(next);
    },
    [key],
  );
  return [value, keep] as const;
}
type Fields = [string, string][];
type Draft = { requestId: string; fields: Fields };
/** The text typed in a form that was never sent, for where the form itself is gone. */
export const typedText = (form: string) =>
  ((kept.get(form) as Partial<Draft> | undefined)?.fields ?? [])
    .flatMap(([name, value]) => (name === "body" ? value.trim() || [] : []))
    .join("");
const fieldsIn = (form: HTMLFormElement): Fields =>
  [...new FormData(form)].map(([name, value]) => [name, String(value)]);
/** Puts back what was typed or chosen, as far as there is still a place for it. */
function fill(form: HTMLFormElement, fields: Fields) {
  for (const [name, value] of fields) {
    const field = form.elements.namedItem(name);
    if (field instanceof HTMLInputElement && field.type === "checkbox") field.checked = true;
    else if (field instanceof HTMLSelectElement) {
      // What was chosen may be gone.
      if ([...field.options].some((o) => o.value === value)) field.value = value;
    } else if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
      field.value = value;
  }
}
/** Keeps what is typed in a form with a write of its own, until `forget` is called for its name. */
export function useKeptForm(name: string) {
  const at = useRef<HTMLFormElement>(null);
  const ref = useCallback(
    (form: HTMLFormElement | null) => {
      at.current = form;
      if (form) fill(form, (kept.get(name) as Fields | undefined) ?? []);
    },
    [name],
  );
  return { ref, onInput: () => at.current && kept.set(name, fieldsIn(at.current)) };
}
/** A form for one write. Its request keeps one ID until it is saved, so sending it again adds nothing. */
export function WriteForm({
  label,
  button,
  save,
  cancel,
  draft,
  typed,
  children,
}: {
  label: string;
  button: string;
  /** Says why it was refused. Words alone mean that nothing was sent. */
  save: (data: FormData, requestId: string) => Promise<Refused | string | undefined>;
  cancel?: () => void;
  /** The name to keep what is typed under, until it is saved or cancelled. */
  draft?: string;
  /** Told of each change. */
  typed?: () => void;
  children: ReactNode;
}) {
  const [requestId, setRequestId] = useState<string>(
    () => (draft && (kept.get(draft) as Draft | undefined)?.requestId) || crypto.randomUUID(),
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const keep = (requestId: string) => {
    if (!draft || !form.current) return;
    kept.set(draft, { requestId, fields: fieldsIn(form.current) } satisfies Draft);
  };
  useLayoutEffect(() => {
    const was = draft ? (kept.get(draft) as Draft | undefined) : undefined;
    if (form.current) fill(form.current, was?.fields ?? []);
  }, [draft]);
  return (
    <form
      ref={form}
      className="work-form discussion-form"
      aria-label={label}
      // A refusal is about what was sent, not about what is typed now.
      onInput={() => {
        setError("");
        keep(requestId);
        typed?.();
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        const refused = await save(new FormData(e.currentTarget), requestId);
        setBusy(false);
        setError(typeof refused === "object" ? refused.why : (refused ?? ""));
        // What was refused as a conflict has to be looked at again, so it is a new request.
        const again = typeof refused === "object" && refused.reason === "conflict";
        const next = !refused || again ? crypto.randomUUID() : requestId;
        setRequestId(next);
        if (refused) keep(next);
        else {
          if (draft) forget(draft);
          form.current?.reset();
        }
      }}
    >
      {children}
      {error && <p role="alert">{error}</p>}
      <footer>
        {cancel && (
          <button
            type="button"
            onClick={() => {
              if (draft) forget(draft);
              cancel();
            }}
          >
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

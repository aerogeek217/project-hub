import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { nameList } from "../../packages/core/runningWork";
import { enterSends } from "./enterSends";

/** Why a write was refused: the reason, and what to say of it. */
export type Refused = { reason: string; why: string };
/** What the owner is told when a write in a topic was refused (PH-12). Agents have words of their own. */
export const refusals: Partial<Record<string, string>> & { storage: string } = {
  conflict:
    "Something has changed, or an earlier version of this was already saved. Take a look, then send it again if you still need to.",
  changed:
    "Someone wrote in this topic while you were writing, so this wasn't saved. Read what's new, then send it again.",
  resolved:
    "This topic was closed while you were writing, so this wasn't saved. Read the current answer, then send yours again.",
  audience:
    "This topic was shared while you were writing, so your message wasn't sent. Check below who can read it now, then send it again.",
  full: "This topic is full. Start a new one to continue.",
  storage:
    "Hub couldn't confirm that this was saved. Send it again to be sure. It's never saved twice.",
  invalid: "Hub couldn't save this. Check the text and try again.",
};
/** Why this write was refused, in the owner's words. Hub names only what is wrong in their own text. */
export const refusalWords = (reason: string, why?: string) =>
  (reason === "invalid" || reason === "storage" ? why : undefined) ??
  refusals[reason] ??
  refusals.storage;
/** Whether nobody knows if it was saved. */
export const isUnsure = ({ why }: Refused) => why === refusals.storage;
/** What came while the owner was writing a reply, which waits until they have read it (B141). */
export const moreWords = (names: string[], button = "Reply") =>
  names.length
    ? `${nameList([...new Set(names)], 2)} wrote more while you were writing, so your reply hasn't been sent yet. Read that first, then press ${button} again.`
    : `This topic was closed or reopened while you were writing, so your reply hasn't been sent yet. Take a look, then press ${button} again.`;
export const text = (data: FormData, name: string) => String(data.get(name) ?? "");

/**
 * What the owner has typed or chosen and not sent, by the form it is in. It is in
 * this window's memory only, as answers to questions are, so looking elsewhere in
 * Hub loses nothing (B60).
 */
const kept = new Map<string, unknown>();
/**
 * A write that is on its way, or why it was refused, by the form it was sent from. It goes on when
 * the owner leaves the form, and says the same when they come back.
 */
type Sending = { busy: boolean; error: string; turn: number };
const idle: Sending = { busy: false, error: "", turn: 0 };
const sends = new Map<string, Sending>();
/** The forms that are on the page, and in how many places: a topic can be open here and on its issue. */
const shown = new Map<string, number>();
const show = (name: string, by: 1 | -1) => {
  const n = (shown.get(name) ?? 0) + by;
  if (n) shown.set(name, n);
  else shown.delete(name);
};
const hearers = new Set<() => void>();
/** Tells when any of it has changed. */
export const hear = (tell: () => void) => {
  hearers.add(tell);
  return () => void hearers.delete(tell);
};
const changed = () => {
  for (const tell of [...hearers]) tell();
};
export const isKept = (key: string) => kept.has(key);
/** What `useKept` has for it, for whoever only looks. */
export const keptAs = <T,>(key: string, initial: T) =>
  kept.has(key) ? (kept.get(key) as T) : initial;
/** Keeps it from outside, for whatever shows it next. */
export function keep(key: string, value: unknown) {
  kept.set(key, value);
  changed();
}
/** Where the owner's words to an approval or an old review are kept, by the row it has in the Inbox. */
export const noteOf = (row: string) => `refuse:${row}`;
/** Where they write how something came out that an issue waited for since then. */
export const resultIn = (item: string, at: string) => `${item}:over:${at}`;
/** Those words, or nothing where there are only spaces. */
export const noteIn = (row: string) => keptAs(noteOf(row), "").trim();
/** Forgets them, with their open form. */
export function dropNote(row: string) {
  forget(noteOf(row));
  forget(`denying:${row}`);
}
/** Empties a field once what was in it is saved. What the owner typed since then stays. */
export function savedAs(key: string, sent: string) {
  if (kept.get(key) === sent) keep(key, "");
}
/** Forgets a form and what goes with it: everything under its name. */
export function forget(form: string) {
  for (const all of [kept, sends])
    for (const key of [...all.keys()])
      if (key === form || key.startsWith(`${form}:`)) all.delete(key);
  changed();
}
/** State that is still there when the owner comes back, and the same wherever it shows. */
export function useKept<T>(key: string, initial: T) {
  const [first] = useState(() => initial);
  const value = useSyncExternalStore(hear, () => keptAs(key, first));
  const keep = useCallback(
    (next: T) => {
      if (next === undefined) kept.delete(key);
      else kept.set(key, next);
      changed();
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
/** The fields that take text in the forms whose name is known here. A list or a box has none. */
const written = new Set(["body", "why", "note", "Their", "Recipient"]);
/** All the text kept under this name, of a field or a form, that was never sent. */
export function textIn(name: string) {
  const has = kept.get(name);
  if (typeof has === "string") return has.trim();
  const fields = Array.isArray(has) ? has : (has as { fields?: unknown } | undefined)?.fields;
  // The form that edits an issue keeps its fields by name, and has them there when it opens again.
  if (!Array.isArray(fields)) return "";
  return (fields as Fields)
    .flatMap(([field, value]) => (written.has(field) ? value.trim() || [] : []))
    .join("\n\n");
}
/** The names with such text that begin like this. */
export const textUnder = (start: string) =>
  [...kept.keys()].filter((name) => name.startsWith(start) && textIn(name));
/** Which of these forms have text in them that was never sent. */
export function useTyped(forms: readonly string[]): ReadonlySet<string> {
  const all = useSyncExternalStore(hear, () => forms.filter((one) => typedText(one)).join("\n"));
  return useMemo(() => new Set(all ? all.split("\n") : []), [all]);
}
/** The names of the forms with text that was never sent, whose name fits. */
export function useTypedNames(fits: (form: string) => boolean): readonly string[] {
  const all = useSyncExternalStore(hear, () => typedIn(fits).join("\n"));
  return useMemo(() => (all ? all.split("\n") : []), [all]);
}
/** Remembers that what is typed in a form was typed in the Inbox, which says where it is later. */
export const typedInInbox = (form: string) => {
  if (!keptAs<boolean>(`${form}:inbox`, false)) keep(`${form}:inbox`, true);
};
/** The names of what was typed in the Inbox and is still there, whose name fits. */
export function useFromInbox(fits: (form: string) => boolean): ReadonlySet<string> {
  const all = useSyncExternalStore(hear, () =>
    [...kept]
      .flatMap(([name, value]) => {
        // A form that is empty again has nothing in it. The one that edits an issue is gone then.
        const has = Array.isArray((value as Partial<Draft> | undefined)?.fields)
          ? textIn(name)
          : value;
        return has && fits(name) && keptAs<boolean>(`${name}:inbox`, false) ? [name] : [];
      })
      .join("\n"),
  );
  return useMemo(() => new Set(all ? all.split("\n") : []), [all]);
}
/**
 * Puts what was typed in one form into another, with what goes with it. Where that has a text of its
 * own both stay, one below the other. A form whose text is on its way keeps it until Hub answers.
 */
export function takeAlong(from: string, to: string) {
  const text = typedText(from);
  if (!text || sends.get(from)?.busy) return;
  const has = typedText(to);
  const [one, other] = [kept.get(from), kept.get(to)] as (Draft | undefined)[];
  if (!one) return;
  const beside = [...kept].flatMap(([key, value]): [string, unknown][] =>
    key.startsWith(`${from}:`) ? [[key.slice(from.length), value]] : [],
  );
  const body = (draft: Draft, next: string): Draft => ({
    ...draft,
    fields: draft.fields.map(([name, value]) => [name, name === "body" ? next : value]),
  });
  forget(from);
  kept.set(to, other && has ? body(other, `${has}\n\n${text}`) : one);
  if (!has) sends.delete(to);
  for (const [key, value] of beside)
    if (!has || !kept.has(`${to}${key}`)) kept.set(`${to}${key}`, value);
  changed();
}
/** The forms with a text that was never sent, whose name fits. */
export const typedIn = (fits: (form: string) => boolean) =>
  [...kept.keys()].filter((form) => fits(form) && typedText(form));
type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
/** Every field with its value. A box without its tick is one too, since the owner may have taken it off. */
const fieldsIn = (form: HTMLFormElement): Fields =>
  [...form.elements].flatMap((one): Fields => {
    const field = one as Field;
    if (!field.name || field instanceof HTMLButtonElement) return [];
    if (field.type === "checkbox")
      return [[field.name, (field as HTMLInputElement).checked ? "on" : ""]];
    if (field.type === "radio" && !(field as HTMLInputElement).checked) return [];
    return [[field.name, field.value]];
  });
/** What the owner sees ticked stays as it is, also when an agent's write would tick it otherwise. */
function pin(form: HTMLFormElement) {
  for (const field of form.elements)
    if (field instanceof HTMLInputElement && field.type === "checkbox") {
      const { checked } = field;
      field.checked = checked;
    }
}
/** Puts back what was typed or chosen, as far as there is still a place for it. */
function fill(form: HTMLFormElement, fields: Fields) {
  for (const [name, value] of fields) {
    const field = form.elements.namedItem(name);
    if (field instanceof HTMLInputElement && field.type === "checkbox")
      field.checked = value !== "";
    else if (field instanceof HTMLSelectElement) {
      // What was chosen may be gone.
      if ([...field.options].some((o) => o.value === value)) field.value = value;
    } else if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
      field.value = value;
  }
}
/** What was typed since this was sent. Text that goes on from there keeps the rest. */
export const typedOn = (now: string, sent: string) =>
  now === sent ? "" : sent && now.startsWith(sent) ? now.slice(sent.length).trimStart() : now;
/** What was typed or chosen since these fields were sent. */
function since(now: Fields, sent: Fields): Fields {
  const was = new Map(sent);
  return now.flatMap(([name, value]): Fields => {
    const had = was.get(name);
    return value === had ? [] : [[name, typedOn(value, had ?? "")]];
  });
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
  chosen,
  typed,
  missed,
  children,
}: {
  label: string;
  button: string;
  /** Says why it was refused. Words alone mean that nothing was sent. */
  save: (data: FormData, requestId: string) => Promise<Refused | string | undefined>;
  cancel?: () => void;
  /** The name to keep what is typed under, until it is saved or cancelled. */
  draft?: string;
  /** What was chosen for it by anything but a field of its own, such as a button for a length. */
  chosen?: string;
  /** Told of each change. */
  typed?: () => void;
  /** Told why it was refused when the owner has gone on, and no form is there to say it. */
  missed?: ((refused: Refused) => void) | undefined;
  children: ReactNode;
}) {
  const own = useId();
  const name = draft ?? `form:${own}`;
  const { busy, error, turn } = useSyncExternalStore(hear, () => sends.get(name) ?? idle);
  const set = (next: Partial<Sending>) => {
    sends.set(name, { ...(sends.get(name) ?? idle), ...next });
    changed();
  };
  const form = useRef<HTMLFormElement>(null);
  const fresh = useRef<string>(crypto.randomUUID());
  const was = () => kept.get(name) as Draft | undefined;
  /** What was typed here last, so that only what is typed in another place is put in. */
  const mine = useRef<Draft>(undefined);
  const keep = () => {
    if (!form.current) return;
    mine.current = {
      requestId: was()?.requestId ?? fresh.current,
      fields: fieldsIn(form.current),
    };
    kept.set(name, mine.current);
    changed();
  };
  const typedNow = useSyncExternalStore(hear, was);
  useLayoutEffect(() => {
    if (!form.current || typedNow === mine.current) return;
    mine.current = typedNow;
    if (typedNow) fill(form.current, typedNow.fields);
    else form.current.reset();
  }, [typedNow]);
  useEffect(() => {
    show(name, 1);
    return () => {
      show(name, -1);
      if (!draft) forget(name);
    };
  }, [name, draft]);
  // A refusal is about what was sent, not about what is chosen now.
  const had = useRef(chosen);
  useEffect(() => {
    if (had.current === chosen) return;
    had.current = chosen;
    if (sends.get(name)?.error) set({ error: "" });
  });
  // Also once it was saved, for whatever was typed while it was on its way.
  useLayoutEffect(() => {
    if (turn) form.current?.reset();
    if (form.current) fill(form.current, (kept.get(name) as Draft | undefined)?.fields ?? []);
  }, [name, turn]);
  return (
    <form
      ref={form}
      className="work-form discussion-form"
      aria-label={label}
      onKeyDown={(e) => (e.target as HTMLTextAreaElement).name === "body" && enterSends(e)}
      onInput={() => {
        // Nor is it about what is typed now.
        if (error) set({ error: "" });
        if (form.current) pin(form.current);
        keep();
        typed?.();
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (sends.get(name)?.busy) return;
        const data = new FormData(e.currentTarget);
        keep();
        const { requestId, fields: sent } = was() as Draft;
        /** What else was chosen for it, such as who it is to. */
        const beside = () => [...kept].filter(([key]) => key.startsWith(`${name}:`));
        const had = new Map(beside());
        set({ busy: true });
        const said = await save(data, requestId);
        // It was cancelled meanwhile.
        if (!sends.get(name)?.busy) return;
        const now = form.current ? fieldsIn(form.current) : (was()?.fields ?? sent);
        const refused = typeof said === "string" ? { reason: "", why: said } : said;
        if (refused) {
          // What was refused as a conflict has to be looked at again, so it is a new request.
          const again = refused.reason === "conflict";
          kept.set(name, { requestId: again ? crypto.randomUUID() : requestId, fields: now });
          set({ busy: false, error: refused.why });
          if (!shown.has(name)) missed?.(refused);
          return;
        }
        const more = since(now, sent);
        const { turn } = sends.get(name) ?? idle;
        // What is typed on is for the same ones, and what was chosen meanwhile is for the next.
        const stays = beside().filter(([key, value]) => more.length || had.get(key) !== value);
        forget(name);
        for (const [key, value] of stays) kept.set(key, value);
        fresh.current = crypto.randomUUID();
        if (more.length) {
          kept.set(name, { requestId: fresh.current, fields: more } satisfies Draft);
          typed?.();
        }
        set({ turn: turn + 1 });
      }}
    >
      {children}
      {error && <p role="alert">{error}</p>}
      <footer>
        {cancel && (
          <button
            type="button"
            onClick={() => {
              forget(name);
              cancel();
            }}
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          className="primary"
          disabled={busy}
          // The second press of a double one is none for what the first one brought up.
          onClick={(e) => e.detail > 1 && e.preventDefault()}
        >
          {button}
        </button>
      </footer>
    </form>
  );
}

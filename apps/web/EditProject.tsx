import { type FormEvent, useContext, useEffect, useRef, useState } from "react";
import type { Fields, Project } from "../../packages/contracts";
import { details } from "../../packages/core";
import {
  editedIn,
  type FieldName,
  fieldList,
  fieldNames,
  fieldsFrom,
  fieldText,
  sameTyped,
  type Typed,
  typedFrom,
} from "../../packages/core/projectFields";
import type { DraftCover } from "./Artwork";
import { keep, keptAs, useKept } from "./DiscussionForm";
import { CoverField, keyHelp, ProjectField } from "./ProjectField";
import { Config } from "./Settings";
import { SuggestDetails } from "./SuggestDetails";
import { SureDialog } from "./SureDialog";
import { notSaved, saveFields } from "./saveFields";

/** What the owner has changed about a project and not saved, wherever they look meanwhile (B235). */
type Draft = {
  /** The newest state of the project that the form has seen, which the page may not have yet. */
  seen: Project;
  /** Its fields when they began, or what is there by now where they were asked about it (B134). */
  base: Fields;
  /** The same as the form shows it. */
  was: Typed;
  typed: Typed;
  /** The picture they chose, until it is saved. */
  picture?: DraftCover | undefined;
  /** What someone else changed too, to something else. */
  clash?: { now: Project; names: FieldName[] } | undefined;
};
const none: Draft | undefined = undefined;
const nameOf = (id: string) => `edit-project:${id}`;
const draftOf = (id: string) => keptAs<Draft | undefined>(nameOf(id), none);
const useDraft = (id: string) => useKept<Draft | undefined>(nameOf(id), none);
/** The tab that leads here. It says when something in it isn't saved. */
export function useEditLabel(id: string) {
  return useDraft(id)[0] ? "Edit (not saved)" : "Edit";
}

/** What the owner typed about a project that has gone out of Hub since, which they can still copy. */
export function EditLeft({ id, removed }: { id: string; removed: boolean }) {
  const [draft] = useDraft(id);
  return (
    draft && <EditProject project={draft.seen} gone removed={removed} saved={() => undefined} />
  );
}

/**
 * Edit, a tab of a project (B235). Nothing is written until the owner saves. What they typed stays
 * in the form when they look elsewhere in Hub, until they save it, discard it or close Hub.
 */
export function EditProject({
  project,
  gone = false,
  removed,
  saved,
}: {
  project: Project;
  /** It is no longer in Hub, so nothing can be saved. */
  gone?: boolean;
  /** Whether any project is out of Hub, which can have the prefix the owner wants. */
  removed: boolean;
  saved: (p: Project) => void;
}) {
  const prefs = useContext(Config);
  const { id } = project;
  const [draft, setDraft] = useDraft(id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [asks, ask] = useState(false);
  /** Counts how often they were asked what to keep, which takes them to the question. */
  const [turn, count] = useState(0);
  const form = useRef<HTMLFormElement>(null);
  const question = useRef<HTMLDivElement>(null);
  const begun = (): Draft => {
    const base = details(project);
    const was = typedFrom(prefs, base);
    return { seen: project, base, was, typed: was };
  };
  // Until they change something, the form says what is so now.
  const { typed, clash, picture } = draft ?? begun();
  useEffect(() => {
    if (!turn) return;
    // With the buttons below it, as far as there is room.
    form.current?.scrollIntoView({ block: "end" });
    question.current?.focus();
  }, [turn]);
  /** The newest of what they typed, since several fields can be filled in at once. */
  const newest = () => draftOf(id) ?? begun();
  function put(next: Draft) {
    // Nothing is left of it once all is as it was.
    setDraft(sameTyped(next.typed, next.was) ? undefined : next);
  }
  function type(patch: Partial<Typed>) {
    const had = newest();
    put({ ...had, typed: { ...had.typed, ...patch } });
    setDone(false);
  }
  function choose(next: DraftCover | undefined) {
    const had = newest();
    put({ ...had, typed: { ...had.typed, cover: next?.digest }, picture: next });
    setDone(false);
  }
  /** Takes over what is there now where they were asked, and keeps the rest of what they typed. */
  function takeTheirs() {
    const had = draftOf(id);
    if (!had?.clash) return;
    const { names } = had.clash;
    const typed = { ...had.typed, ...pick(had.was, names) };
    const picture = names.includes("cover") ? undefined : had.picture;
    put({ ...had, typed, picture, clash: undefined });
    form.current?.querySelector<HTMLElement>("button[type=submit]")?.focus();
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const sent = draftOf(id);
    if (busy || !sent) return;
    setError("");
    if (gone) return setError(notSaved.gone);
    const latest = sent.seen.revision > project.revision ? sent.seen : project;
    const changed = editedIn(prefs, sent.base, sent.was, sent.typed);
    setBusy(true);
    try {
      const jpeg = changed.cover ? sent.picture?.jpeg : undefined;
      const response = await saveFields(sent.base, latest, changed, jpeg);
      if (response.ok) {
        settle(sent, response.project);
        setDone(true);
        saved(response.project);
      } else if (response.reason === "clash") {
        const { now, names } = response;
        const had = newest();
        // They have seen it now, so the next save writes over it.
        const base = { ...had.base, ...pick(details(now), names) };
        const was = { ...had.was, ...pick(typedFrom(prefs, details(now)), names) };
        const clash = { now, names };
        keep(nameOf(id), { ...had, seen: now, base, was, clash } satisfies Draft);
        count((n) => n + 1);
      } else
        setError(
          response.why ??
            (response.reason === "taken" && removed ? notSaved.maybeRemoved : null) ??
            notSaved[response.reason],
        );
    } catch {
      setError("Hub couldn't confirm that this was saved. Try again.");
    } finally {
      setBusy(false);
    }
  }
  /** Lets go of what is saved. What they typed since they pressed the button is still theirs. */
  function settle(sent: Draft, project: Project) {
    const had = draftOf(id);
    if (!had) return;
    const base = details(project);
    const was = typedFrom(prefs, base);
    const since = fieldList.filter((name) => had.typed[name] !== sent.typed[name]);
    const typed = { ...was, ...pick(had.typed, since) };
    put({ seen: project, base, was, typed, picture: had.picture });
  }
  function discard() {
    setDraft(undefined);
    setError("");
    setDone(false);
    // Of a project that is gone the form goes too.
    if (gone) document.querySelector<HTMLElement>("[data-page-focus]")?.focus();
  }
  const field = { typed, type };
  const mine = clash && fieldsFrom(prefs, typed);
  const theirs = clash && details(clash.now);
  return (
    <form className="edit-project" aria-label="Edit project" onSubmit={save} ref={form}>
      <div className="edit-fields">
        <div className="edit-name">
          <ProjectField name="title" {...field} hint="Give your project a name" />
          <ProjectField name="key" {...field} help={keyHelp(project.key)} />
        </div>
        <ProjectField
          name="brief"
          {...field}
          help="Shows on the project's card when you point at it."
        />
        <ProjectField name="nextAction" {...field} />
        <div className="edit-three">
          <ProjectField name="priority" {...field} />
          <ProjectField name="resumeConditions" {...field} />
          <ProjectField name="revisitDate" {...field} />
        </div>
        <div className="pair">
          <ProjectField name="categories" {...field} />
          <ProjectField name="tags" {...field} />
        </div>
        {/* Not beside the question what to keep, which has its own two texts. */}
        <div hidden={!!clash || gone}>
          <SuggestDetails
            projectId={id}
            title={typed.title}
            read={(name) => newest().typed[name]}
            write={(name, value) => type({ [name]: value })}
          />
        </div>
      </div>
      <CoverField
        id={id}
        title={typed.title}
        cover={typed.cover}
        draft={picture}
        busy={busy}
        wait={setBusy}
        choose={choose}
        problem={(text) => {
          setError(text);
          // "Saved" beside it would be about what was there before.
          setDone(false);
        }}
      />
      <div className="edit-end">
        {error && <p role="alert">{error}</p>}
        {clash && mine && theirs && (
          <div role="alert" className="editor-clash" tabIndex={-1} ref={question}>
            <p>
              {clash.names.length === 1 ? "This has" : "These have"} changed while you were editing,
              so nothing is saved yet. What you typed is still here.
            </p>
            <dl>
              {clash.names.map((name) => (
                <div key={name}>
                  <dt>{fieldNames[name]}</dt>
                  <dd>
                    Now: <bdi>{fieldText(prefs, theirs, name) || "nothing"}</bdi>
                  </dd>
                  <dd>
                    Yours: <bdi>{fieldText(prefs, mine, name) || "nothing"}</bdi>
                  </dd>
                </div>
              ))}
            </dl>
            <button type="button" className="soft" disabled={busy} onClick={takeTheirs}>
              Use latest version
            </button>
          </div>
        )}
        <div className="edit-acts">
          <button
            type="submit"
            className="primary"
            disabled={busy}
            aria-disabled={!draft || !typed.title.trim() || undefined}
          >
            {busy ? "Saving…" : clash ? "Keep my version" : "Save changes"}
          </button>
          <button
            type="button"
            className="soft"
            disabled={busy}
            aria-disabled={!draft || undefined}
            onClick={() => draft && ask(true)}
          >
            Discard changes
          </button>
          <p role="status">
            {draft ? "Not saved yet. It stays here if you open another tab." : done ? "Saved" : ""}
          </p>
        </div>
      </div>
      {asks && (
        <SureDialog
          text="Discard unsaved changes?"
          yes="Discard changes"
          no="Keep editing"
          answer={(sure) => {
            ask(false);
            if (sure) discard();
          }}
        />
      )}
    </form>
  );
}
/** Those fields of it alone. */
const pick = <T extends object>(from: T, names: readonly FieldName[]) =>
  Object.fromEntries(names.map((name) => [name, from[name as keyof T]])) as Partial<T>;

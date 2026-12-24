import { type FormEvent, useContext, useEffect, useRef, useState } from "react";
import { change, type Fields, type Project } from "../../packages/contracts";
import { display, labelIds } from "../../packages/contracts/preferences";
import type { ChosenFolder, ProjectsResult } from "../../packages/contracts/projects";
import { details } from "../../packages/core";
import { classify } from "../../packages/core/discovery";
import {
  changedIn,
  type FieldName,
  fieldNames,
  fieldText,
} from "../../packages/core/projectFields";
import { folderIs } from "../../packages/core/projectFolder";
import { Artwork, type DraftCover, prepareCover } from "./Artwork";
import { askProjects, submit, wholeProjects } from "./catalog";
import { FolderStart } from "./FolderStart";
import { Labels } from "./Labels";
import { locationMessages } from "./Locations";
import { Config, Options } from "./Settings";
import { type DetailName, SuggestDetails } from "./SuggestDetails";
import { SureDialog } from "./SureDialog";
import { saveFields } from "./saveFields";

const errors = {
  conflict: "This project keeps changing, so nothing was saved. Try again.",
  invalid:
    "Check the date, the labels and the letters in front of the number. You can have up to 32 labels, each different and at most 80 characters long. The letters are 2 to 6 letters or digits, and the first one is a letter.",
  taken: "Another project has those letters, or had them before. Choose different ones.",
  storage:
    "Nothing was saved. Check what you typed and that there's enough free disk space, then try again.",
  gone: "This project isn't in Hub any more, so nothing was saved. What you typed is still here to copy.",
};
/** What Hub fills in from a folder. Where it recognises nothing it suggests no category. */
const nothingFilled = { title: "", categories: "" };
export function Editor({
  project: current,
  title: suggested,
  close,
  saved,
  openProject,
  putBack,
}: {
  project?: Project;
  /** A title to start from, such as a harness session name. Nothing else is copied. */
  title?: string;
  close: () => void;
  saved: (item: Project) => void;
  /** Opens the project that has the folder already (B145). */
  openProject: (id: string) => void;
  /** Puts back the removed one that has it and opens that, or gives what to say when Hub couldn't. */
  putBack: (id: string, title: string) => Promise<string | undefined>;
}) {
  const prefs = useContext(Config);
  // The project as it was when the form opened. Only what the owner changed since is written (B134).
  const [p] = useState(current);
  /** The same, or what is there by now where they were asked about it. */
  const [base, setBase] = useState(() => p && details(p));
  /** What somebody else changed too, to something else. */
  const [clash, setClash] = useState<{ now: Fields; mine: Fields; names: FieldName[] }>();
  /** What the owner wants to go on with, while Hub asks whether what they typed may be lost. */
  const [asks, ask] = useState<{ then: () => void }>();
  const form = useRef<HTMLFormElement>(null);
  const first = useRef<Fields>(undefined);
  /** The project as it was when they were asked, which the page may not have yet. */
  const read = useRef<Project>(undefined);
  const question = useRef<HTMLDivElement>(null);
  const asked = clash?.now;
  useEffect(() => {
    // It is below everything else, so the owner is taken there.
    if (!asked) return;
    // With the buttons below it, as far as there is room.
    form.current?.scrollIntoView({ block: "end" });
    question.current?.focus();
  }, [asked]);
  const [categories, setCategories] = useState(
    p?.categories.map((id) => display(prefs.categories, id)).join(", ") ?? "",
  );
  const [tags, setTags] = useState(p?.tags.map((id) => display(prefs.tags, id)).join(", ") ?? "");
  const ref = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [cover, setCover] = useState(p?.cover);
  const [draft, setDraft] = useState<DraftCover>();
  async function choose(file: File) {
    setBusy(true);
    setError("");
    try {
      const next = await prepareCover(file);
      setDraft(next);
      setCover(next.digest);
    } catch {
      setError(
        "Hub can't use this picture. Choose a PNG, JPEG or WebP file of up to 8 MB, with at most 24 megapixels and 10,000 pixels on a side.",
      );
    } finally {
      setBusy(false);
    }
  }
  const [title, setTitle] = useState(p?.title ?? suggested ?? "");
  /** Counts what is typed, since the suggestions go by what the fields hold. */
  const [, retype] = useState(0);
  const [folder, setFolder] = useState<ChosenFolder>();
  const [fresh, setFresh] = useState(false);
  const filled = useRef(nothingFilled);
  const folderAsks = useRef<HTMLButtonElement>(null);
  const [choosing, setChoosing] = useState(false);
  const undecided = !!folder && folderIs(folder) === "removed" && !fresh;
  /** The folder this project starts from, if it has one. */
  const from = folder && (fresh || folderIs(folder) === "free") ? folder : undefined;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const retry = useRef({ body: "", id: "" });
  function typed(): Fields {
    const data = new FormData(form.current ?? undefined);
    const text = (name: FieldName) => String(data.get(name) ?? "");
    return {
      cover,
      title,
      status: text("status"),
      priority: text("priority"),
      categories: labelIds(prefs.categories, text("categories")),
      tags: labelIds(prefs.tags, text("tags")),
      brief: text("brief"),
      nextAction: text("nextAction"),
      resumeConditions: text("resumeConditions"),
      revisitDate: text("revisitDate") || null,
      key: text("key").trim() || undefined,
    };
  }
  useEffect(() => {
    ref.current?.showModal();
    ref.current?.querySelector<HTMLInputElement>("input[required]")?.focus();
    first.current = typed();
  }, []);
  /** Closes, and asks first when something typed would be lost with it. */
  function leave(then = close) {
    if (busy) return;
    if (JSON.stringify(typed()) === JSON.stringify(first.current)) then();
    else ask({ then });
  }
  /** Fills in what Hub has read, where the owner has typed nothing. */
  function fill(next: typeof nothingFilled) {
    const had = filled.current;
    const free = (now: string, before: string) => !now.trim() || now === before;
    if (free(title, had.title)) setTitle(next.title);
    if (free(categories, had.categories)) setCategories(next.categories);
    filled.current = next;
    // None of it is theirs, so nothing they typed is lost when they leave.
    const { title: named, categories: labels } = next;
    first.current &&= {
      ...first.current,
      title: suggested || named,
      categories: labelIds(prefs.categories, labels),
    };
  }
  function start(next: ChosenFolder, anew = false) {
    setFolder(next);
    setFresh(anew);
    const kind = classify(next.signals);
    fill(
      anew || folderIs(next) === "free"
        ? {
            title: next.title,
            categories: kind === "General" ? "" : display(prefs.categories, kind),
          }
        : nothingFilled,
    );
  }
  function drop() {
    setFolder(undefined);
    setFresh(false);
    fill(nothingFilled);
  }
  async function chooseFolder() {
    setError("");
    setChoosing(true);
    await sending(async () => {
      const reply = await askProjects({ type: "folder" });
      if (reply.type === "folder") start(reply.folder);
      else if (reply.type === "problem") setError(locationMessages[reply.problem]);
    }, "Hub couldn't open the window to choose a folder. Try again.");
    setChoosing(false);
  }
  /** What a field holds, and another text for it, as suggestions need them (B146). */
  function holds(name: DetailName) {
    if (name === "categories") return categories;
    if (name === "tags") return tags;
    const field = form.current?.elements.namedItem(name);
    return field && "value" in field ? String(field.value) : (p?.[name] ?? "");
  }
  function write(name: DetailName, value: string) {
    const field = form.current?.elements.namedItem(name);
    if (name === "categories") setCategories(value);
    else if (name === "tags") setTags(value);
    else if (field && "value" in field) field.value = value;
  }
  /** Takes over what is there now where they were asked, and keeps the rest of what they typed. */
  function takeTheirs() {
    if (!clash) return;
    const { now, names } = clash;
    for (const name of names) {
      const field = form.current?.elements.namedItem(name);
      if (name === "title") setTitle(now.title);
      else if (name === "cover") {
        setDraft(undefined);
        setCover(now.cover);
      } else if (name === "categories" || name === "tags") write(name, fieldText(prefs, now, name));
      else if (field && "value" in field) field.value = now[name] ?? "";
    }
    setClash(undefined);
    form.current?.querySelector<HTMLElement>("button[type=submit]")?.focus();
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    if (undecided) return folderAsks.current?.focus();
    const fields = typed();
    setError("");
    if (base && current) return void saveChanges(base, current, fields);
    // It went out of Hub while the owner had it open, and this is no new project.
    if (base) return setError(errors.gone);
    const body = JSON.stringify([fields, from?.id]);
    if (retry.current.body !== body) retry.current = { body, id: crypto.randomUUID() };
    const parsed = change.safeParse({
      version: 2,
      requestId: retry.current.id,
      expectedRevision: 0,
      fields,
    });
    if (!parsed.success) return setError(errors.invalid);
    await sending(async () => {
      const jpeg = draft?.jpeg;
      const response = from
        ? started(await askProjects({ type: "start", folder: from.id, change: parsed.data, jpeg }))
        : await submit(parsed.data, jpeg);
      if (response?.ok) saved(response.project);
      else if (response) setError(errors[response.reason]);
    });
  }
  /** What came of a project that starts from a folder, unless that is about the folder itself. */
  function started(reply: ProjectsResult) {
    if (reply.type === "started") return reply.result;
    if (reply.type === "problem")
      setError(
        `${locationMessages[reply.problem]} Nothing was saved. Choose the folder again, or create the project without it.`,
      );
    else if (reply.type === "folder") {
      // Another project got it in the meantime. What the owner typed stays, and so does the title.
      setFolder(reply.folder);
      setFresh(false);
    } else setError(errors.storage);
    return undefined;
  }
  async function saveChanges(opened: Fields, latest: Project, mine: Fields) {
    const changed = changedIn(opened, mine);
    // Labels that Hub shows by another name by now read as others, though nobody touched them.
    for (const name of ["categories", "tags"] as const)
      if (!clash && first.current?.[name].join() === mine[name].join()) delete changed[name];
    await sending(async () => {
      const response = await saveFields(
        opened,
        read.current && read.current.revision > latest.revision ? read.current : latest,
        changed,
        changed.cover ? draft?.jpeg : undefined,
      );
      if (response.ok) return saved(response.project);
      if (response.reason !== "clash") return setError(errors[response.reason]);
      read.current = response.now;
      const now = details(response.now);
      // They have seen it now, so the next save writes over it.
      setBase({ ...opened, ...Object.fromEntries(response.names.map((n) => [n, now[n]])) });
      setClash({ now, mine, names: response.names });
    });
  }
  async function sending(
    send: () => Promise<void>,
    failed = "Hub couldn't confirm that this was saved. Try again, or close this and look at the project.",
  ) {
    setBusy(true);
    try {
      await send();
    } catch {
      setError(failed);
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={ref}
      className="editor"
      onClose={(e) => e.target === e.currentTarget && close()}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        leave();
      }}
      onKeyDown={(e) => {
        // The browser closes a dialog for good when Escape is pressed again, whatever it was told.
        if (e.key !== "Escape" || e.defaultPrevented || e.nativeEvent.isComposing || asks) return;
        e.preventDefault();
        leave();
      }}
      aria-labelledby="editor-title"
    >
      <form
        onSubmit={save}
        ref={form}
        onInput={() => {
          retype((n) => n + 1);
          if (clash) setClash({ ...clash, mine: typed() });
        }}
      >
        <h2 id="editor-title">{p ? "Edit project" : "New project"}</h2>
        {!p && wholeProjects() && (
          <FolderStart
            folder={folder}
            fresh={fresh}
            busy={busy}
            asks={folderAsks}
            choose={() => void chooseFolder()}
            drop={drop}
            open={(id) => leave(() => openProject(id))}
            putBack={(id, title) =>
              leave(() => void sending(async () => setError((await putBack(id, title)) ?? "")))
            }
            startFresh={() => folder && start(folder, true)}
          />
        )}
        <div className="cover-editor">
          <Artwork id={p?.id} title={title} cover={cover} draft={draft} />
          <div>
            <input
              type="file"
              ref={fileInput}
              hidden
              aria-label="Project cover"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void choose(file);
              }}
            />
            <button type="button" disabled={busy} onClick={() => fileInput.current?.click()}>
              {cover ? "Replace cover" : "Choose cover"}
            </button>
            {cover && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setDraft(undefined);
                  setCover(undefined);
                  setError("");
                }}
              >
                Remove cover
              </button>
            )}
            <small>PNG, JPEG or WebP, up to 8 MB</small>
          </div>
        </div>
        <label>
          Title
          <input
            value={title}
            required
            maxLength={160}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Give your project a name"
          />
        </label>
        <label>
          Letters in front of the number
          <input
            name="key"
            defaultValue={p?.key}
            maxLength={6}
            autoComplete="off"
            spellCheck={false}
            pattern="[A-Za-z][A-Za-z0-9]{1,5}"
            placeholder={p ? undefined : "Suggested from the title"}
            aria-describedby="key-help"
          />
          <small id="key-help">
            Issues here are called {p?.key ?? "PS"}-12, for example. If you change the letters, the
            old ones still work.
          </small>
        </label>
        <div className="pair">
          <label>
            Status
            <select name="status" defaultValue={p?.status ?? prefs.defaultStatus}>
              <Options rows={prefs.statuses} />
            </select>
          </label>
          <label>
            Priority
            <select name="priority" defaultValue={p?.priority ?? prefs.defaultPriority}>
              <Options rows={prefs.priorities} />
            </select>
          </label>
        </div>
        {/* Not beside the question what to keep, which has its own two texts. */}
        <div hidden={!!clash}>
          <SuggestDetails
            projectId={p?.id}
            folder={from?.id}
            title={title}
            read={holds}
            write={write}
          />
        </div>
        <div className="pair">
          <Labels
            name="categories"
            label="Categories"
            rows={prefs.categories}
            value={categories}
            change={setCategories}
          />
          <Labels name="tags" label="Tags" rows={prefs.tags} value={tags} change={setTags} />
        </div>
        <label>
          What it's for
          <textarea name="brief" maxLength={16000} defaultValue={p?.brief} />
        </label>
        <label>
          Next action
          <input name="nextAction" maxLength={1000} defaultValue={p?.nextAction} />
        </label>
        <div className="pair">
          <label>
            When to continue
            <input name="resumeConditions" maxLength={2000} defaultValue={p?.resumeConditions} />
          </label>
          <label>
            Come back to it on
            <input name="revisitDate" type="date" defaultValue={p?.revisitDate ?? ""} />
          </label>
        </div>
        {error && <p role="alert">{error}</p>}
        {clash && (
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
                    Now: <bdi>{fieldText(prefs, clash.now, name) || "nothing"}</bdi>
                  </dd>
                  <dd>
                    Yours: <bdi>{fieldText(prefs, clash.mine, name) || "nothing"}</bdi>
                  </dd>
                </div>
              ))}
            </dl>
            <button type="button" className="soft" disabled={busy} onClick={takeTheirs}>
              Take what's there now
            </button>
          </div>
        )}
        <footer>
          <button type="button" onClick={() => leave()} disabled={busy}>
            Cancel
          </button>
          <button
            type="submit"
            className="primary"
            disabled={busy || (!title.trim() && !undecided)}
            aria-disabled={undecided}
            onClick={(e) => {
              if (!undecided) return;
              e.preventDefault();
              folderAsks.current?.focus();
            }}
          >
            {busy && !choosing
              ? "Saving…"
              : clash
                ? "Save mine"
                : p
                  ? "Save changes"
                  : "Create project"}
          </button>
        </footer>
      </form>
      {asks && (
        <SureDialog
          text="Close this without saving what you changed?"
          yes="Close without saving"
          no="Keep editing"
          answer={(sure) => {
            ask(undefined);
            if (sure) asks.then();
          }}
        />
      )}
    </dialog>
  );
}

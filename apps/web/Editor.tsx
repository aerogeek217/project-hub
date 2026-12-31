import { type FormEvent, useContext, useEffect, useRef, useState } from "react";
import { change, type Project } from "../../packages/contracts";
import { display } from "../../packages/contracts/preferences";
import type { ChosenFolder, ProjectsResult } from "../../packages/contracts/projects";
import { classify } from "../../packages/core/discovery";
import { fieldsFrom, sameTyped, type Typed } from "../../packages/core/projectFields";
import { folderIs, labelsIn, swapLabels } from "../../packages/core/projectFolder";
import { notBack } from "../../packages/core/projectRemoval";
import type { DraftCover } from "./Artwork";
import { askProjects, submit, wholeProjects } from "./catalog";
import { FolderStart } from "./FolderStart";
import { locationMessages } from "./Locations";
import { CoverField, keyHelp, ProjectField } from "./ProjectField";
import type { PutBack } from "./RemovedProjects";
import { Config } from "./Settings";
import { SuggestDetails } from "./SuggestDetails";
import { SureDialog } from "./SureDialog";
import { notSaved } from "./saveFields";
import { showDialog } from "./showDialog";

/** What Hub fills in from a folder. Where it recognises nothing it suggests no category. */
const nothingFilled = { title: "", category: "" };
/** The window for a new project (B145). One that is there has its Edit tab for that (B235). */
export function Editor({
  title: suggested,
  close,
  saved,
  openProject,
  putBack,
  removed,
}: {
  /** A title to start from, such as a harness session name. Nothing else is copied. */
  title?: string;
  close: () => void;
  saved: (item: Project) => void;
  /** Opens the project that has the folder already (B145). */
  openProject: (id: string) => void;
  /** Puts back the removed one that has it and opens that, unless Hub couldn't. */
  putBack: (id: string, title: string) => Promise<PutBack>;
  /** Whether any project is out of Hub, which can have the prefix the owner wants. */
  removed: boolean;
}) {
  const prefs = useContext(Config);
  /** What the owner wants to go on with, while Hub asks whether what they typed may be lost. */
  const [asks, ask] = useState<{ then: () => void }>();
  const [typed, retype] = useState<Typed>(() => ({
    ...{ title: suggested ?? "", key: "", brief: "", nextAction: "", resumeConditions: "" },
    ...{ status: prefs.defaultStatus, priority: prefs.defaultPriority },
    ...{ revisitDate: "", categories: "", tags: "", cover: undefined },
  }));
  /** What is in the form before the owner has done anything to it. */
  const first = useRef(typed);
  /** The same as it is now, for a folder that takes them a while to choose. */
  const newest = useRef(typed);
  function put(patch: Partial<Typed>) {
    newest.current = { ...newest.current, ...patch };
    retype(newest.current);
  }
  const ref = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<DraftCover>();
  const [folder, setFolder] = useState<ChosenFolder>();
  const [fresh, setFresh] = useState(false);
  /** What Hub put into the form from the folder and the owner has left alone, so it goes with that. */
  const filled = useRef(nothingFilled);
  const folderAsks = useRef<HTMLButtonElement>(null);
  const [choosing, setChoosing] = useState(false);
  const undecided = !!folder && folderIs(folder) === "removed" && !fresh;
  /** The folder this project starts from, if it has one. */
  const from = folder && (fresh || folderIs(folder) === "free") ? folder : undefined;
  const [error, setError] = useState("");
  /** What was wrong with a folder they chose, which stands where they chose it. */
  const [trouble, setTrouble] = useState("");
  const [busy, setBusy] = useState(false);
  const retry = useRef({ body: "", id: "" });
  useEffect(() => {
    showDialog(ref.current);
    ref.current?.querySelector<HTMLInputElement>("input[required]")?.focus();
  }, []);
  /** Closes, and asks first when something typed would be lost with it. */
  function leave(then = close) {
    if (busy) return;
    if (sameTyped(typed, first.current)) then();
    else ask({ then });
  }
  /** Fills in what Hub has read, where the owner has nothing of their own. */
  function fill(next: typeof nothingFilled) {
    const had = filled.current;
    const now = newest.current;
    const title = !now.title.trim() || now.title === had.title ? next.title : "";
    if (title || had.title) put({ title });
    const labels = labelsIn(now.categories);
    const own = labels.filter((one) => one !== had.category);
    const free = !labels.length || own.length < labels.length;
    const category = free && !own.includes(next.category) ? next.category : "";
    put({
      categories: swapLabels(now.categories, [had.category], category ? [category] : []),
    });
    filled.current = { title, category };
    // None of it is theirs, so nothing they typed is lost when they leave.
    first.current = { ...first.current, title: title || (suggested ?? ""), categories: category };
  }
  /** What they type is theirs from then on, also when it is what Hub had put there. */
  function type(patch: Partial<Typed>) {
    const had = filled.current;
    if (patch.title !== undefined) filled.current = { ...filled.current, title: "" };
    if (patch.categories !== undefined && !labelsIn(patch.categories).includes(had.category))
      filled.current = { ...filled.current, category: "" };
    put(patch);
  }
  function start(next: ChosenFolder, anew = false) {
    held.current = next.id;
    setTrouble("");
    setFolder(next);
    setFresh(anew);
    const kind = classify(next.signals);
    fill(
      anew || folderIs(next) === "free"
        ? {
            title: next.title,
            category: kind === "General" ? "" : display(prefs.categories, kind),
          }
        : nothingFilled,
    );
  }
  /** The folder Hub has for this form, which it forgets once the owner is done with it (B145). */
  const held = useRef<string>(undefined);
  function forget() {
    const folder = held.current;
    held.current = undefined;
    // There is nothing to do when Hub didn't hear it: the next folder takes that one's place.
    if (folder) void askProjects({ type: "drop", folder }).catch(() => {});
  }
  const leaving = useRef(forget);
  leaving.current = forget;
  useEffect(() => () => leaving.current(), []);
  function drop() {
    forget();
    setTrouble("");
    setFolder(undefined);
    setFresh(false);
    fill(nothingFilled);
  }
  async function chooseFolder() {
    setError("");
    setTrouble("");
    setChoosing(true);
    await sending(
      async () => {
        const reply = await askProjects({ type: "folder" });
        if (reply.type === "folder") start(reply.folder);
        else if (reply.type === "problem") setTrouble(locationMessages[reply.problem]);
      },
      () => setTrouble("Hub couldn't open the window to choose a folder. Try again."),
    );
    setChoosing(false);
  }
  /** Puts back the project that has the folder, which opens then. */
  async function bringBack(id: string, title: string) {
    setTrouble("");
    await sending(
      async () => {
        const { ok, text } = await putBack(id, title);
        if (!ok) setTrouble(text);
      },
      () => setTrouble(notBack(title)),
    );
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    if (undecided) return folderAsks.current?.focus();
    const fields = fieldsFrom(prefs, typed);
    setError("");
    setTrouble("");
    const body = JSON.stringify([fields, from?.id]);
    if (retry.current.body !== body) retry.current = { body, id: crypto.randomUUID() };
    const parsed = change.safeParse({
      version: 2,
      requestId: retry.current.id,
      expectedRevision: 0,
      fields,
    });
    if (!parsed.success) return setError(notSaved.invalid);
    await sending(async () => {
      const jpeg = draft?.jpeg;
      const response = from
        ? started(await askProjects({ type: "start", folder: from.id, change: parsed.data, jpeg }))
        : await submit(parsed.data, jpeg);
      if (response?.ok) saved(response.project);
      else if (response) setError(said(response));
    });
  }
  const said = ({ reason, why }: { reason: keyof typeof notSaved; why?: string | undefined }) =>
    why ?? notSaved[reason === "taken" && removed ? "maybeRemoved" : reason];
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
    } else setError((reply.type === "error" && reply.why) || notSaved.storage);
    return undefined;
  }
  async function sending(
    send: () => Promise<void>,
    failed = () =>
      setError(
        "Hub couldn't confirm that this was saved. Try again, or close this and look at the project.",
      ),
  ) {
    setBusy(true);
    try {
      await send();
    } catch {
      failed();
    } finally {
      setBusy(false);
    }
  }
  const field = { typed, type };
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
      <form onSubmit={save}>
        <h2 id="editor-title">New project</h2>
        {wholeProjects() && (
          <FolderStart
            folder={folder}
            fresh={fresh}
            problem={trouble}
            busy={busy}
            asks={folderAsks}
            choose={() => void chooseFolder()}
            drop={drop}
            open={(id) => leave(() => openProject(id))}
            putBack={(id, title) => leave(() => void bringBack(id, title))}
            startFresh={() => folder && start(folder, true)}
          />
        )}
        <CoverField
          title={typed.title}
          cover={typed.cover}
          draft={draft}
          busy={busy}
          wait={setBusy}
          choose={(picture) => {
            setDraft(picture);
            put({ cover: picture?.digest });
          }}
          problem={setError}
        />
        <ProjectField name="title" {...field} hint="Give your project a name" />
        <ProjectField name="key" {...field} hint="Suggested from the title" help={keyHelp()} />
        <div className="pair">
          <ProjectField name="status" {...field} />
          <ProjectField name="priority" {...field} />
        </div>
        <SuggestDetails
          folder={from?.id}
          chosen={folder?.id}
          title={typed.title}
          read={(name) => newest.current[name]}
          write={(name, value) => type({ [name]: value })}
        />
        <div className="pair">
          <ProjectField name="categories" {...field} />
          <ProjectField name="tags" {...field} />
        </div>
        <ProjectField name="brief" {...field} />
        <ProjectField name="nextAction" {...field} />
        <div className="pair">
          <ProjectField name="resumeConditions" {...field} />
          <ProjectField name="revisitDate" {...field} />
        </div>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" onClick={() => leave()} disabled={busy}>
            Cancel
          </button>
          <button
            type="submit"
            className="primary"
            disabled={busy || (!typed.title.trim() && !undecided)}
            aria-disabled={undecided}
            onClick={(e) => {
              if (!undecided) return;
              e.preventDefault();
              folderAsks.current?.focus();
            }}
          >
            {busy && !choosing ? "Saving…" : "Create project"}
          </button>
        </footer>
      </form>
      {asks && (
        <SureDialog
          text="Discard unsaved changes?"
          yes="Discard changes"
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

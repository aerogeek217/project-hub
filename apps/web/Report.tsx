import { ImagePlus, X } from "lucide-react";
import {
  type ClipboardEvent,
  type DragEvent,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { Project } from "../../packages/contracts";
import type { Action, PlanningEntry } from "../../packages/contracts/planning";
import { reportImages } from "../../packages/contracts/work";
import { imageHeader } from "../../packages/core/evaluation";
import type { Planned } from "../../packages/core/ideaPage";
import { givenLimits, inLine } from "../../packages/core/images";
import {
  type Anew,
  alongWords,
  type Earlier,
  goesTo,
  keptWords,
  NotTaken,
  notTakenWords,
  plainCategory,
  type ReportDesk,
  ReportForm,
  type ReportKind,
  type ReportText,
  type SavedReport,
  type Start,
  saveLabel,
  smallerWords,
  startShown,
  startWith,
  takesFiles,
  toFit,
  tooLong,
  typedText,
  within,
} from "../../packages/core/report";
import type { Sends } from "../../packages/core/sends";
import type { Places } from "../../packages/core/triagePage";
import { useAnswerDesk } from "./Answers";
import { askPicture, demo, load } from "./catalog";
import { firstClick } from "./press";
import { onlySpace } from "./Requests";
import { Named, Said } from "./Said";
import { SuggestTitle } from "./SuggestTitle";
import { showDialog } from "./showDialog";

/**
 * The form where the owner reports a bug or adds an idea (H37, B64). What is made of it, where it
 * goes and when it is sent again are in core's report.ts. Here are the dialog and the pictures:
 * each is decoded and saved anew in this window, so nothing else that was in the file is sent
 * (SECURITY, "Pictures the owner adds to a bug").
 */

/** The longest side of a small picture in the form, twice what it shows at. */
const smallSide = 320;
/** One at a time: decoded, a large picture takes a lot of memory. */
const line = inLine();

/** The picture at this size on a canvas, and what can be made of that. */
function drawn(bitmap: ImageBitmap, { width, height }: { width: number; height: number }) {
  const canvas = document.createElement("canvas");
  Object.assign(canvas, { width, height });
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new NotTaken("broken");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, width, height);
  /** A JPEG has no see-through parts, and they would turn black. */
  const onWhite = () => {
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
  };
  return {
    file: async (type: "png" | "jpeg", quality?: number) => {
      if (type === "jpeg") onWhite();
      const mime = `image/${type}`;
      const made = await new Promise<Blob | null>((done) => canvas.toBlob(done, mime, quality));
      return made?.type === mime ? made : undefined;
    },
    url: () => {
      onWhite();
      return canvas.toDataURL("image/jpeg", 0.85);
    },
    /** A large one takes a lot of memory, and the next one needs it. */
    free: () => {
      canvas.width = 0;
    },
  };
}
/** A picture from memory, decoded and saved anew: as it is when that fits, else smaller. */
async function anewOf(from: Blob): Promise<Anew> {
  const bitmap = await createImageBitmap(from);
  let last: { size: object; on: ReturnType<typeof drawn> } | undefined;
  try {
    const { width, height } = bitmap;
    const fit = await toFit({ width, height }, (size, type, quality) => {
      if (last?.size !== size) {
        last?.on.free();
        last = { size, on: drawn(bitmap, size) };
      }
      return last.on.file(type, quality);
    });
    if (!fit) throw new NotTaken("broken");
    const { file, size, smaller } = fit;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const small = drawn(bitmap, within({ width, height }, smallSide)).url();
    return { bytes, ...size, small, ...(smaller ? { smaller } : {}) };
  } finally {
    last?.on.free();
    bitmap.close();
  }
}
/**
 * A picture the owner gave, saved anew. What it is comes from its bytes, before anything is
 * decoded. A file on a slow drive can take forever to read, so each is read by itself, and only
 * what follows has to wait for its turn.
 */
async function saveAnew(file: File, wanted: () => boolean): Promise<Anew> {
  if (file.size > givenLimits.bytes) throw new NotTaken("too-large");
  const read = await file.arrayBuffer().catch(() => {
    throw new NotTaken("unread");
  });
  const header = imageHeader(new Uint8Array(read), givenLimits);
  if ("problem" in header) throw new NotTaken(header.problem);
  return new Promise((done, fail) => {
    line(0, async () => {
      if (!wanted()) return fail(new NotTaken("unread"));
      await anewOf(new Blob([read], { type: `image/${header.type}` })).then(done, fail);
    });
  });
}

/**
 * What the owner has typed and added and not saved: a bug by its project, and one idea, whose
 * project they can still change. It is in this window's memory only, as what is typed in the
 * other forms, so closing the dialog loses nothing.
 */
const forms = new Map<string, ReportForm<File>>();
const keyOf = (kind: ReportKind, p: Project | undefined) =>
  kind === "idea" ? "idea" : `${p?.id}:bug`;
function formOf(
  key: string,
  kind: ReportKind,
  projects: readonly Project[],
  entries: readonly PlanningEntry[],
) {
  const had = forms.get(key);
  // One that was saved after all is done with, and never becomes the start of the next.
  const to = projects.find((p) => p.id === had?.sentTo);
  const before = had?.sentTo === null ? had.keptAfterAll(entries) : to && had?.savedAfterAll(to);
  if (had && !before) return had;
  const form = new ReportForm<File>(kind, saveAnew, before);
  forms.set(key, form);
  return form;
}

/** Whether files are dragged, and not text from this form or a link. */
const withFiles = (e: DragEvent) => e.dataTransfer.types.includes("Files");

export function ReportDialog({
  start: opened,
  kind,
  projects,
  entries,
  places,
  sendsFor,
  plan,
  close,
  saved,
  open,
}: {
  /** The project it opens for. An idea can still go into another one, or into none yet (B65). */
  start: Project | undefined;
  kind: ReportKind;
  projects: readonly Project[];
  entries: readonly PlanningEntry[];
  places: Places;
  sendsFor: (p: Project) => Sends;
  /** Saves an idea that belongs to no project yet. */
  plan: (action: Action, id: string) => Promise<Planned>;
  close: () => void;
  saved: (saved: SavedReport | { id: string; title: string }) => void;
  /** Opens what was saved before. */
  open: (earlier: Earlier) => void;
}) {
  const id = useId();
  const key = keyOf(kind, opened);
  const [form] = useState(() => formOf(key, kind, projects, entries));
  useSyncExternalStore(form.subscribe, () => form.version);
  const [chosen, choose] = useState((form.touched ? form.place : undefined) ?? opened?.id ?? "");
  form.place = chosen;
  // While nobody can say whether it was saved, it stays with where it was sent.
  const { sentTo } = form;
  const place = sentTo === undefined ? chosen : (sentTo ?? "");
  const project = projects.find((p) => p.id === place);
  const [kept] = useState(
    () => form.touched && { words: keptWords(project, opened), name: project?.title },
  );
  const [over, setOver] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const start = useRef<HTMLTextAreaElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  const earlier = useRef<HTMLButtonElement>(null);
  const bug = kind === "bug";
  // The demo has no picture folder.
  const pictured = bug && !demo;
  const { text, busy, failed, before } = form;
  const { waitFor } = useAnswerDesk();
  const long = tooLong(kind, text, !project);
  useEffect(() => {
    showDialog(dialog.current);
    start.current?.focus();
  }, []);
  // A button can go as it is pressed, such as the one that leaves the pictures out.
  useEffect(() => {
    if (dialog.current?.open && document.activeElement === document.body) main.current?.focus();
  });
  // It was saved before. Another Enter opens that one, and doesn't report it a second time.
  const twice = failed?.earlier?.id;
  useEffect(() => {
    if (twice) earlier.current?.focus();
  }, [twice]);
  /** Closed by itself, so that focus goes back to the button that opened it. */
  const shut = () => {
    dialog.current?.close();
    close();
  };
  /** Closes it and keeps what is in it. What waits for a picture isn't sent then. */
  function leave() {
    if (busy === "answer") return;
    form.stop();
    if (!form.touched) forms.delete(key);
    shut();
  }
  function show(earlier: Earlier) {
    leave();
    open(earlier);
  }
  async function save(without = false) {
    const saving = project ? send(project, without) : form.saveFree((idea, id) => plan(idea, id));
    waitFor(saving.then((done) => !!done));
    const done = await saving;
    if (done) {
      forms.delete(key);
      shut();
      saved(done);
    } else if (form.empty) start.current?.focus();
  }
  function send(project: Project, without: boolean) {
    const desk: ReportDesk = {
      report: askPicture,
      sends: sendsFor(project),
      read: async () => {
        try {
          return (await load()).find((p) => p.id === project.id);
        } catch {
          return undefined;
        }
      },
    };
    return form.save(project, desk, without);
  }
  function paste(e: ClipboardEvent) {
    const files = [...e.clipboardData.files];
    const names = files.map(({ name }) => name);
    if (!pictured || !takesFiles(e.clipboardData.getData("text/plain"), names)) return;
    e.preventDefault();
    form.add(files);
  }
  /** A file or a link that is let go here would open in the window in place of Hub. Text goes into a field. */
  function drag(e: DragEvent) {
    const files = withFiles(e);
    if (!files && (e.target as HTMLElement).closest("textarea")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = files && pictured && busy !== "answer" ? "copy" : "none";
    setOver(files && pictured);
  }
  function drop(e: DragEvent) {
    setOver(false);
    if (!withFiles(e) && (e.target as HTMLElement).closest("textarea")) return;
    e.preventDefault();
    if (withFiles(e) && pictured) form.add([...e.dataTransfer.files]);
  }
  const field = (
    name: "what" | "should" | "steps" | "more",
    label: string,
    rows: number,
    more: object = {},
  ) => (
    <label>
      {label}
      <textarea
        rows={rows}
        value={text[name]}
        onChange={(e) => form.write({ [name]: e.target.value } as Partial<ReportText>)}
        {...more}
      />
    </label>
  );
  return (
    <dialog
      ref={dialog}
      // A click beside the fields leaves the focus in the form, so a picture can be pasted from there too.
      tabIndex={-1}
      className="levels-dialog report-dialog"
      aria-labelledby={`${id}-title`}
      onClose={close}
      onCancel={(e) => {
        // The file chooser has a cancel of its own, which comes up to here.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        leave();
      }}
      onKeyDown={(e) => {
        // Before the browser hears it: pressed twice, it would close a dialog that is saving.
        if (e.key !== "Escape" || e.nativeEvent.isComposing) return;
        e.preventDefault();
        leave();
      }}
      onPaste={paste}
      onDragOver={drag}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={drop}
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="levels-head">
          <h2 id={`${id}-title`}>
            {bug ? "Report a bug in " : "Add an idea"}
            {bug && <bdi>{project?.title}</bdi>}
          </h2>
          <button type="button" className="soft" aria-label="Close" onClick={leave}>
            <X size={18} />
          </button>
        </div>
        <div className="levels-body" inert={busy === "answer"}>
          {kept && (
            <p>
              <Named text={kept.words} name={kept.name} />
            </p>
          )}
          {before && (
            <div className="report-before">
              <p>
                Hub saved what was here before, as <Said text={before.name} />.
              </p>
              <button type="button" className="soft" onClick={() => show(before)}>
                Open <Said text={before.name} />
              </button>
            </div>
          )}
          <div>
            {field("what", bug ? "What goes wrong?" : "What's the idea?", 3, {
              ref: start,
              required: true,
              "aria-invalid": form.empty || undefined,
              "aria-describedby": `${id}-first`,
            })}
            <p className="hint" id={`${id}-first`}>
              {form.empty ? (
                <span role="alert">
                  {bug ? "Say what goes wrong first." : "Say what the idea is first."}
                </span>
              ) : text.title?.trim() ? (
                "All of this goes into the description."
              ) : (
                "The first line becomes the title."
              )}
            </p>
            {text.title !== undefined && (
              <label className="report-title">
                Title
                <input
                  maxLength={160}
                  value={text.title}
                  placeholder="The first line becomes the title"
                  onChange={(e) => form.write({ title: e.target.value })}
                />
              </label>
            )}
            <SuggestTitle
              of={kind}
              text={typedText(kind, text)}
              value={text.title}
              take={(title) => form.write({ title })}
            />
          </div>
          {bug ? (
            <>
              {field("should", "What should happen instead? (optional)", 2)}
              {field("steps", "How can someone see it happen? (optional)", 3)}
            </>
          ) : (
            <>
              {field("more", "More about it (optional)", 4)}
              {projects.length > 0 && (
                <label>
                  Project
                  <select
                    value={project ? place : ""}
                    disabled={sentTo !== undefined}
                    aria-describedby={`${id}-goes`}
                    onChange={(e) => choose(e.target.value)}
                  >
                    <option value="">No project yet</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
          {pictured && <PictureBox form={form} over={over} />}
          {bug && (
            <label className="report-first">
              <input
                type="checkbox"
                checked={text.first}
                aria-describedby={`${id}-goes`}
                onKeyDown={onlySpace}
                onChange={(e) => form.write({ first: e.target.checked })}
              />
              This is a priority
            </label>
          )}
          <p id={`${id}-goes`} role="status" className="report-goes">
            {goesTo(project, kind, text.first, places)}
            {!bug && project && <Said text={` ${alongWords(text) ?? ""}`} />}
          </p>
          {!bug && !project && <Beginning form={form} entries={entries} />}
        </div>
        <div className="levels-foot">
          <p role="status">
            {long > 0
              ? `That's ${long.toLocaleString("en-US")} ${long === 1 ? "character" : "characters"} more than Hub can keep. Shorten it to save it.`
              : busy === "pictures"
                ? "Nothing is sent until every picture is read. Remove one to go on without it."
                : form.paused &&
                  `You changed something, so nothing is sent yet. Press ${saveLabel[kind]} when you're ready.`}
          </p>
          {failed && (
            <div className="report-failed">
              <p role="alert">
                <Said text={failed.text} />
              </p>
              {failed.without && (
                <button type="button" className="soft" onClick={firstClick(() => void save(true))}>
                  Report it without the pictures
                </button>
              )}
              {failed.earlier && (
                <button
                  type="button"
                  className="soft"
                  ref={earlier}
                  onClick={() => failed.earlier && show(failed.earlier)}
                >
                  Open <Said text={failed.earlier.name} />
                </button>
              )}
            </div>
          )}
          <footer>
            <button
              type="button"
              inert={busy === "answer"}
              onClick={() => {
                form.stop();
                forms.delete(key);
                shut();
              }}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="primary"
              ref={main}
              aria-disabled={!!busy || undefined}
            >
              {busy === "answer"
                ? "Saving…"
                : busy === "pictures"
                  ? "Waiting for a picture…"
                  : saveLabel[kind]}
            </button>
          </footer>
        </div>
      </form>
    </dialog>
  );
}

const starters = [
  { name: "Freeform", category: plainCategory, question: "" },
  {
    name: "Workshop",
    category: "Workshop",
    question: "What materials, space and constraints matter most?",
  },
  {
    name: "Software",
    category: "Software",
    question: "Who needs this, and what is the smallest useful prototype?",
  },
  {
    name: "Electronics",
    category: "Electronics",
    question: "Which inputs, outputs and measurements would verify the design?",
  },
];
/** What only an idea in no project has: a category and an opening question, or those of another one. */
function Beginning({
  form,
  entries,
}: {
  form: ReportForm<File>;
  entries: readonly PlanningEntry[];
}) {
  const { category = "", question = "" } = form.text;
  const starts: Start[] = [
    ...starters,
    ...entries.flatMap(({ requestId, action: a }) =>
      a.type === "idea"
        ? [
            {
              name: `Reuse “${a.title}”`,
              category: a.category,
              question: a.prompt,
              template: requestId,
            },
          ]
        : [],
    ),
  ];
  return (
    <details className="report-more">
      <summary>Category and opening question</summary>
      <label>
        Start from
        <select
          value={startShown(form.text, starts)}
          onChange={(e) => {
            const start = starts[e.target.selectedIndex];
            if (start) form.write(startWith(start, form.text, starts));
          }}
        >
          {starts.map((one, i) => (
            <option key={one.template ?? one.name} value={i}>
              {one.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Category
        <input
          maxLength={80}
          value={category}
          placeholder={plainCategory}
          onChange={(e) => form.write({ category: e.target.value.replace(/[,\r\n]/g, "") })}
        />
      </label>
      <label>
        Opening question
        <textarea
          rows={2}
          maxLength={1000}
          value={question}
          onChange={(e) => form.write({ question: e.target.value })}
        />
      </label>
    </details>
  );
}

/** The owner's pictures of the bug: how they get in, a small one of each, and what becomes of them. */
function PictureBox({ form, over }: { form: ReportForm<File>; over: boolean }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  /** The place of the picture just removed, whose button had the focus. */
  const gone = useRef<number>(undefined);
  const { pictures, left, said } = form;
  const smaller = smallerWords(pictures);
  const full = pictures.length >= reportImages;
  const newest = pictures.at(-1)?.n ?? 0;
  const had = useRef(newest);
  // After each change, since a file that waited can take the place of the one removed at once.
  useEffect(() => {
    // One that is pasted into a field can land below what shows of the form.
    if (newest > had.current) list.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
    had.current = newest;
    if (gone.current === undefined) return;
    const buttons = list.current?.querySelectorAll("button") ?? [];
    (buttons[Math.min(gone.current, buttons.length - 1)] ?? choose.current)?.focus();
    gone.current = undefined;
  });
  return (
    <fieldset
      className="report-pictures"
      data-over={over || undefined}
      aria-describedby={`${id}-how ${id}-who`}
    >
      <legend>Pictures (optional)</legend>
      {pictures.length > 0 && (
        <ul ref={list} aria-label="Pictures added">
          {pictures.map(({ n, anew }, at) => (
            <li key={n}>
              <span className="report-small">
                {anew ? (
                  <img // Dragged about in the form, it would come back as another file.
                    draggable={false}
                    src={anew.small}
                    alt={`${anew.width} × ${anew.height} pixels`}
                  />
                ) : (
                  "Reading…"
                )}
              </span>
              <span>Picture {at + 1}</span>
              <button
                type="button"
                className="text-link"
                aria-label={`Remove picture ${at + 1}`}
                onClick={() => {
                  gone.current = at;
                  form.remove(n);
                }}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="report-add">
        <input
          type="file"
          ref={input}
          hidden
          multiple
          aria-label="Pictures of the bug"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            // So the same file can be chosen again.
            e.target.value = "";
            form.add(files);
          }}
        />
        <button
          type="button"
          className="soft"
          ref={choose}
          aria-disabled={full || undefined}
          onClick={() => !full && input.current?.click()}
        >
          <ImagePlus size={16} aria-hidden="true" /> Choose a picture
        </button>
        <p className="hint" id={`${id}-how`}>
          {full
            ? `That's all ${reportImages}. Remove one to add another.`
            : `Or paste it, or drop it here. Up to ${reportImages}.`}
        </p>
      </div>
      {smaller && <p className="hint">{smaller}</p>}
      {left.length > 0 && (
        <p role="alert">
          <Said text={notTakenWords(left)} />
        </p>
      )}
      <p className="hint" id={`${id}-who`}>
        Agents working on this project can open your pictures. They aren't in backups unless you
        keep them.
      </p>
      <p role="status" className="sr-only">
        {said}
      </p>
    </fieldset>
  );
}

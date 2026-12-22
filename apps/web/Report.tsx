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
import { evaluationLimits } from "../../packages/contracts/evaluation";
import { reportImages } from "../../packages/contracts/work";
import { imageHeader } from "../../packages/core/evaluation";
import { reportLimits } from "../../packages/core/images";
import {
  type Anew,
  goesTo,
  NotTaken,
  notTakenWords,
  type ReportDesk,
  ReportForm,
  type ReportKind,
  type ReportText,
  type SavedReport,
  saveLabel,
  takesFiles,
  tooLong,
} from "../../packages/core/report";
import type { Sends } from "../../packages/core/sends";
import type { Places } from "../../packages/core/triagePage";
import { askPicture, demo, load } from "./catalog";
import { firstClick } from "./Focus";
import { onlySpace } from "./Requests";
import { Said } from "./Said";

/**
 * The form where the owner reports a bug or adds an idea (H37, B64). What is made of it, where it
 * goes and when it is sent again are in core's report.ts. Here are the dialog and the pictures:
 * each is decoded and saved anew in this window, so nothing else that was in the file is sent
 * (SECURITY, "Pictures the owner adds to a bug").
 */

/** The longest side of a small picture in the form, twice what it shows at. */
const smallSide = 320;
/** What a JPEG is tried at, until it is small enough. */
const qualities = [0.9, 0.7];

/** What the canvas holds, as a file of this type. Undefined when it is too large, or can't be made. */
async function encoded(canvas: HTMLCanvasElement, type: "png" | "jpeg", quality?: number) {
  const mime = `image/${type}`;
  const made = await new Promise<Blob | null>((done) => canvas.toBlob(done, mime, quality));
  if (made?.type !== mime || made.size > reportLimits.bytes) return undefined;
  return new Uint8Array(await made.arrayBuffer());
}
function drawn(bitmap: ImageBitmap, scale = 1) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new NotTaken("broken");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  /** A JPEG has no see-through parts, and they would turn black. */
  const onWhite = () => {
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  };
  return { canvas, onWhite };
}
/**
 * A picture the owner gave, decoded and saved anew: as a PNG, or as a JPEG when that is too large.
 * What it is comes from its bytes, before anything is decoded.
 */
async function saveAnew(file: File): Promise<Anew> {
  if (file.size > evaluationLimits.bytes) throw new NotTaken("too-large");
  const read = await file.arrayBuffer().catch(() => {
    throw new NotTaken("unread");
  });
  const header = imageHeader(new Uint8Array(read), evaluationLimits);
  if ("problem" in header) throw new NotTaken(header.problem);
  const bitmap = await createImageBitmap(new Blob([read], { type: `image/${header.type}` }));
  try {
    const { width, height } = bitmap;
    const full = drawn(bitmap);
    let bytes = await encoded(full.canvas, "png");
    if (!bytes) full.onWhite();
    for (const quality of qualities) bytes ??= await encoded(full.canvas, "jpeg", quality);
    // A large one takes a lot of memory, and the next one needs it.
    full.canvas.width = 0;
    if (!bytes) throw new NotTaken("still-large");
    const small = drawn(bitmap, Math.min(1, smallSide / Math.max(width, height)));
    small.onWhite();
    return { bytes, width, height, small: small.canvas.toDataURL("image/jpeg", 0.85) };
  } finally {
    bitmap.close();
  }
}

/**
 * What the owner has typed and added and not saved, by project and form. It is in this window's
 * memory only, as what is typed in the other forms, so closing the dialog loses nothing.
 */
const forms = new Map<string, ReportForm<File>>();
function formOf(p: Project, kind: ReportKind) {
  const key = `${p.id}:${kind}`;
  const had = forms.get(key);
  // One that was saved after all is done with, and never becomes the start of the next.
  if (had && !had.savedAfterAll(p)) return had;
  const form = new ReportForm<File>(kind, saveAnew);
  forms.set(key, form);
  return form;
}
const forget = (p: Project, kind: ReportKind) => forms.delete(`${p.id}:${kind}`);

/** Whether files are dragged, and not text from this form or a link. */
const withFiles = (e: DragEvent) => e.dataTransfer.types.includes("Files");

export function ReportDialog({
  project,
  kind,
  places,
  sends,
  close,
  saved,
  open,
}: {
  project: Project;
  kind: ReportKind;
  places: Places;
  sends: Sends;
  close: () => void;
  saved: (saved: SavedReport) => void;
  /** Opens some work of the project. */
  open: (item: string) => void;
}) {
  const id = useId();
  const [form] = useState(() => formOf(project, kind));
  useSyncExternalStore(form.subscribe, () => form.version);
  const [kept] = useState(form.touched);
  const [over, setOver] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const start = useRef<HTMLTextAreaElement>(null);
  const main = useRef<HTMLButtonElement>(null);
  const bug = kind === "bug";
  // The demo has no picture folder.
  const pictured = bug && !demo;
  const { text, busy, failed } = form;
  const long = tooLong(kind, text);
  useEffect(() => {
    dialog.current?.showModal();
    start.current?.focus();
  }, []);
  // A button can go as it is pressed, such as the one that leaves the pictures out.
  useEffect(() => {
    if (dialog.current?.open && document.activeElement === document.body) main.current?.focus();
  });
  /** Closed by itself, so that focus goes back to the button that opened it. */
  const shut = () => {
    dialog.current?.close();
    close();
  };
  /** Closes it and keeps what is in it. */
  function leave() {
    if (busy) return;
    if (!form.touched) forget(project, kind);
    shut();
  }
  async function save(without = false) {
    const desk: ReportDesk = {
      report: askPicture,
      sends,
      read: async () => {
        try {
          return (await load()).find((p) => p.id === project.id);
        } catch {
          return undefined;
        }
      },
    };
    const done = await form.save(project, desk, without);
    if (done) {
      forget(project, kind);
      shut();
      saved(done);
    } else if (form.empty) start.current?.focus();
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
    e.dataTransfer.dropEffect = files && pictured && !busy ? "copy" : "none";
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
            {bug ? "Report a bug in" : "Add an idea to"} <bdi>{project.title}</bdi>
          </h2>
          <button type="button" className="soft" aria-label="Close" onClick={leave}>
            <X size={18} />
          </button>
        </div>
        <div className="levels-body" inert={!!busy}>
          {kept && <p>This is what you had here before. Cancel clears it.</p>}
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
              ) : (
                "The first line becomes the title."
              )}
            </p>
          </div>
          {bug ? (
            <>
              {field("should", "What should happen instead? (optional)", 2)}
              {field("steps", "How can someone see it happen? (optional)", 3)}
            </>
          ) : (
            field("more", "More about it (optional)", 4)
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
          </p>
        </div>
        <div className="levels-foot">
          <p role="status">
            {long > 0 &&
              `That's ${long.toLocaleString("en-US")} ${long === 1 ? "character" : "characters"} more than Hub can keep. Shorten it to save it.`}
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
                  onClick={() => {
                    const { id: item } = failed.earlier ?? {};
                    leave();
                    if (item) open(item);
                  }}
                >
                  Open <Said text={failed.earlier.name} />
                </button>
              )}
            </div>
          )}
          <footer>
            <button
              type="button"
              inert={!!busy}
              onClick={() => {
                forget(project, kind);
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

/** The owner's pictures of the bug: how they get in, a small one of each, and what becomes of them. */
function PictureBox({ form, over }: { form: ReportForm<File>; over: boolean }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const choose = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  /** The place of the picture just removed, whose button had the focus. */
  const gone = useRef<number>(undefined);
  const { pictures, left, said } = form;
  const full = pictures.length >= reportImages;
  const count = pictures.length;
  const had = useRef(count);
  useEffect(() => {
    // One that is pasted into a field can land below what shows of the form.
    if (count > had.current) list.current?.lastElementChild?.scrollIntoView({ block: "nearest" });
    had.current = count;
    if (gone.current === undefined) return;
    const buttons = list.current?.querySelectorAll("button") ?? [];
    (buttons[Math.min(gone.current, buttons.length - 1)] ?? choose.current)?.focus();
    gone.current = undefined;
  }, [count]);
  return (
    <fieldset
      className="report-pictures"
      data-over={over || undefined}
      aria-describedby={`${id}-how ${id}-who`}
    >
      <legend>Pictures (optional)</legend>
      {count > 0 && (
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
      {left.length > 0 && <p role="alert">{notTakenWords(left, evaluationLimits.bytes)}</p>}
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

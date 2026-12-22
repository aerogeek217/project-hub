import type { Project } from "../contracts";
import type { PictureRequest, PictureResult, ReportProblem } from "../contracts/pictures";
import { type Item, reportImages, type WorkInput, workFields } from "../contracts/work";
import { landed } from "./blockers";
import { ideaAction } from "./focus";
import { mb, reportLimits, reportRefused } from "./images";
import { clip } from "./index";
import type { Sends } from "./sends";
import { decides } from "./triage";
import { nameOf, type Places } from "./triagePage";
import { workspace } from "./work";

/*
 * The form where the owner reports a bug or adds an idea (H37, B64): what is made of the words,
 * where it goes, and what is kept until it is saved. The window decodes the pictures and draws
 * the form. Who decides on a bug is asked of triage.ts, as the Triage tab does.
 */

export type ReportKind = "bug" | "idea";
/** What the owner typed, by field. A bug has `what`, `should`, `steps` and `first`, an idea `what` and `more`. */
export type ReportText = {
  what: string;
  should: string;
  steps: string;
  more: string;
  /** "This is a priority". */
  first: boolean;
};
const blank: ReportText = { what: "", should: "", steps: "", more: "", first: false };

/** The longest title and description an item takes, as the contract has them. */
const titleMost = 160;
const descriptionMost = 8000;
/**
 * The first line, as a title. One that is too long is cut at a word, and `cut` says so, since
 * then the description has to hold all of it.
 */
export function titleOf(text: string): { title: string; cut: boolean } {
  const line = (text.trim().split(/[\r\n]/, 1)[0] ?? "").trim();
  if (line.length <= titleMost) return { title: line, cut: false };
  const start = clip(line, titleMost - 1);
  const word = /\s/.test(line.charAt(start.length)) ? start : start.replace(/\s+\S*$/, "");
  // One very long word, such as an address, is cut where the room ends.
  return { title: `${(word.trim() || start).trimEnd()}…`, cut: true };
}
/**
 * The title and the description. Whatever the owner typed is in one of them. A bug's parts have
 * headings, as an agent's report has.
 */
export function reported(
  kind: ReportKind,
  text: ReportText,
): { title: string; description: string } {
  const what = text.what.trim();
  const { title, cut } = titleOf(what);
  const rest = cut ? what : what.slice(title.length).trim();
  const parts =
    kind === "idea"
      ? [rest, text.more.trim()]
      : (
          [
            ["What goes wrong", rest],
            ["What should happen", text.should.trim()],
            ["How to see it happen", text.steps.trim()],
          ] as const
        ).map(([heading, said]) => said && `${heading}\n${said}`);
  return { title, description: parts.filter(Boolean).join("\n\n") };
}
/** By how many characters the text is longer than an item can hold. */
export const tooLong = (kind: ReportKind, text: ReportText) =>
  Math.max(0, reported(kind, text).description.length - descriptionMost);

/** A bug the owner reports, with pictures or without: it waits in triage, or is planned at once with `first`. */
export const bugAction = ({
  title,
  description,
  first,
}: {
  title: string;
  description: string;
  first?: true | undefined;
}) => ({
  type: "create" as const,
  fields: { kind: "Issue" as const, title, description },
  ...(first ? { first } : { suggest: true as const }),
  origin: "report" as const,
});
/** A bug as it would be in the project, to ask who decides on it. */
const { resources: _, ...bare } = workFields.parse({ kind: "Issue", title: "A bug" });
const asked: Item = {
  ...bare,
  id: "00000000-0000-4000-8000-000000000000",
  revision: 1,
  lease: null,
  origin: "report",
  suggestion: "open",
};
/** What becomes of it, for the line under the box: true for this project's level and who is connected. */
export function goesTo(
  p: Project,
  kind: ReportKind,
  first: boolean,
  { standard, coordinator }: Places,
) {
  if (kind === "idea") return "It's kept under Ideas. No agent works on it until you accept it.";
  if (first) return "It's accepted at once and stands first in Up next.";
  const { items } = workspace(p);
  const who = (connected: boolean) => decides(p, asked, items, standard, connected);
  // Until Hub has said who is connected, only what holds either way is said.
  if (coordinator === undefined && who(true) !== who(false)) return "It goes to Triage.";
  return who(!!coordinator) === "coordinator"
    ? "An agent finds the work it belongs to."
    : "You decide where it goes.";
}

/** What the line after it says once it is saved. */
export function savedAs(p: Project, id: string, kind: ReportKind) {
  const name = nameOf(p, id);
  if (kind === "idea") return `Added ${name} to Ideas.`;
  const planned = !workspace(p).items.get(id)?.suggestion;
  return planned ? `Added ${name} to Up next.` : `Reported as ${name}.`;
}
const there = (p: Project | undefined, id: string) => !!p && workspace(p).items.has(id);
/** Takes back what the owner has just reported or added, which drops it, and says what came of that. */
export async function undoReport(sends: Sends, id: string): Promise<string> {
  const away = (p: Project) => workspace(p).items.get(id)?.suggestion === "dismissed";
  let was = false;
  const sent = await sends.send((p) => {
    was = away(p);
    return was ? undefined : { action: { type: "dismiss", id } };
  });
  const { project } = sent;
  const { items } = workspace(project);
  const name = nameOf(project, id);
  const into = landed(id, items);
  if (into !== id)
    return `${name} went into ${nameOf(project, into)} meanwhile. Open it to undo that.`;
  if (sent.ok)
    return was ? `${name} is dropped already.` : `Dropped ${name}. You'll find it in All work.`;
  const stage = items.get(id)?.stage;
  if (!sent.unsure && stage && stage !== "To do")
    return stage === "Done"
      ? `${name} is done by now, so it stays.`
      : `Work on ${name} has started, so it stays. Open it to see who has it.`;
  return `${name} wasn't dropped. ${sent.text}`;
}

/**
 * Whether what is pasted is taken as pictures. When there is text with them, as from a document
 * or a table, that is what the owner means. Only the names of the files themselves don't count:
 * some systems add those to a copied file.
 */
export function takesFiles(text: string, names: readonly string[]) {
  if (!names.length) return false;
  const lines = text.split(/[\r\n]+/).flatMap((line) => line.trim() || []);
  return lines.every((line) => names.some((name) => line === name || line.endsWith(`/${name}`)));
}

/** A picture the window has saved anew. `small` is what the form shows of it. */
export type Anew = { bytes: Uint8Array<ArrayBuffer>; width: number; height: number; small: string };
/** One in the form, by its number there. Without `anew` it is still being read. */
export type FormPicture = { n: number; anew?: Anew };
/** Why a picture isn't in the form. */
export type NotTakenWhy =
  "not-image" | "too-large" | "still-large" | "broken" | "unread" | "many" | "saving";
export class NotTaken extends Error {
  constructor(readonly why: NotTakenWhy) {
    super(why);
  }
}
const { side, pixels } = reportLimits;
/** `given` is the largest file the window takes, and what it saves is smaller still. */
const notTaken = (given: number): Record<NotTakenWhy, string> => ({
  "not-image": "Hub takes PNG, JPEG and WebP pictures that don't move.",
  "too-large": `Hub takes pictures up to ${mb(given)}, ${pixels / 1e6} megapixels and ${side.toLocaleString("en-US")} pixels a side.`,
  "still-large": `Saved for the report it's still over ${mb(reportLimits.bytes)}. Try a smaller one, or only the part that matters.`,
  broken: "It can't be opened. The file may be damaged.",
  unread: "Hub couldn't read the file. Try it again.",
  many: `A bug can have up to ${reportImages} pictures.`,
  saving: "The bug was just being saved.",
});
/** The same for all that weren't added, one sentence or two for each reason. */
export function notTakenWords(all: readonly NotTakenWhy[], given: number): string {
  const words = notTaken(given);
  return [...new Set(all)]
    .map((why) => {
      const n = all.filter((one) => one === why).length;
      return `${n === 1 ? "A picture wasn't" : `${n} pictures weren't`} added. ${words[why]}`;
    })
    .join(" ");
}

export type ReportRequest = Extract<PictureRequest, { type: "report" }>;
/** How the form sends: a bug with pictures on their own channel, all else as any work of the owner's. */
export type ReportDesk = {
  /** Throws when nobody answers. */
  report: (request: ReportRequest) => Promise<PictureResult>;
  sends: Sends;
  /** The project as it is stored now, or undefined when that can't be read. */
  read: () => Promise<Project | undefined>;
};
/** Why nothing was saved, or that nobody can say. */
export type NotSaved = {
  text: string;
  /** Only the pictures stand in the way, so it can go without them. */
  without?: true;
  /** What was saved under this form's name before the owner changed it. */
  earlier?: { id: string; name: string };
};
export type SavedReport = { project: Project; id: string };
/** What is wrong with Hub's picture folder, and not with a picture. */
const folder: ReadonlySet<ReportProblem> = new Set([
  "refused",
  "inside-project",
  "unwritable",
  "late",
]);
const unsure = "Hub couldn't confirm that this was saved. Try again: it's never saved twice.";
export const saveLabel = { bug: "Report bug", idea: "Add idea" } as const;

/**
 * One form for one project: what is typed, the pictures, and the ID it is saved under. It
 * outlives its dialog, so closing that loses nothing, and a picture goes on being read. `Given`
 * is a file as the window has it, and `saveAnew` makes the picture of it that is sent.
 */
export class ReportForm<Given> {
  text = blank;
  pictures: readonly FormPicture[] = [];
  /** Why pictures weren't added, since the owner last added any. */
  left: readonly NotTakenWhy[] = [];
  /** What became of the pictures, for who can't see them. */
  said = "";
  /** What it waits for while it saves. */
  busy?: "pictures" | "answer";
  /** Saved with nothing in the first field. */
  empty = false;
  failed?: NotSaved;

  /** The bug's own ID, and that of the write. */
  private id = crypto.randomUUID() as string;
  /** What was sent under that ID and nobody answered for. Any of it may be saved. */
  private readonly tried = new Set<string>();
  private count = 0;
  /** The pictures are read one after another. */
  private last: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<() => void>();
  /** Goes up with each change, for a window that watches. */
  version = 0;

  constructor(
    readonly kind: ReportKind,
    private readonly saveAnew: (given: Given) => Promise<Anew>,
  ) {}

  readonly subscribe = (tell: () => void) => {
    this.listeners.add(tell);
    return () => void this.listeners.delete(tell);
  };
  private changed() {
    this.version++;
    for (const tell of this.listeners) tell();
  }
  /** Whether there is anything in it to keep. */
  get touched() {
    return this.pictures.length > 0 || JSON.stringify(this.text) !== JSON.stringify(blank);
  }

  write(more: Partial<ReportText>) {
    this.text = { ...this.text, ...more };
    if (this.text.what.trim()) this.empty = false;
    this.changed();
  }
  add(given: readonly Given[]) {
    if (!given.length) return;
    // What is being saved doesn't change any more.
    const { busy } = this;
    const some = busy ? [] : given.slice(0, reportImages - this.pictures.length);
    const more = given.slice(some.length).map(() => (busy ? "saving" : "many") as NotTakenWhy);
    const reading = this.pictures.some(({ anew }) => !anew);
    this.left = [...(reading ? this.left : []), ...more];
    for (const one of some) {
      const n = ++this.count;
      this.pictures = [...this.pictures, { n }];
      this.last = this.last.then(() => this.take(n, one));
    }
    this.changed();
  }
  private async take(n: number, given: Given) {
    const at = () => this.pictures.findIndex((one) => one.n === n);
    // The owner may have removed it meanwhile.
    if (at() < 0) return;
    let anew: Anew | undefined;
    let why: NotTakenWhy = "broken";
    try {
      anew = await this.saveAnew(given);
    } catch (error) {
      if (error instanceof NotTaken) why = error.why;
    }
    const place = at();
    if (place < 0) return;
    if (anew) {
      const picture = { n, anew };
      this.pictures = this.pictures.map((one) => (one.n === n ? picture : one));
      this.said = `Picture ${place + 1} added, ${anew.width} × ${anew.height} pixels.`;
    } else {
      this.pictures = this.pictures.filter((one) => one.n !== n);
      this.left = [...this.left, why];
    }
    this.changed();
  }
  remove(n: number) {
    const at = this.pictures.findIndex((one) => one.n === n);
    if (this.busy || at < 0) return;
    this.pictures = this.pictures.filter((one) => one.n !== n);
    this.said = `Picture ${at + 1} removed.`;
    this.changed();
  }

  /**
   * Saves it, and gives the project with it, or undefined when `failed` or a field says why not.
   * A picture that is still being read is waited for. When it can't be used, nothing goes out, so
   * no picture is left out without the owner knowing. `without` leaves them all out, as asked.
   */
  async save(p: Project, desk: ReportDesk, without = false): Promise<SavedReport | undefined> {
    if (this.busy) return undefined;
    delete this.failed;
    this.empty = !this.text.what.trim();
    if (this.empty || tooLong(this.kind, this.text)) {
      this.changed();
      return undefined;
    }
    try {
      if (!without) {
        const had = this.pictures.length;
        this.busy = "pictures";
        this.changed();
        await this.last;
        if (this.pictures.length < had) {
          this.failed = {
            text: `Nothing is saved yet, because a picture couldn't be added. Press ${saveLabel[this.kind]} again to go on without it.`,
          };
          return undefined;
        }
      }
      this.busy = "answer";
      this.changed();
      const sent = without ? [] : this.pictures;
      return await (sent.length ? this.sendPictures(p, desk, sent) : this.sendPlain(desk));
    } finally {
      delete this.busy;
      this.changed();
    }
  }
  /** The form as it would be sent, to tell it from what was sent before. */
  private saying(sent: readonly FormPicture[]) {
    return JSON.stringify([
      reported(this.kind, this.text),
      this.text.first,
      sent.map(({ n }) => n),
    ]);
  }
  /** One the store may have already must never be sent under another ID, and a refused name never under the same. */
  private renew() {
    this.id = crypto.randomUUID();
    this.tried.clear();
  }

  private async sendPlain(desk: ReportDesk): Promise<SavedReport | undefined> {
    const { id } = this;
    const { first } = this.text;
    const fields = reported(this.kind, this.text);
    const action: WorkInput =
      this.kind === "idea"
        ? ideaAction(fields)
        : bugAction({ ...fields, ...(first ? { first } : {}) });
    const sent = await desk.sends.send(() => ({ action, requestId: id }));
    if (sent.ok) return { project: sent.project, id };
    if (sent.unsure) return this.unheard(this.saying([]), sent.project);
    if (there(sent.project, id)) this.before(sent.project);
    else this.failed = { text: sent.text };
    return undefined;
  }
  private async sendPictures(
    p: Project,
    desk: ReportDesk,
    sent: readonly FormPicture[],
  ): Promise<SavedReport | undefined> {
    const { first } = this.text;
    const more = {
      type: "report" as const,
      projectId: p.id,
      ...reported(this.kind, this.text),
      ...(first ? { first } : {}),
      pictures: sent.flatMap(({ anew }) => anew?.bytes ?? []),
    };
    const once = async () => {
      try {
        const result = await desk.report({ ...more, id: this.id });
        return result.type === "report" ? result : undefined;
      } catch {
        return undefined;
      }
    };
    // Asked once more when nobody answers, under the same ID: Hub then says what came of the first.
    const ask = async () => (await once()) ?? (await once());
    let result = await ask();
    if (result && "problem" in result && result.problem === "taken") {
      this.renew();
      result = await ask();
    }
    const { id } = this;
    if (!result) return this.unheard(this.saying(sent), await desk.read());
    if ("project" in result) return { project: result.project, id };
    const { problem, image } = result;
    if (problem === "repeated") this.before(await desk.read());
    else {
      if (problem === "taken") this.renew();
      this.failed = {
        text: `${image === undefined ? "" : `Picture ${image + 1}: `}${reportRefused(problem)}`,
        ...(folder.has(problem) ? { without: true } : {}),
      };
    }
    return undefined;
  }
  /** Nobody answered. The project can say that it is there, unless it was sent with other words as well. */
  private unheard(saying: string, now: Project | undefined): SavedReport | undefined {
    this.tried.add(saying);
    const { id } = this;
    if (now && there(now, id) && this.tried.size === 1) return { project: now, id };
    this.failed = { text: unsure };
    return undefined;
  }
  /** It turned out to be saved as it was before the owner changed it. What is here now would be another one. */
  private before(now: Project | undefined) {
    const { id } = this;
    const name = now && there(now, id) ? nameOf(now, id) : undefined;
    this.failed = {
      text: `Hub saved this before${name ? `, as ${name}` : ""}. What you changed since isn't in it. If you press ${saveLabel[this.kind]} now, that adds a second one.`,
      ...(name ? { earlier: { id, name } } : {}),
    };
    this.renew();
  }
  /** Whether what the form holds was saved after all, though nobody heard so then. */
  savedAfterAll(p: Project) {
    return this.tried.size === 1 && this.tried.has(this.saying(this.pictures)) && there(p, this.id);
  }
}

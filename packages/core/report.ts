import type { Project } from "../contracts";
import type { PictureRequest, PictureResult, ReportProblem } from "../contracts/pictures";
import type { Action, Idea, PlanningEntry } from "../contracts/planning";
import { type Item, reportImages, type WorkInput, workFields } from "../contracts/work";
import { landed } from "./blockers";
import { ideaAction } from "./focus";
import type { Planned } from "./ideaPage";
import { givenLimits, mb, reportLimits, reportRefused, unsureWords } from "./images";
import { clip } from "./index";
import { conversation, stillTo } from "./planning";
import { listed, quoted } from "./requests";
import type { Sends } from "./sends";
import { byAgent, mergedInto, type There, trailOf } from "./trail";
import { decides, stranded } from "./triage";
import { nameOf, type Places, titleShown } from "./triagePage";
import { undoUnsure } from "./undoNews";
import { workspace } from "./work";

/*
 * The form where the owner reports a bug or adds an idea (H37, B64): what is made of the words,
 * where it goes, and what is kept until it is saved. The window decodes the pictures and draws
 * the form. Who decides on a bug is asked of triage.ts, as the Inbox does.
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
  /** A title of its own, once one was suggested (B146). Without it the first line is the title. */
  title?: string | undefined;
  /**
   * Only for an idea that belongs to no project yet (B65): its category, the question it begins
   * with, and the earlier idea both were taken from.
   */
  category?: string;
  question?: string;
  template?: string | undefined;
};
const blank: ReportText = { what: "", should: "", steps: "", more: "", first: false };

/** The longest title and description an item takes, as the contract has them. */
const titleMost = 160;
const descriptionMost = 8000;
/** The longest first message of an idea that belongs to no project. */
const openingMost = 4000;
/** The category such an idea has when the owner gives it none. */
export const plainCategory = "General";
const asks = ({ question = "" }: ReportText) => question.trim();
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
 * headings, as an agent's report has. `free` is for an idea in no project, which has a place of
 * its own for the opening question.
 */
export function reported(
  kind: ReportKind,
  text: ReportText,
  free = false,
): { title: string; description: string } {
  const what = text.what.trim();
  const own = text.title?.trim();
  const { title, cut } = titleOf(own || what);
  // Under a title of its own, all of what they typed is in the description.
  const rest = own || cut ? what : what.slice(title.length).trim();
  const parts =
    kind === "idea"
      ? [rest, text.more.trim(), !free && asks(text) && `Opening question: ${asks(text)}`]
      : (
          [
            ["What happened", rest],
            ["Expected behavior", text.should.trim()],
            ["Steps to reproduce", text.steps.trim()],
          ] as const
        ).map(([heading, said]) => said && `${heading}\n${said}`);
  return { title, description: parts.filter(Boolean).join("\n\n") };
}
/** All the owner typed about it, for a title to be made of (B146). */
export const typedText = (kind: ReportKind, { what, should, steps, more }: ReportText) =>
  (kind === "bug" ? [what, should, steps] : [what, more])
    .map((one) => one.trim())
    .filter(Boolean)
    .join("\n\n");
/** By how many characters the text is longer than Hub can hold. `free` is for an idea in no project. */
export const tooLong = (kind: ReportKind, text: ReportText, free = false) =>
  Math.max(
    0,
    reported(kind, text, free).description.length - (free ? openingMost : descriptionMost),
  );
/** What is said of a text that is too long by this many characters. It is never cut. */
export const overWords = (by: number, to: "save" | "send" = "save") =>
  by > 0
    ? `That's ${by.toLocaleString("en-US")} ${by === 1 ? "character" : "characters"} too long. Shorten it to ${to} it.`
    : undefined;
/** An idea that belongs to no project yet, as its first message (B65). One line is both title and text. */
export function freeIdea(text: ReportText): Idea {
  const { title, description } = reported("idea", text, true);
  const { category = "", template } = text;
  return {
    type: "idea",
    title,
    category: category.trim() || plainCategory,
    prompt: asks(text),
    text: description || title,
    ...(template ? { templateId: template } : {}),
  };
}

/** What such an idea can start from: a ready-made start, or an earlier idea by its ID. */
export type Start = { name: string; category: string; question: string; template?: string };
/** Whether the opening question is the owner's own: there is one, and no start has it. */
const ownQuestion = (text: ReportText, starts: readonly Start[]) =>
  !!asks(text) && !starts.some((one) => one.question.trim() === asks(text));
/** What choosing a start fills in. A question the owner typed stays (PH-48). */
export const startWith = (
  { category, question, template }: Start,
  text: ReportText,
  starts: readonly Start[],
): Partial<ReportText> => ({
  category,
  template,
  ...(ownQuestion(text, starts) ? {} : { question }),
});
/**
 * Which start the form shows as chosen. It is the first, which has nothing of its own, when no
 * other fits: also once the owner has emptied the question, so they can choose the same start again.
 */
export function startShown(text: ReportText, starts: readonly Start[]) {
  const { category, template } = text;
  const own = ownQuestion(text, starts);
  const at = starts.findIndex(
    (one) =>
      one.template === template &&
      (template || one.category === (category || plainCategory)) &&
      (own || one.question.trim() === asks(text)),
  );
  return Math.max(at, 0);
}

/**
 * What becomes of the category and the question when an idea goes into a project after all, which
 * has no place for either. Undefined when the owner gave it none.
 */
export function alongWords(text: ReportText) {
  const category = text.category?.trim();
  const words = [
    asks(text) && "The opening question goes into its description.",
    category && category !== plainCategory && `The category ${quoted(category)} won't be kept.`,
  ].filter(Boolean);
  return words.length ? words.join(" ") : undefined;
}
/** What the form says of the words it kept: for which project, when that isn't the one it was opened from. */
export function keptWords(kept: Project | undefined, opened: Project | undefined) {
  if (kept?.id === opened?.id) return "This is your earlier draft. Cancel clears it.";
  return `This is your earlier draft, for ${kept ? kept.title : "an idea without a project"}. Cancel clears it.`;
}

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
const {
  resources: _,
  computerOnly: _no,
  ...bare
} = workFields.parse({ kind: "Issue", title: "A bug" });
const asked: Item = {
  ...bare,
  id: "00000000-0000-4000-8000-000000000000",
  revision: 1,
  lease: null,
  origin: "report",
  suggestion: "open",
};
/** Anyone at all: the owner's own bug has no author to tell them from. */
const someone: There = [{ name: "", sessions: [] }];
/** What becomes of it, for the line under the box: true for this project's level and who is there. */
export function goesTo(
  p: Project | undefined,
  kind: ReportKind,
  first: boolean,
  { standard, there }: Places,
) {
  if (!p)
    return "You'll find it under Ideas. You can put it in a project later, or turn it into one.";
  if (kind === "idea")
    return "You'll find it under Ideas. Agents won't work on it until you plan it.";
  if (first) return "This bug goes to the top of the backlog right away.";
  const { items } = workspace(p);
  const who = (one: There) => decides(p, asked, items, standard, one);
  // Until Hub has said who is there, only what holds either way is said.
  if (there === undefined && who(someone) !== who([])) return "This bug goes to the Inbox.";
  return who(there ?? []) === "coordinator"
    ? "Your coordinator decides what happens next."
    : "You decide what happens next.";
}

/** What the line after it says once it is saved. */
export function savedAs(p: Project, id: string, kind: ReportKind) {
  const name = nameOf(p, id);
  if (kind === "idea") return `Added ${name} to Ideas.`;
  const planned = !workspace(p).items.get(id)?.suggestion;
  return planned ? `Added ${name} to the backlog.` : `Reported as ${name}.`;
}
/** The same for an idea that belongs to no project (B65). */
export const savedFree = (title: string) => `Added ${quoted(title, titleShown)} to Ideas.`;
const there = (p: Project | undefined, id: string) => !!p && workspace(p).items.has(id);
/** Whether anybody ever began work on it, also when they gave it back since. */
const begun = (p: Project, id: string) =>
  p.history.some(
    ({ work }) =>
      !!work &&
      "item" in work &&
      work.item.id === id &&
      (work.type === "claim" || work.item.stage !== "To do"),
  );
/**
 * Why what the owner reported or added stays, or undefined while it is as they left it. The line
 * with Undo can stand for hours. Dropping it then would undo what someone else decided, or leave
 * other work that hangs on it with nothing to hang on.
 */
function stays(p: Project, id: string): string | undefined {
  const { items } = workspace(p);
  const item = items.get(id);
  if (!item) return undefined;
  const name = nameOf(p, id);
  const into = landed(id, items);
  if (into !== id) return `${name} has been merged into ${nameOf(p, into)}. Open it to undo that.`;
  const because = (why: string) => `Hub kept ${name}, because ${why}.`;
  if (item.into) return because("it's a requirement now");
  if (item.suggestion === "dismissed") return undefined;
  if (item.stage === "Done") return because("it's already done");
  if (begun(p, id)) return because("work on it has already started");
  // Nobody but the owner parks or drops it, and then Undo is only the last word.
  const answer = trailOf(p, id)?.answer;
  if (answer?.outcome === "accept") {
    const who = byAgent(answer.by) ? (answer.by.agent ?? "an agent") : "you";
    return because(`${who} already added it to the plan`);
  }
  const below = [...items.values()].filter((i) => i.parent === id && i.suggestion !== "dismissed");
  for (const [others, one, more] of [
    [mergedInto(id, items), "was merged into it", "were merged into it"],
    [below, "is under it", "are under it"],
    [stranded(item, items), "is blocked by it", "are blocked by it"],
  ] as const) {
    if (!others.length) continue;
    const names = others.slice(0, 3).map((other) => nameOf(p, other.id));
    if (others.length > 3) names.push(`${others.length - 3} more`);
    return because(`${listed(names)} ${others.length === 1 ? one : more}`);
  }
  return undefined;
}
/** What became of Undo. With `again` nobody can say, or nothing was written, so it can be pressed again. */
export type Undone = { ok: boolean; text: string; again?: true };
const failed = { ok: false, again: true } as const;
/** Takes back what the owner has just reported or added, which drops it, unless it `stays`. */
export async function undoReport(sends: Sends, id: string): Promise<Undone> {
  const gone = (p: Project) => workspace(p).items.get(id)?.suggestion === "dismissed";
  const sent = await sends.send((p) =>
    stays(p, id) || gone(p) ? undefined : { action: { type: "dismiss", id } },
  );
  const { project } = sent;
  const name = nameOf(project, id);
  const text = stays(project, id);
  if (text) return { ok: false, text };
  if (gone(project))
    return { ok: true, text: `Undone. You can still find ${name} in Issues by its number.` };
  if (sent.ok || !sent.unsure)
    return { ...failed, text: `${name} is still there.${sent.ok ? "" : ` ${sent.text}`}` };
  return { ...failed, text: undoUnsure };
}
/** The same for an idea that belongs to no project, which stays once it went into one (B65). */
export async function undoFree(
  send: (action: Action) => Promise<Planned>,
  entries: PlanningEntry[],
  id: string,
): Promise<Undone> {
  // One the window doesn't know can't be looked at, and then nothing is dropped.
  if (!entries.some(({ requestId }) => requestId === id))
    return { ...failed, text: "Hub couldn't undo that. Try again." };
  const { idea, ended: had } = conversation(entries, id);
  const name = quoted(idea.title, titleShown);
  const sent = stillTo(had).includes("drop") ? await send({ type: "drop", ideaId: id }) : undefined;
  const ended = sent ? conversation(sent.entries, id).ended : had;
  if (ended?.how === "dropped")
    return { ok: true, text: `Undone. You can still find and restore ${name} under Ideas.` };
  if (ended)
    return {
      ok: false,
      text: `Hub kept ${name}, because it ${ended.how === "moved" ? "is already in a project" : "has become a project"}.`,
    };
  if (!sent || sent.ok || sent.unsure) return { ...failed, text: undoUnsure };
  return { ...failed, text: `${name} is still there. ${sent.text}` };
}

/** A line in the bar about something that was saved, by what it is about. */
export type ToldLine = {
  id: string;
  /** It is on its way, so there is more to say about it. */
  busy?: true;
};
/**
 * The one line in the bar (B166). `passed` are those that were on their way when the owner went on
 * to something else, by their IDs, and that have yet to say what came of them. `turn` counts the
 * things there were lines about, so what is said of the same one counts once.
 */
export type TheLine<Line extends ToldLine> = {
  line?: Line;
  passed: readonly string[];
  turn: number;
};
/** The bar once the owner went on to something that has a line of its own, or closed this one. */
export const wentOn = <Line extends ToldLine>(bar: TheLine<Line>): TheLine<Line> => ({
  turn: bar.turn,
  passed: bar.line?.busy ? [...bar.passed, bar.line.id] : bar.passed,
});
/**
 * The bar once this is said. The last thing the owner did has the line, so what comes of an earlier
 * one doesn't take it back. It is `late` then, and has to be told some other way if it matters.
 */
export function toldWith<Line extends ToldLine>(
  bar: TheLine<Line>,
  line: Line,
): TheLine<Line> & { late?: Line } {
  const without = (passed: readonly string[]) => passed.filter((id) => id !== line.id);
  const same = bar.line?.busy && line.id === bar.line.id;
  if (!line.busy && !same && bar.passed.includes(line.id))
    return { ...bar, passed: without(bar.passed), late: line };
  return { line, passed: without(wentOn(bar).passed), turn: bar.turn + (same ? 0 : 1) };
}

/**
 * Whether what is pasted is taken as pictures. When there is text with them, as from a document
 * or a table, that is what the owner means. Only the names of the files themselves don't count:
 * some systems add those to a copied file, by themselves or at the end of a path or an address.
 */
export function takesFiles(text: string, names: readonly string[]) {
  if (!names.length) return false;
  const named = (line: string) => {
    const end = line.split(/[\\/]/).pop() ?? "";
    let plain = end;
    try {
      plain = decodeURIComponent(end);
    } catch {
      // It is no address, only a name with a % in it.
    }
    return names.some((name) => name === line || name === end || name === plain);
  };
  return text
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .every((line) => !line || named(line));
}

type Size = { width: number; height: number };
/** A picture the window has saved anew. `small` is what the form shows of it. */
export type Anew = Size & {
  bytes: Uint8Array<ArrayBuffer>;
  small: string;
  /** It didn't fit as it was. */
  smaller?: true;
};
/** The size at a share of itself, in whole pixels. */
const scaled = ({ width, height }: Size, by: number): Size => ({
  width: Math.max(1, Math.floor(width * by)),
  height: Math.max(1, Math.floor(height * by)),
});
/** The size with no side longer than this. */
export const within = (size: Size, side: number) =>
  scaled(size, Math.min(1, side / Math.max(size.width, size.height)));
/**
 * Makes a file of a picture that main takes, by trying: at its own size when it can be, as a PNG
 * and then as a JPEG of less quality. Otherwise smaller each time until it fits, since any phone's
 * photo has to go in. `make` gives undefined when it can't be made at all.
 */
export async function toFit<File extends { size: number }>(
  own: Size,
  make: (size: Size, type: "png" | "jpeg", quality?: number) => Promise<File | undefined>,
  { bytes, pixels, side }: { bytes: number; pixels: number; side: number } = reportLimits,
): Promise<{ file: File; size: Size; smaller: boolean } | undefined> {
  const { width, height } = own;
  let by = Math.min(1, side / Math.max(width, height), Math.sqrt(pixels / (width * height)));
  let size = scaled(own, by);
  let file = await make(size, "png");
  for (const quality of [0.9, 0.7])
    if (file && file.size > bytes) file = await make(size, "jpeg", quality);
  while (file && file.size > bytes) {
    // Told from how far it is over, so a very large one takes few tries, and never a tiny step.
    by *= Math.min(0.9, Math.sqrt(bytes / file.size));
    size = scaled(own, by);
    file = await make(size, "jpeg", 0.7);
  }
  return file && { file, size, smaller: size.width < width || size.height < height };
}

/** One in the form, by its number there. Without `anew` it is still being read. */
export type FormPicture = { n: number; anew?: Anew };
/** Why a picture isn't in the form. */
export type NotTakenWhy = "not-image" | "too-large" | "broken" | "unread" | "many" | "saving";
export class NotTaken extends Error {
  constructor(readonly why: NotTakenWhy) {
    super(why);
  }
}
/** A file that isn't in the form, by its name. */
export type LeftOut = { why: NotTakenWhy; name: string };
/** A reason, or two where it reads otherwise for several files at once. */
const notTaken: Record<NotTakenWhy, string | readonly [one: string, several: string]> = {
  "not-image": "Pictures have to be PNG, JPEG or WebP, and can't be animated.",
  "too-large": `Pictures can be up to ${mb(givenLimits.bytes)}, ${Math.floor(givenLimits.pixels / 1e6)} megapixels and ${givenLimits.side.toLocaleString("en-US")} pixels a side.`,
  broken: [
    "Hub couldn't open the file. It may be damaged.",
    "Hub couldn't open these files. They may be damaged.",
  ],
  unread: [
    "Hub couldn't read the file. Try adding it again.",
    "Hub couldn't read these files. Try adding them again.",
  ],
  many: `A bug can have up to ${reportImages} pictures.`,
  saving: "The bug was already being saved.",
};
/** Which files weren't added and why, a sentence or two for each reason. */
export const notTakenWords = (all: readonly LeftOut[]) =>
  [...new Set(all.map(({ why }) => why))]
    .map((why) => {
      const names = all.filter((one) => one.why === why).map(({ name }) => quoted(name, 40));
      const which = names.length > 3 ? `${names.length} files` : listed(names);
      const reason = notTaken[why];
      const said = typeof reason === "string" ? reason : reason[names.length === 1 ? 0 : 1];
      return `${which} ${names.length === 1 ? "wasn't" : "weren't"} added. ${said}`;
    })
    .join(" ");
/** Which pictures had to be made smaller, by their place in the form. Empty when none had to. */
export function smallerWords(pictures: readonly FormPicture[]) {
  const which = pictures.flatMap(({ anew }, at) => (anew?.smaller ? `${at + 1}` : []));
  if (!which.length) return "";
  return which.length === 1
    ? `Picture ${which[0]} was too large, so Hub made it smaller.`
    : `Pictures ${listed(which)} were too large, so Hub made them smaller.`;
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
/**
 * Something this form was saved as before, by its ID and what the owner calls it. `project` is
 * where, and an idea that belongs to none has none.
 */
export type Earlier = { id: string; name: string; project?: string };
/** Why nothing was saved, or that nobody can say. */
export type NotSaved = {
  text: string;
  /** Only the pictures stand in the way, so it can go without them. */
  without?: true;
  /** What was saved under this form's name before the owner changed it. */
  earlier?: Earlier;
};
export type SavedReport = { project: Project; id: string };
/** What is wrong with Hub's picture folder, and not with a picture. */
const folder: ReadonlySet<ReportProblem> = new Set([
  "refused",
  "inside-project",
  "unwritable",
  "late",
]);
export const saveLabel = { bug: "Report bug", idea: "Add idea" } as const;

/**
 * One form, for a bug in one project or an idea: what is typed, the pictures, and the ID it is saved under. It
 * outlives its dialog, so closing that loses nothing, and a picture goes on being read. `Given`
 * is a file as the window has it, and `saveAnew` makes the picture of it that is sent. That
 * can ask whether the picture is still wanted.
 */
export class ReportForm<Given extends { name: string }> {
  text = blank;
  pictures: readonly FormPicture[] = [];
  /** The files that weren't added, since the owner last added any. */
  left: readonly LeftOut[] = [];
  /** What became of the pictures, for who can't see them. */
  said = "";
  /** What it waits for while it saves. Until it waits for an answer nothing has been sent. */
  busy?: "pictures" | "answer";
  /** The owner changed something while it waited for a picture, so it waits for them to press again. */
  paused = false;
  /** Saved with nothing in the first field. */
  empty = false;
  failed?: NotSaved;
  /**
   * The project the owner chose for an idea, or nothing for none. It stays with the words, so
   * what they meant for no project doesn't go into the one they open the form from next (B65).
   */
  place?: string;

  /** The bug's own ID, and that of the write. */
  private id = crypto.randomUUID() as string;
  /** What was sent under that ID and nobody answered for. Any of it may be saved. */
  private readonly tried = new Set<string>();
  /** The project it was last sent to, or null for none. */
  private to: string | null = null;
  private count = 0;
  /** Files there is no room for, while one that is being read may turn out to be no use. */
  private spare: readonly Given[] = [];
  /** How many files were left out, ever. */
  private missed = 0;
  /** Goes up with each save, and when the owner stops one. */
  private run = 0;
  private readonly listeners = new Set<() => void>();
  /** Goes up with each change, for a window that watches. */
  version = 0;

  constructor(
    readonly kind: ReportKind,
    private readonly saveAnew: (given: Given, wanted: () => boolean) => Promise<Anew>,
    /** What the form before this one was saved as, though nobody heard so then. */
    readonly before?: Earlier,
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
    this.pause();
    this.changed();
  }
  add(given: readonly Given[]) {
    if (!given.length) return;
    if (!this.reading) this.left = [];
    // What is being sent no longer changes.
    if (this.busy === "answer") this.skip(given, "saving");
    else this.spare = [...this.spare, ...given];
    this.pause();
    this.fill();
    this.changed();
  }
  private get reading() {
    return this.pictures.some(({ anew }) => !anew);
  }
  private skip(given: readonly Given[], why: NotTakenWhy) {
    this.missed += given.length;
    this.left = [...this.left, ...given.map(({ name }) => ({ why, name }))];
  }
  /** Reads as many as there is room for, each by itself, so one that is stuck holds up no other. */
  private fill() {
    const room = reportImages - this.pictures.length;
    const next = this.spare.slice(0, room);
    this.spare = this.spare.slice(next.length);
    for (const one of next) {
      const n = ++this.count;
      this.pictures = [...this.pictures, { n }];
      void this.take(n, one);
    }
    if (this.reading) return;
    this.skip(this.spare, "many");
    this.spare = [];
  }
  private async take(n: number, given: Given) {
    const at = () => this.pictures.findIndex((one) => one.n === n);
    let anew: Anew | undefined;
    let why: NotTakenWhy = "broken";
    try {
      anew = await this.saveAnew(given, () => at() >= 0);
    } catch (error) {
      if (error instanceof NotTaken) why = error.why;
    }
    const place = at();
    // The owner may have removed it meanwhile.
    if (place < 0) return;
    if (anew) {
      const picture = { n, anew };
      this.pictures = this.pictures.map((one) => (one.n === n ? picture : one));
      this.said = `Picture ${place + 1} added, ${anew.width} × ${anew.height} pixels.${anew.smaller ? " It was too large, so Hub made it smaller." : ""}`;
    } else {
      this.pictures = this.pictures.filter((one) => one.n !== n);
      this.skip([given], why);
    }
    this.fill();
    this.changed();
  }
  remove(n: number) {
    const at = this.pictures.findIndex((one) => one.n === n);
    if (this.busy === "answer" || at < 0) return;
    this.pictures = this.pictures.filter((one) => one.n !== n);
    this.said = `Picture ${at + 1} removed.`;
    this.fill();
    this.changed();
  }

  /** Whether something is missing or too long, which the form says. */
  private unready(free = false) {
    this.empty = !this.text.what.trim();
    return this.empty || tooLong(this.kind, this.text, free) > 0;
  }
  private change() {
    return new Promise<void>((go) => {
      const stop = this.subscribe(() => {
        stop();
        go();
      });
    });
  }
  /**
   * Saves it, and gives the project with it, or undefined when `failed` or a field says why not.
   * A picture that is still being read is waited for, and the owner can remove that one to go on
   * without it, or `stop`. When they type or add anything they aren't done, so then it doesn't go
   * out by itself. Nor does it when the picture can't be used, so no picture is left out without
   * the owner knowing. `without` leaves them all out, as asked.
   */
  async save(p: Project, desk: ReportDesk, without = false): Promise<SavedReport | undefined> {
    if (this.busy) return undefined;
    delete this.failed;
    this.paused = false;
    if (this.unready()) {
      this.changed();
      return undefined;
    }
    const run = ++this.run;
    this.to = p.id;
    try {
      if (!without) {
        const { missed } = this;
        this.busy = "pictures";
        this.changed();
        while (this.run === run && this.missed === missed && this.reading) await this.change();
        if (this.run !== run) return undefined;
        if (this.missed > missed) {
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
      if (this.run === run) {
        delete this.busy;
        this.changed();
      }
    }
  }
  /** The owner doesn't wait for the pictures after all. Nothing was sent, and all of it stays. */
  stop() {
    this.pause();
    if (!this.paused) return;
    this.paused = false;
    this.changed();
  }
  private pause() {
    if (this.busy !== "pictures") return;
    this.run++;
    delete this.busy;
    this.paused = true;
  }
  /**
   * The project it was sent to, or null for none, while nobody can say whether it was saved, and
   * undefined otherwise. Until then it can't go anywhere else, or it could end up in both (B65).
   */
  get sentTo() {
    return this.tried.size ? this.to : undefined;
  }
  /** The form as it would be sent, to tell it from what was sent before. */
  private saying(sent: readonly FormPicture[]) {
    if (this.to === null) return JSON.stringify(freeIdea(this.text));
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
    if (there(sent.project, id)) this.already(sent.project);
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
    if (problem === "unsure") return this.unheard(this.saying(sent), await desk.read());
    if (problem === "repeated") this.already(await desk.read());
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
    this.failed = { text: unsureWords };
    return undefined;
  }
  /** It turned out to be saved as it was before the owner changed it. What is here now would be another one. */
  private already(now: Project | undefined) {
    this.savedBefore(now && there(now, this.id) ? nameOf(now, this.id) : undefined);
  }
  private earlier(name: string): Earlier {
    return { id: this.id, name, ...(this.to === null ? {} : { project: this.to }) };
  }
  private savedBefore(name: string | undefined) {
    this.failed = {
      text: `This was already saved${name ? ` as ${name}` : ""}, without your latest changes. If you press ${saveLabel[this.kind]} now, you'll add a second one.`,
      ...(name ? { earlier: this.earlier(name) } : {}),
    };
    this.renew();
  }
  /** What the form holds was saved as this after all, though nobody heard so then. */
  savedAfterAll(p: Project): Earlier | undefined {
    const { id } = this;
    const same = this.tried.size === 1 && this.tried.has(this.saying(this.pictures));
    return same && there(p, id) ? this.earlier(nameOf(p, id)) : undefined;
  }

  /** Saves an idea that belongs to no project yet. `keep` sends it under the form's own ID. */
  async saveFree(
    keep: (idea: Idea, id: string) => Promise<Planned>,
  ): Promise<{ id: string; title: string } | undefined> {
    if (this.busy) return undefined;
    delete this.failed;
    if (this.unready(true)) {
      this.changed();
      return undefined;
    }
    this.busy = "answer";
    this.to = null;
    this.changed();
    const { id } = this;
    const idea = freeIdea(this.text);
    try {
      const sent = await keep(idea, id);
      if (sent.ok) return { id, title: idea.title };
      const { was } = sent;
      if (was?.action.type === "idea") this.savedBefore(quoted(was.action.title, titleShown));
      else this.failed = { text: sent.text };
      if (sent.unsure) this.tried.add(this.saying([]));
      return undefined;
    } finally {
      delete this.busy;
      this.changed();
    }
  }
  /** The same as `savedAfterAll` for one that belongs to no project. */
  keptAfterAll(entries: readonly PlanningEntry[]): Earlier | undefined {
    const same = this.tried.size === 1 && this.tried.has(this.saying([]));
    const { action } = entries.find((e) => e.requestId === this.id) ?? {};
    return same && action?.type === "idea"
      ? this.earlier(quoted(action.title, titleShown))
      : undefined;
  }
}

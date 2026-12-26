import type { Project } from "../contracts";
import { drawsNothing } from "../contracts/requests";
import { cleaned } from "./answers";
import { needName } from "./checks";
import { type Area, otherArea } from "./focus";
import { listed } from "./requests";
import { requirementRows } from "./requirementPage";
import { type RequirementView, requirements } from "./requirements";
import { facts } from "./rollup";
import { localDay } from "./work";

/**
 * Release notes (B68): a draft of what the owner has checked since a day, for them to
 * edit and copy. Days are the owner's own, as YYYY-MM-DD. Pure: nothing here writes.
 */

/** One the owner checked in the range that isn't verified any more, and what became of it. */
export type LeftOut = {
  /** Its key, or its title in quotation marks in a project without keys. */
  name: string;
  why: "failed" | "changed" | "reopened" | "deferred" | "dropped";
};
export type ReleaseNotes = {
  /** The draft, in Markdown. Empty when nothing is in it. */
  text: string;
  /** How many requirements are in the draft. */
  count: number;
  /** How many technical ones are in the range, asked for or not. */
  technical: number;
  leftOut: LeftOut[];
  /**
   * By name, beside those left out: user requirements whose work is done but which the owner
   * hasn't checked, and any they checked before the start day whose work was reopened and is
   * done again.
   */
  unchecked: string[];
  /** Those in the draft that were checked before the start day too, named as above. */
  before: string[];
  /** The day the first requirement was written, when that is after the start day. */
  firstWritten?: string;
  /** Whether the owner checked anything in the range, whatever came of it. */
  checked: boolean;
  /** The day of the last check that still counts. From then on the range has something in it. */
  lastChecked?: string;
};

/**
 * These mark up what is between two of them, so one alone is only itself. `*` and `~` do nothing
 * between spaces, and `_` nothing within a word.
 */
const paired = /`|(?<=[^ ])[*~]|[*~](?=[^ ])|(?<![\p{L}\p{N}]_*)_|_(?!_*[\p{L}\p{N}])/gu;
/**
 * These are read wherever they stand: a backslash before a mark, a tag, `&amp;`, a link, an
 * address, which a site would turn into a link by itself, and `#` at the end of a heading.
 */
const anywhere =
  /\\(?=[!-/:-@[-`{-~])|<(?=[a-z/!?].*>)|&(?=#?\w+;)|\[(?=.*\]\()|(?<=[\w.+-])@(?=[^\s@]+\.)|(?<=https?|ftp):(?=\/\/)|(?<=www)\.(?=[^ ])|(?<=\s)#(?=#*$)/gis;
/** These begin a list, a line across, a heading, a quote, HTML, a box to tick or the address for a link. */
const first =
  /^(?:[-+*](?=[\s[]|$)|-(?=[-\s]*$)|#(?=#*(?:\s|$))|>|<(?=[a-z/!?])|\[(?=[\sx]\]|[^\]]*\]:))|(?<=^\d+)[.)](?=\s|$)/i;
/** A title with a backslash before what Markdown would read in it, and nowhere else: the owner edits this. */
export function markdownText(title: string) {
  const marks: string[] = title.match(paired) ?? [];
  const alone = (mark: string) => marks.indexOf(mark) === marks.lastIndexOf(mark);
  return title
    .replace(anywhere, "\\$&")
    .replace(paired, (mark) => (alone(mark) ? mark : `\\${mark}`))
    .replace(first, "\\$&");
}
/** An area's title may hold line breaks and characters that don't show, or nothing else. */
function heading(title: string) {
  const text = cleaned(title).replace(/\s+/g, " ").trim();
  return `## ${drawsNothing(text) ? "Other" : markdownText(text)}`;
}

const dayOf = (at: string | number) => localDay(new Date(at));
/** Its key, or its title set apart, so one written from right to left never turns the words around it. */
function nameOf(p: Project, view: RequirementView) {
  const name = needName(p, view);
  return name.startsWith("\u201c") ? `\u2068${name}\u2069` : name;
}
/** The checks each requirement passed, oldest first. */
function passes(p: Project) {
  const out = new Map<string, { day: string; revision: number }[]>();
  for (const { work: w, actor, at, revision } of p.history) {
    if (w?.type !== "requirement" || w.act !== "verify" || actor !== "Owner") continue;
    const { id } = w.requirement;
    const had = out.get(id) ?? [];
    had.push({ day: dayOf(at), revision });
    out.set(id, had);
  }
  return out;
}
/** What became of one that passed at this revision and isn't verified now. */
function became(view: RequirementView, passed: number): LeftOut["why"] {
  const { state } = view.record;
  if (state === "deferred" || state === "dropped") return state;
  if (view.checked) return "reopened";
  return view.wording > passed ? "changed" : "failed";
}
const technicalLast = (a: RequirementView, b: RequirementView) =>
  Number(a.record.for === "technical") - Number(b.record.for === "technical") ||
  a.number - b.number;

/**
 * The draft of what is verified now and was last checked on or after `since`, by epic as
 * in Details. Technical requirements are in it only when asked for.
 */
export function releaseNotes(
  p: Project,
  areas: Area[],
  since: string,
  technical: boolean,
): ReleaseNotes {
  const wanted = (view: RequirementView) => technical || view.record.for === "user";
  const { verified, items } = facts(p);
  /** Whether its work was reopened after a check and is all done again. */
  const doneAgain = ({ reopened, work }: RequirementView) =>
    reopened.length > 0 && work.length > 0 && work.every((id) => items.get(id)?.stage === "Done");
  const range = verified.filter(({ at }) => dayOf(at) >= since).map(({ view }) => view);
  const chosen = new Set(range.filter(wanted).map((view) => view.record.id));
  const groups = requirementRows(p, areas).flatMap(({ id, title, open, folded }) => {
    const views = [...open, ...folded].map((chip) => chip.view);
    const lines = views
      .filter((view) => chosen.has(view.record.id))
      .sort(technicalLast)
      .map((view) => `- ${markdownText(view.record.title)}`);
    // Whoever reads the notes knows no epics.
    return lines.length ? [{ id, title: id === otherArea ? "Other" : title, lines }] : [];
  });
  const headed = groups.some(({ id }) => id !== otherArea);

  const checks = passes(p);
  const leftOut: LeftOut[] = [];
  const before: string[] = [];
  const unchecked: string[] = [];
  for (const view of requirements(p).values()) {
    const { id, state } = view.record;
    const passed = checks.get(id) ?? [];
    const last = passed.at(-1);
    if (chosen.has(id)) {
      if (passed.some(({ day }) => day < since)) before.push(nameOf(p, view));
    } else if (last && last.day >= since && wanted(view))
      leftOut.push({ name: nameOf(p, view), why: became(view, last.revision) });
    else if (state === "accepted" && (view.unchecked || (wanted(view) && doneAgain(view))))
      unchecked.push(nameOf(p, view));
  }

  const first = p.history.find(({ work }) => work?.type === "requirement");
  const written = first && dayOf(first.at);
  const [newest] = verified;
  return {
    text: groups
      .map(({ title, lines }) => [...(headed ? [heading(title), ""] : []), ...lines].join("\n"))
      .join("\n\n"),
    count: chosen.size,
    technical: range.filter((view) => view.record.for === "technical").length,
    leftOut,
    unchecked,
    before,
    checked: p.history.some(
      ({ work: w, actor, at }) =>
        w?.type === "requirement" && w.check && actor === "Owner" && dayOf(at) >= since,
    ),
    ...(written && written > since ? { firstWritten: written } : {}),
    ...(newest ? { lastChecked: dayOf(newest.at) } : {}),
  };
}

/** What the owner typed, and the draft they began it from. */
export type Typed = { text: string; from: string };
/**
 * Text that says what the draft does is nobody's own, and follows the draft again. An emptied box
 * stays theirs without a draft, or it would go from under their hands.
 */
export const typedOver = (draft: string, text: string, had?: Typed): Typed | undefined =>
  draft && text === draft ? undefined : { text, from: had?.from ?? draft };

type Day = (day: string) => string;
const counted = (n: number) => `${n} ${n === 1 ? "requirement" : "requirements"}`;
/** What the page says of the range, above the text or in its place. */
export function rangeWords(notes: ReleaseNotes, since: string, day: Day, mine?: Typed): string {
  const { count, technical, checked, lastChecked } = notes;
  const from = `you've checked since ${day(since)}`;
  const blank = !mine?.text.trim();
  const old = mine && mine.from !== notes.text;
  const one = technical === 1;
  const last = lastChecked && `The last check that still counts was on ${day(lastChecked)}.`;
  const says = count
    ? old || (mine && blank)
      ? [`A new draft would have ${counted(count)} ${from}.`]
      : [`This draft was made from ${counted(count)} ${from}.`]
    : technical
      ? [
          `The only ${one ? "requirement" : "requirements"} you've checked and found met since ${day(since)} ${one ? "is" : "are"} technical.`,
          `Select the checkbox above for a draft of ${one ? "it" : "them"}.`,
        ]
      : checked
        ? [`Nothing ${from} counts as met now.`, last]
        : [
            `You haven't checked any requirements since ${day(since)}.`,
            last ?? "You'll see a requirement here once you've checked that it's met.",
          ];
  return [...says, old && !blank && "Your text is still from an earlier draft."]
    .filter(Boolean)
    .join(" ");
}
/** The button that puts a new draft in place of what the owner typed, while there is another one. */
export function replaceWords(notes: ReleaseNotes, mine?: Typed): string | undefined {
  if (!mine || !notes.count) return undefined;
  if (!mine.text.trim()) return "Fill in the draft";
  return mine.from === notes.text ? undefined : "Replace my text with a new draft";
}

/** Named at most, before a number says how many more. */
const namedMost = 5;
function named(names: string[]) {
  const more = names.length - namedMost;
  return listed(more > 0 ? [...names.slice(0, namedMost), `${more} more`] : names);
}
/**
 * What isn't in the draft and why, and what the last notes may have had already. Once the text
 * is the owner's own, these say what a new draft would do: theirs may have anything in it.
 */
export function besideWords(notes: ReleaseNotes, since: string, day: Day, mine?: Typed): string[] {
  const { leftOut, unchecked, before, firstWritten } = notes;
  const line = (names: string[], one: string, several: string) =>
    names.length ? [names.length === 1 ? one : several] : [];
  const left = named(leftOut.map(({ name }) => name));
  const open = named(unchecked);
  const had = mine?.text.trim() && mine.from !== notes.text;
  const still = (them: string) => (had ? ` Your text may still have ${them}.` : "");
  const again = `also checked before ${day(since)}, so your last notes may have`;
  return [
    ...line(
      leftOut.map(({ name }) => name),
      mine
        ? `${left} doesn't count as met any more, so a new draft would leave it out.${still("it")}`
        : `${left} is left out, because it doesn't count as met any more.`,
      mine
        ? `${left} don't count as met any more, so a new draft would leave them out.${still("them")}`
        : `${left} are left out, because they don't count as met any more.`,
    ),
    ...line(
      unchecked,
      `Everything for ${open} is built, but you haven't checked it as it is now, so ${mine ? "a new draft would leave it out" : "it's left out"}.`,
      `Everything for ${open} is built, but you haven't checked them as they are now, so ${mine ? "a new draft would leave them out" : "they're left out"}.`,
    ),
    ...line(before, `${named(before)} was ${again} it.`, `${named(before)} were ${again} them.`),
    ...(firstWritten && notes.count
      ? [
          `The first requirement in this project was written on ${day(firstWritten)}. What was finished before that is only in a draft if it has a requirement.`,
        ]
      : []),
  ];
}

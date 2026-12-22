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
  /** User requirements whose work is done but which the owner hasn't checked, by name, beside those left out. */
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
 * A title with a backslash before whatever Markdown would read in it. The ones after `www`
 * and before `//` keep an address from becoming a link, where the others would show.
 */
export function markdownText(title: string) {
  return title.replace(/[\\`*_[\]<>&~#|@]|:(?=\/\/)|(?<=www)\.|^[-+=]|(?<=^\d+)[.)]/gi, "\\$&");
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
 * The draft of what is verified now and was last checked on or after `since`, by area as on
 * the map. Technical requirements are in it only when asked for.
 */
export function releaseNotes(
  p: Project,
  areas: Area[],
  since: string,
  technical: boolean,
): ReleaseNotes {
  const wanted = (view: RequirementView) => technical || view.record.for === "user";
  const { verified } = facts(p);
  const range = verified.filter(({ at }) => dayOf(at) >= since).map(({ view }) => view);
  const chosen = new Set(range.filter(wanted).map((view) => view.record.id));
  const groups = requirementRows(p, areas).flatMap(({ id, title, open, folded }) => {
    const views = [...open, ...folded].map((chip) => chip.view);
    const lines = views
      .filter((view) => chosen.has(view.record.id))
      .sort(technicalLast)
      .map((view) => `- ${markdownText(view.record.title)}`);
    return lines.length ? [{ id, title, lines }] : [];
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
    else if (view.unchecked && state === "accepted") unchecked.push(nameOf(p, view));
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
          `The only verified ${one ? "requirement" : "requirements"} ${from} ${one ? "is" : "are"} technical.`,
          `Tick the box above for a draft of ${one ? "it" : "them"}.`,
        ]
      : checked
        ? [`Nothing ${from} counts as verified now.`, last]
        : [
            `You haven't checked any requirements since ${day(since)}.`,
            last ?? "A requirement comes in here once you've checked that it's met.",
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
/** What isn't in the draft and why, and what the last notes may have had already. */
export function besideWords(notes: ReleaseNotes, since: string, day: Day): string[] {
  const { leftOut, unchecked, before, firstWritten } = notes;
  const line = (names: string[], one: string, several: string) =>
    names.length ? [names.length === 1 ? one : several] : [];
  const left = named(leftOut.map(({ name }) => name));
  const open = named(unchecked);
  const again = `also checked before ${day(since)}, so your last notes may have`;
  return [
    ...line(
      leftOut.map(({ name }) => name),
      `${left} is left out, because it no longer counts as verified.`,
      `${left} are left out, because they no longer count as verified.`,
    ),
    ...line(
      unchecked,
      `All the work on ${open} is done, but you haven't checked it as it is now, so it's left out.`,
      `All the work on ${open} is done, but you haven't checked them as they are now, so they're left out.`,
    ),
    ...line(before, `${named(before)} was ${again} it.`, `${named(before)} were ${again} them.`),
    ...(firstWritten && notes.count
      ? [
          `The first requirement in this project was written on ${day(firstWritten)}. What was finished before that is only in the draft if it has a requirement.`,
        ]
      : []),
  ];
}

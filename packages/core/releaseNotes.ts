import type { Project } from "../contracts";
import { drawsNothing } from "../contracts/requests";
import { cleaned } from "./answers";
import { needName } from "./checks";
import { type Area, otherArea } from "./focus";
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
  /** User requirements whose work is done but which the owner hasn't checked, beside those left out. */
  unchecked: number;
  /** Those in the draft that were checked before the start day too, named as above. */
  before: string[];
  /** The day the first requirement was written, when that is after the start day. */
  firstWritten?: string;
  /** The last day with a check that still counts, so a draft from that day has something in it. */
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
  let unchecked = 0;
  for (const view of requirements(p).values()) {
    const { id, state } = view.record;
    const passed = checks.get(id) ?? [];
    const last = passed.at(-1);
    if (chosen.has(id)) {
      if (passed.some(({ day }) => day < since)) before.push(needName(p, view));
    } else if (last && last.day >= since && wanted(view))
      leftOut.push({ name: needName(p, view), why: became(view, last.revision) });
    else if (view.unchecked && state === "accepted") unchecked++;
  }

  const first = p.history.find(({ work }) => work?.type === "requirement");
  const written = first && dayOf(first.at);
  const newest = verified.find(({ view }) => wanted(view));
  return {
    text: groups
      .map(({ title, lines }) => [...(headed ? [heading(title), ""] : []), ...lines].join("\n"))
      .join("\n\n"),
    count: chosen.size,
    technical: range.filter((view) => view.record.for === "technical").length,
    leftOut,
    unchecked,
    before,
    ...(written && written > since ? { firstWritten: written } : {}),
    ...(newest ? { lastChecked: dayOf(newest.at) } : {}),
  };
}

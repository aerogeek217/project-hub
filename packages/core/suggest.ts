import {
  type AISettings,
  type AIState,
  initialAI,
  type Provider,
  type SuggestedDetails,
} from "../contracts/discovery";
import { dayOf } from "./dates";
import { clip } from "./index";

/*
 * What an AI model suggests for what the owner types: a title, or a project's details (B146). Main
 * asks the model, and the window only offers the button when main could.
 */

/**
 * Who is asked, or undefined when nobody can be. It takes a saved key. For a title the owner agreed
 * once to what the button sends, so Hub never reads the clipboard for it.
 */
export function askedFor(
  { settings, stored }: Pick<AIState, "settings" | "stored">,
  what: "titles" | "details",
) {
  if (!settings.enabled || !settings[what]) return undefined;
  const other: Provider = settings.preferred === "Claude" ? "OpenAI" : "Claude";
  return [settings.preferred, other].find((one) => stored[one]);
}

/**
 * The models Hub started with before, and until when their providers have them, as far as they said on
 * 29 December 2026 (PH-105). `ends` is a day that is fixed. The other is the first it could be.
 */
const old: Record<Provider, { model: string; ends?: string; keeps?: string }> = {
  OpenAI: { model: "gpt-4.1-mini", ends: "2027-01-14" },
  Claude: { model: "claude-sonnet-4-6", keeps: "2027-02-17" },
};
/**
 * What to say of saved settings with one of them, and what Hub starts with now. It only says so:
 * the settings change when the owner takes the new one.
 */
export function oldModel(
  provider: Provider,
  { model }: AISettings[Provider],
  now: number = Date.now(),
) {
  const was = old[provider];
  if (model !== was.model) return undefined;
  const day = (of: string) => dayOf(`${of}T12:00`, { now });
  const over = was.ends && now >= new Date(`${was.ends}T00:00`).getTime();
  return {
    says: was.ends
      ? over
        ? `OpenAI turned ${model} off on ${day(was.ends)}, so Hub gets no suggestions from it.`
        : `OpenAI turns ${model} off on ${day(was.ends)}. After that, Hub gets no suggestions from it.`
      : `Anthropic has promised to keep ${model} only until ${day(was.keeps ?? "")}.`,
    now: initialAI()[provider],
  };
}

/** One line, with nothing in it that doesn't show. */
const plain = (said: string) => said.replace(/[\p{C}\p{Z}]+/gu, " ").trim();
/** A model's title as one plain line, without the quotes and the full stop models like to add. */
export function tidyTitle(said: string) {
  const line = plain(said)
    .replace(/^(["'“‘«]+)(.*?)(["'”’»]+)$/u, "$2")
    .replace(/(?<!\.)\.$/, "")
    .trim();
  return clip(line, 160).trim();
}

const least = (name: string) => plain(name).toLowerCase();
/**
 * The labels a model suggests, by the names the owner already uses where they are the same. What
 * couldn't be a label is left out, since the rest can still help.
 */
function tidyLabels(said: readonly string[], known: readonly string[], most: number) {
  const names = new Map(known.map((name) => [least(name), name]));
  const all = said.flatMap((one) => {
    const name = names.get(least(one)) ?? plain(one).replace(/^#/, "");
    return name && name.length <= 40 && !name.includes(",") ? [name] : [];
  });
  return all
    .filter((name, i) => all.findIndex((one) => least(one) === least(name)) === i)
    .slice(0, most);
}
/** A model's details as plain text, with the owner's own labels first. */
export function tidyDetails(
  said: SuggestedDetails,
  known: { categories: readonly string[]; tags: readonly string[] },
): SuggestedDetails {
  return {
    brief: clip(plain(said.brief), 1200).trim(),
    nextAction: clip(plain(said.nextAction), 300).trim(),
    categories: tidyLabels(said.categories, known.categories, 3),
    tags: tidyLabels(said.tags, known.tags, 5),
  };
}

/** What a model is told of a project. */
export type AboutProject = {
  title: string;
  whatItsFor: string;
  nextAction: string;
  categories: string[];
  tags: string[];
  readme: string;
};
/**
 * As much of it as fits into `most` bytes. The readme goes first, then the labels, whose names the
 * model can do without. What the owner typed themselves stays the longest.
 */
export function fitted(about: AboutProject, most: number): AboutProject {
  const size = (one: AboutProject) => new TextEncoder().encode(JSON.stringify(one)).length;
  const now = { ...about };
  while (size(now) > most) {
    if (now.readme.length > 400) now.readme = clip(now.readme, Math.floor(now.readme.length * 0.9));
    else if (now.tags.length) now.tags = now.tags.slice(0, -1);
    else if (now.categories.length) now.categories = now.categories.slice(0, -1);
    else if (now.readme) now.readme = "";
    else {
      now.whatItsFor = clip(now.whatItsFor, Math.floor(now.whatItsFor.length * 0.8));
      now.nextAction = clip(now.nextAction, Math.floor(now.nextAction.length * 0.8));
    }
  }
  return now;
}

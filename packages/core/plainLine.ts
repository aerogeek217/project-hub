import { unseen } from "../contracts/requests";
import { clip } from "./index";

// Text that somebody else wrote, made fit for one line of Hub's own words (B67).

/** How many marks stay on one character. */
const marksMost = 4;
const hidden = new RegExp(unseen.source, "gu");
const piled = new RegExp(`(\\p{M}{${marksMost}})\\p{M}+`, "gu");
/**
 * Someone else's text as one plain line, at most `max` characters: nothing
 * hidden in it, few marks on any one character, and none at the start, where
 * it would land on what stands before the text.
 */
export function plainLine(text: string, max: number) {
  const line = text
    .replace(/\s/gu, " ")
    .replace(hidden, "")
    .replace(/ {2,}/g, " ")
    .replace(piled, "$1")
    .replace(/^[\p{M} ]+/u, "")
    .trimEnd();
  return line.length > max ? `${clip(line, max - 1)}…` : line;
}

/** Every mark that opens or closes a quotation, and those that look like one. */
const marks =
  /[\p{Quotation_Mark}`\u00b4\u02b9-\u02bf\u02c8\u02ca\u02cb\u02dd\u02ee\u02f4-\u02f6\u05f3\u05f4\u2032-\u2037\u2057\u275b-\u2760\u276e\u276f\u3003\u{1f676}-\u{1f678}]+/gu;
/**
 * Someone else's name inside “ ” of Hub's: one short line with no quotation mark
 * in it, so it can't end early and pass for Hub's words.
 */
export const quotable = (name: string, max: number) =>
  plainLine(name, max).replace(marks, "'") || "No name";
/** A project's title as a native prompt says it: an agent can write one. Titles have 160 characters at most. */
export const titled = (title: string) => `“${quotable(title, 160)}”`;

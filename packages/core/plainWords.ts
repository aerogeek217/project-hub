/*
 * An agent's text on a question or a review is plain text, so that it can't pass for Hub's words
 * (UX_SPEC, How Hub talks). Agents write Markdown all the same, and its stars and dashes only get in
 * the way there (PH-147). This takes the marks out and leaves every word.
 */

type Change = { from: number; to: number; with: string };
/** What opens or ends a block of code. A backtick further on in the line makes it a line with code in it. */
const fence = /^\s{0,3}(`{3,}(?!.*`)|~{3,})[ \t]*(.*)$/;
/** What the code is written in, such as "ts" or "c++". Anything longer was meant to be read. */
const language = /^[\w.+#-]*$/;
const heading = /^\s{0,3}#{1,6}\s+(?=\S)/;
/** A line of marks alone, such as "- - -", is a rule across the page and no list. */
const bullet = /^(\s*)[-*+]\s+(?=\S)(?![-*_\s]+$)/;
/** The line below the names of a table's columns. */
const ruled = /^(?=[\s|:-]*$)[^-]*-{3,}:?\s*\|/;
const row = /^\s*\|\s?(.*?)\s?\|\s*$/;
const code = /(?<!`)(`+)(?!`)([^\n]*?[^`\n])\1(?!`)/g;
/** It begins and ends at a word, so a pattern such as `**` + `/*.ts` or a sum with stars stays. */
const start = "(?<![\\p{L}\\p{N}*/\\\\])";
const strong = new RegExp(
  `${start}\\*\\*(?=[\\p{L}\\p{N}"“‘'(#$€])[^*\\n]*[^\\s*]\\*\\*(?![\\p{L}\\p{N}*])`,
  "gu",
);
const slanted = new RegExp(
  `${start}\\*(?=[\\p{L}\\p{N}"“‘'(])[^*\\n]*[^\\s*]\\*(?![\\p{L}\\p{N}*])`,
  "gu",
);
const link = /(?<!!)\[([^[\]\n]+)\]\(([^()\s]+)\)/g;

/** One line without the marks inside it. What stands in code marks is left as it is. */
function inLine(line: string): string {
  // The same line twice: with what is in code as it's written, and with letters in its place.
  let [said, seen, at] = ["", "", 0];
  for (const one of line.matchAll(code)) {
    const before = line.slice(at, one.index);
    const inside = (one[2] ?? "").trim();
    said += before + inside;
    seen += before + "x".repeat(inside.length);
    at = one.index + one[0].length;
  }
  said += line.slice(at);
  seen += line.slice(at);
  const all: Change[] = [];
  const out = (from: number, length: number, text = "") =>
    all.push({ from, to: from + length, with: text });
  for (const [marks, length] of [
    [strong, 2],
    [slanted, 1],
  ] as const)
    for (const { index, 0: whole } of seen.matchAll(marks)) {
      out(index, length);
      out(index + whole.length - length, length);
    }
  for (const { index, 0: whole, 1: words = "", 2: to = "" } of seen.matchAll(link)) {
    out(index, 1);
    // Where it leads stays in sight, unless the words are that address.
    if (words === to) out(index + 1 + words.length, whole.length - 1 - words.length);
    else out(index + 1 + words.length, 2, " (");
  }
  for (const one of all.sort((a, b) => b.from - a.from))
    said = said.slice(0, one.from) + one.with + said.slice(one.to);
  return said;
}

/** The text without Markdown's marks. Every word of it stays, and so do its lines. */
export function plainWords(text: string): string {
  if (!/[`*#[|~]|^\s*[-+]\s/m.test(text)) return text;
  const kept: string[] = [];
  const lines = text.split("\n");
  /** What ends the block of code that the line is in. */
  let ends: string | undefined;
  /** Where each mark stands alone for the last time. */
  const last = new Map(lines.map((line, i) => [line.trim(), i]));
  for (const [i, line] of lines.entries()) {
    const [, mark, after = ""] = fence.exec(line) ?? [];
    if (ends !== undefined) {
      if (mark?.startsWith(ends) && line.trim() === mark) ends = undefined;
      else kept.push(line);
      continue;
    }
    // One that never ends isn't a block, but marks that somebody wrote.
    if (mark && (last.get(mark) ?? 0) > i) {
      ends = mark;
      if (!language.test(after.trim())) kept.push(after);
      continue;
    }
    if (ruled.test(line) && line.includes("|")) continue;
    const plain = line.replace(heading, "").replace(bullet, "$1\u2022 ").replace(row, "$1");
    kept.push(inLine(plain));
  }
  return kept.join("\n");
}
/** What someone said, as it shows. The owner's own words stay the way they typed them. */
export const asSaid = (by: { kind: string }, text: string) =>
  by.kind === "Owner" ? text : plainWords(text);

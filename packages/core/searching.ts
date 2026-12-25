import { unseen } from "../contracts/requests";
import { clip } from "./index";

/*
 * Finding things by a few words (B162, ADR 0084): how a word matches, what comes first, which line
 * is shown and how much a reply holds. It searches what it is given. What an agent may read is for
 * grantReads.ts to say. Pure, and nothing an agent sends is ever a pattern.
 */

/** One text of a thing. `ref` says what it is, and how to read all of it. */
export type Passage = { text: string; at: string; ref: object };
/** Something to find, with each text of it that the reader may read. */
export type Findable = {
  /** What it goes by, such as PS-12. One of these typed exactly finds it before anything else. */
  names: readonly string[];
  title: Omit<Passage, "ref">;
  passages: readonly Passage[];
  /** What a result says of it, worked out only for those that are shown. */
  row: () => object;
};

/** Accents, and the vowel signs that Hebrew and Arabic are mostly written without. */
const accents =
  /[\u0300-\u036f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u064b-\u065f\u0670]/g;
/** Letters that Unicode doesn't take apart, as they are typed without them. */
const spelled: Record<string, string> = {
  ...{ ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i", ς: "σ" },
};
const spelling = /[ßæœøłđðþıς]/g;
const lineEnd = /\r\n?|[\n\v\f\u0085\u2028\u2029]/;
const hidden = new RegExp(unseen.source, "gu");
/** A control character stands between words. What only hides in one is left out of it. */
const cleaned = (text: string) => text.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ").replace(hidden, "");
const plain = (text: string) =>
  cleaned(text)
    .normalize("NFKD")
    .toLowerCase()
    .replace(accents, "")
    .replace(spelling, (one) => spelled[one] ?? one)
    .normalize("NFC");
/** What single characters come to, such as é or a dash, since the same few are in most texts. */
const singles = new Map<string, string>();
function folded(part: string) {
  if (part.length > 1) return plain(part);
  const known = singles.get(part) ?? plain(part);
  singles.set(part, known);
  return known;
}
/**
 * Text as it is compared: without case, accents, wide forms or anything that can't be seen. Most of
 * what is written is ASCII, and only what isn't takes time.
 */
export const fold = (text: string) => text.toLowerCase().replace(/[\u0080-\uffff]+/g, folded);

const letter = /[\p{L}\p{N}\p{M}]/u;
/** Writing that puts no space between words, so a word can begin anywhere in it. */
const unspaced =
  /[\p{scx=Hani}\p{scx=Hira}\p{scx=Kana}\p{scx=Bopo}\p{scx=Thai}\p{scx=Laoo}\p{scx=Khmr}\p{scx=Mymr}\p{scx=Tibt}]/u;
/** A key, an ID, or a number with points in it, which mean nothing in parts. */
const units =
  /(?<![\p{L}\p{N}\p{M}-])(?:[a-z][a-z0-9]{1,5}-r?[1-9][0-9]{0,8}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|\p{N}+(?:\.\p{N}+)+)(?![\p{L}\p{N}\p{M}])/gu;
const runs = /[\p{L}\p{N}\p{M}]+(?:['\u2019][\p{L}\p{N}\p{M}]+)*/gu;
/** English words that say nothing of what is looked for. Alone they are searched like any other. */
const little = new Set(
  "a about after all also an and any are as at be because been before but by can do does for from had has have how i if in into is it its no not of off on only or should so some than that the their them then there these they this those to too was we were what when where which while who why will with would you".split(
    " ",
  ),
);

export type Word = {
  text: string;
  /** It counts wherever it stands, for writing without spaces. */
  anywhere?: true;
  /** It has to end there too: PS-12 isn't PS-120. */
  whole?: true;
};
/**
 * An English word without the ending that somebody else may have written in another way, so that
 * "crashes" finds a crash and "stopped" what stops. It only gets shorter, so it finds no less.
 */
function rooted(word: string) {
  if (!/^[a-z]{4,}$/.test(word)) return word;
  const [, verb = ""] = /^(.*[aeiouy].*[^e])(?:ing|ed)$/.exec(word) ?? [];
  if (verb.length > 3) return verb.replace(/([bdgmnprt])\1$|(?<=...l)l$/, "$1");
  // Of three letters "ask" is whole, and "sav" has lost its e.
  if (/[^aeiou]{2}$/.test(verb) && verb.length > 2) return verb;
  if (verb.length > 2 && word.endsWith("d")) return word.slice(0, -1);
  return word
    .replace(/(?<=ch|sh|ss|x|zz)es$/, "")
    .replace(/(?<=...[^aeiou])(?:ies|y)$/, "")
    .replace(/(?<=..[^sui])s$/, "");
}
/** The words in writing without spaces. Hiragana alone is mostly grammar, so it only counts alone. */
function apart(run: string): Word[] {
  const parts =
    typeof Intl === "object" && "Segmenter" in Intl
      ? [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(run)].map(
          ({ segment }) => segment,
        )
      : [run];
  const telling = parts.filter((one) => !/^\p{scx=Hira}+$/u.test(one));
  return (telling.length ? telling : parts).map((text) => ({ text, anywhere: true }));
}
/** The words of what was typed, each once. `names` has every name there is to find. */
export function wordsOf(typed: string, names: ReadonlySet<string> = new Set()): Word[] {
  const found: Word[] = [];
  const whole = (text: string) => {
    found.push({ text, whole: true });
    return " ";
  };
  // An own ID can have points in it, so names are looked for before anything is taken apart.
  const text = fold(typed)
    .split(/\s+/)
    .map((one) => {
      const name = one.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
      return names.has(name) && !/^\p{L}+$/u.test(name) ? whole(name) : one;
    })
    .join(" ")
    .replace(units, whole);
  for (const [run] of text.matchAll(runs)) {
    // What an apostrophe leaves of don't or l'eau is no word.
    const pieces = run.split(/['\u2019]/);
    const long = pieces.filter((one) => one.length > 2);
    for (const piece of long.length ? long : pieces.slice(0, 1))
      for (const part of piece.split(new RegExp(`(${unspaced.source}+)`, "u")))
        if (part) found.push(...(unspaced.test(part) ? apart(part) : [{ text: part }]));
  }
  const telling = found.filter((word) => !little.has(word.text));
  const words = (telling.length ? telling : found).map((word) =>
    word.whole || names.has(word.text) ? word : { ...word, text: rooted(word.text) },
  );
  return [...new Map(words.map((word) => [word.text, word])).values()];
}

/** Whether what stands before this place could be of the same word as what begins there. */
function goesOn(text: string, at: number) {
  if (at <= 0) return false;
  const code = text.charCodeAt(at - 1);
  if (code < 128) return (code > 96 && code < 123) || (code > 47 && code < 58);
  const low = code >= 0xdc00 && code < 0xe000 && at > 1;
  const last = low ? text.slice(at - 2, at) : text.charAt(at - 1);
  return letter.test(last) && !unspaced.test(last);
}
const goesOnAfter = (text: string, at: number) =>
  at < text.length && letter.test(String.fromCodePoint(text.codePointAt(at) ?? 32));
/** Where a word is first in folded text from a place on, or -1. */
function find(text: string, word: Word, from = 0) {
  for (let i = text.indexOf(word.text, from); i !== -1; i = text.indexOf(word.text, i + 1)) {
    if (word.anywhere) return i;
    if (!goesOn(text, i) && !(word.whole && goesOnAfter(text, i + word.text.length))) return i;
  }
  return -1;
}
/** Which of the words are in a text, by their places in the list. */
function has(text: string, words: readonly Word[]) {
  const plainly = fold(text);
  const found: number[] = [];
  for (let i = 0; i < words.length; i++) if (find(plainly, words[i] as Word) !== -1) found.push(i);
  return found;
}

/** So long is the line in a result, and so much of it comes before the word it was cut at. */
const [lineMost, lead] = [200, 50];
/** So much of a title is in a result. */
const titleMost = 120;
/** The marks of a heading, a list or a quote, which say nothing by themselves. */
const marks = /^\s*(?:(?:#{1,6}|[-*>|])\s+)+/;
/** Text on one line, with nothing in it that can't be seen. */
export const inOneLine = (text: string) => cleaned(text).replace(/\s+/g, " ").trim();
/** The start of a text on one line. */
export function shortened(text: string, most = titleMost) {
  const line = inOneLine(text);
  return line.length > most ? `${clip(line, most - 1).trimEnd()}…` : line;
}
type Weigh = (found: readonly number[]) => number;
/** What of a line to show: the part with the most of what was looked for, cut between words. */
function cut(line: string, words: readonly Word[], weigh: Weigh) {
  if (line.length <= lineMost) return line;
  // Folding can change how long a text is, so each place in it is traced to the character it is from.
  const from: number[] = [];
  const parts: string[] = [];
  for (const { 0: one, index } of line.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const text = fold(one);
    for (let i = 0; i < text.length; i++) from.push(index);
    parts.push(text);
  }
  const whole = parts.join("");
  const hits: { at: number; word: number }[] = [];
  for (const [i, word] of words.entries())
    for (let at = find(whole, word), n = 0; at !== -1 && n < 50; n++) {
      hits.push({ at: from[at] ?? 0, word: i });
      at = find(whole, word, at + 1);
    }
  hits.sort((a, b) => a.at - b.at);
  // One character at each end is for the dots.
  const room = lineMost - 2;
  let best = { at: 0, weight: -1 };
  for (const { at } of hits) {
    const near = hits.filter((hit) => hit.at >= at && hit.at < at + room - lead);
    const weight = weigh([...new Set(near.map(({ word }) => word))]);
    if (weight > best.weight) best = { at, weight };
  }
  /** Whether a cut here would take a character apart. */
  const inside = (i: number) => /^[\udc00-\udfff]|^\p{M}/u.test(line.slice(i, i + 2));
  let start = Math.max(0, Math.min(best.at - lead, line.length - room));
  const space = line.indexOf(" ", start);
  if (start && space !== -1 && space < best.at) start = space + 1;
  while (start < best.at && inside(start)) start++;
  let end = Math.min(line.length, start + room);
  if (end < line.length) {
    const last = line.lastIndexOf(" ", end);
    if (last > start + room * 0.8) end = last;
    while (end > best.at + 1 && inside(end)) end--;
  }
  return `${start ? "…" : ""}${line.slice(start, end).trim()}${end < line.length ? "…" : ""}`;
}
/** The line of a text with the most of what was looked for. */
export function lineOf(
  text: string,
  words: readonly Word[],
  weigh: Weigh = (found) => found.length,
) {
  let best = { line: "", weight: -1 };
  for (const line of text.split(lineEnd)) {
    if (!line.trim()) continue;
    const weight = weigh(has(line, words));
    if (weight > best.weight) best = { line, weight };
  }
  return cut(inOneLine(best.line.replace(marks, "")), words, weigh);
}

/** How well something matches: the lower the better. */
const tiers = { named: 0, title: 1, text: 2, across: 3, some: 4 } as const;
type Match = {
  thing: Findable;
  place: number;
  tier: (typeof tiers)[keyof typeof tiers];
  /** Whether it has all the words, wherever they are. */
  all: boolean;
  weight: number;
  inTitle: number;
  /** The text it is shown with, or none for its title. */
  passage: Passage | undefined;
  at: string;
};
/**
 * Everything with at least one of the words, best first: what was named by its key, then what has
 * all the words in its title, in one text and in several, then what has some of them. Of these the
 * rare words weigh the most. What is alike in that goes by its date, newest first.
 */
export function ranked(things: readonly Findable[], typed: string) {
  const names = things.map((thing) => thing.names.map(fold));
  const words = wordsOf(typed, new Set(names.flat()));
  const full = words.length;
  const asked = new Map(words.map(({ text }, i) => [text, i]));
  const some = things.flatMap((thing, place) => {
    const title = has(thing.title.text, words);
    const texts = thing.passages.flatMap((passage) => {
      const found = has(passage.text, words);
      return found.length ? [{ passage, found }] : [];
    });
    // What it was called by counts as one of the words that it has.
    const by = (names[place] ?? []).flatMap((name) => asked.get(name) ?? []);
    const union = new Set([...title, ...by, ...texts.flatMap(({ found }) => found)]);
    return union.size ? [{ thing, place, title, texts, union, named: by.length > 0 }] : [];
  });
  const within = words.map(() => 0);
  for (const { union } of some) for (const i of union) within[i] = (within[i] ?? 0) + 1;
  const weights = within.map((n) => Math.log(1 + things.length / Math.max(1, n)));
  /** Added up in the order of the words, so that the same ones always come to the same. */
  const weigh = (found: Iterable<number>) =>
    [...found].sort((a, b) => a - b).reduce((sum, i) => sum + (weights[i] ?? 0), 0);
  const matches = some.map(({ thing, place, title, texts, union, named }): Match => {
    const inTitle = weigh(title);
    let best: { passage: Passage; weight: number } | undefined;
    for (const { passage, found } of texts) {
      const weight = weigh(found);
      if (!best || weight > best.weight || (weight === best.weight && passage.at > best.passage.at))
        best = { passage, weight };
    }
    // The title is in every result, so of two that match alike the other says more.
    const passage = best && best.weight >= inTitle ? best.passage : undefined;
    const all = union.size === full;
    const every = (found: { length: number }) => found.length === full;
    const tier = named
      ? tiers.named
      : every(title)
        ? tiers.title
        : texts.some(({ found }) => every(found))
          ? tiers.text
          : all
            ? tiers.across
            : tiers.some;
    const at = passage?.at ?? thing.title.at;
    return { thing, place, tier, all, weight: weigh(union), inTitle, passage, at };
  });
  const partly = (a: Match, b: Match) =>
    a.tier === tiers.some ? b.weight - a.weight || b.inTitle - a.inTitle : 0;
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  matches.sort((a, b) => a.tier - b.tier || partly(a, b) || order(b.at, a.at) || b.place - a.place);
  return { words, matches, weigh };
}

/** A whole reply is no longer than this, as text. */
export const searchMost = 5_000;
/** So many come first, however few of the words they have. */
const atLeast = 8;
/**
 * A page of what was found, as much as there is room for beside what `head` says of it. What has
 * less than half of what the best one has waits for the next page, so that a word that is
 * everywhere fills none. Undefined when nothing in what was typed is a word.
 */
export function searchPage<Head extends object>(
  things: readonly Findable[],
  typed: string,
  offset: number,
  head: (found: { count: number; all: number }) => Head,
) {
  const { words, matches, weigh } = ranked(things, typed);
  if (!words.length) return undefined;
  const all = matches.filter((one) => one.all).length;
  const count = matches.length;
  const top = all ? weigh(words.keys()) : (matches[0]?.weight ?? 0);
  const results: object[] = [];
  const reply = (next: number | null) => ({ ...head({ count, all }), count, results, next });
  // As if the next place were the longest there can be, for the room that takes.
  let size = JSON.stringify(reply(Math.max(count, 1000))).length;
  for (const [i, { thing, passage, at, tier, weight, inTitle }] of matches.entries()) {
    if (i < offset) continue;
    if (!offset && i >= atLeast && tier === tiers.some && weight < top / 2) return reply(i);
    const row = {
      ...thing.row(),
      date: at.slice(0, 10),
      ...(passage
        ? { ...passage.ref, line: lineOf(passage.text, words, weigh) }
        : { in: inTitle ? "title" : "key" }),
    };
    size += JSON.stringify(row).length + 1;
    if (size > searchMost && results.length) return reply(i);
    results.push(row);
  }
  return reply(null);
}

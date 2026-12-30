import { unseen } from "../contracts/requests";
import { clip } from "./index";

/*
 * Finding things by a few words (B162, ADR 0084): how a word matches, what comes first, which line
 * is shown and how much a reply holds. It searches what it is given. What an agent may read is for
 * grantReads.ts to say. Pure, and nothing an agent sends is ever a pattern.
 */

/** One text of a thing. `ref` says what it is, and how to read all of it. */
export type Passage = {
  text: string;
  /** When it was written, or empty where the reader may not know that. */
  at: string;
  ref: object;
};
/** Something to find, with each text of it that the reader may read. */
export type Findable = {
  /** What it goes by, such as PS-12. One of these typed exactly finds it before anything else. */
  names: readonly string[];
  title: Omit<Passage, "ref">;
  passages: readonly Passage[];
  /** What a result says of it, worked out only for those that are shown. */
  row: () => object;
  /** Where the owner's window opens it (PH-107). No agent gets this. */
  of?:
    | { item: string }
    | { requirement: string }
    | { document: string }
    | { topic: string }
    | undefined;
  /** It is a question on an issue, so its title isn't the issue's. */
  asks?: true;
};
/** So many words can be looked for at once. */
export const wordsMost = 16;

/** Accents, and what Hebrew and Arabic are mostly written without: vowel signs and long strokes. */
const accents =
  /[\u0300-\u036f\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7\u0610-\u061a\u0640\u064b-\u065f\u0670]/g;
/** Letters that Unicode doesn't take apart, as they are typed without them, and all dashes alike. */
const spelled: Record<string, string> = {
  ...{ ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i", ς: "σ" },
};
const spelling = /[ßæœøłđðþıς]/g;
const dashes = /[\u2010-\u2015\u2212]/g;
const hidden = new RegExp(unseen.source, "gu");
/** A control character stands between words. What only hides in one is left out of it. */
const cleaned = (text: string) => text.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ").replace(hidden, "");
/** Text as it is compared: without case, accents, wide forms or anything that can't be seen. */
export function fold(text: string) {
  if (!/[^ -~]/.test(text)) return text.toLowerCase();
  return cleaned(text)
    .normalize("NFKD")
    .toLowerCase()
    .replace(accents, "")
    .replace(spelling, (letter) => spelled[letter] ?? letter)
    .replace(dashes, "-")
    .normalize("NFC");
}
/** The same as numbers, to compare with a text one character at a time. */
const unitsOf = (text = "") => {
  const folded = fold(text);
  return Uint16Array.from({ length: folded.length }, (_, i) => folded.charCodeAt(i));
};
/**
 * Marks and letters that make one with what is before them, however it was typed. A text with one
 * of these is put together first, and then each character can be looked at alone.
 */
const joining = /[\u1161-\u11ff\u3099\u309a\uff9e\uff9f]|\p{M}/u;
const together = (text: string) =>
  text.normalize("NFC").replace(/[\uff65-\uff9f]+/g, (run) => run.normalize("NFKC"));

/** Writing that puts no space between words, so a word can begin anywhere in it. */
const unspaced =
  /[\p{scx=Hani}\p{scx=Hira}\p{scx=Kana}\p{scx=Bopo}\p{scx=Thai}\p{scx=Laoo}\p{scx=Khmr}\p{scx=Mymr}\p{scx=Tibt}]/u;
/**
 * What a character is in a text: it stands between words, it is nothing to see or an accent, or it
 * is in a word or in writing without spaces. `half` is the first of two that make one.
 */
const [between, nothing, inWord, inRun, half] = [1, 2, 3, 4, 5];
/** What else it may be, beside that: it comes to several, as ß does, it's a capital, or it joins. */
const [several, capital, joins] = [8, 16, 32];
const only = 7;
/*
 * What each character comes to, worked out once for all that are met: a long history has millions
 * of them, and folding every text anew took seconds in most scripts. `kinds` is 0 until then.
 */
const kinds = new Uint8Array(65_536);
const firsts = new Uint16Array(65_536);
/** Those that come to several, or that are a pair. So many are kept, though there are more. */
const others = new Map<number, { units: Uint16Array; kind: number }>();
const othersMost = 20_000;
function learn(code: number) {
  const text = String.fromCodePoint(code);
  const units = unitsOf(text);
  const kind = !units.length
    ? nothing
    : !/[\p{L}\p{N}\p{M}]/u.test(text)
      ? between
      : unspaced.test(text)
        ? inRun
        : inWord;
  const known = { units, kind };
  if (code > 0xffff || units.length > 1) {
    if (others.size === othersMost) others.clear();
    others.set(code, known);
  }
  return known;
}
function kindOf(code: number) {
  const { units, kind } = learn(code);
  const text = String.fromCharCode(code);
  firsts[code] = units[0] ?? 0;
  kinds[code] =
    code >= 0xd800 && code < 0xdc00
      ? half
      : kind +
        (units.length > 1 ? several : 0) +
        (/\p{Lu}/u.test(text) ? capital : 0) +
        (units.length && joining.test(text) ? joins : 0);
  return kinds[code] as number;
}

/** English words that say nothing of what is looked for. Alone they are searched like any other. */
const little = new Set(
  "a about after all also an and any are as at be because been before but by can cant do does doesnt dont for from had has have how i if in into is isnt it its no not of off on only or should so some than that the their them then there these they this those to too us was we were what when where which while who why will with wont would you".split(
    " ",
  ),
);
/**
 * What an English word and its other forms have in common, so that "saving" finds what doesn't
 * save, and "copies" a copy. It is compared with nothing but the same of another word.
 */
function rooted(word: string) {
  if (!/^[a-z]{3,}$/.test(word)) return word;
  return word
    .replace(/(?<=...|^[aeiou][^aeiou])(?<![sui]|[iv]a)s$/, "")
    .replace(
      /(?<=^.*[aeiouy].*)(?:(?<=...|^[aeiou][^aeiou])ing|(?<=..[^e]|^[aeiou][^aeiou])ed)$/,
      "",
    )
    .replace(/(?<=...|^[aeiou][^aeiou])e$/, "")
    .replace(/(?<=..)([^aeioulsz])\1$|(?<=...)([lsz])\2$/, "$1$2")
    .replace(/(?<=..)y$/, "i");
}

export type Word = {
  /** As it was typed, folded. */
  text: string;
  /** What a word has to begin with to be looked at. */
  start: string;
  /** What it shares with its other forms, for an English word. */
  root?: string;
  /** It counts wherever it stands, for writing without spaces. */
  anywhere?: true;
  /** What follows, right away or after a dash or a space: PH-12 is also ph12, and sign-in signin. */
  tail?: string;
  /** Its number has to end there too: PS-12 isn't PS-120. */
  whole?: true;
};
/** An ID, a version, a key or another word with a number at its end, and a word such as sign-in. */
const wholes =
  /(?<![\p{L}\p{N}\p{M}-])(?:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})|v?(\p{N}+(?:\.\p{N}+)+)|(\p{L}[\p{L}\p{N}]{0,9}-\p{L}|\p{L}[\p{L}\p{N}]{0,9}(?=[-_])|\p{L}{1,10})[-_]?(\p{N}{1,9})|(\p{L}{1,2})[-_](\p{L}{2,})|(\p{L}{2,})[-_](\p{L}{1,2}))(?![\p{L}\p{N}\p{M}])/gu;
const runs = /[\p{L}\p{N}\p{M}]+(?:['\u2019][\p{L}\p{N}\p{M}]+)*/gu;
/** The words in writing without spaces. Hiragana alone is mostly grammar, so it only counts alone. */
function apart(run: string): Word[] {
  const parts =
    typeof Intl === "object" && "Segmenter" in Intl
      ? [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(run)].map(
          ({ segment }) => segment,
        )
      : [run];
  const telling = parts.filter((part) => !/^\p{scx=Hira}+$/u.test(part));
  return (telling.length ? telling : parts).map((text) => ({ text, start: text, anywhere: true }));
}
/** The words of what was typed, each once. `names` has every name there is to find. */
export function wordsOf(typed: string, names: ReadonlySet<string> = new Set()): Word[] {
  const found: Word[] = [];
  const add = (word: Word) => {
    found.push(word);
    return " ";
  };
  // An own ID can have points in it, so names are looked for before anything is taken apart.
  const text = fold(typed)
    .split(/\s+/)
    .map((part) => {
      const name = part.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
      const known = names.has(name) && !/^\p{L}+$/u.test(name) && !name.match(wholes);
      return known ? add({ text: name, start: name, whole: true }) : part;
    })
    .join(" ")
    .replace(wholes, (all, id, version, head, number, short, rest, first, end) => {
      if (unspaced.test(all)) return all;
      if (number) {
        // PS-R3 and an own ID such as H33 have no dash before the number.
        const joined = names.has(head + number) || head.includes("-");
        const key = joined ? head + number : `${head}-${number}`;
        return add({ text: key, start: head, tail: number, whole: true });
      }
      const [start, tail] = [short ?? first, rest ?? end];
      if (start) return add({ text: `${start}-${tail}`, start, tail });
      return add({ text: id ?? version, start: id ?? version, whole: true });
    });
  for (const [run] of text.matchAll(runs)) {
    // What an apostrophe leaves of l'eau is no word, and don't is one of the little ones.
    const pieces = run.split(/['\u2019]/);
    const long = pieces.filter((piece) => piece.length > 2);
    if (/n['\u2019]t$/.test(run)) found.push({ text: "not", start: "not" });
    else
      for (const piece of long.length ? long : pieces.slice(0, 1))
        for (const part of piece.split(new RegExp(`(${unspaced.source}+)`, "u")))
          if (unspaced.test(part)) found.push(...apart(part));
          else if (part) found.push({ text: part, start: part });
  }
  const telling = found.filter((word) => !little.has(word.text));
  const words = (telling.length ? telling : found).map((word): Word => {
    if (word.whole || word.tail || word.anywhere) return word;
    if (!/^[a-z]{3,}$/.test(word.text)) return word;
    const root = rooted(word.text);
    // Of "try" and "tries" only the first two letters are the same.
    return { ...word, start: root.replace(/(?<=..)i$/, ""), root };
  });
  return [...new Map(words.map((word) => [word.text, word])).values()];
}

/** The words of a search, made ready to be looked for in many texts. */
export type Matcher = {
  words: readonly Word[];
  /** All of them, as bits. */
  all: number;
  /** Which words can begin with each character there is, a bit for each. */
  first: Uint16Array;
  starts: Uint16Array[];
  typed: Uint16Array[];
  tails: Uint16Array[];
  /** Those that are one sign of writing without spaces, as bits. Where it stands, they do. */
  signs: number;
  /** Those that are versions, as bits, since v0.4.2 is one too. */
  versions: number;
  /** Whether none is a single letter, which stands everywhere. */
  rare: boolean;
  /**
   * Those that nobody wrote as words, as bits. They are looked for in names in code as well, and in
   * words with a dash, so that "signin" finds sign-in and "volume" setVolume.
   */
  loose: number;
  /** Whether what was met is another form of each word, so that it's worked out once. */
  forms: Map<string, boolean>[];
};
export function matcherOf(words: readonly Word[]): Matcher {
  const starts = words.map((word) => unitsOf(word.start));
  const first = new Uint16Array(65_536);
  let [signs, versions] = [0, 0];
  for (const [i, { text, anywhere }] of words.entries()) {
    const unit = starts[i]?.[0] ?? 0;
    first[unit] = (first[unit] as number) | (1 << i);
    if (anywhere && starts[i]?.length === 1) signs |= 1 << i;
    if (/^\p{N}+\./u.test(text)) versions |= 1 << i;
  }
  return {
    ...{ words, all: 2 ** words.length - 1, first, starts, signs, versions, loose: 0 },
    rare: words.every(({ start }) => start.length > 1),
    forms: words.map(() => new Map()),
    typed: words.map((word) => unitsOf(word.text)),
    tails: words.map((word) => unitsOf(word.tail)),
  };
}

/** So long is the line in a result, and so much of it comes before the word it was cut at. */
const [lineMost, lead] = [200, 50];
/** So far apart words may stand that are near each other, which is what one line has room for. */
const near = lineMost - lead - 2;
/** So many places are kept of one text, and more were never needed for one that someone wrote. */
const hitsMost = 20_000;
/** The text that was looked at last, where the words stand in it, and which are there, as bits. */
let source = "";
/** Each has the place, which word, and whether it stands there as it was typed, in one number. */
const hit = new Int32Array(hitsMost);
const placeOf = (h: number) => (hit[h] as number) >> 5;
const wordOf = (h: number) => ((hit[h] as number) >> 1) & 15;
const lastAt = new Int32Array(wordsMost);
let [hits, found, exact] = [0, 0, 0];

const [dash, underscore, space, letterV] = [45, 95, 32, 118];
const isDash = (unit: number) => unit === dash || unit === underscore;
/** What stands at a place, as it is compared. */
function unitAt(at: number) {
  const code = source.charCodeAt(at) || 0;
  if (!kinds[code]) kindOf(code);
  return firsts[code] as number;
}
/** What kind of character that is, for a pair by both of its halves. */
function kindAt(at: number) {
  const code = source.charCodeAt(at) || 0;
  const kind = (kinds[code] || kindOf(code)) & only;
  if (kind !== half) return kind;
  const both = source.codePointAt(at) as number;
  return (others.get(both) ?? learn(both)).kind;
}
/** Where these characters end if they stand here, or -1. A dash in between counts where it may. */
function past(codes: Uint16Array, from: number, dashes = false) {
  let at = from;
  for (let k = 0; k < codes.length; at++) {
    if (at >= source.length) return -1;
    const code = source.charCodeAt(at);
    const kind = kinds[code] || kindOf(code);
    if (kind === nothing || (dashes && k && isDash(firsts[code] as number))) continue;
    if (!(kind & several) && (kind & only) !== half) {
      if (firsts[code] !== codes[k++]) return -1;
      continue;
    }
    const whole = source.codePointAt(at) as number;
    for (const unit of (others.get(whole) ?? learn(whole)).units) {
      if (k === codes.length) return at;
      if (unit !== codes[k++]) return -1;
    }
    if (whole > 0xffff) at++;
  }
  return at;
}
/** Whether a word ends before this place, or a part of one in a name in code, or a number does. */
function ends(at: number, how: "loose" | "number" | undefined) {
  for (let i = at; i < source.length; i++) {
    const kind = kindAt(i);
    if (kind === nothing) continue;
    if (how === "number") return !/\p{N}/u.test(source[i] as string);
    return kind !== inWord || (how === "loose" && hump(i));
  }
  return true;
}
/** Whether a word begins here inside a name in code, as Volume does in setVolume. */
const hump = (at: number) =>
  ((kinds[source.charCodeAt(at)] as number) & capital) !== 0 &&
  /[\p{Ll}\p{N}]/u.test(source[at - 1] ?? "");
/** The word that stands here, as it is compared, as far as these many characters. */
function wordAt(from: number, most: number) {
  let word = "";
  for (let i = from; i < source.length && word.length < most; i++) {
    const kind = kindAt(i);
    if (kind === nothing) continue;
    if (kind !== inWord) break;
    word += String.fromCharCode(unitAt(i));
  }
  return word;
}
/** How a word stands at a place: not at all, by its beginning or another form, or as it was typed. */
function standing(m: Matcher, i: number, from: number): 0 | 1 | 2 {
  const { anywhere, whole, tail, root, start } = m.words[i] as Word;
  const loose = (m.loose & (1 << i)) !== 0;
  let at = past((tail ? m.starts[i] : m.typed[i]) as Uint16Array, from, loose);
  if (tail && at >= 0) {
    const unit = unitAt(at);
    at = past(m.tails[i] as Uint16Array, isDash(unit) || unit === space ? at + 1 : at);
  }
  if (at >= 0) {
    if (anywhere || ends(at, loose ? "loose" : undefined)) return 2;
    return whole && !ends(at, "number") ? 0 : 1;
  }
  if (!root || past(m.starts[i] as Uint16Array, from, loose) < 0) return 0;
  // The longest other form has a letter twice and "ings" after it.
  const met = wordAt(from, start.length + 8);
  const forms = m.forms[i] as Map<string, boolean>;
  const known = forms.get(met) ?? (!little.has(met) && rooted(met) === root);
  forms.set(met, known);
  return known ? 1 : 0;
}
/** Notes a word that stands at a place. */
function put(i: number, at: number, how: 1 | 2) {
  found |= 1 << i;
  if (how === 2) exact |= 1 << i;
  lastAt[i] = at;
  if (hits < hitsMost) hit[hits++] = (at << 5) | (i << 1) | (how - 1);
}
/** Notes a word if it stands at a place. */
function note(m: Matcher, i: number, at: number) {
  const how = m.signs & (1 << i) ? 2 : standing(m, i, at);
  if (how) put(i, at, how);
}
/** Notes which of some words stand at a place. */
function noteAll(m: Matcher, some: number, at: number) {
  // One sign has nothing after it to compare. In a long Chinese text there are millions of them.
  if (!(some & ~m.signs)) {
    for (let left = some; left; left &= left - 1) put(31 - Math.clz32(left & -left), at, 2);
    return;
  }
  const next = source.charCodeAt(at + 1);
  // Most words that begin with the same character already differ in the second one.
  const plain = kinds[next] === inWord || kinds[next] === inRun;
  const alone = !((kinds[source.charCodeAt(at)] as number) & several);
  const second = plain && alone ? firsts[next] : undefined;
  for (let left = some; left; left &= left - 1) {
    const i = 31 - Math.clz32(left & -left);
    const start = m.starts[i] as Uint16Array;
    if (second === undefined || start.length === 1 || start[1] === second) note(m, i, at);
  }
}
const special = /[^\0-\x7f]/;
/**
 * Looks through a text of plain letters word by word, which is many times quicker than going
 * through its characters. It says no where there are others.
 */
function lookPlainly(m: Matcher) {
  if (special.test(source)) return false;
  const low = source.toLowerCase();
  for (const [i, { start }] of m.words.entries())
    for (let at = low.indexOf(start); at !== -1; at = low.indexOf(start, at + 1)) {
      const version = m.versions & (1 << i) && low[at - 1] === "v" ? 1 : 0;
      if (at <= version || kindAt(at - 1 - version) !== inWord) note(m, i, at);
    }
  if (m.words.length > 1 && hits > 1) hit.subarray(0, hits).sort();
  return true;
}
/** One of the words that was too far away the last time all of them were looked at. */
let far = 0;
/** Whether these words were all found as they were typed, and near each other. */
function complete(some: number, at: number) {
  if (exact !== some) return false;
  if (some & (1 << far) && at - (lastAt[far] as number) > near) return false;
  far = lastAt.findIndex((last, i) => (some & (1 << i)) !== 0 && at - last > near);
  if (far >= 0) return false;
  far = 0;
  return true;
}
/**
 * Which words may be in a text, as bits, going by the character each begins with. That is quick to
 * see, and none of the others is in it, so there is `enough` once these are found near each other.
 * Without this, one sign that nobody wrote had every text gone through to its end.
 */
function mayHave(text: string, m: Matcher) {
  const { first, all } = m;
  let may = 0;
  for (let at = 0; at < text.length && may !== all; at++) {
    const code = text.charCodeAt(at);
    const kind = kinds[code] || kindOf(code);
    if (kind & joins || kind === half) return all;
    may |= first[firsts[code] as number] as number;
  }
  return may;
}
/** Finds the words in a text, in the order they stand in it, or until there is `enough`. */
function look(text: string, m: Matcher, enough = false, whole = false): void {
  source = text;
  [hits, found, exact] = [0, 0, 0];
  const { first, versions, loose, rare, signs } = m;
  if (rare && !loose && lookPlainly(m)) return;
  const may = enough && signs ? mayHave(text, m) : m.all;
  if (!may) return;
  let last = between;
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    const all = kinds[code] || kindOf(code);
    // Most characters are inside a word, where no other can begin.
    if (all === inWord && last === inWord) continue;
    if (all & joins && !whole) {
      look(together(text), m, enough, true);
      return;
    }
    let kind = all & only;
    if (kind === nothing) continue;
    let unit = firsts[code] as number;
    const here = at;
    if (kind === half) {
      const both = text.codePointAt(at) as number;
      const one = others.get(both) ?? learn(both);
      if (both > 0xffff) at++;
      if (one.kind === nothing) continue;
      kind = one.kind;
      unit = one.units[0] ?? 0;
    }
    const inside = kind === inWord && last === inWord;
    last = kind;
    if (kind === between) continue;
    const some = first[unit] as number;
    if (inside) {
      if (some & loose && hump(here)) noteAll(m, some & loose, here);
      continue;
    }
    if (some) {
      noteAll(m, some, here);
      if (enough && complete(may, here)) return;
    }
    if (versions && unit === letterV) {
      const also = (first[text.charCodeAt(at + 1)] as number) & versions;
      if (also) noteAll(m, also, at + 1);
    }
  }
}

/** What a text has of the words, as bits, and which of them stand near each other. */
type Has = { found: number; exact: number; groups: readonly number[] };
const none: Has = { found: 0, exact: 0, groups: [] };
/** So many different groups are kept, where words come again and again in another order. */
const groupsMost = 24;
function has(text: string, m: Matcher): Has {
  look(text, m, true);
  if (!found) return none;
  const all = { found, exact };
  if (text.length <= near || !(found & (found - 1))) return { ...all, groups: [found] };
  const times = new Uint16Array(m.words.length);
  let groups: number[] = [];
  let [group, from] = [0, 0];
  for (let h = 0; h < hits; h++) {
    const was = group;
    const word = wordOf(h);
    times[word] = (times[word] as number) + 1;
    group |= 1 << word;
    for (; placeOf(h) - placeOf(from) > near; from++) {
      const gone = wordOf(from);
      times[gone] = (times[gone] as number) - 1;
      if (!times[gone]) group &= ~(1 << gone);
    }
    if (!(group & ~was) || groups.some((one) => (group & ~one) === 0)) continue;
    if (group === found) return { ...all, groups: [found] };
    groups = groups.filter((one) => one & ~group);
    if (groups.length < groupsMost) groups.push(group);
  }
  return { ...all, groups };
}

/** So much of a title is in a result. */
const titleMost = 120;
/** The marks of a heading, a list or a quote, which say nothing by themselves. */
const marks = /^\s*(?:(?:#{1,6}|[-*>|])\s+)+/;
const lineEnd = /\r\n?|[\n\v\f\u0085\u2028\u2029]/g;
/** Text on one line, with nothing in it that can't be seen. */
export const inOneLine = (text: string) => cleaned(text).replace(/\s+/g, " ").trim();
/** The start of a text on one line. */
export function shortened(text: string, most = titleMost) {
  const line = inOneLine(text);
  return line.length > most ? `${clip(line, most - 1).trimEnd()}…` : line;
}
/** A word that only begins like the one that was typed, or is another form of it, counts so much. */
const partly = 0.6;
/**
 * Where in a text the most of the words stand near each other on one line, going by what each
 * weighs. It goes through the places once, with what is near in a window that moves along.
 */
function thickest(text: string, m: Matcher, weights: readonly number[]) {
  look(text, m);
  const ends = [...source.matchAll(lineEnd)].map(({ index }) => index);
  const times = m.words.map(() => [0, 0]);
  const add = (h: number, n: number) => {
    const both = times[wordOf(h)] as number[];
    const how = (hit[h] as number) & 1;
    both[how] = (both[how] as number) + n;
  };
  let best = { at: 0, weight: 0 };
  let [from, line, begin] = [0, 0, -1];
  for (let h = 0; h < hits; h++) {
    const place = placeOf(h);
    while (line < ends.length && (ends[line] as number) < place) begin = ends[line++] as number;
    add(h, 1);
    while (place - placeOf(from) > near || placeOf(from) < begin) add(from++, -1);
    const weight = times.reduce(
      (sum, [some, whole], i) => sum + (weights[i] ?? 1) * (whole ? 1 : some ? partly : 0),
      0,
    );
    if (weight > best.weight) best = { at: placeOf(from), weight };
  }
  return best.at;
}
/** The line of a text with the most of what was looked for, cut around it and between words. */
export function lineOf(text: string, m: Matcher, weights: readonly number[] = []) {
  const at = thickest(text, m, weights);
  let [start, end] = [0, source.length];
  for (const { index, 0: one } of source.matchAll(lineEnd))
    if (index < at) start = index + one.length;
    else {
      end = index;
      break;
    }
  const line = inOneLine(source.slice(start, end).replace(marks, ""));
  return line.length <= lineMost ? line : cut(line, m, weights);
}
function cut(text: string, m: Matcher, weights: readonly number[]) {
  const best = thickest(text, m, weights);
  const line = source;
  // One character at each end is for the dots.
  const room = lineMost - 2;
  /** Whether a cut here would take a character apart. */
  const inside = (i: number) => /^[\udc00-\udfff]|^\p{M}/u.test(line.slice(i, i + 2));
  let start = Math.max(0, Math.min(best - lead, line.length - room));
  const gap = line.indexOf(" ", start);
  if (start && gap !== -1 && gap < best) start = gap + 1;
  while (start < best && inside(start)) start++;
  let end = Math.min(line.length, start + room);
  if (end < line.length) {
    const last = line.lastIndexOf(" ", end);
    if (last > start + room * 0.8) end = last;
    while (end > best + 1 && inside(end)) end--;
  }
  return `${start ? "…" : ""}${line.slice(start, end).trim()}${end < line.length ? "…" : ""}`;
}

/** Whether it may have a word with a dash in it, or a name in code, so that parts may count. */
const inParts = (text: string) =>
  special.test(text) || /[A-Za-z\d][-_][A-Za-z\d]|[a-z\d][A-Z]/.test(text);
/** What a word counts by where it stands: in the title, in a text near others, or anywhere. */
const [inTitle, besideOthers, anywhere] = [1, 0.5, 0.25];
type Match = {
  thing: Findable;
  place: number;
  named: boolean;
  /** Whether it has all the words, wherever they are. */
  all: boolean;
  score: number;
  /** The text it is shown with, or none for its title. */
  passage: Passage | undefined;
  /** Whether its title has any of the words. */
  titled: boolean;
  /** Whether its title lacks some of them that another text of it has. */
  partial: boolean;
  at: string;
};
/**
 * Everything with at least one of the words, best first. What was named by its key comes before all
 * else. Otherwise each word counts by how rare it is here and by where it stands, the most in the
 * title, less in a text near the others, least anywhere, and more as it was typed than when
 * something only begins like it. What comes to the same goes by its date, the newest first.
 */
export function ranked(things: readonly Findable[], typed: string) {
  const steps = ranking(things, typed);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}
/** So many characters are gone through between two places where it can wait or stop. */
const stepMost = 300_000;
/** The same in steps of a few milliseconds, for whoever has something else to do meanwhile. */
export function* ranking(things: readonly Findable[], typed: string) {
  const names = things.map((thing) => thing.names.map(fold));
  const words = wordsOf(typed, new Set(names.flat()));
  const m = matcherOf(words.slice(0, wordsMost));
  if (!words.length || words.length > wordsMost) return { words, matches: [], m, weights: [] };
  const read: { title: Has; texts: Has[] }[] = [];
  let gone = 0;
  for (const { title, passages } of things) {
    read.push({
      title: has(title.text, m),
      texts: passages.map((passage) => has(passage.text, m)),
    });
    gone += passages.reduce((sum, { text }) => sum + text.length, title.text.length);
    if (gone < stepMost) continue;
    gone = 0;
    yield;
  }
  const there = () =>
    read.map(({ title, texts }) => texts.reduce((all, one) => all | one.found, title.found));
  let union = there();
  const known = union.reduce((all, one) => all | one, 0);
  for (const [i, { whole, tail, anywhere, text }] of words.entries())
    if (!whole && !tail && !anywhere && text.length > 2 && !(known & (1 << i))) m.loose |= 1 << i;
  if (m.loose) {
    for (const [place, one] of read.entries()) {
      const { title, passages } = things[place] as Findable;
      if (inParts(title.text)) one.title = has(title.text, m);
      for (const [i, { text }] of passages.entries())
        if (inParts(text)) one.texts[i] = has(text, m);
    }
    union = there();
  }
  // What it was called by counts as one of the words that it has.
  const asked = new Map(words.map(({ text }, i) => [text, 1 << i]));
  const called = names.map((all) => all.reduce((sum, name) => sum | (asked.get(name) ?? 0), 0));
  const having = union.map((one, place) => one | (called[place] as number));
  const weights = words.map((_, i) => {
    const many = having.filter((one) => one & (1 << i)).length;
    return Math.log(1 + things.length / Math.max(1, many));
  });
  /** What some words come to in a text, added up in one order, so that the same come to the same. */
  const weigh = (some: number, whole: number) =>
    weights.reduce(
      (sum, weight, i) => (some & (1 << i) ? sum + weight * (whole & (1 << i) ? 1 : partly) : sum),
      0,
    );
  const matches = things.flatMap((thing, place): Match[] => {
    const all = having[place] as number;
    if (!all) return [];
    const { title, texts } = read[place] as (typeof read)[number];
    let best = { passage: undefined as Passage | undefined, weight: 0, group: 0, exact: 0 };
    let whole = 0;
    for (const [i, one] of texts.entries()) {
      whole |= one.exact;
      const passage = thing.passages[i] as Passage;
      for (const group of one.groups) {
        const weight = weigh(group, one.exact);
        if (
          weight > best.weight ||
          (weight === best.weight && passage.at > (best.passage?.at ?? ""))
        )
          best = { passage, weight, group, exact: one.exact };
      }
    }
    const count = (some: number, exactly: number, much: number) => (bit: number) =>
      some & bit ? much * (exactly & bit ? 1 : partly) : 0;
    const by = [
      count(title.found, title.exact, inTitle),
      count(best.group, best.exact, besideOthers),
      count(all, whole, anywhere),
    ];
    const score = weights.reduce(
      (sum, weight, i) => sum + weight * Math.max(...by.map((one) => one(1 << i))),
      0,
    );
    // The title is in every result, so of two that match alike the other says more.
    const passage =
      best.passage && best.weight >= weigh(title.found, title.exact) ? best.passage : undefined;
    return [
      {
        ...{ thing, place, score, passage, titled: !!title.found, named: !!called[place] },
        all: all === 2 ** words.length - 1,
        partial: (all & ~title.found & ~(called[place] as number)) !== 0,
        at: passage?.at ?? thing.title.at,
      },
    ];
  });
  const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  matches.sort(
    (a, b) => +b.named - +a.named || b.score - a.score || order(b.at, a.at) || b.place - a.place,
  );
  return { words, matches, m, weights };
}

/** A whole reply is no longer than this, as text. */
export const searchMost = 5_000;
/** So many come first, however little they have of the words. */
const atLeast = 8;
/**
 * A page of what was found, as much as there is room for beside what `head` says of it. What comes
 * to less than half of the best one waits for the next page, so that a word that is everywhere
 * fills none. It is refused where there is no word to look for, or too many.
 */
export function searchPage<Head extends object>(
  things: readonly Findable[],
  typed: string,
  offset: number,
  head: (found: { count: number; all: number }) => Head,
) {
  const { words, matches, m, weights } = ranked(things, typed);
  if (!words.length) return { refused: "noWords" as const };
  if (words.length > wordsMost) return { refused: "manyWords" as const };
  const all = matches.filter((one) => one.all).length;
  const count = matches.length;
  const top = matches.find((one) => !one.named)?.score ?? 0;
  const results: object[] = [];
  const reply = (next: number | null) => ({ ...head({ count, all }), count, results, next });
  // As if the next place were the longest there can be, for the room that takes.
  let size = JSON.stringify(reply(Math.max(count, 1000))).length;
  for (const [i, { thing, passage, at, score, titled }] of matches.entries()) {
    if (i < offset) continue;
    if (!offset && i >= atLeast && score < top / 2) return reply(i);
    const row = {
      ...thing.row(),
      ...(at ? { date: at.slice(0, 10) } : {}),
      ...(passage
        ? { ...passage.ref, line: lineOf(passage.text, m, weights) }
        : { in: titled ? "title" : "key" }),
    };
    size += JSON.stringify(row).length + 1;
    if (size > searchMost && results.length) return reply(i);
    results.push(row);
  }
  return reply(null);
}

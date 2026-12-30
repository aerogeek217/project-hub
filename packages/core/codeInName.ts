import { groups } from "./trust";

/*
 * A computer's code inside a name or a title (B212, S07). The owner compares a code with what the
 * other computer shows on its own screen. Names come through the server, so where Hub shows one it
 * leaves out what reads like a code, and it doesn't take a code that can be read out of them. Text
 * can always carry one in a way that nobody thought of, so these only help somebody who reads it in
 * the wrong place.
 */

/**
 * What is read as another letter or digit, each with that one behind it. A small letter is there
 * where it looks like something else than its capital does.
 */
const pairs =
  "ОOІIӀIЛLАAВBЕEКKМMНHРPСCТTУYҮYХXЅSЈJԌGԚQԜWҺHԀDЗ3гRпNьB" +
  "ΟOΙIΑAΒBΕEΖZΗHΚKΜMΝNΡPΤTΥYΧXϹCͿJνVωWγY" +
  "ᴀAʙBᴄCᴅDᴇEꜰFɢGʜHɪIᴊJᴋKʟLᴍMɴNᴏOᴘPʀRꜱSᴛTᴠVᴡWʏYᴢZ" +
  "ØOŁLĐDÐDĦHŦTıIȷJßBẞBÞPƵZƐEƏE" +
  "०0ፐTሠWՏSϜFוI" +
  "|I!I$S@A€E×X†T¢C©C®R¥Y";
const twins = new Map(
  [...pairs].flatMap((one, i, all) => (i % 2 ? [] : [[one, all[i + 1] ?? ""] as const])),
);
/** Letters in circles, squares and flags, which stand in the order of the alphabet. */
const framed = [0x1f150, 0x1f170, 0x1f1e6];
/** Digits in circles, from 1 to 9 each time. */
const ringed = [0x2776, 0x2780, 0x278a];
/** The other scripts that people write in today (UAX 31). Their letters look like none of a code but for `pairs`. */
const elsewhere = new RegExp(
  `[${"Cyrl Grek Armn Geor Hebr Arab Deva Beng Guru Gujr Orya Taml Telu Knda Mlym Sinh Thai Laoo Tibt Mymr Ethi Khmr Thaa Hang Hani Hira Kana Bopo"
    .split(" ")
    .map((name) => `\\p{Script=${name}}`)
    .join("")}\\u30fc]`,
  "u",
);

/** What people write between words. All else that is no letter can stand for one, as ₴ does for S. */
const between = /[\p{Z}\p{C}\p{M}\p{Pd}\p{Pi}\p{Pf}\p{Ps}\p{Pe}_.,;:!'"/&·•…]/u;

/**
 * One character as what it's read as: capital letters and digits, `~` for a letter of another script,
 * `?` for a letter or a sign that Hub doesn't know, or nothing.
 */
function read(one: string): string {
  if (one < "\x80")
    return (
      twins.get(one) ?? (/[a-z0-9]/i.test(one) ? one.toUpperCase() : between.test(one) ? "" : "?")
    );
  const at = one.codePointAt(0) ?? 0;
  const letter = framed.find((from) => at >= from && at < from + 26);
  if (letter) return String.fromCharCode(65 + at - letter);
  const digit = ringed.find((from) => at >= from && at < from + 9);
  if (digit) return String(1 + at - digit);
  return [...one.normalize("NFKD")]
    .map((part) => {
      const same = twins.get(part) ?? twins.get(part.toUpperCase()) ?? part.toUpperCase();
      if (/^[A-Z0-9]+$/.test(same)) return same;
      return between.test(part) ? "" : elsewhere.test(part) ? "~" : "?";
    })
    .join("");
}

/** A whole name. A bracket between two letters can be one too, as ( is for C, but not around a word. */
const readAll = (all: readonly string[]) =>
  all.map((one, i) =>
    /[()[\]{}]/.test(one) && /\S/.test(all[i - 1] ?? " ") && /\S/.test(all[i + 1] ?? " ")
      ? "?"
      : read(one),
  );

/** So many letters and digits has a code. */
const size = 12;
/** The letters of a code in what was read: O is 0, and I and L are 1. The alphabet has no U. */
const coded = (text: string) => text.replace(/O/g, "0").replace(/[IL]/g, "1");

/**
 * So much of a code in so many letters of a name is no chance. A sign that could be a letter counts
 * for three fifths of one, so nothing that has only signs is a code.
 */
const [same, unknown] = [5, 3];
/** `step`: looked at from every so many letters on, since a server can give many long ones. */
const enough = [
  { of: 9 * same, within: 23, step: 4 },
  { of: 10 * same, within: 71, step: 12 },
];
/** How much of a code stands in order in a text, whatever is between its letters. */
function inOrder(text: string, code: string): number {
  const most = new Uint8Array(size + 1);
  for (const letter of text) {
    const isUnknown = letter === "?" || letter === "~";
    for (let i = size; i > 0; i--) {
      const is = letter === code[i - 1] ? same : isUnknown ? unknown : 0;
      if (is) most[i] = Math.max(most[i] ?? 0, (most[i - 1] ?? 0) + is);
    }
    // One that is left out changes nothing of what came before it.
    for (let i = 1; i <= size; i++) most[i] = Math.max(most[i] ?? 0, most[i - 1] ?? 0);
  }
  return most[size] ?? 0;
}
function isMostOf(text: string, code: string): boolean {
  return enough.some(({ of, within, step }) => {
    for (let at = 0; at === 0 || at + within - step < text.length; at += step)
      if (inOrder(text.slice(at, at + within), code) >= of) return true;
    return false;
  });
}
/** Whether these letters stand next to each other in a text. One of four can be a sign. */
function hasPart(text: string, part: string): boolean {
  for (let from = 0; from + part.length <= text.length; from++) {
    let signs = 0;
    let i = 0;
    for (; i < part.length; i++) {
      const one = text[from + i] ?? "";
      if (one === part[i]) continue;
      if (!/[?~]/.test(one) || ++signs * 4 > part.length) break;
    }
    if (i === part.length) return true;
  }
  return false;
}
/**
 * Whether somebody could have a code from these names: most of it stands in one of them, or all of it
 * in parts of three letters or more, whichever names those are in.
 */
export function holdCode(names: Iterable<string>, code: string): boolean {
  const wanted = coded(code.toUpperCase().replace(/[^A-Z0-9]/g, ""));
  const texts = [...new Set([...names].map((one) => coded(readAll([...one]).join(""))))];
  if (texts.some((text) => isMostOf(text, wanted))) return true;
  const ends = new Set([0]);
  for (let to = 3; to <= size; to++)
    for (const from of ends)
      if (to - from >= 3 && texts.some((text) => hasPart(text, wanted.slice(from, to)))) {
        ends.add(to);
        break;
      }
  return ends.has(size);
}

/** A piece of a name between two spaces, dashes or changes from small to capital letters. */
type Piece = { from: number; to: number; text: string; word: number; odd: number };
/** Whether people could say it. Only in a short one is Y a vowel. */
const isWord = (text: string, share: number) =>
  text.replace(text.length > 3 ? /[^AEIOU]/g : /[^AEIOUY]/g, "").length * share >= text.length;

/** How much of a piece isn't in a word that people know. */
function oddIn(text: string, original: string, isGlued: boolean): number {
  // A word in another script, even if some of its letters look like Latin ones. One or two of them
  // between digits can stand for others.
  if (text.includes("~") && !/\p{Script=Latin}/u.test(original)) {
    const digits = text.replace(/\D/g, "").length;
    return digits && text.length - digits <= 2 ? text.length : digits;
  }
  if (!/[0-9?]/.test(text))
    return text.length >= (isGlued ? 3 : 2) && isWord(text, 8) ? 0 : text.length;
  const known = (text.match(/[A-Z]{5,}/g) ?? []).filter((one) => isWord(one, 5));
  const odd = text.length - known.join("").length;
  // A word can have the first letters of a code right behind it, so then all of it counts.
  return odd >= 7 ? text.length : odd;
}
function piecesOf(all: readonly string[]): Piece[] {
  const pieces: Piece[] = [];
  const letters = readAll(all);
  let word = -1;
  let from = -1;
  const ends = (to: number, isGlued: boolean) => {
    if (from < 0) return;
    const part = all.slice(from, to);
    const text = letters.slice(from, to).join("");
    pieces.push({ from, to, text, word, odd: oddIn(text, part.join(""), isGlued) });
    from = -1;
  };
  let glued = false;
  for (const [i, one] of all.entries()) {
    const isPart = /[\p{M}'\u2019]/u.test(one) ? from >= 0 : letters[i] !== "";
    if (!isPart) {
      ends(i, glued);
      glued = false;
      continue;
    }
    const isSign = !/[\p{L}\p{M}\p{N}'\u2019]/u.test(one);
    const isBehind = from >= 0 && !/[\p{L}\p{M}\p{N}'\u2019]/u.test(all[i - 1] ?? "");
    const isCapital = /\p{Lu}/u.test(one) && /\p{Ll}/u.test(all[i - 1] ?? "");
    if (from >= 0 && (isCapital || isSign || isBehind)) {
      ends(i, true);
      glued = true;
      from = i;
    } else if (from < 0) {
      from = i;
      word++;
    }
  }
  ends(all.length, glued);
  // Signs by themselves, such as stars and small pictures, are nobody's letters.
  const known = new Set(pieces.flatMap(({ text, word }) => (/[^?]/.test(text) ? [word] : [])));
  return pieces.map((one) => (known.has(one.word) ? one : { ...one, odd: 0 }));
}

/** What stands between two spaces or dashes, whichever letters in it are capital ones. */
const wordsOf = (pieces: readonly Piece[]): Piece[] =>
  [...groups(pieces, ({ word }) => String(word)).values()].map((some) => ({
    ...{ word: some[0]?.word ?? 0, from: some[0]?.from ?? 0, to: some.at(-1)?.to ?? 0 },
    text: some.map(({ text }) => text).join(""),
    odd: some.reduce((sum, { odd }) => sum + odd, 0),
  }));
/** Those one after the other that have as many letters as a code, and could be one. */
function* runsOf(pieces: readonly Piece[]): Generator<Piece[]> {
  for (const [i] of pieces.entries()) {
    let count = 0;
    const some: Piece[] = [];
    // No run has more pieces than a code has letters.
    for (const one of pieces.slice(i, i + size)) {
      if (count >= size || /[~U]/.test(one.text)) break;
      some.push(one);
      count += one.text.length;
    }
    if (count === size) yield some;
  }
}
/** Which pieces would give a code to whoever reads the name. */
function hiddenIn(all: readonly string[], pieces: readonly Piece[]): Set<Piece> {
  const odd = pieces.filter((one) => one.odd);
  const gone = new Uint8Array(all.length);
  const hides = (some: readonly Piece[]) => {
    for (const { from, to } of some) gone.fill(1, from, to);
  };
  // As many letters as a code has, wherever they stand. With hardly a letter it's a model or a year.
  const count = (some: readonly Piece[]) => some.reduce((sum, one) => sum + one.odd, 0);
  const isMixed = ({ text }: Piece) => /\d/.test(text) && /\D/.test(text);
  const letters = odd.flatMap(({ text }) => text.match(/\D/g) ?? []).length;
  if (count(odd) >= size && (letters >= 5 || count(odd.filter(isMixed)) >= size)) hides(odd);
  const words = wordsOf(pieces);
  for (const some of [...runsOf(pieces), ...runsOf(words)]) {
    const inWords = some.reduce((sum, { text, odd }) => sum + (odd ? 0 : text.length), 0);
    const isEven = some.every(({ text }) => text.length === some[0]?.text.length);
    const isMarked = some.every(
      ({ to }, i) => !some[i + 1] || /\S/.test(all.slice(to, some[i + 1]?.from).join("")),
    );
    // Written like a code, it's one, even if its parts are words by chance.
    if (isEven && some.length === 3 && isMarked) hides(some);
    // A sign that binds a word to something else, as in C3P0+work.
    else if (some.some(({ text }) => text.includes("?")) && count(some) < size) continue;
    else if (inWords > 4 && !isEven) continue;
    else if (!inWords && isEven) hides(some);
    else if (
      some.some(({ text, odd }) => odd && /[A-Z]/.test(text) && (isEven || /\d|^.{4,}$/.test(text)))
    )
      hides(some.filter(({ odd }) => odd));
  }
  return new Set(pieces.filter(({ from }) => gone[from]));
}

/** A computer's name without anything in it that reads like a code. Most names stay as they are. */
export function withoutCode(name: string): string {
  const all = [...name];
  const pieces = piecesOf(all);
  const hidden = hiddenIn(all, pieces);
  if (!hidden.size) return name;
  let text = "";
  let at = 0;
  let isAfter = false;
  for (const one of pieces) {
    if (hidden.has(one)) {
      if (!isAfter) text += `${all.slice(at, one.from).join("")}…`;
      isAfter = true;
    } else {
      text += all.slice(at, one.to).join("");
      isAfter = false;
    }
    at = one.to;
  }
  return text + all.slice(at).join("");
}

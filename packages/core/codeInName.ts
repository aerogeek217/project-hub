import { groups } from "./trust";

/*
 * A computer's code inside a name (B212, S07). The owner compares a code with what the other
 * computer shows on its own screen. A name comes through the server, so where Hub shows one it never
 * has anything in it that reads like a code. It stays the computer's name all the same.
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

/**
 * One character as what it's read as: capital letters and digits, `~` for a letter that can't be one of
 * them, `?` for one that Hub doesn't know, or nothing.
 */
function read(one: string): string {
  if (one < "\x80") return twins.get(one) ?? (/[a-z0-9]/i.test(one) ? one.toUpperCase() : "");
  const at = one.codePointAt(0) ?? 0;
  const letter = framed.find((from) => at >= from && at < from + 26);
  if (letter) return String.fromCharCode(65 + at - letter);
  const digit = ringed.find((from) => at >= from && at < from + 9);
  if (digit) return String(1 + at - digit);
  return [...one.normalize("NFKD")]
    .map((part) => {
      const same = twins.get(part) ?? twins.get(part.toUpperCase()) ?? part.toUpperCase();
      if (/^[A-Z0-9]+$/.test(same)) return same;
      if (/\p{M}/u.test(part) || !/[\p{Alphabetic}\p{N}]/u.test(part)) return "";
      return elsewhere.test(part) ? "~" : "?";
    })
    .join("");
}

/** So many letters and digits has a code. */
const size = 12;
/** The letters of a code in what was read: O is 0, and I and L are 1. The alphabet has no U. */
const coded = (text: string) => text.replace(/O/g, "0").replace(/[IL]/g, "1");

/** Whether a code can be read out of a name, whatever else stands before, between or after its letters. */
export function holdsCode(name: string, code: string): boolean {
  const wanted = coded(code.toUpperCase().replace(/[^A-Z0-9]/g, ""));
  let had = 0;
  for (const letter of coded([...name].map(read).join(""))) if (letter === wanted[had]) had++;
  return had === wanted.length;
}

/** A piece of a name between two spaces, dashes or changes from small to capital letters. */
type Piece = { from: number; to: number; text: string; word: number; odd: number };
/** Whether people could say it. Only in a short one is Y a vowel. */
const isWord = (text: string, share: number) =>
  text.replace(text.length > 3 ? /[^AEIOU]/g : /[^AEIOUY]/g, "").length * share >= text.length;

/** How much of a piece isn't in a word that people know. */
function oddIn(text: string, original: string, isGlued: boolean): number {
  // A word in another script, even if some of its letters look like Latin ones.
  if (text.includes("~") && !/\p{Script=Latin}/u.test(original))
    return text.replace(/\D/g, "").length;
  if (!/[0-9?]/.test(text))
    return text.length >= (isGlued ? 3 : 2) && isWord(text, 8) ? 0 : text.length;
  const known = (text.match(/[A-Z]{5,}/g) ?? []).filter((one) => isWord(one, 5));
  const odd = text.length - known.join("").length;
  // A word can have the first letters of a code right behind it, so then all of it counts.
  return odd >= 7 ? text.length : odd;
}
function piecesOf(all: readonly string[]): Piece[] {
  const pieces: Piece[] = [];
  let word = -1;
  let from = -1;
  const ends = (to: number, isGlued: boolean) => {
    if (from < 0) return;
    const part = all.slice(from, to);
    const text = part.map(read).join("");
    pieces.push({ from, to, text, word, odd: oddIn(text, part.join(""), isGlued) });
    from = -1;
  };
  let glued = false;
  for (const [i, one] of all.entries()) {
    const isPart = /[\p{M}'\u2019]/u.test(one) ? from >= 0 : read(one) !== "";
    if (!isPart) {
      ends(i, glued);
      glued = false;
      continue;
    }
    if (from >= 0 && /\p{Lu}/u.test(one) && /\p{Ll}/u.test(all[i - 1] ?? "")) {
      ends(i, true);
      glued = true;
      from = i;
    } else if (from < 0) {
      from = i;
      word++;
    }
  }
  ends(all.length, glued);
  return pieces;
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
    for (const one of pieces.slice(i)) {
      if (count >= size || /[?~U]/.test(one.text)) break;
      some.push(one);
      count += one.text.length;
    }
    if (count === size) yield some;
  }
}
/** Which pieces would give a code to whoever reads the name. */
function hiddenIn(all: readonly string[], pieces: readonly Piece[]): Set<Piece> {
  const odd = pieces.filter((one) => one.odd);
  const hidden = new Set<Piece>();
  const hides = (some: readonly Piece[]) => {
    for (const { from, to } of some)
      for (const one of pieces) if (one.from >= from && one.to <= to) hidden.add(one);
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
    else if (inWords > 4 && !isEven) continue;
    else if (!inWords && isEven) hides(some);
    else if (
      some.some(({ text, odd }) => odd && /[A-Z]/.test(text) && (isEven || /\d|^.{4,}$/.test(text)))
    )
      hides(some.filter(({ odd }) => odd));
  }
  return hidden;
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

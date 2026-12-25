import { unseen } from "../contracts/requests";

/**
 * Text from an agent that the owner may let count for every agent (B156). Whatever in it draws
 * nothing, or turns the reading direction around, could say something to an agent that the owner
 * never saw. So it is shown by its name, and left out of what is saved. Pure.
 */

const names: Record<number, string> = {
  0: "null character",
  7: "bell",
  8: "backspace",
  13: "carriage return",
  27: "escape",
  173: "soft hyphen",
  847: "joiner that shows nothing",
  1564: "Arabic letter mark",
  6158: "Mongolian vowel separator",
  8203: "zero-width space",
  8204: "zero-width non-joiner",
  8205: "zero-width joiner",
  8206: "left-to-right mark",
  8207: "right-to-left mark",
  8232: "line separator",
  8233: "paragraph separator",
  8234: "left-to-right embedding",
  8235: "right-to-left embedding",
  8236: "end of direction change",
  8237: "left-to-right override",
  8238: "right-to-left override",
  8288: "word joiner",
  8294: "left-to-right isolate",
  8295: "right-to-left isolate",
  8296: "direction isolate",
  8297: "end of direction isolate",
  10240: "empty Braille cell",
  12644: "Hangul filler",
  65279: "byte-order mark",
};
function nameOf(code: number) {
  const known = names[code];
  if (known) return known;
  // These can spell out whole words that nobody sees.
  if (code >= 0xe0020 && code <= 0xe007e) return `hidden ${String.fromCodePoint(code - 0xe0000)}`;
  if (code >= 0xe0000 && code <= 0xe007f) return "hidden tag";
  if ((code >= 0xfe00 && code <= 0xfe0f) || (code >= 0xe0100 && code <= 0xe01ef))
    return "variation selector";
  if (code < 32 || (code >= 127 && code < 160)) return "control character";
  return "hidden character";
}
/**
 * In an emoji these two change what is drawn, so there they aren't hidden: the one that asks for the
 * coloured picture, right after it, and the one that joins two of them.
 */
const inEmoji =
  /(?<=\p{Extended_Pictographic})\uFE0F|(?<=[0-9#*])\uFE0F(?=\u20E3)|(?<=\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]?)\u200D(?=\p{Extended_Pictographic})/uy;

/** What Unicode gives nobody to write with. A font draws it in its own way, or not at all. */
const noCharacter = /\p{Noncharacter_Code_Point}/u;
const hides = (char: string) => unseen.test(char) || noCharacter.test(char);

export type TextPart = { text: string } | { hidden: string };
/** The text in the order it stands, with each character that draws nothing apart, by its name. */
export function shownParts(given: string): TextPart[] {
  const text = given.replace(/\r\n/g, "\n");
  const parts: TextPart[] = [];
  let plain = "";
  for (let i = 0; i < text.length; ) {
    const code = text.codePointAt(i) ?? 0;
    const char = String.fromCodePoint(code);
    inEmoji.lastIndex = i;
    if (char === "\n" || char === "\t" || !hides(char) || inEmoji.test(text)) plain += char;
    else {
      if (plain) parts.push({ text: plain });
      plain = "";
      const hex = code.toString(16).toUpperCase().padStart(4, "0");
      parts.push({ hidden: `${nameOf(code)} U+${hex}` });
    }
    i += char.length;
  }
  if (plain) parts.push({ text: plain });
  return parts;
}
export const hiddenCount = (text: string) =>
  shownParts(text).filter((part) => "hidden" in part).length;
/** The text without them, as it is saved. */
export const withoutHidden = (text: string) =>
  shownParts(text)
    .map((part) => ("text" in part ? part.text : ""))
    .join("");

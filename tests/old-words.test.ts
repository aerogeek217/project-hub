import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { appTexts, bare, documentTexts, type Text, texts } from "./fixtures/app-texts";
import { groups, kept } from "./old-words";

/*
 * Words the owner replaced don't come back (PH-88, B183), neither in the texts of the app nor in
 * the documents that tell people what its screens say. The words are in tests/old-words.ts.
 */

const documents = ["GUIDE.md", "CLIENTS.md"];

const lists = Object.values(groups);
const words = new Map(lists.flatMap((list) => list.words ?? []));
const alone = new Map(lists.flatMap((list) => list.alone ?? []));
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The longest first, so that a longer old word isn't taken for a shorter one inside it. */
const anywhere = [...words.keys()].sort((a, b) => b.length - a.length).map(escaped);
const word = new RegExp(`(?<![\\p{L}\\p{N}-])(?:${anywhere.join("|")})(?![\\p{L}\\p{N}-])`, "gu");

function oldWords(file: string, code: string, found: Text[] = texts(file, code)) {
  return found.flatMap(({ at, text }) => {
    const label = [text, bare(text)].find((one) => alone.has(one));
    const old = new Set([...(text.match(word) ?? []), ...(label ? [label] : [])]);
    if (!old.size) return [];
    const line = code.slice(0, at).split("\n").length;
    return [...old].map((one) => {
      const from = Math.max(0, text.indexOf(one) - 40);
      const part = text.slice(from, from + 120);
      return { file, line, old: one, now: words.get(one) ?? alone.get(one), part };
    });
  });
}

const app = appTexts();

test("no text of the app has a word that was replaced (PH-88, B183)", () => {
  const found = app.flatMap(({ file, code, found }) => oldWords(file, code, found));
  const left = found.filter((f) => !kept.some((k) => k.file === f.file && k.old === f.old));
  const said = left.map((f) => `${f.file}:${f.line} "${f.old}" is now "${f.now}": ${f.part}`);
  if (said.length) throw new Error(`Old words are back:\n${said.join("\n")}`);
  // What is kept is still there, so that the list doesn't outlive its reasons.
  for (const k of kept)
    expect(
      found.some((f) => f.file === k.file && f.old === k.old),
      `${k.file}: ${k.old}`,
    ).toBe(true);
});

test("no document that says what is on a screen has one (PH-88, B183)", () => {
  const found = documents.flatMap((file) => {
    const code = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    return oldWords(file, code, documentTexts(code));
  });
  const said = found.map((f) => `${f.file}:${f.line} "${f.old}" is now "${f.now}": ${f.part}`);
  expect(said).toEqual([]);
});

test("no screen has the names that agents have for who approves finished work (B201)", () => {
  // Agents' texts and exports keep them, so this looks at the screens and what they are made of.
  const screen = /^(?:apps\/web\/|packages\/core\/\w+Page\.ts$)/;
  const files = app.filter(({ file }) => screen.test(file));
  expect(files.length).toBeGreaterThan(50);
  const names = /Hands-on|Checkpoints|Delegated|review level/;
  const said = files.flatMap(({ file, found }) =>
    found.filter(({ text }) => names.test(text)).map(({ text }) => `${file}: ${text}`),
  );
  expect(said).toEqual([]);
});

test("it finds an old word in every kind of text, and in nothing else", () => {
  const code = `import { a } from "./Take away";
// Take away
type Kind = "Take away";
const name = "take-away", ticked = "ticked", b = "Take away";
const c = \`Take it from \${name} now\`, f = { also: "Take away" }, g = \`\${name}:ticked\`;
const d = <p className="epic tick">
  Press <b>Give
  access…</b> and tick {name}, or{" "}
  Take
  away.
</p>;
const e = [<i title="Taken away" />, "Part of a set", "Part of…", \`\${name} Part of\`];
const h = [<b>(needed)</b>, <b>Give<i> {name}</i></b>, <b>I’ve checked it</b>];`;
  expect(oldWords("apps/web/made-up.tsx", code).map(({ line, old }) => `${line} ${old}`)).toEqual([
    "4 Take away",
    "5 Take it from {…}",
    "7 tick",
    "7 Take away",
    "7 Give access",
    "12 Part of",
    "12 Part of",
    "13 (needed)",
    "13 Give",
    "13 I've checked it",
  ]);
});

test("no new word is an old one", () => {
  const now = [...words.values(), ...alone.values()];
  const old = now.flatMap((text) => oldWords("new.ts", JSON.stringify(text)));
  expect(old.map((one) => one.part)).toEqual([]);
});

import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "vite";
import { expect, test } from "vitest";
import { groups, kept } from "./old-words";

/*
 * Words the owner replaced don't come back (PH-88, B183). It reads the strings and the JSX text of
 * the app, and neither comments, imports, types nor names in the code. The words are in
 * tests/old-words.ts.
 */

const root = fileURLToPath(new URL("..", import.meta.url));
const places = ["apps/web", "apps/desktop", "packages/core", "packages/contracts"];

type Node = { type: string; start: number; [key: string]: unknown };
type Text = { at: number; text: string };

/** A name in the code, such as "epic-tick": it has no space and no capital letter. */
const isName = (text: string) => !/[\s\p{Lu}]/u.test(text);

/** The texts in a file. "{…}" stands for a value or an element inside one. */
function texts(file: string, code: string): Text[] {
  const found: Text[] = [];
  const { program, errors } = parseSync(file, code);
  if (errors.length) throw new Error(`${file}: ${errors[0]?.message}`);
  const add = (at: number, text: string) => {
    found.push({ at, text: text.replace(/\s+/g, " ").replace(/’/g, "'").trim() });
  };
  const inside = (child: Node) => {
    if (child.type === "JSXText") return String(child.value);
    const { value } = (child.expression ?? {}) as { value?: unknown };
    return typeof value === "string" ? value : "{…}";
  };
  const walk = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const one of value) walk(one);
      return;
    }
    const node = value as Node;
    const { type } = node;
    if (type === "TSLiteralType" || (/^(Import|Export)/.test(type) && node.source)) return;
    if (type === "JSXAttribute" && (node.name as Node).name === "className") return;
    // What the search also finds a page by can be its old name.
    if (type === "Property" && (node.key as Node).name === "also") return;
    if (type === "Literal" && typeof node.value === "string" && !isName(node.value))
      add(node.start, node.value);
    if (type === "TemplateLiteral") {
      const parts = node.quasis as { value: { cooked: string } }[];
      const text = parts.map((part) => part.value.cooked).join("{…}");
      if (!isName(text)) add(node.start, text);
      walk(node.expressions);
      return;
    }
    if (type === "JSXElement" || type === "JSXFragment") {
      // What stands beside each other is one sentence, also around a value or a bold word.
      const children = node.children as Node[];
      const first = children.find((c) => c.type === "JSXText" && String(c.value).trim());
      if (first) add(first.start + String(first.value).search(/\S/), children.map(inside).join(""));
      walk(node.openingElement);
      walk(children.filter((c) => c.type !== "JSXText"));
      return;
    }
    for (const part of Object.values(node)) walk(part);
  };
  walk(program);
  return found;
}

const lists = Object.values(groups);
const words = new Map(lists.flatMap((list) => list.words ?? []));
const alone = new Map(lists.flatMap((list) => list.alone ?? []));
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The longest first, so that a longer old word isn't taken for a shorter one inside it. */
const anywhere = [...words.keys()].sort((a, b) => b.length - a.length).map(escaped);
const word = new RegExp(`(?<![\\p{L}\\p{N}-])(?:${anywhere.join("|")})(?![\\p{L}\\p{N}-])`, "gu");
/** A text without an icon in front of it, words only for screen readers after it, or "…". */
const bare = (text: string) => text.replace(/^(\{…\}\s*)+|(?<=\S)\{…\}$|[\s….:?]+$/gu, "");

function oldWords(file: string, code: string) {
  return texts(file, code).flatMap(({ at, text }) => {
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

test("no text of the app has a word that was replaced (PH-88, B183)", () => {
  const found = places.flatMap((place) =>
    readdirSync(join(root, place), { recursive: true, encoding: "utf8" })
      .filter((name) => /\.tsx?$/.test(name) && !/(^|[\\/])(node_modules|dist)[\\/]/.test(name))
      .flatMap((name) => {
        const path = join(root, place, name);
        const file = relative(root, path).split(sep).join("/");
        return oldWords(file, readFileSync(path, "utf8"));
      }),
  );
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

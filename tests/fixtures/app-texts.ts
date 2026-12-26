import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "vite";

/*
 * The texts of the app and of the documents about it, for tests/old-words.test.ts and
 * tests/guide-names.test.ts. Of the app these are the strings and the JSX text, and neither
 * comments, imports, types nor names in the code. Of a document it's everything but its code.
 */

const root = fileURLToPath(new URL("../..", import.meta.url));
const places = ["apps", "packages"];

type Node = { type: string; start: number; [key: string]: unknown };
export type Text = { at: number; text: string };

/** A name in the code, such as "epic-tick": it has no space and no capital letter. */
const isName = (text: string) => !/[\s\p{Lu}]/u.test(text);

/** The texts in a file. "{…}" stands for a value or an element inside one. */
export function texts(file: string, code: string): Text[] {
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
    // Half of what is in a file, and never with a text inside.
    if (type === "Identifier" || type === "TSTypeAnnotation" || type === "TSTypeReference") return;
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

/** A text without an icon in front of it, words only for screen readers after it, or "…". */
export const bare = (text: string) => text.replace(/^(\{…\}\s*)+|(?<=\S)\{…\}$|[\s….:?]+$/gu, "");

/**
 * Every file of the app that can have texts, with its path from the top of the project and what it
 * has. A file of tests reads them once, before its tests, since that takes longer than any of them.
 */
export const appTexts = () =>
  places.flatMap((place) =>
    readdirSync(join(root, place), { recursive: true, encoding: "utf8" })
      .filter((name) => /\.tsx?$/.test(name) && !/(^|[\\/])(node_modules|dist)[\\/]/.test(name))
      .map((name) => {
        const path = join(root, place, name);
        const file = relative(root, path).split(sep).join("/");
        const code = readFileSync(path, "utf8");
        return { file, code, found: texts(file, code) };
      }),
  );

/** Something bold in a document, and whether a sentence begins with it. */
export type Bold = Text & { begins: boolean };

/** What is bold in a document, on one line each. */
export const bold = (code: string) => inDocument(code).bold;
/** The texts of a document: each line with "{…}" for what is bold in it, and that by itself. */
export function documentTexts(code: string): Text[] {
  const { lines, bold } = inDocument(code);
  return [...lines, ...bold].sort((a, b) => a.at - b.at);
}
function inDocument(code: string) {
  const blank = (part: string) => part.replace(/[^\n]/g, " ");
  const plain = code.replace(/^ *```[\s\S]*?^ *```$/gm, blank).replace(/`[^`\n]*`/g, blank);
  const lines: Text[] = [];
  const bold: Bold[] = [];
  for (const { 0: line, index } of plain.matchAll(/.+/g)) {
    lines.push({ at: index, text: line.replace(/\*\*.+?\*\*/g, "{…}").replace(/’/g, "'") });
    for (const one of line.matchAll(/\*\*(.+?)\*\*/g)) {
      const text = (one[1] ?? "").replace(/’/g, "'").trim();
      const before = line.slice(0, one.index).replace(/^\s*(?:[-*]|\d+\.)\s/, "");
      if (text) bold.push({ at: index + one.index, text, begins: /(?:^|[.!?])\s*$/.test(before) });
    }
  }
  return { lines, bold };
}

import type { Project } from "../contracts";
import { itemNumbers, parseKey, prefixesOf } from "./keys";
import { perProject } from "./tiers";

/** Issue keys in plain text, so that a screen can open what they name (B127, W21). Pure. */

export type KnownItem = { project: string; item: string };
/** What a key such as PH-48 names, or undefined when nothing has it. */
export type KnownKey = (key: string) => KnownItem | undefined;
/** A piece of the text as it stands there, with the item it names when it is a key. */
export type KeyPart = { text: string; to?: KnownItem };

/** A project's items by number, and every prefix it has had. */
const keysIn = perProject((p) => ({
  prefixes: prefixesOf(p).map((prefix) => prefix.toUpperCase()),
  items: new Map([...itemNumbers(p)].map(([id, number]) => [number, id])),
}));
/** Looks keys up as the palette does: in any case, and by a prefix the project had before. */
export function knownKeys(projects: readonly Project[]): KnownKey {
  const owners = new Map<string, Project>();
  // A prefix in use comes before one that another project only had.
  for (const p of projects) if (p.key) owners.set(p.key.toUpperCase(), p);
  for (const p of projects)
    for (const prefix of keysIn(p).prefixes) if (!owners.has(prefix)) owners.set(prefix, p);
  return (key) => {
    const named = parseKey(key);
    const p = named ? owners.get(named.prefix) : undefined;
    const item = p && named ? keysIn(p).items.get(named.number) : undefined;
    return p && item ? { project: p.id, item } : undefined;
  };
}

/**
 * A run of what makes one word, path, address or file name, so that a key inside one is no key.
 * It is a single class, so this takes as long as the text is long.
 */
const runs = /[\p{L}\p{M}\p{N}_\-\u2010\u2011./\\@#=&?%+~$]+/gu;
/** What a sentence can put after a key that would otherwise belong to the run. */
const tail = new Set([".", "?", "-"]);
const number = /^[1-9][0-9]{0,5}$/;
/** The key a piece is, as the catalog has it, with the hyphens that don't break a line. */
function keyOf(piece: string) {
  const key = parseKey(piece.replace(/[\u2010\u2011]/g, "-"));
  return key ? `${key.prefix}-${key.number}` : undefined;
}
/** The keys a run is made of, by where they start: one, or a list such as PH-48/PH-49 or PH-48/49. */
function keysOf(run: string): { at: number; text: string; key: string }[] {
  let at = run.startsWith("#") ? 1 : 0;
  let end = run.length;
  while (end > at && tail.has(run[end - 1] ?? "")) end--;
  const found = [];
  for (const piece of run.slice(at, end).split(/[/&+]/)) {
    const key = keyOf(piece);
    if (key) found.push({ at, text: piece, key });
    // Anything else makes it a path or an address.
    else if (!found.length || !number.test(piece)) return [];
    at += piece.length + 1;
  }
  return found;
}

/**
 * Splits plain text into words and the issue keys that `known` has. Only whole keys count: not in
 * "XPH-48", an address, a path or a file name such as ph-48-notes.md. The parts together are the
 * text, so nothing of it is lost or changed.
 */
export function keyParts(text: string, known: KnownKey): KeyPart[] {
  const parts: KeyPart[] = [];
  let told = 0;
  /** An address goes on until the next space, whatever is in it. */
  let address = 0;
  const space = /\s/g;
  for (const { 0: run, index } of text.matchAll(runs)) {
    if (index < address) continue;
    const next = index + run.length;
    if (text.startsWith("://", next) || /^www\./i.test(run)) {
      space.lastIndex = next;
      address = space.exec(text)?.index ?? text.length;
      continue;
    }
    for (const { at, text: words, key } of keysOf(run)) {
      const to = known(key);
      if (!to) continue;
      const from = index + at;
      if (from > told) parts.push({ text: text.slice(told, from) });
      parts.push({ text: words, to });
      told = from + words.length;
    }
  }
  if (told < text.length) parts.push({ text: text.slice(told) });
  return parts;
}

import { type Project, prefixPattern } from "../contracts";
import { perObject } from "./tiers";

/**
 * Short issue keys (ADR 0029). A project has a prefix such as PS; an item's
 * number is its position among the project's item create events. The UUID
 * stays the identity everywhere; a key is only an alias resolved by the owner.
 */
const keyPattern = /^([A-Za-z][A-Za-z0-9]{1,5})-([1-9][0-9]{0,5})$/;

/** Suggest a prefix from the title's initials, adding letters until it is free. */
export function suggestPrefix(title: string, taken: (prefix: string) => boolean) {
  const ascii = title
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toUpperCase()
    .replace(/^[^A-Z]+/, "");
  const words = ascii.split(/[^A-Z0-9]+/).filter(Boolean);
  const compact = words.join("");
  let base = words
    .map((w) => w[0])
    .join("")
    .slice(0, 4);
  if (base.length < 2) base = compact.slice(0, 2);
  if (!prefixPattern.test(base)) base = "PR";
  const tries = [base];
  for (const c of compact.slice(1)) tries.push(`${base}${c}`.slice(0, 6));
  for (let n = 2; n < 1000; n++) tries.push(`${base.slice(0, 6 - String(n).length)}${n}`);
  for (const candidate of tries)
    if (prefixPattern.test(candidate) && !taken(candidate)) return candidate;
  // Past a thousand look-alike titles, count on in base 36 after the first letter.
  const head = base[0] ?? "P";
  for (let n = 0; n < 36 ** 5; n++) {
    const candidate = `${head}${n.toString(36).toUpperCase().padStart(2, "0")}`;
    if (!taken(candidate)) return candidate;
  }
  throw Error("No free prefix");
}

/** Item number by item ID, in create order starting at 1. Documents have none. */
export const itemNumbers = perObject((p: Pick<Project, "history">): ReadonlyMap<string, number> => {
  const numbers = new Map<string, number>();
  for (const { work } of p.history)
    if (work?.type === "create" && !numbers.has(work.item.id))
      numbers.set(work.item.id, numbers.size + 1);
  return numbers;
});

/** Display key for one item: PS-12, or the first eight ID characters without a prefix. */
export function formatKey(prefix: string | undefined, number: number | undefined, id: string) {
  return prefix && number ? `${prefix}-${number}` : id.slice(0, 8);
}

/** Keys for every item of a project, by item ID. */
export const itemKeys = perObject(
  (p: Pick<Project, "history" | "key">): ReadonlyMap<string, string> => {
    const keys = new Map<string, string>();
    for (const [id, n] of itemNumbers(p)) keys.set(id, formatKey(p.key, n, id));
    return keys;
  },
);

export function parseKey(value: string) {
  const match = keyPattern.exec(value.trim());
  if (!match?.[1] || !match[2]) return null;
  return { prefix: match[1].toUpperCase(), number: Number(match[2]) };
}

/**
 * What a text names: every item key and every ID in it, also as part of a branch such as
 * ps-12-filter or of a picture's name, and with the other hyphens and dashes that some editors
 * write. No part of the pattern can grow, so this takes as long as the text is long.
 */
const named =
  /(?<![a-z0-9])(?:([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})|([a-z][a-z0-9]{1,5})[-\u2010-\u2013]([1-9][0-9]{0,5}))(?![a-z0-9])/gi;
/**
 * What goes on after a key: another number, or the end of a range, as in "PS-2, 3 and 4 to 6". A
 * dash makes a range before a whole key, or between two numbers with nothing around it: "PS-2 - 40
 * tests pass" and "ps-2-40-steps" name one item.
 */
const more =
  /[ \t]{0,2}(?:(to|through|\.{2,3}|[-\u2010-\u2014](?=[ \t]{0,2}[a-z])|(?<![ \t])[-\u2010-\u2014](?=[0-9]{1,6}(?![\w\u2010-\u2014-]|\.\w)))|,? ?(?:and|or)|[,/&+])[ \t]{0,2}([a-z][a-z0-9]{1,5}[-\u2010-\u2013])?([1-9][0-9]{0,5})(?![a-z0-9]|\.\d)/iy;
/** A longer range than this is no list of work someone has in mind. */
const longest = 100;
export function* namesIn(text: string): Generator<string | { prefix: string; number: number }> {
  for (const match of text.matchAll(named)) {
    const [whole, id, letters, first] = match;
    if (id) yield id.toLowerCase();
    if (!letters) continue;
    const prefix = letters.toUpperCase();
    let number = Number(first);
    yield { prefix, number };
    more.lastIndex = match.index + whole.length;
    // A whole key is read by itself, so the list ends there and nothing is read over and over.
    for (let next = more.exec(text), own = true; next && own; next = own ? more.exec(text) : null) {
      const [, range, key, digits] = next;
      const to = Number(digits);
      own = !key;
      if (range && to - number <= longest)
        for (let n = number + 1; n < to; n++) yield { prefix, number: n };
      if (own) yield { prefix, number: to };
      number = to;
    }
  }
}

/** The project prefix in an item's key, or in a requirement's, such as PS-R3 (B62). */
export function prefixIn(value: string) {
  const match = /^([A-Za-z][A-Za-z0-9]{1,5})-R?[1-9][0-9]{0,5}$/i.exec(value.trim());
  return match?.[1]?.toUpperCase();
}

/** Item ID for a number, or undefined. */
export function itemByNumber(p: Pick<Project, "history">, number: number) {
  for (const [id, n] of itemNumbers(p)) if (n === number) return id;
  return undefined;
}

/** Every prefix a project has had, current first: retired ones stay as aliases. */
export function prefixesOf(p: Pick<Project, "history" | "key">) {
  const seen = new Set<string>(p.key ? [p.key] : []);
  for (const { before, after } of p.history) {
    if (before?.key) seen.add(before.key);
    if (after.key) seen.add(after.key);
  }
  return [...seen];
}

/** A project's folder name: its key, or a stable name from its ID when it has none. */
export function folderKey(p: Pick<Project, "id" | "key">) {
  if (p.key) return p.key;
  const id = p.id
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 8)
    .toLowerCase();
  return `project-${id || "unnamed"}`;
}

/** Prefixes held by any project, current or retired, except `except`. */
export function takenPrefixes(
  projects: Pick<Project, "history" | "key" | "id">[],
  except?: string,
) {
  const taken = new Set<string>();
  for (const p of projects) if (p.id !== except) for (const k of prefixesOf(p)) taken.add(k);
  return taken;
}

/**
 * Assign missing prefixes in creation order, as the schema upgrade does.
 * Returns the projects with `key` set; ones that had a key are unchanged.
 */
export function assignPrefixes<T extends Pick<Project, "history" | "key" | "id" | "title">>(
  projects: T[],
) {
  const taken = takenPrefixes(projects);
  const created = (p: T) => p.history[0]?.at ?? "";
  const order = [...projects].sort((a, b) => created(a).localeCompare(created(b)));
  const assigned = new Map<string, string>();
  for (const p of order) {
    if (p.key) continue;
    const key = suggestPrefix(p.title, (k) => taken.has(k));
    taken.add(key);
    assigned.set(p.id, key);
  }
  return projects.map((p) => (assigned.has(p.id) ? { ...p, key: assigned.get(p.id) } : p));
}

/** A prefix that another project holds, current or retired. */
export class PrefixTaken extends Error {
  constructor(
    readonly prefix?: string,
    /** The project that has it. */
    readonly projectId?: string,
  ) {
    super("Prefix taken");
  }
}

/** Branch name for an item: the key, then a short ASCII slug of the title (ps-12-filter-sweep). */
export function branchName(key: string, title: string) {
  const slug = title
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug ? `${key.toLowerCase()}-${slug}` : key.toLowerCase();
}

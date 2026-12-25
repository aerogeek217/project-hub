import { type Budget, CantTell } from "./gitFiles";

/**
 * What .gitignore files say (B164), by Git's own rules: the last line that fits counts, and a file
 * further down counts before one further up. It works on bytes, as Git does. There is no regular
 * expression made from a line, and the work for one is bounded by its length times the name's, so
 * a line made to be slow can't stop Hub.
 */
type Line = {
  text: string;
  not: boolean;
  folder: boolean;
  /** It has no slash, so it goes by the name alone, at any depth. */
  name: boolean;
  /** Nothing in it stands for anything else. */
  plain: boolean;
  /** How much of it comes before the first letter that does. Git holds that beside a path first. */
  start: number;
};
export type Lines = { base: string; lines: Line[] };

const longest = 1024;
/** Text as one letter for each byte. */
const bytes = (text: string) =>
  /^[\0-\x7f]*$/.test(text) ? text : Buffer.from(text).toString("latin1");

/** The lines of one file, for the folder it is in: "" or "docs/". */
export function ignoreLines(data: Buffer, base: string): Lines {
  const lines: Line[] = [];
  const text = data.toString("latin1").replace(/^\xef\xbb\xbf/, "");
  for (const raw of text.split("\n")) {
    let line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (!line || line.startsWith("#")) continue;
    line = trimmed(line);
    const not = line.startsWith("!");
    if (not) line = line.slice(1);
    const folder = line.endsWith("/");
    if (folder) line = line.slice(0, -1);
    if (!line) continue;
    if (line.length > longest || lines.length >= 10_000) throw new CantTell("big");
    const name = !line.includes("/");
    if (line.startsWith("/")) line = line.slice(1);
    const start = line.search(/[*?[\\]/);
    lines.push({ text: line, not, folder, name, plain: start < 0, start });
  }
  return { base: bytes(base), lines };
}
/** Without the spaces at its end, except one that a backslash keeps. */
function trimmed(line: string) {
  let end = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === "\\") {
      i++;
      if (i >= line.length) return line;
      end = i + 1;
    } else if (line[i] !== " ") end = i + 1;
  }
  return line.slice(0, end);
}

/** Whether the lines leave out a path, or nothing when none of them is about it. */
export function ignoredBy(
  all: readonly Lines[],
  path: string,
  folder: boolean,
  anyCase: boolean,
  budget: Budget,
): boolean | undefined {
  const text = bytes(path);
  const name = text.slice(text.lastIndexOf("/") + 1);
  for (let i = all.length - 1; i >= 0; i--) {
    const { base, lines } = all[i] as Lines;
    for (let n = lines.length - 1; n >= 0; n--) {
      const line = lines[n] as Line;
      if (line.folder && !folder) continue;
      budget.check();
      const about = line.name ? name : text.slice(base.length);
      const fits = line.plain
        ? equal(line.text, about, anyCase)
        : line.name
          ? wildmatch(line.text, about, false, anyCase)
          : equal(line.text.slice(0, line.start), about.slice(0, line.start), anyCase) &&
            wildmatch(line.text.slice(line.start), about.slice(line.start), true, anyCase);
      if (fits) return !line.not;
    }
  }
  return undefined;
}
const lower = (text: string) => text.replace(/[A-Z]/g, (c) => c.toLowerCase());
const equal = (a: string, b: string, anyCase: boolean) =>
  a === b || (anyCase && a.length === b.length && lower(a) === lower(b));

const classes: Record<string, { test(letter: string): boolean }> = {
  alnum: /[A-Za-z0-9]/,
  alpha: /[A-Za-z]/,
  blank: /[ \t]/,
  cntrl: { test: (letter) => letter < " " || letter === "\u007f" },
  digit: /[0-9]/,
  graph: /[!-~]/,
  lower: /[a-z]/,
  print: /[ -~]/,
  punct: /[!-/:-@[-`{-~]/,
  space: /[ \t-\r]/,
  upper: /[A-Z]/,
  xdigit: /[0-9A-Fa-f]/,
};

/**
 * Whether a pattern fits a text, as Git's wildmatch has it. With `paths`, only ** between slashes
 * goes over a slash. Every place in both is worked out once.
 */
export function wildmatch(pattern: string, text: string, paths: boolean, anyCase: boolean) {
  if (anyCase) text = lower(text);
  const wide = text.length + 1;
  if (pattern.length * wide > 4_000_000) throw new CantTell("big");
  /** 0 not known, 1 fits, 2 doesn't. */
  const known = new Uint8Array((pattern.length + 1) * wide);
  const queue: [number, number][] = [[0, 0]];
  // Going through the places that can be reached, without calling itself, so a long one is no harm.
  while (queue.length) {
    const [p, t] = queue.pop() as [number, number];
    const place = p * wide + t;
    if (known[place]) continue;
    known[place] = 2;
    const c = pattern[p];
    if (c === undefined) {
      if (t === text.length) return true;
      continue;
    }
    const at = text[t];
    if (c === "*") {
      let end = p;
      while (pattern[end] === "*") end++;
      const two = end - p > 1;
      const next = pattern[end];
      const before = p === 0 || pattern[p - 1] === "/";
      const after =
        next === undefined || next === "/" || (next === "\\" && pattern[end + 1] === "/");
      const over = !paths || (two && before && after);
      // Between slashes it may also stand for no folder at all.
      if (two && paths && over && next === "/" && (t === 0 || text[t - 1] === "/"))
        queue.push([end + 1, t]);
      queue.push([end, t]);
      // From here on it stays at this star, one letter further.
      if (at !== undefined && (over || at !== "/")) {
        const stay = p * wide + t + 1;
        if (!known[stay]) queue.push([p, t + 1]);
      }
      continue;
    }
    if (at === undefined) continue;
    if (c === "?") {
      if (!paths || at !== "/") queue.push([p + 1, t + 1]);
      continue;
    }
    if (c === "[") {
      const set = inSet(pattern, p, at, anyCase);
      if (set?.fits && (!paths || at !== "/")) queue.push([set.end, t + 1]);
      continue;
    }
    if (c === "\\") {
      if (pattern[p + 1] === at) queue.push([p + 2, t + 1]);
      continue;
    }
    if ((anyCase ? lower(c) : c) === at) queue.push([p + 1, t + 1]);
  }
  return false;
}

/** Whether a letter is in the set that starts here, and where the set ends. Nothing without an end. */
function inSet(pattern: string, start: number, at: string, anyCase: boolean) {
  let i = start + 1;
  const not = pattern[i] === "!" || pattern[i] === "^";
  if (not) i++;
  let fits = false;
  let last = "";
  for (let first = true; ; first = false) {
    let c = pattern[i];
    if (c === undefined) return undefined;
    if (c === "]" && !first) break;
    if (c === "-" && last && pattern[i + 1] !== undefined && pattern[i + 1] !== "]") {
      c = pattern[++i];
      if (c === "\\") c = pattern[++i];
      if (c === undefined) return undefined;
      if (at >= last && at <= c) fits = true;
      if (anyCase && /[a-z]/.test(at)) {
        const big = at.toUpperCase();
        if (big >= last && big <= c) fits = true;
      }
      last = "";
      i++;
      continue;
    }
    if (c === "[" && pattern[i + 1] === ":") {
      const end = pattern.indexOf("]", i + 2);
      if (end < 0) return undefined;
      if (end > i + 2 && pattern[end - 1] === ":") {
        const name = pattern.slice(i + 2, end - 1);
        const set = Object.hasOwn(classes, name) ? classes[name] : undefined;
        if (!set) return undefined;
        if (set.test(at) || (name === "upper" && anyCase && /[a-z]/.test(at))) fits = true;
        last = "";
        i = end + 1;
        continue;
      }
      // Git takes one that isn't closed as the letter it starts with.
      if (at === "[") fits = true;
      last = "[";
      i++;
      continue;
    }
    if (c === "\\") {
      c = pattern[++i];
      if (c === undefined) return undefined;
    }
    if (c === at) fits = true;
    last = c;
    i++;
  }
  return { fits: fits !== not, end: i + 1 };
}

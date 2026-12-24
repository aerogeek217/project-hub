import {
  type DocEntry,
  type DocHit,
  type DocLimits,
  type DocRefusal,
  type DocsIndex,
  docLimits,
  docPathLength,
} from "../contracts/docs";

/**
 * Docs from linked folders (ADR 0044, B66): which names count as documents,
 * their titles and headings, and search over whatever projects are indexed.
 * Pure functions; packages/platform does the reading.
 */

/** Top-level folders whose Markdown counts, down to `docDepth` folders. */
export const docFolders = new Set([
  "docs",
  "doc",
  "documentation",
  "adr",
  "adrs",
  "decisions",
  "architecture",
  "design",
  "rfcs",
]);
const buildFolder = /^(?:node_modules|vendor|dist|build|target|__pycache__)$/i;
const markdown = /\.(?:md|markdown)$/i;
const readme = /^readme\.(?:md|markdown)$/i;
const reserved = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;

/**
 * A name Hub will read, on every platform: 1 to 255 characters, no control or
 * format (direction) characters, no separators, and nothing Windows would
 * treat as a device, a stream or an alias (`CON.md`, `a:b.md`, `notes.md.`).
 */
export function plainName(name: string) {
  return (
    name.length >= 1 &&
    name.length <= 255 &&
    name !== "." &&
    name !== ".." &&
    !/[\p{Cc}\p{Cf}\u2028\u2029/\\<>:"|?*]/u.test(name) &&
    !/[. ]$/.test(name) &&
    !reserved.test(name)
  );
}

type Limits = Pick<DocLimits, "docDepth" | "readmeDepth">;
const underDocs = (top: string) => docFolders.has(top.toLowerCase());

function wantsFolder(folder: readonly string[], name: string, limits: Limits) {
  const depth = folder.length + 1;
  return depth <= (underDocs(folder[0] ?? name) ? limits.docDepth : limits.readmeDepth);
}
function wantsFile(folder: readonly string[], name: string, limits: Limits) {
  if (!markdown.test(name)) return false;
  const top = folder[0];
  if (top === undefined) return true;
  if (underDocs(top)) return folder.length <= limits.docDepth;
  return readme.test(name) && folder.length <= limits.readmeDepth;
}

/** What a directory entry is, from its listing: links are never resolved. */
export type DocKind = "file" | "folder" | "link" | "other";
export type DocVerdict = "doc" | "enter" | "skip" | DocRefusal;

/**
 * What to do with one entry of a linked folder. `folder` is the path of the
 * folder being listed, below the location root. Hidden names, build folders
 * and names outside the rule are skipped quietly; a link, a special file or an
 * odd name where a document or folder would count is refused, to be listed as
 * left out.
 */
export function docVerdict(
  folder: readonly string[],
  name: string,
  kind: DocKind,
  limits: Limits = docLimits,
): DocVerdict {
  if (name.startsWith(".") || buildFolder.test(name)) return "skip";
  const wanted =
    kind === "folder"
      ? wantsFolder(folder, name, limits)
      : kind === "link"
        ? wantsFile(folder, name, limits) || wantsFolder(folder, name, limits)
        : wantsFile(folder, name, limits);
  if (!wanted) return "skip";
  if (!plainName(name)) return "name";
  if (kind === "link") return "link";
  if (kind === "other") return "not-plain";
  return kind === "folder" ? "enter" : "doc";
}

/** Whether a stored `/`-separated path names a document under the rule, folder by folder. */
export function docPathRule(path: string, limits: Limits = docLimits) {
  if (!path || path.length > docPathLength) return false;
  const parts = path.split("/");
  const name = parts.pop() ?? "";
  for (let i = 0; i < parts.length; i++)
    if (docVerdict(parts.slice(0, i), parts[i] ?? "", "folder", limits) !== "enter") return false;
  return docVerdict(parts, name, "file", limits) === "doc";
}

const control = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;

/** Link text for links and images, and emphasis markers removed, outside code spans. */
function plainInline(text: string) {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/!?\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/(?<!\\)(?:\*\*|~~)/g, "")
    .replace(/(^|[\s(])\*+(?=\S)/g, "$1")
    .replace(/([^\s\\])\*+(?=$|[\s).,:;!?])/g, "$1")
    .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, "$1");
}

/** A line of text as plain words: inline Markdown dropped, control characters spaced, capped. */
export function clean(raw: string, max: number) {
  // Cap before any pattern runs, so a long line cannot make the replacements slow.
  const capped = raw.slice(0, max * 4).replace(control, " ");
  const text = capped
    .split(/`+/)
    .map((part, i) => (i % 2 ? part : plainInline(part)))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return text.slice(0, max).trim();
}

function atx(line: string) {
  let level = 0;
  while (level < line.length && line[level] === "#") level++;
  if (level < 1 || level > 6) return undefined;
  const after = line[level];
  if (after !== undefined && after !== " " && after !== "\t") return undefined;
  let text = line.slice(level).trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") end--;
  if (end === 0) text = "";
  else if (end < text.length && /\s/.test(text[end - 1] ?? "")) text = text.slice(0, end).trim();
  return { level, text };
}
function fenceOf(line: string) {
  const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
  return mark ? { char: mark[0], length: mark.length } : undefined;
}
function closes(line: string, open: { char?: string; length: number }) {
  const mark = /^ {0,3}(`+|~+)\s*$/.exec(line)?.[1];
  return !!mark && mark[0] === open.char && mark.length >= open.length;
}
/** A line that could be the text of a setext heading: not blank, indented code, a list, quote, table or HTML. */
function paragraph(line: string) {
  const text = line.trim();
  if (!text || /^(?: {4}|\t)/.test(line)) return undefined;
  if (/^(?:[>|<]|[-*+](?:\s|$)|\d{1,9}[.)](?:\s|$))/.test(text)) return undefined;
  return text;
}
function stem(fileName: string, max: number) {
  return clean(fileName.replace(markdown, ""), max) || clean(fileName, max) || "Untitled";
}

/**
 * A document's title and headings from the start of its text, in one pass
 * line by line: ATX and setext headings, skipping fenced code and front
 * matter. The title is the first level-one heading, else the file name
 * without its extension. No Markdown library and no backtracking patterns.
 */
export function docOutline(
  text: string,
  fileName: string,
  limits: Pick<DocLimits, "headings" | "headingLength"> = docLimits,
) {
  const max = limits.headingLength;
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  let title: string | undefined;
  const headings: string[] = [];
  const add = (raw: string, level: number) => {
    const heading = clean(raw, max);
    if (!heading) return;
    if (level === 1 && title === undefined) title = heading;
    else if (headings.length < limits.headings) headings.push(heading);
  };
  let start = 0;
  if (lines[0]?.trimEnd() === "---") {
    const end = lines.findIndex((line, i) => i > 0 && /^(?:---|\.\.\.)\s*$/.test(line));
    if (end > 0) start = end + 1;
  }
  let fence: { char?: string; length: number } | undefined;
  let previous: string | undefined;
  for (let i = start; i < lines.length; i++) {
    if (title !== undefined && headings.length >= limits.headings) break;
    const line = lines[i] ?? "";
    if (fence) {
      if (closes(line, fence)) fence = undefined;
      previous = undefined;
      continue;
    }
    const opened = fenceOf(line);
    if (opened) {
      fence = opened;
      previous = undefined;
      continue;
    }
    const indent = /^ {0,3}/.exec(line)?.[0].length ?? 0;
    const body = line.slice(indent);
    if (!body.startsWith(" ") && !body.startsWith("\t")) {
      const heading = atx(body);
      if (heading) {
        add(heading.text, heading.level);
        previous = undefined;
        continue;
      }
      if (previous !== undefined && /^(?:=+|-+)\s*$/.test(body)) {
        add(previous, body[0] === "=" ? 1 : 2);
        previous = undefined;
        continue;
      }
    }
    previous = paragraph(line);
  }
  return { title: title ?? stem(fileName, max), headings };
}

const fold = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/**
 * Documents matching every word of the query in their title, path or a
 * heading, ignoring case and accents. Title matches come first, then path,
 * then heading, then shorter paths. Searches only the indexes it is given:
 * the caller passes the projects indexed this session, never a fresh scan.
 */
export function docSearch(indexes: Iterable<DocsIndex>, query: string, limit = 8): DocHit[] {
  const folded = fold(query).trim();
  if (folded.length < 3) return [];
  const words = folded.split(/\s+/);
  const hits: (DocHit & { rank: number })[] = [];
  for (const index of indexes)
    for (const doc of index.docs) {
      const title = fold(doc.title);
      const path = fold(doc.path);
      const hit = { projectId: index.projectId, id: doc.id, title: doc.title, path: doc.path };
      const notTitle = words.filter((w) => !title.includes(w));
      if (!notTitle.length) {
        hits.push({ ...hit, rank: 0 });
        continue;
      }
      const rest = notTitle.filter((w) => !path.includes(w));
      if (!rest.length) {
        hits.push({ ...hit, rank: 1 });
        continue;
      }
      const headings = doc.headings.map(fold);
      if (!rest.every((w) => headings.some((h) => h.includes(w)))) continue;
      // The first heading holding every remaining word, else the first holding one.
      const all = headings.findIndex((h) => rest.every((w) => h.includes(w)));
      const heading =
        doc.headings[all >= 0 ? all : headings.findIndex((h) => h.includes(rest[0] ?? ""))];
      hits.push({ ...hit, ...(heading ? { heading } : {}), rank: 2 });
    }
  return hits
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        a.path.length - b.path.length ||
        a.path.localeCompare(b.path) ||
        a.projectId.localeCompare(b.projectId),
    )
    .slice(0, limit)
    .map(({ rank: _, ...hit }) => hit);
}

/**
 * The index as the Docs list shows it: one group per location, in the
 * project's order, then one per folder, the top level ("") first.
 */
export function docGroups(index: DocsIndex) {
  return index.locations.map((location) => {
    const folders = new Map<string, DocEntry[]>();
    for (const doc of index.docs) {
      if (doc.locationId !== location.locationId) continue;
      const slash = doc.path.lastIndexOf("/");
      const folder = slash < 0 ? "" : doc.path.slice(0, slash);
      folders.set(folder, [...(folders.get(folder) ?? []), doc]);
    }
    return {
      location,
      folders: [...folders]
        .sort(([a], [b]) => Number(a !== "") - Number(b !== "") || a.localeCompare(b))
        .map(([folder, docs]) => ({
          folder,
          docs: docs.sort((a, b) => a.path.localeCompare(b.path)),
        })),
    };
  });
}

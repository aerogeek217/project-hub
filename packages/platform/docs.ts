import { createHash } from "node:crypto";
import { type BigIntStats, constants } from "node:fs";
import { lstat, open, opendir } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import {
  type DocEntry,
  type DocLimits,
  type DocLocation,
  type DocProblem,
  type DocRefusal,
  type DocsIndex,
  docEntry,
  docLimits,
  docPathLength,
  docsIndex,
} from "../contracts/docs";
import type { Location } from "../contracts/locations";
import { type DocKind, docOutline, docPathRule, docVerdict } from "../core/docs";
import { syncedService } from "../core/syncFolder";
import { checkLocation, validatePath } from "./locations";

/**
 * Reads Markdown from a project's linked folders (ADR 0044, B66). Read-only:
 * nothing here opens a file for writing, creates, renames or deletes, and no
 * program runs. Every location passes the location check first. Names are
 * checked with lstat and links are listed as left out, never followed; files
 * open without following links and must be the plain, single-link file that
 * was checked; folders on another device are not entered; and the folders
 * above a file are checked again after it is read. Counts, depth, bytes and
 * time are bounded by `docLimits`.
 */
const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const key = (info: BigIntStats) => `${info.dev}:${info.ino}`;
const shown = (parts: readonly string[]) =>
  parts
    .join("/")
    .replace(/[\p{Cc}\p{Cf}]/gu, "\uFFFD")
    .slice(0, docPathLength);

class Refused extends Error {
  constructor(public reason: DocRefusal) {
    super(reason);
  }
}
function refusal(error: unknown): DocRefusal {
  if (error instanceof Refused) return error.reason;
  return (error as NodeJS.ErrnoException)?.code === "ELOOP" ? "link" : "unreadable";
}

/** A document's opaque ID: the start of a SHA-256 over its location ID and relative path. */
export function docIdOf(locationId: string, path: string) {
  return createHash("sha256").update(`${locationId}\n${path}`).digest("hex").slice(0, 32);
}

/** Whether each folder from the location root down to `folder` is still the plain folder recorded. */
async function same(root: string, folder: readonly string[], chain: readonly string[]) {
  let at = root;
  for (let i = 0; i <= folder.length; i++) {
    if (i) at = join(at, folder[i - 1] ?? "");
    const info = await lstat(at, { bigint: true });
    if (info.isSymbolicLink() || !info.isDirectory() || key(info) !== chain[i]) return false;
  }
  return true;
}

/**
 * One folder's entries, at most `max`, sorted by name. Link targets are never
 * looked at. With `counts`, only the names it takes are entries, and `others`
 * holds the first `max` of the rest, which use up none of the room.
 */
async function listing(path: string, max: number, counts?: (name: string) => boolean) {
  const entries: { name: string; kind: DocKind }[] = [];
  const others: typeof entries = [];
  let more = false;
  const dir = await opendir(path, { bufferSize: 64 });
  try {
    for (let entry = await dir.read(); entry; entry = await dir.read()) {
      const list = counts && !counts(entry.name) ? others : entries;
      if (list.length >= max) {
        if (list === others) continue;
        more = true;
        break;
      }
      list.push({
        name: entry.name,
        kind: entry.isSymbolicLink()
          ? "link"
          : entry.isDirectory()
            ? "folder"
            : entry.isFile()
              ? "file"
              : "other",
      });
    }
  } finally {
    await dir.close();
  }
  for (const list of [entries, others])
    list.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { entries, others, more };
}

/** Opens a checked file without following links and reads at most `max` bytes from its start. */
async function readStart(path: string, info: BigIntStats, max: number) {
  const file = await open(path, flags);
  try {
    const now = await file.stat({ bigint: true });
    if (!now.isFile() || now.nlink !== 1n || key(now) !== key(info)) throw new Refused("link");
    const data = Buffer.alloc(max);
    let offset = 0;
    while (offset < max) {
      const { bytesRead } = await file.read(data, offset, max - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    return { data: data.subarray(0, offset), stats: now };
  } finally {
    await file.close();
  }
}

/** Checks a file's lstat: a plain file with a single link on the location's device. */
function plainFile(info: BigIntStats, device: bigint) {
  if (info.isSymbolicLink()) throw new Refused("link");
  if (!info.isFile() || info.nlink !== 1n) throw new Refused("not-plain");
  if (info.dev !== device) throw new Refused("other-device");
}

type Build = {
  limits: DocLimits;
  now: () => number;
  deadline: number;
  docs: DocEntry[];
  /** Files already listed, by device and inode, so nested locations list a file once. */
  seen: Set<string>;
  folders: number;
  bytes: number;
  limited: boolean;
  late: boolean;
};

async function indexLocation(
  location: Location,
  build: Build,
  synced: "read" | "skip",
): Promise<DocLocation> {
  const { limits } = build;
  const service = syncedService(location.path);
  const result: DocLocation = {
    locationId: location.id,
    state: "available",
    ...(service ? { synced: service } : {}),
    refused: [],
    limited: false,
  };
  const limit = () => {
    result.limited = true;
    build.limited = true;
  };
  const late = () => {
    if (!build.late && build.now() > build.deadline) build.late = true;
    if (build.late) {
      result.state = "slow";
      limit();
    }
    return build.late;
  };
  if (late()) return result;
  const state = await checkLocation(location);
  if (state !== "available") return { ...result, state };
  if (service && synced === "skip") return { ...result, state: "synced" };
  const refuse = (parts: readonly string[], reason: DocRefusal) => {
    if (result.refused.length < limits.refused) result.refused.push({ path: shown(parts), reason });
  };
  let root: BigIntStats;
  try {
    root = await lstat(location.path, { bigint: true });
  } catch {
    return { ...result, state: "inaccessible" };
  }
  if (root.isSymbolicLink() || !root.isDirectory()) return { ...result, state: "changed" };
  const device = root.dev;
  const queue: { folder: string[]; chain: string[] }[] = [{ folder: [], chain: [key(root)] }];
  walk: for (const { folder, chain } of queue) {
    if (late()) break;
    if (build.folders >= limits.folders) {
      limit();
      break;
    }
    build.folders++;
    const dir = join(location.path, ...folder);
    let entries: Awaited<ReturnType<typeof listing>>["entries"];
    try {
      if (!(await same(location.path, folder, chain))) throw new Refused("unreadable");
      const list = await listing(dir, limits.entries);
      if (list.more) limit();
      entries = list.entries;
    } catch (error) {
      if (!folder.length) return { ...result, state: "inaccessible" };
      refuse(folder, refusal(error));
      continue;
    }
    for (const { name, kind } of entries) {
      if (late()) break walk;
      const verdict = docVerdict(folder, name, kind, limits);
      if (verdict === "skip") continue;
      const parts = [...folder, name];
      if (verdict !== "enter" && verdict !== "doc") {
        refuse(parts, verdict);
        continue;
      }
      // Longer than an index may hold: left out, so one deep name cannot fail the whole index.
      if (parts.join("/").length > docPathLength) {
        refuse(parts, "name");
        continue;
      }
      const path = join(dir, name);
      try {
        validatePath(path, process.platform);
        const info = await lstat(path, { bigint: true });
        if (verdict === "enter") {
          if (info.isSymbolicLink()) throw new Refused("link");
          if (!info.isDirectory()) throw new Refused("not-plain");
          if (info.dev !== device) throw new Refused("other-device");
          // No more folders could be listed than the project limit, so queue no more.
          if (queue.length >= limits.folders) limit();
          else queue.push({ folder: parts, chain: [...chain, key(info)] });
          continue;
        }
        plainFile(info, device);
        if (build.seen.has(key(info))) continue;
        if (build.docs.length >= limits.documents) {
          limit();
          break walk;
        }
        const size = Number(info.size);
        const want = Math.min(size, limits.headBytes);
        let text = "";
        if (want && build.bytes + want <= limits.projectBytes) {
          const { data } = await readStart(path, info, want);
          build.bytes += data.length;
          if (!(await same(location.path, folder, chain))) throw new Refused("unreadable");
          text = data.toString("utf8");
        } else if (want) limit();
        build.seen.add(key(info));
        const rel = parts.join("/");
        const { title, headings } = docOutline(text, name, limits);
        // Each entry is checked as the index will be, so one odd entry is left out alone.
        const entry = docEntry.safeParse({
          id: docIdOf(location.id, rel),
          locationId: location.id,
          path: rel,
          title,
          headings,
          size,
          modifiedAt: Math.max(0, Math.round(Number(info.mtimeMs))),
          ...(size > limits.showBytes ? { tooLarge: true as const } : {}),
        });
        if (!entry.success) throw new Refused("name");
        build.docs.push(entry.data);
      } catch (error) {
        refuse(parts, refusal(error));
      }
    }
  }
  return result;
}

export type IndexOptions = {
  /**
   * `skip` leaves locations in cloud-synced folders unread, marked `synced`:
   * for any build that is not the owner opening Docs, such as a palette search.
   */
  synced?: "read" | "skip";
  limits?: Partial<DocLimits>;
  now?: () => number;
};

/**
 * Lists the documents in one project's linked locations, in order. A location
 * that is not available is reported with its state and not read. A file
 * reachable through two locations is listed once, under the first.
 */
export async function indexDocs(
  projectId: string,
  locations: readonly Location[],
  options: IndexOptions = {},
): Promise<DocsIndex> {
  const limits = { ...docLimits, ...options.limits };
  const now = options.now ?? Date.now;
  const started = now();
  const build: Build = {
    limits,
    now,
    deadline: started + limits.milliseconds,
    docs: [],
    seen: new Set(),
    folders: 0,
    bytes: 0,
    limited: false,
    late: false,
  };
  const states: DocLocation[] = [];
  for (const location of locations)
    states.push(await indexLocation(location, build, options.synced ?? "read"));
  return docsIndex.parse({
    projectId,
    builtAt: Math.max(0, Math.round(started)),
    locations: states,
    docs: build.docs,
    limited: build.limited,
  });
}

export type DocRead = { text: string; size: number; modifiedAt: number } | { problem: DocProblem };

/**
 * Reads one whole document for display, by its stored path inside `location`.
 * Throws for a path that is not a document under the rule or leaves the
 * folder: such a path can only come from a forged index. Checks the location,
 * every folder on the way and the file again, so a file replaced by a link
 * since it was listed is refused, and one saved by rename is read afresh.
 */
export async function readDoc(
  location: Location,
  path: string,
  options: { limits?: Partial<DocLimits> } = {},
): Promise<DocRead> {
  const limits = { ...docLimits, ...options.limits };
  if (!docPathRule(path, limits)) throw Error("Not a document path");
  // A location from another computer, or one that moved, is unavailable rather than an error.
  if ((await checkLocation(location)) !== "available") return { problem: "unavailable" };
  const parts = path.split("/");
  const full = join(location.path, ...parts);
  validatePath(full, process.platform);
  const inside = relative(location.path, full);
  if (
    !inside ||
    inside.startsWith("..") ||
    isAbsolute(inside) ||
    inside.split(sep).join("/") !== path
  )
    throw Error("Outside the linked folder");
  try {
    const root = await lstat(location.path, { bigint: true });
    if (root.isSymbolicLink() || !root.isDirectory()) return { problem: "unavailable" };
    const folder = parts.slice(0, -1);
    const chain = [key(root)];
    let at = location.path;
    for (const part of folder) {
      at = join(at, part);
      const info = await lstat(at, { bigint: true });
      if (info.isSymbolicLink() || (info.isDirectory() && info.dev !== root.dev))
        return { problem: "refused" };
      if (!info.isDirectory()) return { problem: "gone" };
      chain.push(key(info));
    }
    const info = await lstat(full, { bigint: true });
    plainFile(info, root.dev);
    if (Number(info.size) > limits.showBytes) return { problem: "too-large" };
    const { data, stats } = await readStart(full, info, limits.showBytes + 1);
    if (data.length > limits.showBytes) return { problem: "too-large" };
    if (!(await same(location.path, folder, chain))) return { problem: "refused" };
    return {
      text: data.toString("utf8").replace(/^\uFEFF/, ""),
      size: data.length,
      modifiedAt: Math.max(0, Math.round(Number(stats.mtimeMs))),
    };
  } catch (error) {
    if (error instanceof Refused || (error as NodeJS.ErrnoException)?.code === "ELOOP")
      return { problem: "refused" };
    const code = (error as NodeJS.ErrnoException)?.code;
    return { problem: code === "ENOENT" || code === "ENOTDIR" ? "gone" : "unavailable" };
  }
}

/** The link-refusing checks, shared with the evaluation image reader (B61). */
export { key as fileKey, listing, plainFile, Refused, readStart, same };

import { spawn } from "node:child_process";
import { type BigIntStats, constants } from "node:fs";
import { lstat, lutimes, mkdir, open, realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { Project } from "../contracts";
import {
  type EvaluationLimits,
  evaluationLimits,
  type ImageProblem,
  type ImageType,
} from "../contracts/evaluation";
import type { Location } from "../contracts/locations";
import {
  evaluationSweep,
  type HubFile,
  hubFolderRule,
  type ImageReference,
  imageHeader,
  imageNameRule,
  retentionOf,
} from "../core/evaluation";
import { imageFolders, imageReferences } from "../core/images";
import { foldPath, overlaps, samePath } from "../core/paths";
import { fileKey, listing, plainFile, Refused, readStart, same } from "./docs";
import { validatePath } from "./locations";

/**
 * Makes a project's folder in `_hub`, reads evaluation images from it (ADR
 * 0044, B61), with the docs reader's link-refusing checks, writes the pictures
 * the owner adds to a bug (ADR 0063, B64), and cleans `_hub` up. The reader
 * creates, writes, renames and deletes nothing. The writer only makes new files,
 * and takes back what it made by the way the cleanup deletes. The cleanup
 * deletes only inside `_hub`, and only from a short-lived process pinned to
 * the folder it deletes in.
 * `_hub`, the project's folder and the file are checked with lstat and by
 * their real paths; links, special files, hard links and other devices are
 * refused; the file opens without following links and must be the plain file
 * that was checked; and both folders are checked again after the read. The
 * type and size come from the bytes. A result carries bytes, never a path.
 */
export type ImageRead =
  | {
      type: ImageType;
      width: number;
      height: number;
      size: number;
      modifiedAt: number;
      bytes: Uint8Array;
    }
  | { problem: ImageProblem };

/** Throws unless `root` is an absolute, plain path to a folder named `_hub`. Only Hub supplies it. */
export function checkHubRoot(root: string) {
  if (!isAbsolute(root) || basename(root) !== "_hub") throw Error("Not a _hub folder");
  validatePath(root, process.platform);
}

/** `_hub`'s real path when it is where its name says, inside its parent's real path. */
async function realHub(root: string) {
  const real = await realpath(root);
  const expected = join(await realpath(dirname(root)), "_hub");
  return samePath(real, expected, process.platform) ? real : undefined;
}
const keyInPlace = async (root: string, real: string, key: string) =>
  samePath(await realpath(join(root, key)), join(real, key), process.platform);

/**
 * Whether `_hub`, and a project's folder in it, resolve where their names say.
 * On Windows lstat does not report every junction as a link (libuv follows one
 * to a volume named by GUID), so the real paths are compared too, without
 * letter case where the platform ignores it.
 */
export async function inPlace(root: string, key?: string) {
  const real = await realHub(root);
  if (real === undefined) return false;
  return key === undefined || keyInPlace(root, real, key);
}

/**
 * One image from a project's folder in `_hub`, by the folder's name (`folderKey`)
 * and the file's name. A root or key Hub would never supply throws; a name
 * outside the rule is refused without touching the disk. The name must be the
 * file's own, as the platform compares names: Windows also opens a file by a
 * short name, which cleanup never sees, so it couldn't tell that a request
 * still needs the file.
 */
export async function readEvaluationImage(
  root: string,
  key: string,
  name: string,
  options: { limits?: Partial<EvaluationLimits> } = {},
): Promise<ImageRead> {
  const limits = { ...evaluationLimits, ...options.limits };
  checkHubRoot(root);
  if (!hubFolderRule(key)) throw Error("Not a project folder in _hub");
  if (!imageNameRule(name, limits)) return { problem: "refused" };
  const folder = join(root, key);
  const path = join(folder, name);
  try {
    const top = await lstat(root, { bigint: true });
    if (top.isSymbolicLink() || !top.isDirectory()) return { problem: "refused" };
    const project = await lstat(folder, { bigint: true });
    if (project.isSymbolicLink() || !project.isDirectory() || project.dev !== top.dev)
      return { problem: "refused" };
    const chain = [fileKey(top), fileKey(project)];
    if (!(await inPlace(root, key))) return { problem: "refused" };
    const info = await lstat(path, { bigint: true });
    plainFile(info, top.dev);
    const own = foldPath(basename(await realpath(path)), process.platform);
    if (own !== foldPath(name, process.platform)) return { problem: "other-name" };
    const size = Number(info.size);
    if (size > limits.bytes) return { problem: "too-large" };
    const { data, stats } = await readStart(path, info, size + 1);
    if (data.length > limits.bytes) return { problem: "too-large" };
    // More than the checked size means the file grew while Hub read it, so it was not read whole.
    if (data.length > size) return { problem: "unreadable" };
    if (!(await same(root, [key], chain))) return { problem: "refused" };
    const header = imageHeader(data, limits);
    if ("problem" in header) return header;
    return {
      ...header,
      size: data.length,
      modifiedAt: Math.max(0, Math.round(Number(stats.mtimeMs))),
      bytes: new Uint8Array(data.buffer, data.byteOffset, data.length),
    };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (error instanceof Refused || code === "ELOOP") return { problem: "refused" };
    return { problem: code === "ENOENT" || code === "ENOTDIR" ? "gone" : "unreadable" };
  }
}

/** A linked project folder, by its stored path and identity. */
export type LinkedFolder = Pick<Location, "path" | "device" | "fileId">;
/**
 * The folders linked to these projects on this platform, which `_hub` must not
 * overlap. Another system's device and file IDs could match one here by accident.
 */
export function linkedFolders(
  projects: readonly Pick<Project, "locations">[],
  platform: string = process.platform,
): LinkedFolder[] {
  return projects.flatMap((p) => p.locations.filter((l) => l.platform === platform));
}
const identities = (avoid: readonly LinkedFolder[]) =>
  new Set(avoid.map((folder) => `${folder.device}:${folder.fileId}`));

export type SweepLeft = {
  /** Inside `_hub`, `/`-separated, with control and direction characters made visible. */
  path: string;
  /**
   * `unknown` is a folder no project of this catalog is, or was, named for, and
   * `failed` a deletion that did not work, such as of a file another program has open.
   */
  reason:
    | "link"
    | "not-plain"
    | "name"
    | "other-device"
    | "changed"
    | "linked"
    | "unknown"
    | "failed";
};
export type SweepResult = {
  state: "swept" | "missing" | "refused" | "inside-project";
  /** Images deleted, as `KEY/name`. */
  removed: string[];
  /** Empty project folders removed. */
  folders: string[];
  /** What cleanup left alone and why, at most `left` of them. Hidden names are left quietly. */
  left: SweepLeft[];
  /** A listing reached its cap, so some images or folders were not looked at. */
  limited: boolean;
};

/** When a file last changed: its modification or status change, whichever is later. */
const changedAt = (info: BigIntStats) => Math.max(Number(info.mtimeMs), Number(info.ctimeMs));
/** Both times to the nanosecond, so the remover can tell a file changed since it was listed. */
const stampOf = (info: BigIntStats) => `${info.mtimeNs}:${info.ctimeNs}`;
const visible = (path: string) => path.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "\uFFFD");
const look = (path: string) => lstat(path, { bigint: true }).catch(() => undefined);
const absent = (error: unknown) => {
  const code = (error as NodeJS.ErrnoException)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
};

/**
 * Whether `real` or a folder above it is a linked project folder, by identity,
 * so a bind mount, `subst` drive, firmlink or short name cannot hide one. Every
 * lstat is on `_hub`'s own path, so no other drive wakes. An error refuses.
 */
async function insideLinked(real: string, linked: ReadonlySet<string>) {
  try {
    for (let at = real; ; at = dirname(at)) {
      if (linked.has(fileKey(await lstat(at, { bigint: true })))) return true;
      if (dirname(at) === at) return false;
    }
  } catch {
    return true;
  }
}

/**
 * Whether `_hub` and a linked project folder lie inside one another: by path,
 * by `_hub`'s real path, or by the identity of a folder on that path. `there`
 * is the deepest folder on the real path that exists, so it can be asked
 * before `_hub` is made.
 */
async function overlapsLinked(
  root: string,
  real: string,
  there: string,
  avoid: readonly LinkedFolder[],
) {
  const platform = process.platform;
  return (
    avoid.some(({ path }) => overlaps(root, path, platform) || overlaps(real, path, platform)) ||
    (await insideLinked(there, identities(avoid)))
  );
}

/** Makes one folder, for the owner only where the system allows it. One already there stays as it is. */
async function make(path: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  try {
    await mkdir(path, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== "EEXIST") throw error;
  }
}
const plainFolder = (info: BigIntStats) => !info.isSymbolicLink() && info.isDirectory();

/**
 * The project's folder in `_hub`, made when it is missing, so an agent can be
 * told where to save images: the folder that holds `_hub`, `_hub` and the
 * project's own, and nothing else. `avoid` is asked before anything is made,
 * and again after: `_hub` must not overlap a linked project folder. A link or
 * file standing as `_hub` or as the project's folder is refused, and nothing is
 * made behind it. The folder counts as changed now, so an agent told of one that
 * was long empty has as long to use it as a new one. Deletes nothing, also when
 * it refuses. Once `signal` is aborted it makes nothing more: nobody waits for
 * the answer. A root or key Hub would never supply throws.
 */
export async function openHubFolder(
  root: string,
  key: string,
  avoid: readonly LinkedFolder[],
  signal?: AbortSignal,
): Promise<{ path: string } | { problem: "refused" | "inside-project" | "unwritable" }> {
  checkHubRoot(root);
  if (!hubFolderRule(key)) throw Error("Not a project folder in _hub");
  const parent = dirname(root);
  const folder = join(root, key);
  const missing = (error: unknown) => {
    if (absent(error)) return undefined;
    throw error;
  };
  try {
    const top = await lstat(root, { bigint: true }).catch(missing);
    if (top && !(plainFolder(top) && (await inPlace(root)))) return { problem: "refused" };
    const above = await realpath(parent).catch(missing);
    const home = above ?? (await realpath(dirname(parent)).catch(missing));
    // Hub makes only the folders it owns, never the owner's home.
    if (home === undefined) return { problem: "unwritable" };
    const real = join(above ?? join(home, basename(parent)), "_hub");
    if (await overlapsLinked(root, real, top ? real : home, avoid))
      return { problem: "inside-project" };
    await make(parent, signal);
    await make(root, signal);
    // Checked before the project's folder is made, so none is made behind a link.
    const hub = await lstat(root, { bigint: true });
    if (!plainFolder(hub) || !(await inPlace(root))) return { problem: "refused" };
    await make(folder, signal);
    const project = await lstat(folder, { bigint: true });
    if (!plainFolder(project) || project.dev !== hub.dev || !(await inPlace(root, key)))
      return { problem: "refused" };
    if (identities(avoid).has(fileKey(project))) return { problem: "inside-project" };
    // A folder on the way may have been swapped since the first look, the one above `_hub` too.
    const now = await realpath(root);
    if (await overlapsLinked(root, now, now, avoid)) return { problem: "inside-project" };
    if (!(await same(root, [key], [fileKey(hub), fileKey(project)]))) return { problem: "refused" };
    const told = new Date();
    // One that another user made may refuse this. It can still be written in.
    await lutimes(folder, told, told).catch(() => undefined);
    return { path: folder };
  } catch (error) {
    // A link to nothing, or a file, stands where a folder belongs.
    const code = (error as NodeJS.ErrnoException)?.code;
    return { problem: absent(error) || code === "ELOOP" ? "refused" : "unwritable" };
  }
}

/**
 * Fixed code for the short-lived process that deletes. It changes into the
 * folder it is given and stops unless that folder, and its parent when given,
 * have the recorded identities. From then on no rename or link can move it
 * elsewhere, and on Windows its working folder cannot be renamed at all. Each
 * name is a plain name inside that folder: it is checked again by identity,
 * kind, link count and change time, then deleted by that name only. Input
 * arrives on stdin as base64url JSON and is never run; output is one line per
 * entry, its index and what happened.
 */
const remover = `
const fs=require("node:fs")
const id=s=>String(s.dev)+":"+String(s.ino)
let raw=""
process.stdin.setEncoding("utf8")
process.stdin.on("data",d=>{raw+=d})
process.stdin.on("end",()=>{
const {path,folder,parent,entries}=JSON.parse(Buffer.from(raw,"base64url").toString("utf8"))
process.chdir(path)
if(id(fs.lstatSync(".",{bigint:true}))!==folder)process.exit(2)
if(parent&&id(fs.lstatSync("..",{bigint:true}))!==parent)process.exit(2)
entries.forEach((e,i)=>{
let status="changed"
try{
const name=e.name
if(typeof name==="string"&&name&&name!=="."&&name!==".."&&!/[\\\\/]/.test(name)){
const s=fs.lstatSync(name,{bigint:true})
if(!s.isSymbolicLink()&&id(s)===e.id){
if(e.kind==="file"&&s.isFile()&&s.nlink===1n&&String(s.mtimeNs)+":"+String(s.ctimeNs)===e.stamp){fs.unlinkSync(name);status="removed"}
else if(e.kind==="folder"&&s.isDirectory()){fs.rmdirSync(name);status="removed"}
}
}
}catch(error){status=error&&error.code==="ENOENT"?"gone":"failed"}
process.stdout.write(i+" "+status+"\\n")
})
})
`;
/** A name to delete inside the pinned folder, with the identity and times it was listed with. */
export type Removal = { name: string; kind: "file" | "folder"; id: string; stamp?: string };
type Removed = "removed" | "gone" | "changed" | "failed";
const removerMs = 10_000;

/**
 * Runs the remover under Hub's own runtime with no shell and a minimal
 * environment. `folder` and `parent` are `device:inode`
 * identities. One status per entry: `changed` for all when the folder was not
 * the recorded one, `failed` where no answer came back. Exported for tests.
 */
export function removeInside(
  folder: { path: string; folder: string; parent?: string },
  entries: readonly Removal[],
): Promise<Removed[]> {
  const input = Buffer.from(JSON.stringify({ ...folder, entries })).toString("base64url");
  return new Promise((resolve) => {
    const results: Removed[] = entries.map(() => "failed");
    let out = "";
    let done = false;
    const finish = (code: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (code === 2) return resolve(entries.map(() => "changed"));
      for (const line of out.split("\n")) {
        const match = /^(\d+) (removed|gone|changed|failed)$/.exec(line);
        const at = Number(match?.[1]);
        if (match && at < results.length) results[at] = match[2] as Removed;
      }
      resolve(results);
    };
    const child = spawn(process.execPath, ["-e", remover], {
      cwd: dirname(process.execPath),
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
      env: { SystemRoot: process.env.SystemRoot, ELECTRON_RUN_AS_NODE: "1", ELECTRON_NO_ASAR: "1" },
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), removerMs);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (out.length < 1024 * 1024) out += chunk;
    });
    child.once("error", () => finish(null));
    child.once("close", finish);
    child.stdin.on("error", () => undefined);
    child.stdin.end(input);
  });
}

const newFile =
  constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0);
class Taken extends Error {}
/**
 * Flushes a folder, so the files just made in it still have their names after a power cut.
 * Like Keep's in packages/sqlite, it does nothing on Windows, which can't, and a file system
 * that refuses only makes the promise weaker.
 */
async function flushFolder(path: string) {
  if (process.platform === "win32") return;
  try {
    const { O_RDONLY, O_DIRECTORY, O_NOFOLLOW } = constants;
    const folder = await open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    try {
      await folder.sync();
    } finally {
      await folder.close();
    }
  } catch {
    // The files are in place all the same.
  }
}
/**
 * Writes the owner's pictures of a bug into a project's folder in `_hub`, all of
 * them or none, under names Hub gives (B64). `openHubFolder` has made and checked
 * the folder. Each is a new file for the owner only: never over another one, and
 * never through a link, one that leads nowhere included. Where the folder was
 * swapped for a link since, the new file is found to be somewhere else while it is
 * still empty, so no picture goes there. A folder moved away after that look takes
 * the picture along, and reading it back finds that. What it wrote it takes back
 * when a later one fails or `signal` is aborted, and `undo` does that when the bug
 * itself isn't saved: by identity and time, so a file changed since stays for the
 * cleanup. A root, key or name Hub would never supply throws.
 */
export async function saveHubImages(
  root: string,
  key: string,
  files: readonly { name: string; bytes: Uint8Array }[],
  signal?: AbortSignal,
): Promise<{ undo: () => Promise<void> } | { problem: "refused" | "taken" | "unwritable" }> {
  checkHubRoot(root);
  if (!hubFolderRule(key) || !files.every(({ name }) => imageNameRule(name)))
    throw Error("Not a picture's place in _hub");
  const folder = join(root, key);
  const chain: string[] = [];
  const written: Removal[] = [];
  const undo = async () => {
    const [parent, id] = chain;
    if (written.length && parent && id)
      await removeInside({ path: folder, folder: id, parent }, written);
  };
  try {
    const top = await lstat(root, { bigint: true });
    const project = await lstat(folder, { bigint: true });
    chain.push(fileKey(top), fileKey(project));
    const here = async () =>
      project.dev === top.dev && (await same(root, [key], chain)) && (await inPlace(root, key));
    if (!(await here())) throw new Refused("link");
    for (const { name, bytes } of files) {
      const path = join(folder, name);
      signal?.throwIfAborted();
      // Asked first too: on Windows a new file could go where a link to nothing leads.
      if (await look(path)) throw new Taken();
      const file = await open(path, newFile, 0o600);
      const made: Removal = { name, kind: "file", id: "" };
      try {
        const info = await file.stat({ bigint: true });
        made.id = fileKey(info);
        written.push(made);
        const there = await lstat(path, { bigint: true });
        plainFile(there, top.dev);
        if (fileKey(there) !== made.id || !(await here())) throw new Refused("link");
        signal?.throwIfAborted();
        await file.writeFile(bytes);
        await file.sync();
      } finally {
        await file.close();
        // Its times once it is closed, by which the remover knows it again.
        const info = await look(path);
        if (info && fileKey(info) === made.id) made.stamp = stampOf(info);
      }
    }
    await flushFolder(folder);
    return { undo };
  } catch (error) {
    await undo();
    if (signal?.aborted) throw error;
    const code = (error as NodeJS.ErrnoException)?.code;
    if (error instanceof Taken || code === "EEXIST") return { problem: "taken" };
    return { problem: error instanceof Refused || code === "ELOOP" ? "refused" : "unwritable" };
  }
}

/**
 * Deletes evaluation images whose time is up (`evaluationSweep`), only inside
 * `_hub`, so S03 holds. It deletes plain, single-link files with an image name
 * directly inside a project's folder, and a project's folder once it has been
 * empty for `emptyFolderMs`. It never deletes `_hub`, a link or what it
 * points to, a hidden or oddly named entry, or anything below a project's
 * folder. It does nothing while `_hub` lies inside a linked project folder or
 * one lies inside it, by path or by identity, and leaves a project's folder
 * that is itself linked. Deletions run in a process pinned to the folder,
 * which checks every name again just before deleting it. Creates nothing, not
 * even a missing `_hub`.
 *
 * `projects` is every project of one catalog, read whole. Which folders to
 * clean, which images requests name and which folders are linked all come from
 * it, never apart, so no caller can name a folder and lose the requests that
 * protect its images. A folder no project is or was named for is left alone,
 * so a catalog that gave nothing cleans nothing. When the catalog can't be
 * read, don't call this. `away` are the projects the owner took out of Hub,
 * whose linked folders are as safe as before (B145).
 */
export async function sweepEvaluationImages(
  root: string,
  projects: readonly Project[],
  options: {
    now?: () => number;
    limits?: Partial<EvaluationLimits>;
    away?: readonly Pick<Project, "locations">[];
  } = {},
): Promise<SweepResult> {
  const limits = { ...evaluationLimits, ...options.limits };
  checkHubRoot(root);
  const now = (options.now ?? Date.now)();
  const rule = retentionOf(limits);
  // By folder, so a large catalog is gone through once and not again for every folder.
  const references = new Map<string, ImageReference[]>();
  for (const reference of imageReferences(projects)) {
    const list = references.get(reference.key);
    if (list) list.push(reference);
    else references.set(reference.key, [reference]);
  }
  const known = new Set(projects.flatMap(imageFolders));
  const avoid = linkedFolders([...projects, ...(options.away ?? [])]);
  const linked = identities(avoid);
  const result: SweepResult = {
    state: "swept",
    removed: [],
    folders: [],
    left: [],
    limited: false,
  };
  const leave = (path: string, reason: SweepLeft["reason"]) => {
    if (result.left.length < limits.left) result.left.push({ path: visible(path), reason });
  };
  let top: BigIntStats;
  try {
    top = await lstat(root, { bigint: true });
  } catch (error) {
    if (absent(error)) return { ...result, state: "missing" };
    throw error;
  }
  if (top.isSymbolicLink() || !top.isDirectory()) return { ...result, state: "refused" };
  const hub = fileKey(top);
  const real = await realHub(root);
  if (real === undefined || fileKey(await lstat(real, { bigint: true })) !== hub)
    return { ...result, state: "refused" };
  if (await overlapsLinked(root, real, real, avoid)) return { ...result, state: "inside-project" };

  const emptied: Removal[] = [];
  const sweepFolder = async (folder: string) => {
    const dir = join(root, folder);
    const info = await look(dir);
    if (!info) return;
    if (info.isSymbolicLink()) return leave(folder, "link");
    if (!info.isDirectory()) return leave(folder, "not-plain");
    if (info.dev !== top.dev) return leave(folder, "other-device");
    const id = fileKey(info);
    if (linked.has(id)) return leave(folder, "linked");
    if (!(await keyInPlace(root, real, folder))) return leave(folder, "link");
    const { entries, others, more } = await listing(dir, limits.entries, (name) =>
      imageNameRule(name, limits),
    );
    if (more) result.limited = true;
    for (const { name } of others) if (!name.startsWith(".")) leave(`${folder}/${name}`, "name");
    const files: (HubFile & { info: BigIntStats })[] = [];
    for (const { name, kind } of entries) {
      const path = `${folder}/${name}`;
      if (kind === "link") leave(path, "link");
      else if (kind !== "file") leave(path, "not-plain");
      else {
        const file = await look(join(dir, name));
        if (!file) continue;
        if (file.isSymbolicLink()) leave(path, "link");
        else if (!file.isFile() || file.nlink !== 1n) leave(path, "not-plain");
        else if (file.dev !== top.dev) leave(path, "other-device");
        else files.push({ key: folder, name, changedAt: changedAt(file), info: file });
      }
    }
    const due = evaluationSweep(files, references.get(folder) ?? [], now, rule).remove;
    let removed = 0;
    if (due.length) {
      const removals = due.map(
        (file): Removal => ({
          name: file.name,
          kind: "file",
          id: fileKey(file.info),
          stamp: stampOf(file.info),
        }),
      );
      const statuses = await removeInside({ path: dir, folder: id, parent: hub }, removals);
      due.forEach((file, i) => {
        const path = `${folder}/${file.name}`;
        if (statuses[i] === "removed") {
          result.removed.push(path);
          removed++;
        } else if (statuses[i] === "changed" || statuses[i] === "failed") leave(path, statuses[i]);
      });
    }
    // Empty now, or since the listing: removing files changes the folder, so it goes days later.
    if (more || others.length || entries.length !== removed) return;
    const again = await look(dir);
    if (again && fileKey(again) === id && now - changedAt(again) >= limits.emptyFolderMs)
      emptied.push({ name: folder, kind: "folder", id });
  };

  const { entries, others, more } = await listing(
    root,
    limits.folders,
    (name) => hubFolderRule(name) && known.has(name),
  );
  result.limited = more;
  for (const { name } of others)
    if (!name.startsWith(".")) leave(name, hubFolderRule(name) ? "unknown" : "name");
  for (const { name, kind } of entries) {
    if (kind === "link") leave(name, "link");
    else if (kind !== "folder") leave(name, "not-plain");
    else
      try {
        await sweepFolder(name);
      } catch {
        // A folder that cannot be listed is left for the next cleanup.
      }
  }
  if (emptied.length) {
    const statuses = await removeInside({ path: root, folder: hub }, emptied);
    emptied.forEach((folder, i) => {
      if (statuses[i] === "removed") result.folders.push(folder.name);
      else if (statuses[i] === "changed" || statuses[i] === "failed")
        leave(folder.name, statuses[i]);
    });
  }
  return result;
}

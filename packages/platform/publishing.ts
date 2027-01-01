import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { type FileHandle, lstat, open, readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { z } from "zod";
import { LocationError } from "../contracts/locations";
import {
  type PublishedFiles,
  type PublishStop,
  publishLimits,
  type SiteProject,
  siteBegun,
  siteFinished,
  siteProjects,
} from "../contracts/publishing";
import { plainLine } from "../core/plainLine";
import {
  askedFromTop,
  asksForFiles,
  filesText,
  goodPath,
  isInstaller,
  privateName,
  privateStart,
} from "../core/publishing";
import { metadata } from "./github";
import { inspectLocation } from "./locations";

/**
 * Reads the files the owner chose to publish, and sends them to their site (PH-113, ADR 0201). It
 * reads only regular files under that place, follows no link, runs nothing and writes nothing. It
 * speaks to `publish.` of the key's own domain and to nothing else.
 */

/** Why it went no further, and the file that is about. */
export class PublishError extends Error {
  constructor(
    readonly reason: PublishStop,
    readonly about?: string,
  ) {
    super(reason);
  }
}
const stop = (reason: PublishStop, about?: string): never => {
  throw new PublishError(reason, about && plainLine(about, publishLimits.path));
};

/** Which file or folder something is, whatever it is called. */
type Id = { dev: bigint; ino: bigint };
const same = (a: Id, b: Id) => a.dev === b.dev && a.ino === b.ino;
/** Where a file was found, with the folders that lead to it from the one that was picked. */
type Found = { path: string; at: string; folders: readonly (Id & { at: string })[] };
/** A file as it was read: a fingerprint for each piece, so that a later change is noticed. */
export type ReadFile = Found & {
  size: number;
  pieces: readonly string[];
  /** Another file that this one may look for at the top of the site. */
  unsure?: string;
};
export type ReadFiles = { files: ReadFile[]; bytes: number; digest: string; installers: boolean };
const sha = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
/** What computers put beside files by themselves. Everything with a dot in front stays out as well. */
const litter = new Set(["thumbs.db", "desktop.ini"]);
const left = (name: string) => name.startsWith(".") || litter.has(name.toLowerCase());

/** One piece of an open file. Shorter than asked means that the file has changed. */
async function pieceOf(file: FileHandle, n: number, size: number) {
  const from = n * publishLimits.piece;
  const piece = Buffer.alloc(Math.min(publishLimits.piece, size - from));
  let had = 0;
  while (had < piece.length) {
    const { bytesRead } = await file.read(piece, had, piece.length - had, from + had);
    if (!bytesRead) return undefined;
    had += bytesRead;
  }
  return piece;
}
/** A folder that is one itself, and no link to another. */
async function folderAt(at: string) {
  const info = await lstat(at, { bigint: true });
  return info.isDirectory() ? { at, dev: info.dev, ino: info.ino } : stop("moved");
}
/** The folders on the way are still the same ones, and none became a link. */
async function unmoved(folders: Found["folders"]) {
  for (const was of folders) if (!same(was, await folderAt(was.at))) stop("moved");
}
/**
 * Refuses a file or a folder by its name. While its folder was listed, that may have been a link to
 * somebody else's files. So the name is only said once it's found where it should be.
 */
async function refused(reason: PublishStop, { path, at, folders }: Found): Promise<never> {
  await unmoved(folders);
  await lstat(at).catch(() => stop("moved"));
  await unmoved(folders);
  return stop(reason, path);
}
/**
 * Opens a regular file without following a link. A file with a second name may belong somewhere
 * else, so it is refused. The way to it is looked at again once it is open, since a folder that
 * became a link meanwhile leads to somebody else's file.
 */
async function opened(found: Found) {
  const { at, path, folders } = found;
  const look = () => lstat(at, { bigint: true });
  const info = await look();
  if (!info.isFile() || info.nlink > 1n) return refused("unsafe", found);
  const file = await open(at, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const now = await file.stat({ bigint: true });
    await unmoved(folders);
    if (now.isFile() && same(now, info) && same(now, await look()))
      return { file, size: Number(now.size) };
    return stop("moved", path);
  } catch (error) {
    await file.close();
    throw error;
  }
}
/** `has` knows the other files of the project, which this one may ask for. */
async function readFile(
  found: Found,
  has: (path: string) => boolean,
  signal?: AbortSignal,
): Promise<ReadFile> {
  const { path } = found;
  const { file, size } = await opened(found);
  try {
    if (size > publishLimits.file) return stop("large", path);
    const pieces: string[] = [];
    const text: Buffer[] = [];
    for (let n = 0; n * publishLimits.piece < size; n++) {
      if (signal?.aborted) return stop("stopped");
      const piece = (await pieceOf(file, n, size)) ?? stop("moved", path);
      if (!n && privateStart(piece.toString("latin1", 0, 200))) return stop("private", path);
      pieces.push(sha(piece));
      if (asksForFiles(path) && n * publishLimits.piece < publishLimits.text) text.push(piece);
    }
    const top = askedFromTop(path, Buffer.concat(text).toString("utf8"), has);
    if (top?.sure) return stop("rooted", `${path} asks for ${top.file}`);
    return { ...found, size, pieces, ...(top ? { unsure: top.file } : {}) };
  } finally {
    await file.close();
  }
}

/** The files under a folder, each as a path with `/` and where it is. */
async function listed(root: string) {
  const files: Found[] = [];
  const names = new Set<string>();
  async function walk(folder: string, before: string, above: Found["folders"]) {
    const folders = [...above, await folderAt(folder)];
    const entries = await readdir(folder, { withFileTypes: true });
    await unmoved(folders);
    for (const entry of entries) {
      if (left(entry.name)) continue;
      const path = `${before}${entry.name}`.normalize("NFC");
      const at = join(folder, entry.name);
      const found = { path, at, folders };
      if (!goodPath(path)) await refused("unsafe", found);
      if (entry.isDirectory()) await walk(at, `${path}/`, folders);
      else if (!entry.isFile() || names.has(path)) await refused("unsafe", found);
      else if (privateName(path)) await refused("private", found);
      else {
        names.add(path);
        if (files.push(found) > publishLimits.files) stop("many");
      }
    }
  }
  await walk(root, "", []);
  return files;
}

/** Reads everything that is to be published. Nothing is sent. */
export async function readPlace(
  { kind, path }: Pick<PublishedFiles, "kind" | "path">,
  signal?: AbortSignal,
): Promise<ReadFiles> {
  try {
    // No part of the way there is a link, so what the owner saw is what is read.
    const top = kind === "folder" ? path : dirname(path);
    const { device, fileId } = await inspectLocation(top, "folder");
    const root = { at: top, dev: BigInt(device), ino: BigInt(fileId) };
    const found =
      kind === "folder" ? await listed(path) : [{ path: "index.html", at: path, folders: [root] }];
    if (!found.length) stop("empty");
    if (!found.every(({ folders: [first] }) => first && same(first, root))) stop("moved");
    const installers = !found.some((one) => one.path === "index.html");
    if (installers) {
      const others = found.filter((one) => !isInstaller(one.path));
      if (others.length === found.length) stop("noindex");
      if (others[0]) await refused("mixed", others[0]);
      if (found.length > publishLimits.installers) stop("installers");
    }
    if (found.some((one) => one.path === "package.json" || one.path.startsWith("node_modules/")))
      stop("source");
    const files: ReadFile[] = [];
    const paths = new Set(found.map((one) => one.path));
    const has = (path: string) => paths.has(path);
    let bytes = 0;
    for (const one of found) {
      const file = await readFile(one, has, signal).catch((error: unknown) => {
        // The path in the site is index.html, and the owner knows the file by its own name.
        if (error instanceof PublishError && kind === "file" && error.about)
          return stop(
            error.reason,
            error.about.replace("index.html", () => basename(path)),
          );
        throw error;
      });
      files.push(file);
      bytes += file.size;
      if (bytes > publishLimits.project) stop("large");
    }
    return { files, bytes, digest: sha(filesText(files)), installers };
  } catch (error) {
    if (error instanceof PublishError) throw error;
    if (error instanceof LocationError) return stop(error.code === "unsafe" ? "unsafe" : "missing");
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    return stop(code === "ELOOP" ? "unsafe" : code === "ENOENT" ? "missing" : "moved");
  }
}

export type SiteOptions = {
  domain: string;
  secret: string;
  request?: typeof fetch;
  signal?: AbortSignal;
  /** Asked right before each request, the one that puts the files online too. No ends it there. */
  still?: () => boolean;
  /** How long one answer may take. */
  withinMs?: number;
  /** Between two tries of the same piece. */
  waitMs?: number;
};
const triesMost = 3;
const atOnce = 4;
/** What may be over after a moment, so that it is worth another try. */
const passing = (error: unknown) =>
  error instanceof PublishError && ["offline", "site"].includes(error.reason);
const answerMost = 512 * 1024;

/** The owner's site, for one key. No error or result here holds the key. */
export function site(o: SiteOptions) {
  const { request = fetch, withinMs = 60_000, waitMs = 1000 } = o;
  const halted = () => !!o.signal?.aborted || o.still?.() === false;
  const pause = (n: number) => new Promise((resolve) => setTimeout(resolve, waitMs * n));
  async function ask<T extends z.ZodType>(
    shape: T | undefined,
    method: "GET" | "POST" | "PUT" | "DELETE",
    at: string,
    body?: string | Buffer<ArrayBuffer>,
    last = false,
    /** A website from before doesn't know what this asks for. */
    links = false,
  ): Promise<z.output<T>> {
    if (halted()) return stop("stopped");
    const most = last ? 20_000 : method === "GET" ? 15_000 : withinMs;
    let response: Response;
    try {
      response = await request(`https://publish.${o.domain}/v1/projects${at}`, {
        method,
        headers: {
          Authorization: `Bearer ${o.secret}`,
          "User-Agent": "Project-Hub",
          ...(typeof body === "string" ? { "Content-Type": "application/json" } : {}),
        },
        redirect: "error",
        credentials: "omit",
        cache: "no-store",
        signal: AbortSignal.any([
          AbortSignal.timeout(Math.min(withinMs, most)),
          // The last step can't be taken back once it is sent, so its answer is waited for.
          ...(o.signal && !last ? [o.signal] : []),
        ]),
        ...(body === undefined ? {} : { body }),
      });
    } catch {
      return stop(o.signal?.aborted && !last ? "stopped" : "offline");
    }
    if (response.ok && !shape) {
      await response.body?.cancel().catch(() => {});
      return undefined as z.output<T>;
    }
    const said: unknown = await metadata(response, answerMost).catch(() => undefined);
    if (response.status === 401) return stop("refused");
    if (response.ok) {
      const read = shape?.safeParse(said);
      return read?.success ? read.data : stop("site");
    }
    const reason = said && typeof said === "object" && Reflect.get(said, "reason");
    if (reason === "replaced" || reason === "name") return stop(reason);
    if (reason === "unknown" && links) return stop("nolinks");
    return stop(reason === "files" ? "declined" : "site");
  }
  /** The same once more after a moment, where the connection or the site failed. */
  async function again<T>(run: () => Promise<T>): Promise<T> {
    for (let n = 1; ; n++)
      try {
        return await run();
      } catch (error) {
        if (!passing(error) || n >= triesMost) throw error;
        await pause(n);
      }
  }
  /**
   * Puts an upload online. The site says the same when it is asked again, so a lost answer is asked
   * for once more. Without one, nobody here knows which version is online.
   */
  async function finish(
    at: string,
    about: string,
    link = false,
    /** Whether the project is still as it was. A second try would replace what came meanwhile. */
    same?: () => Promise<boolean>,
  ) {
    for (let n = 1; ; n++)
      try {
        if (n > 1 && same && !(await same())) return stop("replaced");
        const method = link ? "PUT" : "POST";
        return (await ask(siteFinished, method, at, about, true, link)).project;
      } catch (error) {
        const clear = error instanceof PublishError && (n === 1 || error.reason === "replaced");
        if (clear && !passing(error)) throw error;
        if (!passing(error) || n >= triesMost || halted()) return stop("unsure");
        await pause(n);
      }
  }
  type Said = { title: string; by: string; about?: string };
  /** The site takes one line of each. Without a text it keeps the one it has. */
  const said = (name: string, { title, by, about }: Said) => ({
    title: plainLine(title, publishLimits.title) || name,
    by: plainLine(by, 80) || "Agent",
    ...(about === undefined ? {} : { about }),
  });
  const list = async (): Promise<SiteProject[]> => (await ask(siteProjects, "GET", "")).projects;
  return {
    list,
    /**
     * Shows the project with a button that leads to another website, in place of any files it has
     * there (PH-200). This is one step, which can't be taken back. So the site is asked something
     * else first, or Hub couldn't tell a site that is out of reach from an answer that got lost.
     */
    async link(name: string, elsewhere: string, about: Said): Promise<SiteProject> {
      const there = async () => {
        const one = (await list()).find((one) => one.name === name);
        return { to: one?.elsewhere, is: JSON.stringify([one?.at, one?.by, one?.digest]) };
      };
      const before = await again(there);
      return finish(
        `/${name}/elsewhere`,
        JSON.stringify({ ...said(name, about), elsewhere }),
        true,
        async () => {
          const now = await there();
          return now.to === elsewhere || (now.to === before.to && now.is === before.is);
        },
      );
    },
    /**
     * Puts the files online under a name in one step, once all of them are there. Only what the site
     * doesn't have is sent, and each piece only as it was when the files were read.
     */
    async publish(
      name: string,
      { files }: ReadFiles,
      about: Said,
      told: (sent: number, total: number) => void = () => {},
    ): Promise<SiteProject> {
      const manifest = files.map(({ path, size, pieces }) => ({ path, size, pieces }));
      const begun = await again(() =>
        ask(siteBegun, "POST", `/${name}`, JSON.stringify({ files: manifest })),
      );
      const missing = new Set(begun.missing);
      // Two pieces with the same content are sent once.
      const work = files
        .flatMap((file) => file.pieces.map((hash, n) => ({ file, hash, n })))
        .filter(({ hash }) => missing.delete(hash));
      const sizeOf = ({ file, n }: (typeof work)[number]) =>
        Math.min(publishLimits.piece, file.size - n * publishLimits.piece);
      const total = work.reduce((sum, one) => sum + sizeOf(one), 0);
      let sent = 0;
      told(sent, total);
      let failed: unknown;
      const next = async () => {
        for (let job = work.shift(); job && !failed; job = work.shift()) {
          const { file, hash, n } = job;
          const piece = await readPiece(file, n);
          if (!piece || sha(piece) !== hash) return stop("moved", file.path);
          await again(() => ask(undefined, "PUT", `/${name}/${begun.version}/${hash}`, piece));
          sent += piece.length;
          told(sent, total);
        }
      };
      await Promise.all(
        Array.from({ length: atOnce }, () =>
          next().catch((error: unknown) => {
            failed ??= error;
          }),
        ),
      );
      if (failed) throw failed;
      return finish(`/${name}/${begun.version}`, JSON.stringify(said(name, about)));
    },
    /** Puts a JPEG beside a project that is online, or takes away the one it has. */
    picture: async (name: string, jpeg: Uint8Array | null): Promise<SiteProject> => {
      const [method, body] = jpeg ? (["PUT", Buffer.from(jpeg)] as const) : (["DELETE"] as const);
      return (await again(() => ask(siteFinished, method, `/${name}/picture`, body))).project;
    },
  };
}
async function readPiece({ size, ...found }: ReadFile, n: number) {
  try {
    const { file, size: now } = await opened(found);
    try {
      return now === size ? await pieceOf(file, n, size) : undefined;
    } finally {
      await file.close();
    }
  } catch {
    return undefined;
  }
}

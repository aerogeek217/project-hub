import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { type FileHandle, lstat, open, readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { z } from "zod";
import { LocationError } from "../contracts/locations";
import {
  type PublishedPlace,
  type PublishStop,
  publishLimits,
  type SiteProject,
  siteBegun,
  siteFinished,
  siteProjects,
} from "../contracts/publishing";
import { filesText, goodPath } from "../core/publishing";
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
  throw new PublishError(reason, about?.slice(0, publishLimits.path));
};

/** A file as it was read: its fingerprint, and one for each piece, so that a later change is noticed. */
export type ReadFile = {
  path: string;
  at: string;
  size: number;
  hash: string;
  pieces: readonly string[];
};
export type ReadFiles = { files: ReadFile[]; bytes: number; digest: string };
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
/** Opens a regular file without following a link. Windows has no flag for that, so it is looked at first. */
async function opened(at: string, path: string) {
  const info = await lstat(at);
  if (!info.isFile()) return stop("unsafe", path);
  const file = await open(at, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  const now = await file.stat();
  if (now.isFile() && now.ino === info.ino && now.dev === info.dev) return { file, size: now.size };
  await file.close();
  return stop("moved", path);
}
async function readFile(at: string, path: string, signal?: AbortSignal): Promise<ReadFile> {
  const { file, size } = await opened(at, path);
  try {
    if (size > publishLimits.file) return stop("large", path);
    const whole = createHash("sha256");
    const pieces: string[] = [];
    for (let n = 0; n * publishLimits.piece < size; n++) {
      if (signal?.aborted) return stop("stopped");
      const piece = (await pieceOf(file, n, size)) ?? stop("moved", path);
      whole.update(piece);
      pieces.push(sha(piece));
    }
    return { path, at, size, hash: whole.digest("hex"), pieces };
  } finally {
    await file.close();
  }
}

/** The files under a folder, each as a path with `/` and where it is. */
async function listed(root: string) {
  const files: { path: string; at: string }[] = [];
  const names = new Set<string>();
  async function walk(folder: string, before: string) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (left(entry.name)) continue;
      const path = `${before}${entry.name}`.normalize("NFC");
      const at = join(folder, entry.name);
      if (!goodPath(path)) stop("unsafe", path);
      if (entry.isDirectory()) await walk(at, `${path}/`);
      else if (!entry.isFile() || names.has(path)) stop("unsafe", path);
      else {
        names.add(path);
        if (files.push({ path, at }) > publishLimits.files) stop("many");
      }
    }
  }
  await walk(root, "");
  return files;
}

/** Reads everything that is to be published. Nothing is sent. */
export async function readPlace(
  { kind, path }: Pick<PublishedPlace, "kind" | "path">,
  signal?: AbortSignal,
): Promise<ReadFiles> {
  try {
    // No part of the way there is a link, so what the owner saw is what is read.
    await inspectLocation(kind === "folder" ? path : dirname(path), "folder");
    const found = kind === "folder" ? await listed(path) : [{ path: "index.html", at: path }];
    if (!found.length) stop("empty");
    if (!found.some((one) => one.path === "index.html")) stop("noindex");
    if (found.some((one) => one.path === "package.json" || one.path.startsWith("node_modules/")))
      stop("source");
    const files: ReadFile[] = [];
    let bytes = 0;
    for (const { path: name, at } of found) {
      const file = await readFile(at, name, signal).catch((error: unknown) => {
        // The path in the site is index.html, and the owner knows the file by its own name.
        if (error instanceof PublishError && kind === "file" && error.about)
          return stop(error.reason, basename(path));
        throw error;
      });
      files.push(file);
      bytes += file.size;
      if (bytes > publishLimits.project) stop("large");
    }
    return { files, bytes, digest: sha(filesText(files)) };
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
  /** How long one answer may take. */
  withinMs?: number;
  /** Between two tries of the same piece. */
  waitMs?: number;
};
const triesMost = 3;
const atOnce = 4;
const answerMost = 512 * 1024;

/** The owner's site, for one key. No error or result here holds the key. */
export function site(o: SiteOptions) {
  const { request = fetch, withinMs = 60_000, waitMs = 1000 } = o;
  async function ask<T extends z.ZodType>(
    shape: T | undefined,
    method: "GET" | "POST" | "PUT",
    at: string,
    body?: string | Buffer<ArrayBuffer>,
  ): Promise<z.output<T>> {
    if (o.signal?.aborted) return stop("stopped");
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
          AbortSignal.timeout(method === "GET" ? Math.min(withinMs, 15_000) : withinMs),
          ...(o.signal ? [o.signal] : []),
        ]),
        ...(body === undefined ? {} : { body }),
      });
    } catch {
      return stop(o.signal?.aborted ? "stopped" : "offline");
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
    return stop(reason === "replaced" ? "replaced" : reason === "name" ? "name" : "site");
  }
  /** The same once more after a moment, where the connection or the site failed. */
  async function again<T>(run: () => Promise<T>): Promise<T> {
    for (let n = 1; ; n++)
      try {
        return await run();
      } catch (error) {
        const passing = error instanceof PublishError && ["offline", "site"].includes(error.reason);
        if (!passing || n >= triesMost) throw error;
        await new Promise((resolve) => setTimeout(resolve, waitMs * n));
      }
  }
  return {
    list: async (): Promise<SiteProject[]> => (await ask(siteProjects, "GET", "")).projects,
    /**
     * Puts the files online under a name in one step, once all of them are there. Only what the site
     * doesn't have is sent, and each piece only as it was when the files were read.
     */
    async publish(
      name: string,
      { files, digest }: ReadFiles,
      { title, by }: { title: string; by: string },
      told: (sent: number, total: number) => void = () => {},
    ): Promise<SiteProject> {
      const manifest = files.map(({ path, hash, size }) => ({ path, hash, size }));
      const begun = await again(() =>
        ask(siteBegun, "POST", `/${name}`, JSON.stringify({ files: manifest })),
      );
      const missing = new Set(begun.missing);
      // Two files with the same content are sent once.
      const sends = files.filter(({ hash }) => missing.delete(hash));
      const work = sends.flatMap((file) => file.pieces.map((hash, n) => ({ file, hash, n })));
      const total = sends.reduce((sum, { size }) => sum + size, 0);
      let sent = 0;
      told(sent, total);
      let failed: unknown;
      const next = async () => {
        for (let job = work.shift(); job && !failed; job = work.shift()) {
          const { file, hash, n } = job;
          const piece = await readPiece(file, n);
          if (!piece || sha(piece) !== hash) return stop("moved", file.path);
          await again(() =>
            ask(undefined, "PUT", `/${name}/${begun.version}/${file.hash}/${n}`, piece),
          );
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
      const about = JSON.stringify({ title: title.slice(0, 160), by: by.slice(0, 80), digest });
      return (await ask(siteFinished, "POST", `/${name}/${begun.version}`, about)).project;
    },
  };
}
async function readPiece({ at, path, size }: ReadFile, n: number) {
  try {
    const { file, size: now } = await opened(at, path);
    try {
      return now === size ? await pieceOf(file, n, size) : undefined;
    } finally {
      await file.close();
    }
  } catch {
    return undefined;
  }
}

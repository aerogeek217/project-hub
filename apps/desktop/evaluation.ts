import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Project } from "../../packages/contracts";
import { evaluationLimits } from "../../packages/contracts/evaluation";
import {
  type KeepProblem,
  type PictureRequest,
  type PictureResult,
  pictureRequest,
  type ShownPicture,
} from "../../packages/contracts/pictures";
import type { Image } from "../../packages/contracts/requests";
import { type Catalog, list } from "../../packages/core";
import type { PictureSource, Pictures } from "../../packages/core/clients";
import {
  folderWords,
  imageOf,
  imagesRefused,
  imagesWrong,
  keptOf,
  lateWords,
  sentBefore,
} from "../../packages/core/images";
import { folderKey } from "../../packages/core/keys";
import { requests } from "../../packages/core/requests";
import {
  linkedFolders,
  openHubFolder,
  readEvaluationImage,
  type SweepResult,
  sweepEvaluationImages,
} from "../../packages/platform/evaluation";
import type { openCatalog } from "../../packages/sqlite";
import { NotKept } from "../../packages/sqlite/pictures";

/**
 * Where evaluation images live (ADR 0044, ADR 0045, B61): `_hub` beside the
 * context folder's default place, `~/Project Hub/_hub` or, for a named
 * profile, `~/Project Hub (<name>)/_hub`. `title` is the profile's title from
 * `profileTitle`. It does not follow a moved context folder, which the owner
 * can put anywhere, even inside a project.
 */
export function evaluationRoot(home: string, title: string) {
  return join(home, title, "_hub");
}

/**
 * The home folder `Project Hub` lies in: the owner's own, or for a smoke run a
 * new temporary one. A smoke's catalog, in memory, knows none of the owner's
 * pictures, so nothing in it may reach them (B61).
 */
export function hubHome(own: string, smoke: boolean) {
  return smoke ? realpathSync.native(mkdtempSync(join(tmpdir(), "Project Hub smoke home "))) : own;
}

/** An agent or the window waits at most this long for the disk, its turn included. */
export const answerMs = 20_000;
/**
 * How many disk calls Hub may have given up on and still be waiting for. Each
 * can hold one of the four threads all of Hub reads and writes files with, so
 * past this it asks the disk for nothing more until one comes back.
 */
const hungLimit = 2;
/** The first cleanup waits this long after Hub starts. */
export const firstCleanupMs = 30_000;
/** How often Hub looks whether a cleanup is due. */
export const cleanupTickMs = 3_600_000;
/** A cleanup is due this long after the last one that ran. */
export const cleanupEveryMs = 86_400_000;

type Store = Awaited<ReturnType<typeof openCatalog>>;
export type PictureDeskOptions = {
  /** `_hub`, from `evaluationRoot`. A smoke run gives one in a temporary folder. */
  root: string;
  catalog: Catalog & Pick<Store, "get" | "keep" | "kept">;
  now?: () => number;
};

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/**
 * Pictures for agents and for the window (ADR 0044, B61). It gives an agent its
 * project's folder, reads the images a review or a question names, answers the
 * window's requests to see and keep one, and cleans `_hub` up. Naming and
 * cleaning take turns in one queue, so no image is deleted between Hub reading
 * it and the catalog naming it. Only an agent's own reply holds a path.
 *
 * A disk can hang and never answer. An agent's turn ends when it is answered or
 * given up on, whichever is first, and one given up on writes nothing any more,
 * so it can't hold up the others. A cleanup's turn ends only when the cleanup
 * does: it may still be deleting, so whoever waits behind it is told so instead.
 */
export function pictureDesk({ root, catalog, now = Date.now }: PictureDeskOptions) {
  /** Settles once every turn before the next one is over. Never rejects. */
  let queue: Promise<unknown> = Promise.resolve();
  let hung = 0;
  /**
   * Runs disk work once `after` has settled and answers within `answerMs`, with
   * `late` when it gave up. `over` settles when the work has ended or been given
   * up on. `signal` is aborted by then: whatever still comes back must write
   * nothing.
   */
  function attempt<T>(
    after: Promise<unknown>,
    work: (signal: AbortSignal) => Promise<T>,
    late: () => T,
  ) {
    const stop = new AbortController();
    const { signal } = stop;
    let end = () => {};
    const over = new Promise<void>((resolve) => {
      end = resolve;
    });
    const answer = new Promise<T>((resolve, reject) => {
      let running = false;
      const giveUp = () => {
        stop.abort();
        if (running) hung++;
        try {
          resolve(late());
        } catch (error) {
          reject(error);
        }
        end();
      };
      const timer = setTimeout(giveUp, answerMs);
      after.then(async () => {
        if (signal.aborted) return;
        if (hung >= hungLimit) {
          clearTimeout(timer);
          return giveUp();
        }
        running = true;
        try {
          resolve(await work(signal));
        } catch (error) {
          reject(error);
        }
        if (signal.aborted) hung--;
        clearTimeout(timer);
        end();
      });
    });
    return { answer, over };
  }
  /** Disk work for an agent, in turn. */
  function turn<T>(work: (signal: AbortSignal) => Promise<T>, late: () => T) {
    const { answer, over } = attempt(queue, work, late);
    queue = queue.then(() => over);
    return answer;
  }

  /** The project's folder, or why Hub can't use it. Reads every project, for the folders linked to them. */
  const open = (key: string, signal: AbortSignal) =>
    openHubFolder(root, key, linkedFolders(list(catalog).projects), signal).then((found) =>
      "path" in found ? { folder: found.path } : { why: folderWords[found.problem] },
    );

  const nothing = "Nothing was recorded.";
  const source: PictureSource = {
    place: (projectId, authorize) =>
      turn<Pictures | undefined>(
        async (signal) => {
          authorize();
          const p = catalog.get(projectId);
          if (!p) return undefined;
          const found = await open(folderKey(p), signal);
          authorize();
          return found;
        },
        () => ({
          why: `${lateWords} Try again in a moment, or describe what to look at in words.`,
          late: true,
        }),
      ),
    async naming({ projectId, requestId, keys, named }, authorize, run) {
      /** What a first attempt recorded. A retry needs neither a turn nor the disk. */
      const before = () => {
        const p = catalog.get(projectId);
        const images = p && sentBefore(p, requestId, named);
        return images && { images };
      };
      const sent = before();
      if (sent) return run(sent);
      return turn(
        async (signal) => {
          authorize();
          const p = catalog.get(projectId);
          if (!p) return run(undefined);
          const found = before() ?? (await look(p));
          signal.throwIfAborted();
          return run(found);

          async function look(p: Project): Promise<Pictures> {
            const wrong = imagesWrong(named, keys);
            if (wrong) return { why: `${wrong} ${nothing}` };
            const key = folderKey(p);
            const place = await open(key, signal);
            if ("why" in place)
              return { why: `${place.why} ${nothing} Send it again without images.` };
            const images: Image[] = [];
            const bad: Parameters<typeof imagesRefused>[0][number][] = [];
            for (const one of named) {
              signal.throwIfAborted();
              const read = await readEvaluationImage(root, key, one.name);
              if ("problem" in read) bad.push({ name: one.name, problem: read.problem });
              else images.push(imageOf(one, key, sha256(read.bytes)));
            }
            return bad.length ? { why: imagesRefused(bad, place.folder) } : { images };
          }
        },
        () =>
          run({
            why: `${lateWords} ${nothing} Send it again in a moment, or without images and with what to look at in words.`,
            late: true,
          }),
      );
    },
  };

  /** The image a window's request means. Throws when there is none: the window only asks for what it shows. */
  function find({ projectId, request, image }: PictureRequest) {
    const p = catalog.get(projectId);
    const on = p && requests(p).get(request);
    const named = on?.raise.images?.[image];
    if (!p || !on || !named) throw Error("Unknown picture");
    return { p, item: on.on, named, kept: keptOf(p, request, named) };
  }

  async function read(cmd: PictureRequest): Promise<PictureResult> {
    const { named, kept } = find(cmd);
    const show = (picture: Omit<ShownPicture, "changed">): PictureResult => ({
      type: "read",
      picture: { ...picture, changed: picture.digest !== named.digest },
    });
    const copy = kept && catalog.kept(kept.artifact);
    if (copy) return show({ ...copy, digest: kept.artifact, kept: "yes" });
    const file = await readEvaluationImage(root, named.folder, named.name);
    if ("problem" in file)
      return { type: "read", problem: kept && file.problem === "gone" ? "lost" : file.problem };
    const digest = sha256(file.bytes);
    return show({
      // In memory of its own, so nothing else goes to the window with it.
      bytes: new Uint8Array(file.bytes),
      type: file.type,
      width: file.width,
      height: file.height,
      digest,
      kept: !kept ? "no" : kept.artifact === digest ? "damaged" : "lost",
    });
  }

  async function keep(
    cmd: Extract<PictureRequest, { type: "keep" }>,
    authorize: () => void,
    signal: AbortSignal,
  ): Promise<PictureResult> {
    const { p, item, named, kept } = find(cmd);
    const { projectId, request, digest } = cmd;
    const problem = (why: KeepProblem): PictureResult => ({ type: "keep", problem: why });
    if (kept && catalog.kept(kept.artifact))
      return kept.artifact === digest ? { type: "keep", project: p } : problem("changed");
    const file = await readEvaluationImage(root, named.folder, named.name);
    if ("problem" in file) return problem(kept && file.problem === "gone" ? "lost" : file.problem);
    if (file.bytes.length > evaluationLimits.keepBytes) return problem("too-large");
    const found = sha256(file.bytes);
    if (kept && kept.artifact !== found) return problem("lost");
    if (found !== digest) return problem("changed");
    signal.throwIfAborted();
    authorize();
    const current = catalog.get(projectId);
    if (!current) return problem("storage");
    try {
      const project = catalog.keep(
        {
          projectId,
          // A retry of the write that kept it is answered without its bytes, so mending needs an ID of its own.
          requestId: kept ? randomUUID() : cmd.id,
          expectedRevision: current.revision,
          action: {
            type: "keep",
            id: item,
            kept: {
              request,
              folder: named.folder,
              name: named.name,
              artifact: digest,
              type: file.type,
            },
          },
        },
        file.bytes,
      );
      return { type: "keep", project };
    } catch (error) {
      return problem(error instanceof NotKept ? error.reason : "storage");
    }
  }

  let stopped = false;
  const timers: NodeJS.Timeout[] = [];
  let cleaned: number | undefined;
  let sweeping: Promise<SweepResult | undefined> | undefined;
  /**
   * Cleans `_hub` up by the catalog as it is when its turn comes. A catalog that
   * can't be read ends it there. While one cleanup waits or runs there is no
   * other: asking again gives that one.
   */
  function sweep() {
    if (!sweeping) {
      sweeping = queue.then(() =>
        stopped ? undefined : sweepEvaluationImages(root, list(catalog).projects, { now }),
      );
      const done = () => {
        sweeping = undefined;
      };
      queue = sweeping.then(done, done);
    }
    return sweeping;
  }
  /**
   * Cleans up when a day has passed since the last cleanup that worked, however
   * long the computer slept. One that hit a limit left some behind, so the next
   * look goes on with it.
   */
  function tick() {
    const at = now();
    if (cleaned !== undefined && Math.abs(at - cleaned) < cleanupEveryMs) return;
    sweep().then(
      (result) => {
        if (!result?.limited) cleaned = at;
      },
      // Nothing was deleted. The next look, in an hour, tries again.
      () => undefined,
    );
  }

  return {
    ...source,
    /** Answers the window. `authorize` throws once the page that asked has gone; it is asked before a write. */
    async request(input: unknown, authorize: () => void = () => {}): Promise<PictureResult> {
      const parsed = pictureRequest.safeParse(input);
      if (!parsed.success) throw Error("Invalid request");
      const cmd = parsed.data;
      return attempt<PictureResult>(
        Promise.resolve(),
        (signal) => (cmd.type === "keep" ? keep(cmd, authorize, signal) : read(cmd)),
        () => ({ type: cmd.type, problem: "unreadable" }),
      ).answer;
    },
    sweep,
    start() {
      timers.push(setTimeout(tick, firstCleanupMs), setInterval(tick, cleanupTickMs));
      for (const timer of timers) timer.unref();
    },
    /** Ends the schedule. A cleanup still waiting its turn does nothing. */
    stop() {
      stopped = true;
      for (const timer of timers.splice(0)) clearTimeout(timer);
    },
  };
}

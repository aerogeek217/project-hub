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
  type ReportProblem,
  type ShownPicture,
} from "../../packages/contracts/pictures";
import type { Image } from "../../packages/contracts/requests";
import { type Catalog, Conflict, list } from "../../packages/core";
import type { PictureSource, Pictures } from "../../packages/core/clients";
import { imageHeader } from "../../packages/core/evaluation";
import {
  folderWords,
  imageFolders,
  imageOf,
  imagesRefused,
  imagesWrong,
  keptOf,
  lateWords,
  picturedIn,
  picturesOn,
  type ReportType,
  reportLimits,
  reportPictures,
  sentBefore,
} from "../../packages/core/images";
import { folderKey } from "../../packages/core/keys";
import { bugAction } from "../../packages/core/report";
import { atOnce, SyncClosed, type Through } from "../../packages/core/syncing";
import { barePicture, madeOf } from "../../packages/platform/barePicture";
import {
  linkedFolders,
  openHubFolder,
  readEvaluationImage,
  type SweepResult,
  saveHubImages,
  sweepEvaluationImages,
} from "../../packages/platform/evaluation";
import type { openCatalog } from "../../packages/sqlite";
import { NotKept } from "../../packages/sqlite/pictures";

/**
 * Where evaluation images live (ADR 0044, ADR 0045, B61): `~/Project Hub/_hub`
 * or, for a named profile, `~/Project Hub (<name>)/_hub`. `title` is the
 * profile's title from `profileTitle`.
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
  /** `removed` gives the projects that are out of Hub, whose linked folders Hub keeps from too (B145). */
  catalog: Catalog &
    Pick<Store, "get" | "keep" | "kept" | "work"> &
    Partial<Pick<Store, "settles">> & {
      removed?(): readonly Pick<Project, "locations">[];
    };
  now?: () => number;
  /** Sends what changes a project that syncs to the server first (B106). */
  through?: Through;
  /**
   * The other computer that wrote an entry of a project that syncs, by its name if that's known, or
   * nothing where this one did. Hub sends only the pictures that the owner keeps (B218).
   */
  elsewhere?(projectId: string, revision: number): { computer?: string } | undefined;
};

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/**
 * Pictures for agents and for the window (ADR 0044, B61). It gives an agent its
 * project's folder, reads the images a review or a question names, answers the
 * window's requests to see and keep one, saves the owner's pictures with the bug
 * they report (B64), and cleans `_hub` up. Naming, saving and cleaning take turns
 * in one queue, so no image is deleted between Hub reading or writing it and the
 * catalog naming it. Only an agent's own reply holds a path.
 *
 * A disk can hang and never answer. An agent's turn ends when it is answered or
 * given up on, whichever is first, and one given up on writes nothing now,
 * so it can't hold up the others. A cleanup's turn ends only when the cleanup
 * does: it may still be deleting, so whoever waits behind it is told so instead.
 */
export function pictureDesk({
  root,
  catalog,
  now = Date.now,
  through = atOnce,
  elsewhere,
}: PictureDeskOptions) {
  const away = () => catalog.removed?.() ?? [];
  /** Settles once every turn before the next one is over. Never rejects. */
  let queue: Promise<unknown> = Promise.resolve();
  let hung = 0;
  /**
   * Runs disk work once `after` has settled and answers within `answerMs`, with
   * `late` when it gave up. `over` settles when the work has ended or been given
   * up on. `signal` is aborted by then: whatever still comes back must write
   * nothing. The work says when it has `read` all it needs, since what comes
   * after can wait for the server and never for the disk (B106).
   */
  function attempt<T>(
    after: Promise<unknown>,
    work: (signal: AbortSignal, read: () => void) => Promise<T>,
    late: () => T | Promise<T>,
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
          resolve(await work(signal, () => clearTimeout(timer)));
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
  /** Disk work for an agent, or for a bug the owner reports, in turn. */
  function turn<T>(
    work: (signal: AbortSignal, read: () => void) => Promise<T>,
    late: () => T | Promise<T>,
  ) {
    const { answer, over } = attempt(queue, work, late);
    queue = queue.then(() => over);
    return answer;
  }

  /** Makes the project's folder ready. Reads every project, for the folders linked to them. */
  const prepare = (key: string, signal: AbortSignal) =>
    openHubFolder(root, key, linkedFolders([...list(catalog).projects, ...away()]), signal);
  /** The project's folder, or why Hub can't use it. */
  const open = (key: string, signal: AbortSignal) =>
    prepare(key, signal).then((found) =>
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
        async (signal, read) => {
          authorize();
          const p = catalog.get(projectId);
          if (!p) return run(undefined);
          const found = before() ?? (await look(p));
          signal.throwIfAborted();
          read();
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
  function find({ projectId, request, image }: Exclude<PictureRequest, { type: "report" }>) {
    const p = catalog.get(projectId);
    const on = p && picturesOn(p, request);
    const named = on?.images[image];
    if (!p || !on || !named) throw Error("Unknown picture");
    // Whatever the history says, a project has no pictures in the folder of another one.
    if (!imageFolders(p).includes(named.folder)) throw Error("Unknown picture");
    return { p, item: on.on, named, kept: keptOf(p, request, named) };
  }

  async function read(cmd: Extract<PictureRequest, { type: "read" }>): Promise<PictureResult> {
    const { p, named, kept } = find(cmd);
    /** `from`: the digest of the file that it is or was made from. */
    const show = (picture: Omit<ShownPicture, "changed">, from: string): PictureResult => ({
      type: "read",
      picture: { ...picture, changed: from !== named.digest },
    });
    const copy = kept && catalog.kept(kept.artifact);
    if (copy)
      return show({ ...copy, digest: kept.artifact, kept: "yes" }, madeOf(copy.bytes, copy.type));
    const file = await readEvaluationImage(root, named.folder, named.name);
    if ("problem" in file)
      return {
        type: "read",
        ...(file.problem === "gone" ? missing(p, cmd.request, named) : { problem: file.problem }),
      };
    const digest = sha256(file.bytes);
    const mends = !!kept && !!keptFrom(file.bytes, digest, kept.artifact);
    return show(
      {
        // In memory of its own, so nothing else goes to the window with it.
        bytes: new Uint8Array(file.bytes),
        type: file.type,
        width: file.width,
        height: file.height,
        digest,
        kept: !kept ? "no" : mends ? "damaged" : "lost",
      },
      digest,
    );
  }
  /** Why a file isn't here. It never was where another computer wrote the entry that names it. */
  function missing(p: Project, request: string, named: Image) {
    const at = picturedIn(p, request, named);
    const from = (revision = 0) => elsewhere?.(p.id, revision);
    if (at.kept !== undefined)
      return { problem: from(at.kept) ? ("coming" as const) : ("lost" as const) };
    const there = from(at.named);
    return there ? { problem: "elsewhere" as const, ...there } : { problem: "gone" as const };
  }
  /**
   * What Hub keeps of a file: the picture without its hidden data (B212), or the file as it is where an
   * earlier version of Hub kept that. Nothing where the one that was kept wasn't made from this file,
   * or where Hub doesn't take the file apart.
   */
  function keptFrom(bytes: Uint8Array, digest: string, artifact?: string) {
    if (artifact === digest) return { bytes, digest };
    if (bytes.length > evaluationLimits.keepBytes) return undefined;
    try {
      const plain = barePicture(bytes);
      return artifact === undefined || artifact === plain.digest ? plain : undefined;
    } catch {
      return undefined;
    }
  }

  async function keep(
    cmd: Extract<PictureRequest, { type: "keep" }>,
    authorize: () => void,
    signal: AbortSignal,
    read: () => void,
  ): Promise<PictureResult> {
    const { p, item, named, kept } = find(cmd);
    const { projectId, request, digest } = cmd;
    const problem = (why: KeepProblem): PictureResult => ({ type: "keep", problem: why });
    const copy = kept && catalog.kept(kept.artifact);
    if (copy) {
      const isShown = [kept.artifact, madeOf(copy.bytes, copy.type)].includes(digest);
      return isShown ? { type: "keep", project: p } : problem("changed");
    }
    const file = await readEvaluationImage(root, named.folder, named.name);
    if ("problem" in file) return problem(kept && file.problem === "gone" ? "lost" : file.problem);
    const found = sha256(file.bytes);
    if (found !== digest) return problem("changed");
    if (!kept && file.bytes.length > evaluationLimits.keepBytes) return problem("too-large");
    const plain = keptFrom(file.bytes, found, kept?.artifact);
    if (!plain) return problem(kept ? "lost" : "not-image");
    signal.throwIfAborted();
    authorize();
    read();
    // A retry of the write that kept it is answered without its bytes, so mending needs an ID of its own.
    const requestId = kept ? randomUUID() : cmd.id;
    try {
      const project = await through(() => {
        const current = catalog.get(projectId);
        if (!current) throw Error("Unknown project");
        return catalog.keep(
          {
            projectId,
            requestId,
            expectedRevision: current.revision,
            action: {
              type: "keep",
              id: item,
              kept: {
                request,
                folder: named.folder,
                name: named.name,
                artifact: plain.digest,
                type: file.type,
              },
            },
          },
          plain.bytes,
        );
      });
      return { type: "keep", project };
    } catch (error) {
      return problem(error instanceof NotKept ? error.reason : "storage");
    }
  }

  /**
   * The files of each bug of which nobody can say yet whether the server took it, by its ID, and how
   * to take them back once it's clear that it didn't (B106).
   */
  const unsure = new Map<string, () => Promise<void>>();
  /**
   * Saves a bug the owner reports with their pictures (B64). The window sends bytes, and Hub
   * decides what the files are called and where they go. The files come first and the catalog
   * last, so a bug never names a picture that isn't there. When the catalog refuses, or the page
   * has gone, Hub takes its files back, unless the server may have the bug.
   */
  async function report(
    {
      id,
      projectId,
      title,
      description,
      first,
      pictures,
    }: Extract<PictureRequest, { type: "report" }>,
    authorize: () => void,
  ): Promise<PictureResult> {
    const problem = (why: ReportProblem, image?: number): PictureResult => ({
      type: "report",
      problem: why,
      ...(image === undefined ? {} : { image }),
    });
    const checked: { type: ReportType; digest: string; bytes: Uint8Array }[] = [];
    for (const [at, bytes] of pictures.entries()) {
      const header = imageHeader(bytes, reportLimits);
      if ("problem" in header) return problem(header.problem, at);
      // The window saves each picture anew, as PNG or JPEG, so this one didn't come through that.
      if (header.type === "webp") return problem("not-image", at);
      checked.push({ type: header.type, digest: sha256(bytes), bytes });
    }
    const current = () => {
      const p = catalog.get(projectId);
      if (!p) throw Error("Unknown project");
      return p;
    };
    const write = async (images: readonly Image[]): Promise<PictureResult> => {
      try {
        const project = await through(() =>
          catalog.work(
            {
              projectId,
              requestId: id,
              expectedRevision: current().revision,
              // The same as without pictures.
              action: bugAction({ title, description, first }),
            },
            "desktop-owner",
            undefined,
            undefined,
            images,
          ),
        );
        return { type: "report", project };
      } catch (error) {
        if (error instanceof SyncClosed && error.closed === "unsure") return problem("unsure");
        return problem(
          error instanceof Conflict && error.why === "replayed" ? "repeated" : "storage",
        );
      }
    };
    /** What came of this bug when it was saved before. Sent again, it needs neither a turn nor the disk. */
    const before = () => {
      const p = current();
      const images = picturesOn(p, id)?.images;
      if (!images) return undefined;
      const same =
        images.length === checked.length &&
        images.every((i, at) => i.digest === checked[at]?.digest);
      return write(same ? images : reportPictures(p, id, checked));
    };
    const sent = before();
    if (sent) return sent;
    if (unsure.has(id)) {
      // What came of the first one has to be known, since its files have the names that this one needs.
      const isKnown = through(() => catalog.settles?.(id)).then(() => true);
      if (!(await isKnown.catch(() => false))) return problem("unsure");
      const undo = unsure.get(id);
      unsure.delete(id);
      const came = before();
      if (came) return came;
      await undo?.();
    }
    return turn<PictureResult>(
      async (signal, read) => {
        authorize();
        const again = before();
        if (again) return again;
        const p = current();
        const key = folderKey(p);
        const place = await prepare(key, signal);
        if ("problem" in place) return problem(place.problem);
        const images = reportPictures(p, id, checked);
        const files = checked.map(({ bytes }, at) => ({ name: images[at]?.name ?? "", bytes }));
        const saved = await saveHubImages(root, key, files, signal);
        if ("problem" in saved) return problem(saved.problem);
        let answer: PictureResult | undefined;
        try {
          // Read back as every picture is, so what the bug names is what the disk has.
          for (const { name, digest } of images) {
            const file = await readEvaluationImage(root, key, name);
            if ("problem" in file || sha256(file.bytes) !== digest) return problem("unwritable");
          }
          signal.throwIfAborted();
          authorize();
          read();
          answer = await write(images);
          return answer;
        } finally {
          const why = answer && "problem" in answer ? answer.problem : undefined;
          if (why === "unsure") unsure.set(id, saved.undo);
          else if (!answer || why) await saved.undo();
        }
      },
      () => problem("late"),
    );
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
        stopped
          ? undefined
          : sweepEvaluationImages(root, list(catalog).projects, { now, away: away() }),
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
      if (cmd.type === "report") return report(cmd, authorize);
      return attempt<PictureResult>(
        Promise.resolve(),
        (signal, over) => (cmd.type === "keep" ? keep(cmd, authorize, signal, over) : read(cmd)),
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

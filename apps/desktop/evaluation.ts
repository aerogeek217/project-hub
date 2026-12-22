import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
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
import type { PictureSource } from "../../packages/core/clients";
import {
  folderWords,
  imageOf,
  imagesRefused,
  imagesWrong,
  keptOf,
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
 */
export function pictureDesk({ root, catalog, now = Date.now }: PictureDeskOptions) {
  let queue: Promise<unknown> = Promise.resolve();
  /** Runs after everything already waiting, whether that worked or not. */
  function turn<T>(run: () => Promise<T>): Promise<T> {
    const next = queue.then(run);
    queue = next.catch(() => undefined);
    return next;
  }

  /** The project's folder, or why Hub can't use it. Reads every project, for the folders linked to them. */
  const open = (key: string) =>
    openHubFolder(root, key, linkedFolders(list(catalog).projects)).then((found) =>
      "path" in found ? { folder: found.path } : { why: folderWords[found.problem] },
    );

  const source: PictureSource = {
    place: (projectId) =>
      turn(async () => {
        const p = catalog.get(projectId);
        return p && open(folderKey(p));
      }),
    naming: (projectId, requestId, named, run) =>
      turn(async () => {
        const p = catalog.get(projectId);
        if (!p) return run(undefined);
        const before = sentBefore(p, requestId, named);
        if (before) return run({ images: before });
        const nothing = "Nothing was recorded.";
        const wrong = imagesWrong(named);
        if (wrong) return run({ why: `${wrong} ${nothing}` });
        const key = folderKey(p);
        const found = await open(key);
        if ("why" in found)
          return run({ why: `${found.why} ${nothing} Send it again without images.` });
        const images: Image[] = [];
        const bad: Parameters<typeof imagesRefused>[0][number][] = [];
        for (const one of named) {
          const read = await readEvaluationImage(root, key, one.name);
          if ("problem" in read) bad.push({ name: one.name, problem: read.problem });
          else images.push(imageOf(one, key, sha256(read.bytes)));
        }
        return run(bad.length ? { why: imagesRefused(bad, found.folder) } : { images });
      }),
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
  /** Cleans `_hub` up by the catalog as it is when its turn comes. A catalog that can't be read ends it there. */
  const sweep = () =>
    turn(async (): Promise<SweepResult | undefined> => {
      if (stopped) return undefined;
      return sweepEvaluationImages(root, list(catalog).projects, { now });
    });
  /** Cleans up when a day has passed since the last cleanup that worked, however long the computer slept. */
  function tick() {
    const at = now();
    if (cleaned !== undefined && Math.abs(at - cleaned) < cleanupEveryMs) return;
    sweep().then(
      () => {
        cleaned = at;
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
      return parsed.data.type === "keep" ? keep(parsed.data, authorize) : read(parsed.data);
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

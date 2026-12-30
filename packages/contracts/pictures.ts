import { z } from "zod";
import { imageProblem, imageType } from "./evaluation";
import { project } from "./index";
import { requestLimits } from "./requests";
import { reportImages, workFields } from "./work";

/**
 * Pictures on requests, for the window (ADR 0044, B61). It names a project, a
 * request and an image's place in that request's list, never a file, folder or
 * path, and gets bytes back. Pictures of a bug the owner reported go by the bug's
 * own ID in place of a request's, which no request can have (B64). Not a client
 * method, so no agent reads, keeps or adds a picture through it. Imports
 * `project` from the index, which takes only types from here.
 */
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const picture = {
  projectId: z.string().min(1).max(200),
  request: z.uuid(),
  /** Its place in the request's `images`, from 0. */
  image: z
    .int()
    .min(0)
    .max(requestLimits.images - 1),
};
export const pictureRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("read"), ...picture }),
  /**
   * Keep the bytes the window showed, by their digest. `id` is a fresh ID for
   * this write; send the same one to try again after a lost reply.
   */
  z.strictObject({ type: z.literal("keep"), id: z.uuid(), ...picture, digest }),
  /**
   * The owner reports a bug with pictures (B64, ADR 0063): bytes only, as the
   * window saved them anew, never a name or a path. `id` is a fresh ID, which
   * becomes the bug's own; send the same one to try again after a lost reply. It
   * waits in triage, or with `first` is planned at once and first in the backlog. A
   * bug without pictures is an ordinary `create` through `work`.
   */
  z.strictObject({
    type: z.literal("report"),
    id: z.uuid(),
    projectId: picture.projectId,
    title: workFields.shape.title,
    description: workFields.shape.description,
    first: z.literal(true).optional(),
    pictures: z.instanceof(Uint8Array).array().min(1).max(reportImages),
  }),
]);
export type PictureRequest = z.infer<typeof pictureRequest>;

/**
 * Why there is nothing to show: the reader's reasons, or `lost`: the kept copy is missing or damaged
 * and the original has gone. `elsewhere` is one that another of the owner's computers has and never
 * sent, and `coming` one that they kept there and that isn't here yet (B218).
 */
export const pictureProblem = z.enum([...imageProblem.options, "lost", "elsewhere", "coming"]);
export type PictureProblem = z.infer<typeof pictureProblem>;
/** Why nothing was kept. `changed` is a file that is no longer the one shown, and `full` no room for more kept pictures. */
export const keepProblem = z.enum([...pictureProblem.options, "changed", "full", "storage"]);
export type KeepProblem = z.infer<typeof keepProblem>;
/**
 * Why a bug wasn't saved with its pictures. The first two are about one picture:
 * not a whole PNG or JPEG, or over a limit. `refused`, `inside-project` and
 * `unwritable` are about Hub's picture folder, `taken` is a file that already has
 * the name, and `late` a disk that didn't answer. With `repeated` the ID was used
 * for another bug, so that one is saved, and this one isn't.
 *
 * After `taken` send a new ID, which is safe, since no bug was saved. The same one
 * can get `taken` for 30 days: when Hub couldn't take back a file it wrote, the name
 * is free again only after the cleanup.
 */
export const reportProblem = z.enum([
  "not-image",
  "too-large",
  "refused",
  "inside-project",
  "unwritable",
  "taken",
  "late",
  "repeated",
  // It was sent to the owner's server without an answer. Sent again with its ID, Hub says what came of it.
  "unsure",
  "storage",
]);
export type ReportProblem = z.infer<typeof reportProblem>;

export const shownPicture = z.strictObject({
  bytes: z.instanceof(Uint8Array),
  type: imageType,
  width: z.int().positive(),
  height: z.int().positive(),
  /** SHA-256 of `bytes`. Keep sends it back, so it keeps what was shown. */
  digest,
  /** These are not the bytes Hub read when the agent named the picture. */
  changed: z.boolean(),
  /**
   * `yes`: this is the copy the owner kept. `damaged`: that copy is missing or
   * damaged, and this is the same picture, so keeping it again mends it.
   * `lost`: that copy is missing or damaged, and this is another picture.
   */
  kept: z.enum(["no", "yes", "damaged", "lost"]),
});
export type ShownPicture = z.infer<typeof shownPicture>;
export const pictureResult = z.union([
  z.strictObject({ type: z.literal("read"), picture: shownPicture }),
  z.strictObject({
    ...{ type: z.literal("read"), problem: pictureProblem },
    /** The name of the computer that has it, where Hub knows that. */
    computer: z.string().max(200).optional(),
  }),
  z.strictObject({ type: z.literal("keep"), project }),
  z.strictObject({ type: z.literal("keep"), problem: keepProblem }),
  z.strictObject({ type: z.literal("report"), project }),
  z.strictObject({
    type: z.literal("report"),
    problem: reportProblem,
    /** Which picture it is about, by its place in the list, from 0. */
    image: z
      .int()
      .min(0)
      .max(reportImages - 1)
      .optional(),
  }),
]);
export type PictureResult = z.infer<typeof pictureResult>;

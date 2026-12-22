import { z } from "zod";
import { imageProblem, imageType } from "./evaluation";
import { project } from "./index";
import { requestLimits } from "./requests";

/**
 * Pictures on requests, for the window (ADR 0044, B61). It names a project, a
 * request and an image's place in that request's list, never a file, folder or
 * path, and gets bytes back. Not a client method, so no agent reads or keeps a
 * picture through it. Imports `project` from the index, which takes only types
 * from here.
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
]);
export type PictureRequest = z.infer<typeof pictureRequest>;

/** Why there is nothing to show: the reader's reasons, or `lost`: the kept copy is missing or damaged and the original has gone. */
export const pictureProblem = z.enum([...imageProblem.options, "lost"]);
export type PictureProblem = z.infer<typeof pictureProblem>;
/** Why nothing was kept. `changed` is a file that is no longer the one shown, and `full` no room for more kept pictures. */
export const keepProblem = z.enum([...pictureProblem.options, "changed", "full", "storage"]);
export type KeepProblem = z.infer<typeof keepProblem>;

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
  z.strictObject({ type: z.literal("read"), problem: pictureProblem }),
  z.strictObject({ type: z.literal("keep"), project }),
  z.strictObject({ type: z.literal("keep"), problem: keepProblem }),
]);
export type PictureResult = z.infer<typeof pictureResult>;

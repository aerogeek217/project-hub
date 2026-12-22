import { z } from "zod";

/**
 * Evaluation images in `_hub` (ADR 0044, B61). Agents leave screenshots for the
 * owner in a folder Hub owns beside the context folder, one folder per project.
 * Every file there is untrusted: Hub checks the name, reads the type and size
 * from the bytes, and deletes only inside `_hub`. An image the owner keeps is
 * copied into managed storage, where it enters backups.
 */
export const evaluationLimits = {
  /** The largest image Hub reads. */
  bytes: 16 * 1024 * 1024,
  /** The longest side, from the header. Full-page screenshots are tall. */
  side: 32_768,
  /** Width times height, from the header. */
  pixels: 24_000_000,
  /** Characters in an image's file name. */
  nameLength: 120,
  /** Project folders a cleanup lists in `_hub`. */
  folders: 500,
  /** Images a cleanup looks at in one project's folder. Other names don't count. */
  entries: 2_000,
  /** Names a cleanup reports as left alone. */
  left: 50,
  /** Days an image stays after the last request naming it is answered. */
  keepDays: 7,
  /**
   * Days an image no request names stays after it last changed. A before picture
   * is saved before the work begins, which can be long before its review.
   */
  unnamedDays: 30,
  /** How long a project's folder stays empty before cleanup removes it, so an agent told it has time to use it. */
  emptyFolderMs: 7 * 86_400_000,
  /** The largest image the owner can keep. Hub backs up daily and never deletes a backup. */
  keepBytes: 4 * 1024 * 1024,
} as const;
export type EvaluationLimits = { [K in keyof typeof evaluationLimits]: number };

/** An image's type, always from its bytes, never its name. */
export const imageType = z.enum(["png", "jpeg", "webp"]);
export type ImageType = z.infer<typeof imageType>;

/**
 * Why an image was not read: missing, refused by the name or link checks, asked
 * for by another name than its own, not an image, over a limit, or another error.
 */
export const imageProblem = z.enum([
  "gone",
  "refused",
  "other-name",
  "not-image",
  "too-large",
  "unreadable",
]);
export type ImageProblem = z.infer<typeof imageProblem>;

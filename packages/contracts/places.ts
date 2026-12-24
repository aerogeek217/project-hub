import { z } from "zod";

/** A file an agent names in where to get its work, opened or shown in its folder (B140, W24, ADR 0069). */

/** How many of them Hub takes from one text. */
export const placeMost = 5;
/** Takes the place of a path in the text of a request, never the path itself. */
export const placeRequest = z.strictObject({
  projectId: z.string().min(1).max(200),
  request: z.uuid(),
  place: z
    .number()
    .int()
    .min(0)
    .max(placeMost - 1),
  how: z.enum(["open", "show"]),
});
export type PlaceRequest = z.infer<typeof placeRequest>;
export const placeResult = z.strictObject({
  /**
   * Why nothing opened: nothing is there, it is no kind Hub opens, its path isn't one of this
   * computer, or the system couldn't.
   */
  problem: z.enum(["gone", "kind", "elsewhere", "failed"]).optional(),
});
export type PlaceResult = z.infer<typeof placeResult>;

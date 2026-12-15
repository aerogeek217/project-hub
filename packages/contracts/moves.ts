import { z } from "zod";
import { location } from "./locations";
import { statusKey } from "./preferences";

const name = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const fields = { name, statuses: statusKey.array().max(5000) };
const id = z.uuid();
export const place = z.strictObject({
  location: location.extend({ kind: z.literal("folder") }),
  ...fields,
});
export const places = place.array().max(64);
export type Place = z.infer<typeof place>;
export const notice = z.strictObject({ id, source: z.string(), destination: z.string() });
export const moveCommand = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("list") }),
  z.strictObject({ action: z.literal("add"), ...fields }),
  z.strictObject({ action: z.literal("edit"), id, ...fields }),
  z.strictObject({ action: z.literal("remove"), id }),
  z.strictObject({ action: z.literal("dismiss"), id }),
  z.strictObject({
    action: z.literal("move"),
    projectId: z.string().min(1),
    expectedRevision: z.int().positive(),
    locationId: id,
    id,
  }),
]);
export type MoveCommand = z.infer<typeof moveCommand>;
export const moveError = z.enum([
  "cancelled",
  "unsafe",
  "invalid",
  "changed",
  "collision",
  "overlap",
  "busy",
  "unavailable",
  "storage",
  "space",
  "recovery",
  "duplicate",
]);
export type MoveError = z.infer<typeof moveError>;
export const placeInfo = place.extend({ free: z.number().nonnegative().nullable() });
export type PlaceInfo = z.infer<typeof placeInfo>;
export const listing = z.strictObject({
  kind: z.literal("places"),
  places: placeInfo.array().max(64),
  notice: notice.optional(),
});
export type Listing = z.infer<typeof listing>;

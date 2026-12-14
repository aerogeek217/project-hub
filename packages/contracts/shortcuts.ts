import { z } from "zod";
export const shortcut = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("list") }),
  z.strictObject({ type: z.literal("add") }),
  z.strictObject({ type: z.literal("remove"), id: z.uuid() }),
  z.strictObject({
    type: z.literal("open"),
    id: z.uuid(),
    projectId: z.string().min(1),
    revision: z.int().positive(),
    locationId: z.uuid().optional(),
  }),
]);
export const shortcuts = z
  .array(
    z.strictObject({
      id: z.uuid(),
      path: z.string().min(1).max(32767),
      digest: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  )
  .max(64);
export const shortcutResult = z.strictObject({
  status: z.enum(["ok", "opened", "cancelled", "invalid", "unavailable"]),
  items: shortcuts,
});
export type Shortcut = z.infer<typeof shortcut>;
export type ShortcutResult = z.infer<typeof shortcutResult>;

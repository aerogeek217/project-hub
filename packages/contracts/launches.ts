import { z } from "zod";

const segment = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9_.-][A-Za-z0-9_ .-]*$/)
  .refine((s) => !/[. ]$/.test(s) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s));
const name = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[\p{L}\p{N} _.-]+$/u);
export const definition = z.strictObject({
  name,
  adapter: z.literal("builtin.check-files"),
  argv: z.array(segment).min(1).max(12),
  cwd: z
    .string()
    .max(240)
    .refine((s) => s === "." || s.split("/").every((p) => segment.safeParse(p).success)),
});
export const manifest = z
  .strictObject({ schemaVersion: z.literal(1), launches: definition.array().min(1).max(32) })
  .refine((m) => new Set(m.launches.map((d) => d.name.toLowerCase())).size === m.launches.length);
const target = { projectId: z.string().min(1), expectedRevision: z.number().int().positive() };
export const launchAction = z.discriminatedUnion("action", [
  z.strictObject({
    ...target,
    action: z.literal("add"),
    locationId: z.uuid(),
    origin: z.enum(["local", "manifest"]),
    source: z.string().max(32768),
  }),
  z.strictObject({ ...target, action: z.literal("remove"), name }),
  z.strictObject({ ...target, action: z.literal("run"), name }),
]);
export const launchEvent = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("add"),
    origin: z.enum(["local", "manifest"]),
    locationId: z.uuid(),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    data: manifest,
  }),
  z.strictObject({ action: z.literal("remove"), name }),
  z.strictObject({
    action: z.literal("run"),
    name,
    exit: z.union([z.number().int(), z.literal("failed"), z.literal("timeout")]),
  }),
]);
export type LaunchEvent = z.infer<typeof launchEvent>;
export type LaunchAction = z.infer<typeof launchAction>;
export type Definition = z.infer<typeof definition>;
export type Exit = Extract<LaunchEvent, { action: "run" }>["exit"];

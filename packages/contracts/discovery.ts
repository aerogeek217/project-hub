import { z } from "zod";
import { location } from "./locations";
import { label, labels, priorityKey, statusKey } from "./preferences";

const id = z.uuid();
export const signal = z.enum([
  "Git",
  "JavaScript",
  "Python",
  "Rust",
  "C#",
  "CAD",
  "3D",
  "PCB",
  "Arduino",
  "Readme",
  "Photos",
]);
export const candidate = z.strictObject({
  folders: z.string().array().max(12).optional(),
  location,
  title: z.string().min(1).max(160),
  signals: signal.array(),
  images: z
    .array(
      z.strictObject({
        id,
        name: z.string().min(1).max(255),
        kind: z.enum(["Cover", "Screenshot", "Render", "Image"]),
        size: z.int().positive().max(8388608),
        identity: z.string(),
      }),
    )
    .max(8),
});
export const report = z.strictObject({
  items: candidate.array().max(500),
  limited: z.boolean(),
  skipped: z.int().nonnegative(),
});
const metadata = {
  status: statusKey.optional(),
  priority: priorityKey.optional(),
  tags: labels.optional(),
  categories: labels.optional(),
};
export const selection = z.strictObject({
  ...metadata,
  title: z.string().trim().min(1).max(160),
  category: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^,\r\n]+$/)
    .optional(),
  cover: z
    .strictObject({ digest: z.string().regex(/^[a-f0-9]{64}$/), jpeg: z.string().max(700000) })
    .optional(),
});
export const repoName = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/)
  .refine((s) => ![".", ".."].includes(s.split("/")[1] ?? ""));
export const remote = z.strictObject({
  repo: repoName,
  branch: z.string().min(1).max(255),
  stars: z.int().nonnegative(),
  issues: z.int().nonnegative(),
  at: z.iso.datetime(),
});
export const status = z.strictObject({
  branch: z.string(),
  tracking: z
    .strictObject({
      name: z.string(),
      repo: repoName.optional(),
      branch: z.string().optional(),
      tip: z.string().optional(),
      result: z.enum(["Up to date", "Out of sync", "Unavailable"]).optional(),
      at: z.string().optional(),
    })
    .optional(),
  state: z.enum(["Clean", "Changes", "Unknown"]),
});
export const provider = z.enum(["OpenAI", "Claude"]);
export type Provider = z.infer<typeof provider>;
export const design = z.strictObject({
  tone: z.enum(["marine", "sunset", "forest"]),
  shape: z.enum(["orbit", "grid", "wave"]),
});
export const category = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 &-]{0,39}$/);
const target = { projectId: z.string().min(1), revision: z.int().positive() };
const watchFields = {
  enabled: z.boolean(),
  minutes: z.int().min(1).max(1440),
  exclusions: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .regex(/^[^/\\\r\n]+$/)
    .array()
    .max(64),
};
export const watchRoot = z.strictObject({
  location: location.extend({ kind: z.literal("folder") }),
  ...watchFields,
  last: z
    .strictObject({
      at: z.iso.datetime(),
      available: z.boolean(),
      count: z.int().nonnegative(),
      limited: z.boolean(),
    })
    .optional(),
});
export const watches = watchRoot.array().max(32);
export type WatchRoot = z.infer<typeof watchRoot>;
export const discovery = z.discriminatedUnion("action", [
  z.strictObject({ action: z.enum(["scan", "watch", "watches"]) }),
  z.strictObject({ action: z.enum(["watched", "poll", "unwatch"]), id: id.optional() }),
  z.strictObject({ action: z.literal("configureWatch"), id, ...watchFields }),
  z.strictObject({
    action: z.literal("batch"),
    rows: z
      .strictObject({ id, category: label.optional(), ...metadata })
      .array()
      .min(1)
      .max(500),
  }),
  z.strictObject({ action: z.literal("group"), provider, ids: id.array().min(1).max(25) }),
  z.strictObject({ action: z.literal("design"), provider, ...target }),
  z.strictObject({ action: z.literal("discard") }),
  z.strictObject({
    action: z.literal("image"),
    candidateId: id,
    imageId: id,
    approveRender: z.boolean(),
  }),
  z.strictObject({ action: z.literal("import"), candidateId: id, selection }),
  z.strictObject({ action: z.literal("status"), ...target, locationId: id }),
  z.strictObject({
    action: z.literal("compare"),
    ...target,
    locationId: id,
    token: z.literal(true).optional(),
  }),
  z.strictObject({ action: z.literal("sync"), ...target, repo: repoName }),
  z.strictObject({ action: z.literal("unlink"), ...target }),
]);
export type Discovery = z.infer<typeof discovery>;
export type Candidate = z.infer<typeof candidate>;
export type Report = z.infer<typeof report>;
export type Selection = z.infer<typeof selection>;
export type Signal = z.infer<typeof signal>;
export type Remote = z.infer<typeof remote>;
export type Status = z.infer<typeof status>;

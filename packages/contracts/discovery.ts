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
  "KiCad",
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
export const correction = z.enum([
  "Project",
  "Container",
  "Children",
  "Contents",
  "Exclude",
  "Restore",
  "Undo",
]);
export type Correction = z.infer<typeof correction>;
export const role = z.enum(["Auto", "Container", "Project", "Ignore"]);
export type Role = z.infer<typeof role>;
export const decisions = z.strictObject({ location, role }).array().max(10000);
export type Decisions = z.infer<typeof decisions>;
export const directory = candidate.extend({
  parent: id.optional(),
  linked: z.boolean().optional(),
  pruned: z.boolean().optional(),
  role: role.optional(),
  remembered: z.boolean().optional(),
  state: z.enum(["Container", "Project", "Contents", "Ignored", "Linked", "Limited"]).optional(),
});
export type Directory = z.infer<typeof directory>;
export const report = z.strictObject({
  directories: directory.array().max(3000).optional(),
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
const rate = z.number().min(0.001).max(10000);
const model = z.strictObject({
  model: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,99}$/)
    .refine((v) => !/^sk-|^github_pat_/i.test(v)),
  input: rate,
  output: rate,
});
export const aiSettings = z.strictObject({
  enabled: z.boolean(),
  categories: z.boolean(),
  tags: z.boolean(),
  covers: z.boolean(),
  /** Titles for what the owner types (B146). Settings saved before this was there have it off. */
  titles: z.boolean().default(false),
  /** What a project's details could say (B146), off in older settings like titles. */
  details: z.boolean().default(false),
  preferred: provider,
  OpenAI: model,
  Claude: model,
  dailyCents: z.int().min(0).max(100000),
  attempts: z.int().min(0).max(100),
});
export type AISettings = z.infer<typeof aiSettings>;
/** How the AI settings start: off, with prices the owner has to check. */
export function initialAI(): AISettings {
  return {
    enabled: false,
    categories: true,
    tags: true,
    covers: true,
    titles: false,
    details: false,
    preferred: "OpenAI",
    OpenAI: { model: "gpt-4.1-mini", input: 0.4, output: 1.6 },
    Claude: { model: "claude-sonnet-4-6", input: 3, output: 15 },
    dailyCents: 50,
    attempts: 10,
  };
}
export const usage = z.strictObject({
  day: z.iso.date(),
  count: z.int().nonnegative(),
  micros: z.int().nonnegative().default(0),
  input: z.int().nonnegative().default(0),
  output: z.int().nonnegative().default(0),
  unconfirmed: z.int().nonnegative().default(0),
});
export const aiState = z.strictObject({
  kind: z.literal("ai"),
  settings: aiSettings,
  usage,
  secure: z.boolean(),
  stored: z.strictObject({ OpenAI: z.boolean(), Claude: z.boolean() }),
});
export type AIState = z.infer<typeof aiState>;
export const design = z.strictObject({
  tone: z.enum(["marine", "sunset", "forest"]),
  shape: z.enum(["orbit", "grid", "wave"]),
});
export const category = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 &-]{0,39}$/);
/** What a model suggests as a title: one line, with nothing in it that doesn't show. */
export const suggestedTitle = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[^\p{C}\p{Zl}\p{Zp}]+$/u);
/** The most text a window hands over for a title, in characters. */
export const titleText = 8000;
/** What a model suggests for a project's details. Each can be empty, and all of it is plain text. */
export const suggestedDetails = z.strictObject({
  brief: z.string().max(1200),
  nextAction: z.string().max(300),
  categories: label.array().max(3),
  tags: label.array().max(5),
});
export type SuggestedDetails = z.infer<typeof suggestedDetails>;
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
  z.strictObject({
    action: z.literal("arrange"),
    operation: correction,
    ids: id.array().max(3000),
  }),
  z.strictObject({ action: z.literal("boundary"), id, role, remember: z.boolean() }),
  z.strictObject({ action: z.literal("resetBoundaries"), id }),
  z.strictObject({ action: z.literal("ai") }),
  z.strictObject({ action: z.literal("saveAI"), settings: aiSettings }),
  z.strictObject({ action: z.enum(["storeKey", "removeKey", "testAI"]), provider }),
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
  z.strictObject({
    action: z.literal("group"),
    feature: z.enum(["categories", "tags"]).optional(),
    provider,
    ids: id.array().min(1).max(25),
  }),
  z.strictObject({ action: z.literal("design"), provider, ...target }),
  /** The owner pressed "Suggest a title". `about` is the title of the issue the text is about. */
  z.strictObject({
    action: z.literal("title"),
    of: z.enum(["bug", "idea"]),
    text: z.string().trim().min(1).max(titleText),
    about: z.string().trim().min(1).max(160).optional(),
  }),
  /** The owner pressed "Suggest details" in a project's form, which has this in it so far. */
  z.strictObject({
    action: z.literal("details"),
    /** The project, once there is one. Main reads the start of its readme. */
    projectId: id.optional(),
    /** The folder the owner chose for a new one, which has a readme as well (B145). */
    folder: id.optional(),
    title: z.string().trim().min(1).max(160),
    brief: z.string().max(1000),
    nextAction: z.string().max(1000),
  }),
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

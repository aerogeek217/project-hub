import { z } from "zod";
export const locationKind = z.enum(["folder", "git"]);
export const location = z.strictObject({
  id: z.uuid(),
  kind: locationKind,
  path: z.string().min(1).max(32767),
  platform: z.string().min(1),
  rootDevice: z.string(),
  device: z.string(),
  fileId: z.string(),
});
export type Location = z.infer<typeof location>;
export const availability = z.enum([
  "available",
  "missing",
  "offline",
  "changed",
  "inaccessible",
  "unsafe",
  "invalid-git",
]);
export type Availability = z.infer<typeof availability>;
const target = { projectId: z.string().min(1), expectedRevision: z.number().int().positive() };
export const locationAction = z.discriminatedUnion("action", [
  z.strictObject({ ...target, action: z.literal("attach"), kind: locationKind }),
  z.strictObject({ ...target, action: z.literal("relink"), locationId: z.uuid() }),
  z.strictObject({ ...target, action: z.literal("detach"), locationId: z.uuid() }),
]);
export type LocationAction = z.infer<typeof locationAction>;
/**
 * What an agent on this computer can ask for (PH-186, ADR 0207): the same, a repository by its path,
 * and the repository on GitHub that the project's folder belongs to. The page never sends a path.
 */
export const agentLocationAction = z.discriminatedUnion("action", [
  z.strictObject({
    ...target,
    action: z.literal("attach"),
    kind: locationKind,
    path: z
      .string()
      .min(1)
      .max(32767)
      .optional()
      .describe(
        "Full path of the main folder of a Git repository. Hub then links it without asking the owner. Leave it out to let them choose a folder.",
      ),
  }),
  z.strictObject({ ...target, action: z.literal("relink"), locationId: z.uuid() }),
  z.strictObject({ ...target, action: z.literal("detach"), locationId: z.uuid() }),
  z
    .strictObject({ ...target, action: z.literal("github") })
    .describe("Links the GitHub repository that the project's linked folder belongs to."),
]);
export type AgentLocationAction = z.infer<typeof agentLocationAction>;
export const checks = z.record(z.uuid(), availability);
export const locationDelta = z.strictObject({
  before: location.nullable(),
  after: location.nullable(),
});
export type LocationDelta = z.infer<typeof locationDelta>;
export class LocationError extends Error {
  constructor(public code: Availability | "duplicate" | "limit") {
    super(code);
  }
}

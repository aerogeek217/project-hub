import { z } from "zod";

const id = z.uuid();
const write = { id, expectedRevision: z.number().int().positive() };
const note = z.string().trim().min(1).max(2000);
export const operations = {
  list: z.strictObject({ offset: z.number().int().nonnegative().optional() }),
  standard: z.strictObject({}),
  inspect: z.strictObject({ id }),
  issue: z.strictObject({
    expectedRevision: write.expectedRevision,
    title: z.string().trim().min(1).max(160),
    scope: note,
    acceptance: note,
    dependencies: id.array().max(64),
  }),
  claim: z.strictObject(write),
  progress: z.strictObject({ ...write, note }),
  review: z.strictObject({ ...write, note, evidence: note, verification: note, remaining: note }),
  handoff: z.strictObject({
    ...write,
    note,
    recipient: z.string().trim().min(1).max(80),
    kind: z.enum(["Agent", "Human"]),
  }),
  release: z.strictObject(write),
};
export const envelope = z.strictObject({
  schemaVersion: z.literal(1),
  requestId: id,
  operation: z.enum(
    Object.keys(operations) as [keyof typeof operations, ...(keyof typeof operations)[]],
  ),
  payload: z.unknown(),
});
export const access = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("grant"), projectId: z.string().min(1), write: z.boolean() }),
  z.strictObject({ type: z.literal("revoke") }),
  z.strictObject({ type: z.literal("status") }),
]);
export type Access = z.infer<typeof access>;
export type Permission = { projectId: string; write: boolean; expires: number };
export type Grant = { projectId: string; write: boolean; client: string };

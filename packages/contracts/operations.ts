import { z } from "zod";
import { project } from "./index";
import { team, teamCommand } from "./team";

const name = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const key = z.string().regex(/^[a-z][a-z0-9.-]{0,63}$/);
const version = z.string().regex(/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/);
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const natural = z.int().nonnegative();
const value = z.union([z.string().max(2000), z.int()]);
const io = z.record(key, value).refine((v) => Object.keys(v).length <= 8);
const schema = z
  .strictObject({
    type: z.literal("object"),
    additionalProperties: z.literal(false),
    required: key.array().min(1).max(8),
    properties: z.record(
      key,
      z.union([
        z.strictObject({ type: z.literal("string") }),
        z.strictObject({ type: z.literal("integer"), minimum: z.int().optional() }),
      ]),
    ),
  })
  .refine(
    (s) =>
      new Set(s.required).size === s.required.length &&
      Object.keys(s.properties).length === s.required.length &&
      s.required.every((k) => Object.hasOwn(s.properties, k)),
  );
export const manifest = z.strictObject({
  schemaVersion: z.literal(1),
  id: key,
  version,
  name,
  kind: z.enum(["commercial", "open-source", "AI", "custom"]),
  license: name,
  source: name,
  capabilities: z.tuple([z.enum(["text.words", "text.characters", "image.inspect"])]),
  adapter: z.enum([
    "builtin.words",
    "builtin.characters",
    "builtin.spaces",
    "builtin.image-metadata",
  ]),
  dependencies: z
    .array(z.strictObject({ id: key, version }))
    .max(12)
    .refine((xs) => new Set(xs.map((x) => x.id)).size === xs.length),
  permissions: z.tuple([z.literal("read:selected-artifact")]),
  input: schema,
  output: schema,
  examples: z
    .array(z.strictObject({ input: io, output: io }))
    .min(1)
    .max(8),
  validation: z.array(key).min(1).max(8),
  limits: z.strictObject({
    seconds: z.int().min(1).max(5),
    outputBytes: z.int().min(1).max(4096),
    network: z.literal(false),
  }),
});
const provenance = z.strictObject({
  publisher: name,
  origin: z.enum(["generated", "imported"]),
  platform: name,
  installation: name,
  restrictions: name,
});
const tool = z.strictObject({
  spec: manifest,
  digest: sha,
  executable: sha,
  provenance,
  stage: z.enum(["Quarantined", "Validated", "Active"]),
  findings: z.string().array(),
  at: z.iso.datetime(),
  validated: z.iso.datetime().optional(),
  activated: z.iso.datetime().optional(),
});
export const kinds = ["inference", "agent", "api", "human", "tool", "validation"] as const;
export const step = z.strictObject({
  id: key,
  kind: z.enum(kinds),
  needs: key.array().max(16),
  input: key,
});
export const graph = step.array().min(1).max(16);
const attempt = z.strictObject({
  id: z.uuid(),
  step: key,
  effect: sha,
  executor: name,
  input: sha,
  actor: name,
  approval: z.uuid(),
  started: z.iso.datetime(),
  duration: natural,
  cents: natural,
  state: z.enum(["Running", "Succeeded", "Failed", "Interrupted"]),
  output: value.optional(),
  artifact: sha.optional(),
  evidence: z.string().max(300),
});
const run = z.strictObject({
  id: z.uuid(),
  digest: sha,
  projectRevision: natural,
  title: z.string().max(160),
  text: z.string().min(1).max(500),
  tool: sha,
  steps: graph,
  at: z.iso.datetime(),
  attempts: attempt.array().max(64),
  automatic: z.boolean().default(false),
  cancelled: z.boolean(),
});
const score = z.strictObject({
  digest: sha,
  correct: natural,
  total: natural,
  median: natural,
  p95: natural,
  cents: natural,
  failures: z.string().array(),
});
const comparison = z.strictObject({
  before: score,
  after: score,
  fixture: sha,
  at: z.iso.datetime(),
  regression: z.boolean(),
});
export const operations = z.strictObject({
  revision: natural,
  tools: tool.array().max(64),
  teams: team.array().max(100).default([]),
  evaluations: comparison.array().max(100).default([]),
  runs: run.array().max(100),
});
export const operation = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("team"), command: teamCommand }),
  z.strictObject({ type: z.literal("read") }),
  z.strictObject({ type: z.literal("register"), spec: manifest, provenance }),
  z.strictObject({ type: z.literal("validate"), digest: sha }),
  z.strictObject({ type: z.literal("activate"), digest: sha }),
  z.strictObject({
    type: z.literal("start"),
    steps: graph.optional(),
    tool: sha,
    text: z.string().trim().min(1).max(500),
  }),
  z.strictObject({ type: z.literal("automate"), run: z.uuid() }),
  z.strictObject({ type: z.literal("resume"), run: z.uuid() }),
  z.strictObject({ type: z.literal("evaluate"), baseline: sha, candidate: sha }),
  z.strictObject({ type: z.literal("advance"), run: z.uuid(), step: key }),
  z.strictObject({ type: z.literal("cancel"), run: z.uuid() }),
  z.strictObject({ type: z.literal("reconcile"), run: z.uuid() }),
]);
export const operationRequest = z.strictObject({
  projectId: z.string().min(1).max(200),
  projectRevision: natural,
  expected: natural,
  action: operation,
});
export const operationResult = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true), data: operations, updated: project.optional() }),
  z.strictObject({
    ok: z.literal(false),
    reason: z.enum(["invalid", "conflict", "denied", "storage"]),
  }),
]);
export type OperationResult = z.infer<typeof operationResult>;
export type OperationRequest = z.infer<typeof operationRequest>;
export type Action = z.infer<typeof operation>;
export type Operations = z.infer<typeof operations>;
export type Manifest = z.infer<typeof manifest>;
export type Tool = z.infer<typeof tool>;
export type Run = z.infer<typeof run>;
export type Step = z.infer<typeof step>;
export type Attempt = z.infer<typeof attempt>;

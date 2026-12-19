import { z } from "zod";

/**
 * Read-only harness sessions (ADR 0028). Hub reads Agent Lookout's loopback
 * snapshot, keeps only the fields below and never acts on a session.
 */
export const defaultHarnessPort = 4777;
export const harnessPollMs = 5000;
export const harnessTimeoutMs = 2000;
export const harnessLimit = 1024 * 1024;

export const harnessStatuses = [
  "needs-you",
  "working",
  "idle",
  "finished",
  "failed",
  "unknown",
] as const;
export type HarnessStatus = (typeof harnessStatuses)[number];
export const harnessSurfaces = ["terminal", "vscode", "desktop", "cloud", "browser"] as const;
/** Where the owner answers a session, as words only (ADR 0030). */
export const surfaceLabel: Record<(typeof harnessSurfaces)[number], string> = {
  terminal: "a terminal",
  vscode: "VS Code",
  desktop: "the desktop app",
  cloud: "the cloud session",
  browser: "the browser",
};

export const harnessPort = z.number().int().min(1024).max(65535);
export const harnessSessionId = z.string().min(1).max(300);

/** Text from other programs: control and direction characters removed, then capped. */
export function inert(value: string, max: number) {
  const clean = value
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}
const text = (max: number) => z.string().transform((s) => inert(s, max));
const time = z.number().int().nonnegative().max(8.64e15);

/** The fields of Agent Lookout's answers that Hub reads. Everything else is dropped. */
export const lookoutHealth = z.object({ ok: z.literal(true), version: text(40) });
const lookoutSession = z.object({
  id: harnessSessionId,
  source: text(60),
  agent: text(60).optional(),
  machine: text(60).optional(),
  surface: z.enum(harnessSurfaces).optional().catch(undefined),
  name: text(120),
  cwd: z.string().max(4096).nullable(),
  git: z.object({ branch: text(200).optional() }).optional(),
  status: z.enum(harnessStatuses).catch("unknown"),
  waitingReason: z.enum(["permission", "question", "other"]).optional().catch(undefined),
  waitingText: text(200).optional(),
  startedAt: time.nullable(),
  statusSince: time.nullable(),
  lastWriteAt: time.nullable().optional(),
  stale: z.boolean().optional(),
});
const lookoutSource = z.object({
  id: text(80),
  label: text(60),
  state: text(20),
  capabilities: z
    .object({ "needs-you": z.object({ level: z.enum(["yes", "no", "partly"]) }).optional() })
    .optional(),
});
export const lookoutSnapshot = z.object({
  generatedAt: time,
  sources: lookoutSource.array().max(200),
  sessions: lookoutSession.array().max(1000),
});

export const harnessSession = z.strictObject({
  id: harnessSessionId,
  source: z.string(),
  agent: z.string().optional(),
  machine: z.string().optional(),
  surface: z.enum(harnessSurfaces).optional(),
  name: z.string(),
  cwd: z.string().nullable(),
  branch: z.string().optional(),
  status: z.enum(harnessStatuses),
  waitingReason: z.enum(["permission", "question", "other"]).optional(),
  waitingText: z.string().optional(),
  startedAt: time.nullable(),
  statusSince: time.nullable(),
  lastWriteAt: time.nullable().optional(),
  stale: z.boolean(),
});
export type HarnessSession = z.infer<typeof harnessSession>;
export const harnessSource = z.strictObject({
  id: z.string(),
  label: z.string(),
  state: z.string(),
  /** The source reports every wait for a person; otherwise Hub shows quiet time only. */
  reportsWaits: z.boolean(),
});
export type HarnessSource = z.infer<typeof harnessSource>;

/** A device-local manual link. Not catalog data and grants nothing. */
export const harnessLink = z.strictObject({
  projectId: z.string().min(1).max(200),
  itemId: z.string().min(1).max(200).optional(),
});
export type HarnessLink = z.infer<typeof harnessLink>;
export const harnessLinks = z.record(harnessSessionId, harnessLink);

export const harnessStates = [
  "off",
  "starting",
  "ok",
  "absent",
  "slow",
  "oversized",
  "invalid",
] as const;
export const harnessState = z.strictObject({
  enabled: z.boolean(),
  port: harnessPort,
  /** The platform of this computer, for comparing folders with linked locations. */
  platform: z.string(),
  state: z.enum(harnessStates),
  version: z.string().optional(),
  checkedAt: time.optional(),
  generatedAt: time.optional(),
  sources: harnessSource.array(),
  sessions: harnessSession.array(),
  links: harnessLinks,
});
export type HarnessState = z.infer<typeof harnessState>;

export const harnessRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("status") }),
  z.strictObject({ type: z.literal("configure"), enabled: z.boolean(), port: harnessPort }),
  z.strictObject({
    type: z.literal("link"),
    sessionId: harnessSessionId,
    link: harnessLink.nullable(),
  }),
]);
export type HarnessRequest = z.infer<typeof harnessRequest>;

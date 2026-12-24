import { z } from "zod";
import { answeringState } from "./approvals";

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
/**
 * The three things a source can say it reports (ADR 0030), by Agent Lookout's
 * capability key. A key the source omits or garbles reads as not reported.
 */
export const harnessCapabilities = [
  { id: "status", key: "status", label: "Whether it's working" },
  { id: "needsYou", key: "needs-you", label: "When it waits for you" },
  { id: "quietFor", key: "quiet-for", label: "How long it's been quiet" },
] as const;
const lookoutCapability = z
  .object({ level: z.enum(["yes", "no", "partly"]), reason: text(200).optional() })
  .optional()
  .catch(undefined);
const lookoutSource = z.object({
  id: text(80),
  label: text(60),
  state: text(20),
  machine: text(60).optional().catch(undefined),
  detail: text(200).optional().catch(undefined),
  advice: text(200).optional().catch(undefined),
  capabilities: z
    .object({
      status: lookoutCapability,
      "needs-you": lookoutCapability,
      "quiet-for": lookoutCapability,
    })
    .optional()
    .catch(undefined),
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
  /** The name is Hub's, after the folder or the program, because the program gives none. */
  unnamed: z.literal(true).optional(),
  /** The model, where the program names it. */
  model: z.string().optional(),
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
export const capabilityLevel = z.strictObject({
  level: z.enum(["yes", "no", "partly", "unknown"]),
  reason: z.string().optional(),
});
export const harnessSource = z.strictObject({
  id: z.string(),
  label: z.string(),
  state: z.string(),
  /** A machine Agent Lookout reads over SSH; absent for this computer. */
  machine: z.string().optional(),
  /** Read by Hub itself on this computer (ADR 0035), not by Agent Lookout. */
  local: z.literal(true).optional(),
  detail: z.string().optional(),
  advice: z.string().optional(),
  /** The source reports every wait for a person; otherwise Hub shows quiet time only. */
  reportsWaits: z.boolean(),
  capabilities: z.strictObject({
    status: capabilityLevel,
    needsYou: capabilityLevel,
    quietFor: capabilityLevel,
  }),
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
/**
 * The built-in reader for this computer (ADR 0035). `decided` records that the
 * owner answered the one-time notice naming the folders below.
 */
export const localHarness = z.strictObject({
  enabled: z.boolean(),
  decided: z.boolean(),
  checkedAt: time.optional(),
  folders: z.strictObject({ claude: z.string(), codex: z.string() }),
});

/** Antigravity, whose hooks tell Hub of its sessions (ADR 0073). Off until the owner turns it on. */
export const antigravityState = z.strictObject({
  enabled: z.boolean(),
  /** The file the owner adds `hooks` to. Hub never writes there. */
  file: z.string(),
  hooks: z.string(),
});
export type AntigravityState = z.infer<typeof antigravityState>;

export const harnessState = z.strictObject({
  /** Agent Lookout is read. `state`, `port` and `version` describe it alone. */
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
  local: localHarness,
  /** Answering Claude Code permission requests (ADR 0036); absent where unavailable. */
  answering: answeringState.optional(),
  /** Absent where unavailable. */
  antigravity: antigravityState.optional(),
});
export type HarnessState = z.infer<typeof harnessState>;

export const harnessRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("status") }),
  /** Read now: one poll while enabled, then the state (ADR 0030). */
  z.strictObject({ type: z.literal("refresh") }),
  z.strictObject({ type: z.literal("configure"), enabled: z.boolean(), port: harnessPort }),
  /** Read Claude Code and Codex on this computer, or stop; also answers the notice (ADR 0035). */
  z.strictObject({ type: z.literal("local"), enabled: z.boolean() }),
  /** Open or close the approval channel for Claude Code's hook (ADR 0036). */
  z.strictObject({ type: z.literal("answering"), enabled: z.boolean() }),
  /** Take what Antigravity's hooks tell, or stop and forget it (ADR 0073). */
  z.strictObject({ type: z.literal("antigravity"), enabled: z.boolean() }),
  z.strictObject({
    type: z.literal("link"),
    sessionId: harnessSessionId,
    link: harnessLink.nullable(),
  }),
]);
export type HarnessRequest = z.infer<typeof harnessRequest>;

/** Whether any source is on: Agent Lookout, this computer's files or Antigravity's hooks. */
export function harnessOn(state: HarnessState | null | undefined): state is HarnessState {
  return !!state && (state.enabled || state.local.enabled || !!state.antigravity?.enabled);
}
